/// token 的持久化（flutter_secure_storage）+ 内存缓存。
library;

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// api 层只依赖这个接口，避免和 state 层互相 import。
abstract class TokenStoreLike {
  String? get current;
  Future<void> save({required String token, required String username, required String role});
  Future<void> clear();
}

class TokenStore implements TokenStoreLike {
  TokenStore([FlutterSecureStorage? storage])
    : _storage =
          storage ??
          const FlutterSecureStorage(
            aOptions: AndroidOptions(),
            iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock),
          );

  static const _kToken = 'comic.token';
  static const _kUser = 'comic.username';
  static const _kRole = 'comic.role';

  final FlutterSecureStorage _storage;

  /// 内存副本：图片/PDF 请求需要同步拿到 header，不能每次 await。
  String? _current;
  String? _username;
  String? _role;

  @override
  String? get current => _current;
  String? get username => _username;
  String? get role => _role;

  /// 启动时读一次，失败（例如 Android 备份恢复后 key 失效）当未登录处理。
  Future<void> preload() async {
    try {
      _current = await _storage.read(key: _kToken);
      _username = await _storage.read(key: _kUser);
      _role = await _storage.read(key: _kRole);
    } catch (_) {
      _current = null;
      _username = null;
      _role = null;
    }
  }

  @override
  Future<void> save({required String token, required String username, required String role}) async {
    _current = token;
    _username = username;
    _role = role;
    await _storage.write(key: _kToken, value: token);
    await _storage.write(key: _kUser, value: username);
    await _storage.write(key: _kRole, value: role);
  }

  @override
  Future<void> clear() async {
    _current = null;
    _username = null;
    _role = null;
    try {
      await _storage.delete(key: _kToken);
      await _storage.delete(key: _kUser);
      await _storage.delete(key: _kRole);
    } catch (_) {}
  }
}
