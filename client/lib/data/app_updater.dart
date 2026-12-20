/// 应用内自托管在线更新服务：
/// - 查询当前连接的漫画服务器 `/api/client/latest?abi=...`；
/// - 比对去 ABI 偏移后的 `buildNumber` 与语义化版本号；
/// - 流式下载 APK 到 `cacheDir/update_tmp/`（最多仅 1 个临时文件），边下边算 SHA-256 严格校验；
/// - 通过原生 Kotlin `FileProvider` 唤起系统安装器一键覆盖升级。
library;

import 'dart:async';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import 'api_failure.dart';
import 'comic_api.dart';

/// 与 pubspec.yaml 同步的兜底版本常量（仅在非 Android 平台或单测无 MethodChannel 时回退）。
const String kAppVersionFallback = '1.7.3';
const int kAppBuildFallback = 19;

class InstalledAppInfo {
  const InstalledAppInfo({
    required this.versionName,
    required this.versionCode,
    required this.primaryAbi,
  });

  final String versionName;
  final int versionCode;
  final String primaryAbi;

  /// Flutter `--split-per-abi` 会给 versionCode 加上 1000/2000/3000 的 ABI 前缀；
  /// 取模 1000 还原基础构建号，保证不同 ABI 设备与服务端 `buildNumber` 精准对齐。
  int get baseBuildNumber => versionCode >= 1000 ? (versionCode % 1000) : versionCode;
}

class ClientReleaseInfo {
  const ClientReleaseInfo({
    required this.version,
    required this.buildNumber,
    required this.notes,
    required this.file,
    required this.size,
    required this.sha256,
    required this.downloadUrl,
    this.publishedAt = '',
  });

  final String version;
  final int buildNumber;
  final String notes;
  final String file;
  final int size;
  final String sha256;
  final String downloadUrl;
  final String publishedAt;

  static ClientReleaseInfo? tryParse(Object? data) {
    if (data is! Map || data['available'] != true) return null;
    final version = (data['version'] ?? '').toString().trim();
    final file = (data['file'] ?? '').toString().trim();
    final downloadUrl = (data['downloadUrl'] ?? '').toString().trim();
    if (version.isEmpty || file.isEmpty || downloadUrl.isEmpty) return null;
    final rawBuild = data['buildNumber'];
    final buildNumber = rawBuild is num ? rawBuild.toInt() : (int.tryParse('$rawBuild') ?? 0);
    final rawSize = data['size'];
    final size = rawSize is num ? rawSize.toInt() : (int.tryParse('$rawSize') ?? 0);
    return ClientReleaseInfo(
      version: version,
      buildNumber: buildNumber,
      notes: (data['notes'] ?? '').toString().trim(),
      file: file,
      size: size,
      sha256: (data['sha256'] ?? '').toString().trim().toLowerCase(),
      downloadUrl: downloadUrl,
      publishedAt: (data['publishedAt'] ?? '').toString().trim(),
    );
  }
}

class UpdateCheckResult {
  const UpdateCheckResult({
    required this.installed,
    required this.latest,
    required this.hasUpdate,
  });

  final InstalledAppInfo installed;
  final ClientReleaseInfo? latest;
  final bool hasUpdate;
}

enum ApkInstallOutcome { launched, needPermission }

class AppUpdater {
  static const MethodChannel _channel = MethodChannel('app.comicreader.client/updater');
  static const String dismissedVersionKey = 'updater.dismissedVersion';

  /// 比较标准三段语义化版本号（返回 >0 表示 a > b）。
  static int compareSemver(String a, String b) {
    List<int> parse(String s) {
      final clean = s.trim().replaceFirst(RegExp(r'^[vV]'), '').split(RegExp(r'[-+]')).first;
      return clean.split('.').map((e) => int.tryParse(e) ?? 0).toList();
    }

    final pa = parse(a);
    final pb = parse(b);
    final len = pa.length > pb.length ? pa.length : pb.length;
    for (var i = 0; i < len; i++) {
      final va = i < pa.length ? pa[i] : 0;
      final vb = i < pb.length ? pb[i] : 0;
      if (va != vb) return va.compareTo(vb);
    }
    return 0;
  }

  /// 判断远端发布是否高于当前已安装版本。
  static bool isRemoteNewer(InstalledAppInfo installed, ClientReleaseInfo remote) {
    if (remote.buildNumber > 0 && installed.baseBuildNumber > 0) {
      if (remote.buildNumber != installed.baseBuildNumber) {
        return remote.buildNumber > installed.baseBuildNumber;
      }
    }
    return compareSemver(remote.version, installed.versionName) > 0;
  }

