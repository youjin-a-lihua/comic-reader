/// 临时阅读缓冲（严格单本上限，绝不永久囤积看过的所有漫画）：
/// - 仅在 `cacheDir/reader_tmp/` 中保留「当前正在读的 1 本」临时文件；
/// - 切到另一本书时立刻清理上一本的临时文件，同时清扫旧版本遗留的 `cacheDir/pdf/`；
/// - 使用 `.part` + 原子 rename 写入，支持 `CancelToken`（退出阅读即刻中止传输并删除半截文件）；
/// - 401 严格比对发起请求时的 Bearer Token，避免旧会话迟到 401 误踢新登录。
library;

import 'dart:io';

import 'package:dio/dio.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import 'api_failure.dart';
import 'comic_api.dart';
import 'models.dart';

class PdfCache {
  PdfCache(this.api);

  final ComicApi api;

  static final Map<String, Future<File>> _inFlight = {};

  static String _safeId(String raw) => raw.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');

  Future<Directory> _tmpDir() async {
    final base = await getApplicationCacheDirectory();
    // 清理旧版（v1.7.1 及之前）永久囤积的 cache/pdf 目录，释放用户手机空间。
    final legacyDir = Directory(p.join(base.path, 'pdf'));
    if (await legacyDir.exists()) {
      try {
        await legacyDir.delete(recursive: true);
      } catch (_) {}
    }
    final dir = Directory(p.join(base.path, 'reader_tmp'));
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    return dir;
  }

  String _fileName(ComicItem item) {
    final serverKey = api.baseUrl.hashCode.toRadixString(16);
    final stamp = item.mtime.replaceAll(RegExp(r'[^0-9]'), '');
    return '${serverKey}_${_safeId(item.id)}_${stamp}_${item.size}.pdf';
  }

  Future<void> _purgeOthers(Directory dir, String keepName) async {
    try {
      await for (final entity in dir.list()) {
        final name = p.basename(entity.path);
        if (name == keepName || name == '$keepName.part') continue;
        try {
          await entity.delete(recursive: true);
        } catch (_) {}
      }
    } catch (_) {}
  }

  /// 准备当前书籍的临时文件（仅保留当前这一本，切书即清旧文件）。
  Future<File> ensure(
    ComicItem item, {
    void Function(int received, int total)? onProgress,
    CancelToken? cancelToken,
  }) async {
    final dir = await _tmpDir();
    final name = _fileName(item);
    final file = File(p.join(dir.path, name));
    final key = file.path;

    // 切书时先删掉其它书的临时文件，手机上永远最多只有当前 1 本。
    await _purgeOthers(dir, name);

    if (await file.exists()) {
      final len = await file.length();
      if (len > 0 && (item.size <= 0 || len == item.size)) {
        onProgress?.call(len, item.size > 0 ? item.size : len);
        return file;
      }
      try {
        await file.delete();
      } catch (_) {}
    }

    final existingTask = _inFlight[key];
    if (existingTask != null) {
      return existingTask;
    }

    final task = _fetchToTemp(
      item,
      file: file,
      onProgress: onProgress,
      cancelToken: cancelToken,
    );
    _inFlight[key] = task;
    try {
      return await task;
    } finally {
      if (identical(_inFlight[key], task)) {
        _inFlight.remove(key);
      }
    }
  }

  Future<File> _fetchToTemp(
    ComicItem item, {
    required File file,
    void Function(int received, int total)? onProgress,
    CancelToken? cancelToken,
  }) async {
    final partFile = File('${file.path}.part');
    if (await partFile.exists()) {
      try {
        await partFile.delete();
      } catch (_) {}
    }

    final sentToken = api.tokens.current;
    Response<ResponseBody> resp;
    try {
      resp = await api.dio.get<ResponseBody>(
        api.filePath(item.id),
        cancelToken: cancelToken,
        options: Options(
          responseType: ResponseType.stream,
          headers: api.authHeaders(),
          validateStatus: (s) => s != null && s < 500,
        ),
      );
    } on DioException catch (e) {
      if (CancelToken.isCancel(e)) {
        throw ApiFailure('已取消载入');
      }
      throw ApiFailure.fromDio(e);
    }

    final status = resp.statusCode ?? 0;
    if (status == 401) {
      final current = api.tokens.current;
      if (sentToken != null && sentToken == current) {
        api.onUnauthorized?.call();
      }
      throw ApiFailure('登录已过期，请重新登录', status: 401);
    }
    if (status != 200) {
      throw ApiFailure('载入漫画失败（HTTP $status）', status: status);
    }

    final body = resp.data;
    if (body == null) {
      throw ApiFailure('载入漫画失败：响应为空');
    }
    final contentLen = int.tryParse(resp.headers.value('content-length') ?? '') ?? 0;
    final total = contentLen > 0 ? contentLen : item.size;

    final sink = partFile.openWrite(mode: FileMode.write);
    var received = 0;
    var ok = false;
    try {
      await for (final chunk in body.stream) {
        if (cancelToken?.isCancelled == true) {
          throw ApiFailure('已取消载入');
        }
        sink.add(chunk);
        received += chunk.length;
        onProgress?.call(received, total);
      }
      await sink.flush();
      ok = true;
    } finally {
      await sink.close();
      if (!ok) {
        try {
          if (await partFile.exists()) await partFile.delete();
        } catch (_) {}
      }
    }

    if (received <= 0 || (contentLen > 0 && received < contentLen)) {
      try {
        if (await partFile.exists()) await partFile.delete();
      } catch (_) {}
      throw ApiFailure('载入不完整，请重试');
    }

    if (await file.exists()) {
      try {
        await file.delete();
      } catch (_) {}
    }
    await partFile.rename(file.path);
    return file;
  }

  Future<void> evict(ComicItem item) async {
    try {
      final dir = await _tmpDir();
      final file = File(p.join(dir.path, _fileName(item)));
      if (await file.exists()) await file.delete();
      final part = File('${file.path}.part');
      if (await part.exists()) await part.delete();
    } catch (_) {}
  }

  /// 清空所有阅读器临时缓冲文件（退出登录 / 设置清缓存时调用）。
  static Future<void> clearAll() async {
    _inFlight.clear();
    try {
      final base = await getApplicationCacheDirectory();
      for (final sub in ['reader_tmp', 'pdf']) {
        final dir = Directory(p.join(base.path, sub));
        if (await dir.exists()) {
          await dir.delete(recursive: true);
        }
      }
    } catch (_) {}
  }
}
