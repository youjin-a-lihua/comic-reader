/// comic-reader HTTP 客户端：dio 封装，统一加 CSRF 头与 Bearer token。
library;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import '../core/config.dart';
import 'api_failure.dart';
import 'app_updater.dart';
import 'models.dart';
import 'token_store.dart';

/// 登录结果。注意：服务端只把 JWT 放在 `Set-Cookie: fn_comic_token=...`，
/// 响应体里没有 token 字段，所以必须从响应头取。
class LoginResult {
  const LoginResult({required this.token, required this.username, required this.role});

  final String token;
  final String username;
  final String role;
}

/// `/api/comic/:id/info` 里客户端用得到的字段。
class ComicInfo {
  const ComicInfo({required this.pageCount});

  final int pageCount;
}

class ComicApi {
  ComicApi({required String baseUrl, required this.tokens, this.onUnauthorized})
    : baseUrl = _normalize(baseUrl);

  final String baseUrl;
  final TokenStoreLike tokens;

  /// 401 时由 state 层注入：清 token + 回登录页。
  void Function()? onUnauthorized;

  static String _normalize(String raw) {
    var url = raw.trim();
    if (url.isEmpty) url = kDefaultServerUrl;
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = 'http://$url';
    }
    while (url.endsWith('/')) {
      url = url.substring(0, url.length - 1);
    }
    return url;
  }

  late final Dio dio = _createDio();

  Dio _createDio() {
    final client = Dio(
      BaseOptions(
        baseUrl: baseUrl,
        connectTimeout: const Duration(seconds: 8),
        sendTimeout: const Duration(seconds: 15),
        receiveTimeout: const Duration(seconds: 60),
        headers: <String, dynamic>{
          kCsrfHeader: kCsrfValue,
          'Accept': 'application/json',
        },
        // 4xx 也当正常响应返回，由 _checkStatus 统一翻中文错误。
        validateStatus: (status) => status != null && status < 500,
        responseType: ResponseType.json,
      ),
    );

    client.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          final token = tokens.current;
          if (token != null && token.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $token';
          }
          handler.next(options);
        },
      ),
    );
    return client;
  }

  /// 图片/PDF 请求要手动带的 header（Image widget 里没有拦截器）。
  Map<String, String> authHeaders() {
    final headers = <String, String>{kCsrfHeader: kCsrfValue};
    final token = tokens.current;
    if (token != null && token.isNotEmpty) headers['Authorization'] = 'Bearer $token';
    return headers;
  }

  // ---------------------------------------------------------------- 认证

  Future<LoginResult> login(String username, String password) async {
    Response<dynamic> resp;
    try {
      resp = await dio.post<dynamic>('/api/login', data: {'username': username, 'password': password});
    } on DioException catch (e) {
      throw ApiFailure.fromDio(e);
    }
    if (resp.statusCode == 401) {
      // 登录接口的 401 是「用户名或密码错误」，不能当成 session 过期，
      // 也不该触发清 token + 跳登录（用户本来就在登录页）。
      throw ApiFailure(_serverError(resp) ?? '用户名或密码错误', status: 401);
    }
    _checkStatus(resp);
    final token = _tokenFromSetCookie(resp.headers);
    if (token == null || token.isEmpty) {
      throw ApiFailure('登录成功但响应里没有 token（服务端可能改了认证方式）');
    }
    final user = resp.data is Map ? (resp.data as Map)['user'] : null;
    final name = (user is Map ? user['username'] : null)?.toString() ?? username;
    final role = (user is Map ? user['role'] : null)?.toString() ?? 'user';
    await tokens.save(token: token, username: name, role: role);
    return LoginResult(token: token, username: name, role: role);
  }

  Future<void> logout() async {
    try {
      await dio.post<dynamic>('/api/logout');
    } catch (_) {
      // 退出登录失败也要本地清干净。
    }
    await tokens.clear();
  }

  /// 用存着的 token 换当前用户，验证 token 是否还有效。
  Future<({String username, String role})?> me() async {
    final resp = await _request('/api/me');
    final user = resp.data is Map ? (resp.data as Map)['user'] : null;
    if (user is! Map) return null;
    return (
      username: (user['username'] ?? '').toString(),
      role: (user['role'] ?? 'user').toString(),
    );
  }

  // ---------------------------------------------------------------- 书库

  Future<LibraryData> fetchLibrary() async {
    final resp = await _request('/api/library', query: {'all': 1}, plain: true);
    return compute(parseLibraryJson, resp.data as String);
  }

  Future<String> fetchLibraryVersion() async {
    final resp = await _request('/api/library/version');
    final data = resp.data;
    if (data is Map) return (data['version'] ?? '').toString();
    return '';
  }

  Future<List<ComicItem>> search(String query, {String? type, int limit = 120}) async {
    final resp = await _request(
      '/api/search',
      query: {
        'q': query,
        if (type != null && type.isNotEmpty) 'type': type,
        'limit': limit,
      },
      plain: true,
    );
    return compute(parseComicListJson, resp.data as String);
  }

  /// `/api/comic/:id/info`：书库里 `pageCount` 可能是 0（PDF 恒为 0，
  /// 压缩包在列表接口里也可能没统计），这里能拿到服务端算好的页数。
  Future<ComicInfo> fetchComicInfo(String comicId) async {
    final resp = await _request('/api/comic/$comicId/info');
    final data = resp.data;
    if (data is! Map) throw ApiFailure('漫画信息格式不对');
    final pageCount = data['pageCount'];
    return ComicInfo(pageCount: pageCount is num ? pageCount.toInt() : int.tryParse('$pageCount') ?? 0);
  }

  // ---------------------------------------------------------------- 排行 / 推荐 / 互动

  Future<RankingData> fetchRanking() async {
    final resp = await _request('/api/ranking');
    final data = resp.data;
    if (data is! Map) return const RankingData(weekly: [], allTime: []);
    return RankingData.fromJson(data.cast<String, dynamic>());
  }

  Future<List<String>> fetchRecommendationIds(String scope) async {
    final resp = await _request('/api/recommendations', query: {'scope': scope});
    final data = resp.data;
    if (data is Map && data['ids'] is List) {
      return (data['ids'] as List)
          .map((e) => e.toString())
          .where((e) => e.isNotEmpty)
          .toList();
    }
    return const <String>[];
  }

  Future<bool> toggleBookmark(String comicId) async {
    final resp = await _request('/api/comic/$comicId/bookmark', method: 'POST');
    final data = resp.data;
    return data is Map && data['bookmarked'] == true;
  }

  Future<({bool liked, int totalLikes})> fetchLikeStatus(String comicId) async {
    final resp = await _request('/api/comic/$comicId/likes');
    return _parseLikePayload(resp.data);
  }

  Future<({bool liked, int totalLikes})> toggleLike(String comicId) async {
    final resp = await _request('/api/comic/$comicId/like', method: 'POST');
    return _parseLikePayload(resp.data);
  }

  Future<void> recordView(String comicId) async {
    try {
      await _request('/api/comic/$comicId/view', method: 'POST');
    } catch (_) {
      // 浏览上报失败不影响阅读体验。
    }
  }

  /// 查询服务端自托管的最新 Android 客户端发布信息（`/api/client/latest`）。
  Future<ClientReleaseInfo?> fetchLatestClient({String? abi}) async {
    final resp = await _request(
      '/api/client/latest',
      query: {if (abi != null && abi.isNotEmpty) 'abi': abi},
    );
    return ClientReleaseInfo.tryParse(resp.data);
  }

  static ({bool liked, int totalLikes}) _parseLikePayload(Object? data) {
    if (data is! Map) return (liked: false, totalLikes: 0);
    final rawTotal = data['totalLikes'] ?? data['likes'];
    final total = rawTotal is num
        ? rawTotal.toInt()
        : int.tryParse('${rawTotal ?? ''}') ?? 0;
    return (liked: data['liked'] == true, totalLikes: total);
  }

  // ---------------------------------------------------------------- 进度

  Future<Map<String, ProgressInfo>> progressSummary() async {
    final resp = await _request('/api/progress-summary');
    final data = resp.data;
    final out = <String, ProgressInfo>{};
    if (data is Map && data['progress'] is Map) {
      (data['progress'] as Map).forEach((key, value) {
        final p = ProgressInfo.tryParse(value);
        if (p != null) out[key.toString()] = p;
      });
    }
    return out;
  }

  Future<ProgressInfo?> saveProgress(
    String comicId, {
    required int page,
    int totalPages = 0,
    int seconds = 0,
  }) async {
    final resp = await _request(
      '/api/comic/$comicId/progress',
      method: 'POST',
      body: {'page': page, 'totalPages': totalPages, 'seconds': seconds},
    );
    return ProgressInfo.tryParse(resp.data);
  }

  // ---------------------------------------------------------------- URL

  /// 封面 URL：带 `v=coverV`，封面换了版本号变，缓存自然失效。
  String coverUrl(ComicItem item) => '$baseUrl/api/comic/${item.id}/cover?v=${item.coverV}';

  String coverUrlOf(String id, int coverV) => '$baseUrl/api/comic/$id/cover?v=$coverV';

  String fileUrl(String comicId) => '$baseUrl/api/comic/$comicId/file';

  String pageUrl(String comicId, int pageNum) => '$baseUrl/api/comic/$comicId/page/$pageNum';

  String filePath(String comicId) => '/api/comic/$comicId/file';

  String pagePath(String comicId, int pageNum) => '/api/comic/$comicId/page/$pageNum';

  // ---------------------------------------------------------------- 内部

  Future<Response<dynamic>> _request(
    String path, {
    String method = 'GET',
    Map<String, dynamic>? query,
    Object? body,
    bool plain = false,
  }) async {
    try {
      final resp = await dio.request<dynamic>(
        path,
        data: body,
        queryParameters: query,
        options: Options(
          method: method,
          responseType: plain ? ResponseType.plain : ResponseType.json,
          contentType: body == null ? null : Headers.jsonContentType,
        ),
      );
      _checkStatus(resp);
      return resp;
    } on DioException catch (e) {
      throw ApiFailure.fromDio(e);
    }
  }

  void _checkStatus(Response<dynamic> resp) {
    final code = resp.statusCode ?? 0;
    if (code >= 200 && code < 300) return;
    if (code == 401) {
      final sent = resp.requestOptions.headers['Authorization']?.toString();
      final current = tokens.current;
      if (current == null || current.isEmpty || sent == 'Bearer $current') {
        onUnauthorized?.call();
      }
      throw ApiFailure('登录已过期，请重新登录', status: 401);
    }
    final msg = ApiFailure.fromDio(
      DioException(requestOptions: resp.requestOptions, response: resp, type: DioExceptionType.badResponse),
    ).message;
    throw ApiFailure(msg, status: code);
  }

  /// 取服务端 JSON 里的 `error` 文案。
  static String? _serverError(Response<dynamic> resp) {
    final data = resp.data;
    if (data is Map) {
      final err = data['error'];
      if (err != null && err.toString().trim().isNotEmpty) return err.toString();
    }
    return null;
  }

  static String? _tokenFromSetCookie(Headers headers) {
    final raw = headers['set-cookie'];
    if (raw == null) return null;
    final values = raw.map((e) => e.toString()).toList();
    for (final cookie in values) {
      for (final part in cookie.split(',')) {
        final trimmed = part.trim();
        if (!trimmed.startsWith('fn_comic_token=')) continue;
        final value = trimmed.substring('fn_comic_token='.length).split(';').first;
        return Uri.decodeComponent(value);
      }
    }
    return null;
  }
}