  static Future<InstalledAppInfo> getInstalledInfo() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getAppInfo');
      if (res != null) {
        final vName = (res['versionName'] ?? '').toString().trim();
        final vCode = (res['versionCode'] as num?)?.toInt() ?? 0;
        final abi = (res['primaryAbi'] ?? 'arm64-v8a').toString().trim();
        if (vName.isNotEmpty) {
          return InstalledAppInfo(
            versionName: vName,
            versionCode: vCode > 0 ? vCode : kAppBuildFallback,
            primaryAbi: abi.isNotEmpty ? abi : 'arm64-v8a',
          );
        }
      }
    } catch (_) {}
    return const InstalledAppInfo(
      versionName: kAppVersionFallback,
      versionCode: kAppBuildFallback,
      primaryAbi: 'arm64-v8a',
    );
  }

  static Future<UpdateCheckResult> checkForUpdate(ComicApi api) async {
    final installed = await getInstalledInfo();
    final latest = await api.fetchLatestClient(abi: installed.primaryAbi);
    final hasUpdate = latest != null && isRemoteNewer(installed, latest);
    return UpdateCheckResult(installed: installed, latest: latest, hasUpdate: hasUpdate);
  }

  static Future<Directory> _updateDir() async {
    final base = await getApplicationCacheDirectory();
    final dir = Directory(p.join(base.path, 'update_tmp'));
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    return dir;
  }

  /// 下载安装包到 `cache/update_tmp/` 并做流式 SHA-256 完整性校验。
  static Future<File> downloadAndVerify(
    ComicApi api,
    ClientReleaseInfo release, {
    void Function(int received, int total)? onProgress,
    CancelToken? cancelToken,
  }) async {
    final dir = await _updateDir();
    // 清理旧的临时安装包，绝不残留多份历史 APK。
    try {
      await for (final entity in dir.list()) {
        try {
          await entity.delete(recursive: true);
        } catch (_) {}
      }
    } catch (_) {}

    final safeName = release.file.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
    final targetFile = File(p.join(dir.path, safeName));
    final partFile = File('${targetFile.path}.part');

    final sentToken = api.tokens.current;
    Response<ResponseBody> resp;
    try {
      resp = await api.dio.get<ResponseBody>(
        release.downloadUrl,
        cancelToken: cancelToken,
        options: Options(
          responseType: ResponseType.stream,
          headers: api.authHeaders(),
          receiveTimeout: const Duration(minutes: 5),
          validateStatus: (s) => s != null && s < 500,
        ),
      );
    } on DioException catch (e) {
      if (CancelToken.isCancel(e)) {
        throw ApiFailure('已取消下载');
      }
      throw ApiFailure.fromDio(e);
    }

    final status = resp.statusCode ?? 0;
    if (status == 401) {
      if (sentToken != null && sentToken == api.tokens.current) {
        api.onUnauthorized?.call();
      }
      throw ApiFailure('登录已过期，请重新登录', status: 401);
    }
    if (status != 200) {
      throw ApiFailure('下载更新包失败（HTTP $status）', status: status);
    }
    final body = resp.data;
    if (body == null) {
      throw ApiFailure('下载更新包失败：响应为空');
    }

    final contentLen = int.tryParse(resp.headers.value('content-length') ?? '') ?? 0;
    final total = contentLen > 0 ? contentLen : release.size;

    final digestCapture = _SingleDigestSink();
    final shaInput = sha256.startChunkedConversion(digestCapture);
    final sink = partFile.openWrite(mode: FileMode.write);
    var received = 0;
    var ok = false;
    try {
      await for (final chunk in body.stream) {
        if (cancelToken?.isCancelled == true) {
          throw ApiFailure('已取消下载');
        }
        sink.add(chunk);
        shaInput.add(chunk);
        received += chunk.length;
        onProgress?.call(received, total);
      }
      await sink.flush();
      shaInput.close();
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
      throw ApiFailure('更新包下载不完整，请重试');
    }

    if (release.sha256.isNotEmpty) {
      final actual = digestCapture.value?.toString().toLowerCase() ?? '';
      if (actual != release.sha256.toLowerCase()) {
        try {
          if (await partFile.exists()) await partFile.delete();
        } catch (_) {}
        throw ApiFailure('安装包 SHA-256 校验失败，请重试');
      }
    }

    await partFile.rename(targetFile.path);
    return targetFile;
  }

  /// 唤起 Android 原生安装器（若缺少未知来源权限，会自动打开授权页并返回 `needPermission`）。
  static Future<ApkInstallOutcome> installApk(File apkFile) async {
    try {
      final res = await _channel.invokeMethod<String>('installApk', {'path': apkFile.path});
      if (res == 'need_permission') {
        return ApkInstallOutcome.needPermission;
      }
      return ApkInstallOutcome.launched;
    } on PlatformException catch (e) {
      throw ApiFailure(e.message?.isNotEmpty == true ? '唤起安装器失败：${e.message}' : '唤起安装器失败');
    }
  }

  /// 清理 `cache/update_tmp/` 目录（启动、登出、清缓存时调用）。
  static Future<void> clearUpdateTemp() async {
    try {
      final base = await getApplicationCacheDirectory();
      final dir = Directory(p.join(base.path, 'update_tmp'));
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
    } catch (_) {}
  }
}

class _SingleDigestSink implements Sink<Digest> {
  Digest? value;

  @override
  void add(Digest data) => value = data;

  @override
  void close() {}
}
