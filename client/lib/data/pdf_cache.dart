/// PDF 本地缓存。
///
/// 说明（重要偏差）：企划书希望“Range 流式喂给渲染器”，但 pdfx 2.x 的
/// 原生 PDFium 只暴露 openFile / openAsset / openData，没有 openUrl，
/// 也就无法在渲染时按需取 byte range。所以这里退一步：带 Range 断点续传
/// 把文件落到缓存目录，再用 PdfDocument.openFile 渲染（PDFium 内部 mmap，
/// 内存占用可控）。同一本书第二次打开直接命中缓存，不再请求。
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

  Future<File> _fileFor(ComicItem item) async {
    final base = await getApplicationCacheDirectory();
    final serverKey = api.baseUrl.hashCode.toRadixString(16);
    final dir = Directory(p.join(base.path, 'pdf', serverKey));
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    final safeId = item.id.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');
    final stamp = item.mtime.replaceAll(RegExp(r'[^0-9]'), '');
    return File(p.join(dir.path, '${safeId}_${stamp}_${item.size}.pdf'));
  }

  Future<File> ensure(
    ComicItem item, {
    void Function(int received, int total)? onProgress,
  }) async {
    final file = await _fileFor(item);
    final key = file.path;
    final running = _inFlight[key];
    if (running != null) {
      return running;
    }

    final future = _ensureInternal(item, file, onProgress: onProgress);
    _inFlight[key] = future;
    try {
      return await future;
    } finally {
      if (identical(_inFlight[key], future)) {
        _inFlight.remove(key);
      }
    }
  }

  Future<void> evict(ComicItem item) async {
    try {
      final file = await _fileFor(item);
      if (await file.exists()) {
        await file.delete();
      }
    } catch (_) {}
  }

  static Future<void> clearAll() async {
    try {
      final base = await getApplicationCacheDirectory();
      final dir = Directory(p.join(base.path, 'pdf'));
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
    } catch (_) {}
  }

  Future<File> _ensureInternal(
    ComicItem item,
    File file, {
    void Function(int received, int total)? onProgress,
  }) async {
    var existing = 0;
    if (await file.exists()) {
      existing = await file.length();
    }
    if (item.size > 0 && existing >= item.size) {
      onProgress?.call(existing, item.size);
      return file;
    }

    final headers = <String, String>{
      ...api.authHeaders(),
      if (existing > 0) 'Range': 'bytes=$existing-',
    };

    Response<ResponseBody> resp;
    try {
      resp = await api.dio.get<ResponseBody>(
        api.filePath(item.id),
        options: Options(
          responseType: ResponseType.stream,
          headers: headers,
          validateStatus: (s) => s != null && s < 500,
        ),
      );
    } on DioException catch (e) {
      throw ApiFailure.fromDio(e);
    }

    final status = resp.statusCode ?? 0;
    if (status == 401) {
      api.onUnauthorized?.call();
      throw ApiFailure('登录已过期，请重新登录', status: 401);
    }
    if (status == 416) {
      // 服务端认为已经取完了。
      return file;
    }
    if (status != 200 && status != 206) {
      throw ApiFailure('下载 PDF 失败（HTTP $status）', status: status);
    }

    final total = _totalBytes(resp.headers, existing, item.size);
    final body = resp.data;
    if (body == null) {
      throw ApiFailure('下载 PDF 失败：响应为空');
    }

    final sink = file.openWrite(
      mode: existing > 0 && status == 206 ? FileMode.append : FileMode.write,
    );
    var received = status == 206 ? existing : 0;
    try {
      await for (final chunk in body.stream) {
        sink.add(chunk);
        received += chunk.length;
        if (onProgress != null) onProgress(received, total);
      }
    } finally {
      await sink.flush();
      await sink.close();
    }

    if (total > 0 && received < total) {
      throw ApiFailure('PDF 下载不完整（$received/$total 字节），可重试续传');
    }
    return file;
  }

  int _totalBytes(Headers headers, int existing, int declared) {
    if (declared > 0) return declared;
    final range = headers.value('content-range');
    if (range != null) {
      final slash = range.lastIndexOf('/');
      if (slash >= 0) {
        final parsed = int.tryParse(range.substring(slash + 1).trim());
        if (parsed != null && parsed > 0) return parsed;
      }
    }
    final len = int.tryParse(headers.value('content-length') ?? '') ?? 0;
    if (len > 0) return len + (existing > 0 ? existing : 0);
    return 0;
  }
}
