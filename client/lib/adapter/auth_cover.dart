/// 带鉴权的封面图：`/api/comic/:id/cover?v=<coverV>` 需要 Bearer 头，
/// Flutter 的 Image widget 带不了 header，所以自己实现 ImageProvider。
library;

import 'dart:async';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';

import '../data/comic_api.dart';
import '../data/models.dart';
import '../wenku/legacy_cover.dart';

ComicApi? _api;
bool _loaderInstalled = false;

/// 绑定当前 api（切服务器/换账号后重新绑）。
void bindCoverApi(ComicApi api) {
  _api = api;
}

/// 参考实现的封面取图回调只给书号，这里记着书号 → URL 的映射。
final Map<int, String> _urlByAid = {};

void registerCoverUrl(int aid, String url) {
  final previous = _urlByAid[aid];
  if (previous != null && previous != url) {
    _memo.remove(previous);
    LegacyCover.evict(aid);
  }
  _urlByAid[aid] = url;
}

void resetCoverUrls() {
  _urlByAid.clear();
  _memo.clear();
  LegacyCover.reset();
}

/// 清空封面内存缓存与失败记录（保留 URL 映射，供个人页手动清理使用）。
void clearCoverMemoryCache() {
  _memo.clear();
  LegacyCover.reset();
  PaintingBinding.instance.imageCache.clear();
}

final Map<String, Uint8List> _memo = {};

/// 直接把字节塞给 Wenku8 的 LegacyCover（那边用 MemoryImage 渲染）。
Future<void> installLegacyCoverLoader() async {
  if (_loaderInstalled && LegacyCover.remoteLoader != null) return;
  _loaderInstalled = true;
  LegacyCover.remoteLoader = (aid) async {
    final url = _urlByAid[aid];
    if (url == null) return null;
    final api = _api;
    if (api == null) return null;
    try {
      final resp = await api.dio.get<List<int>>(
        url,
        options: Options(responseType: ResponseType.bytes, validateStatus: (s) => s == 200),
      );
      final bytes = resp.data;
      if (bytes == null || bytes.isEmpty) return null;
      final data = Uint8List.fromList(bytes);
      if (_memo.length > 200) _memo.clear();
      _memo[url] = data;
      return data;
    } catch (_) {
      return null;
    }
  };
}

Future<Uint8List> coverBytes(ComicItem item) async {
  final api = _api;
  if (api == null) throw StateError('cover api 未绑定');
  final url = api.coverUrl(item);
  final cached = _memo[url];
  if (cached != null) return cached;
  final resp = await api.dio.get<List<int>>(
    url,
    options: Options(responseType: ResponseType.bytes, validateStatus: (s) => s == 200),
  );
  final bytes = resp.data;
  if (bytes == null || bytes.isEmpty) throw StateError('封面为空');
  final data = Uint8List.fromList(bytes);
  if (_memo.length > 200) _memo.clear();
  _memo[url] = data;
  return data;
}

class AuthCoverImage extends ImageProvider<AuthCoverImage> {
  AuthCoverImage(this.item);

  final ComicItem item;

  @override
  Future<AuthCoverImage> obtainKey(ImageConfiguration configuration) => SynchronousFuture(this);

  @override
  ImageStreamCompleter loadImage(AuthCoverImage key, ImageDecoderCallback decode) {
    return MultiFrameImageStreamCompleter(codec: _codec(key, decode), scale: 1);
  }

  Future<ui.Codec> _codec(AuthCoverImage key, ImageDecoderCallback decode) async {
    final bytes = await coverBytes(item);
    return decode(await ui.ImmutableBuffer.fromUint8List(bytes));
  }

  @override
  bool operator ==(Object other) =>
      other is AuthCoverImage && other.item.id == item.id && other.item.coverV == item.coverV;

  @override
  int get hashCode => Object.hash(item.id, item.coverV);

  @override
  String toString() => 'AuthCoverImage(${item.id})';
}
