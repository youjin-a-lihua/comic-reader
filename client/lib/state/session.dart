/// 会话状态：token 的加载 / 登录 / 退出 / 401 兜底。
library;

import 'dart:async';

import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../adapter/auth_cover.dart';
import '../core/config.dart';
import '../data/api_failure.dart';
import '../data/app_updater.dart';
import '../data/comic_api.dart';
import '../data/pdf_cache.dart';
import '../data/token_store.dart';

/// 在 main() 里用真实实例 override（同步读取，避免首帧等待）。
final sharedPrefsProvider = Provider<SharedPreferences>(
  (ref) => throw UnimplementedError('sharedPrefsProvider 必须在 main() 里 override'),
);

final tokenStoreProvider = Provider<TokenStore>((ref) => TokenStore());

/// 服务器地址，存 SharedPreferences（不敏感）。
class ServerUrlNotifier extends StateNotifier<String> {
  ServerUrlNotifier(this._prefs) : super(_prefs.getString(_key) ?? kDefaultServerUrl);

  static const String _key = 'server.url';
  final SharedPreferences _prefs;

  Future<void> update(String raw) async {
    var value = raw.trim();
    if (value.isEmpty) return;
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
      value = 'http://$value';
    }
    while (value.endsWith('/')) {
      value = value.substring(0, value.length - 1);
    }
    state = value;
    await _prefs.setString(_key, value);
  }
}

final serverUrlProvider = StateNotifierProvider<ServerUrlNotifier, String>(
  (ref) => ServerUrlNotifier(ref.watch(sharedPrefsProvider)),
);

final comicApiProvider = Provider<ComicApi>((ref) {
  final api = ComicApi(
    baseUrl: ref.watch(serverUrlProvider),
    tokens: ref.watch(tokenStoreProvider),
  );
  // 拦截器里的 401：清 token + 回登录页（由路由 redirect 完成）。
  api.onUnauthorized = () => ref.read(sessionProvider.notifier).handleUnauthorized();
  return api;
});

enum SessionStatus { booting, signedOut, signedIn }

class SessionState {
  const SessionState({required this.status, this.username, this.role});

  final SessionStatus status;
  final String? username;
  final String? role;

  bool get isSignedIn => status == SessionStatus.signedIn;
  bool get isBooting => status == SessionStatus.booting;
  bool get isAdmin => role == 'admin';

  @override
  String toString() => 'SessionState($status, $username)';
}

class SessionNotifier extends StateNotifier<SessionState> {
  SessionNotifier(this._ref) : super(const SessionState(status: SessionStatus.booting)) {
    _bootstrap();
  }

  final Ref _ref;

  Future<void> _bootstrap() async {
    final store = _ref.read(tokenStoreProvider);
    await store.preload();
    if (store.current == null) {
      state = const SessionState(status: SessionStatus.signedOut);
      return;
    }
    try {
      final me = await _ref.read(comicApiProvider).me();
      state = SessionState(
        status: SessionStatus.signedIn,
        username: me?.username ?? store.username,
        role: me?.role ?? store.role,
      );
    } on ApiFailure catch (e) {
      if (e.isUnauthorized) {
        await store.clear();
        state = const SessionState(status: SessionStatus.signedOut);
      } else {
        // 断网时不要把用户踢出登录态：先按已登录进列表页，页内会显示网络错误。
        state = SessionState(
          status: SessionStatus.signedIn,
          username: store.username,
          role: store.role,
        );
      }
    }
  }

  /// 失败时抛 ApiFailure，由登录页显示中文提示。
  Future<void> login(String username, String password) async {
    final result = await _ref.read(comicApiProvider).login(username, password);
    state = SessionState(
      status: SessionStatus.signedIn,
      username: result.username,
      role: result.role,
    );
  }

  Future<void> _clearLocalUserData() async {
    resetCoverUrls();
    await PdfCache.clearAll();
    await AppUpdater.clearUpdateTemp();
    try {
      await DefaultCacheManager().emptyCache();
    } catch (_) {}
  }

  Future<void> logout() async {
    await _ref.read(comicApiProvider).logout();
    await _clearLocalUserData();
    state = const SessionState(status: SessionStatus.signedOut);
  }

  void handleUnauthorized() {
    if (state.status == SessionStatus.signedOut) return;
    state = const SessionState(status: SessionStatus.signedOut);
    // 异步清存储与本地缓存，不等它阻塞路由切换。
    unawaited(_ref.read(tokenStoreProvider).clear());
    unawaited(_clearLocalUserData());
  }
}

final sessionProvider = StateNotifierProvider<SessionNotifier, SessionState>(
  (ref) => SessionNotifier(ref),
);
