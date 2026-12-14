/// 封面组件：磁盘缓存 + `coverV` 版本号失效。
library;

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/config.dart';
import '../data/models.dart';
import '../state/session.dart';

class ComicCover extends ConsumerWidget {
  const ComicCover({
    super.key,
    required this.item,
    this.borderRadius = 10,
    this.fit = BoxFit.cover,
    this.memCacheWidth = 360,
    this.enforceAspect = true,
  });

  final ComicItem item;
  final double borderRadius;
  final BoxFit fit;
  final int memCacheWidth;

  /// true：自己撑出 30:41 的比例；false：铺满父容器给的空间（网格卡片用）。
  final bool enforceAspect;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final api = ref.watch(comicApiProvider);
    final scheme = Theme.of(context).colorScheme;
    final placeholder = ColoredBox(
      color: scheme.surfaceContainerHighest,
      child: Center(
        child: Icon(Icons.menu_book_outlined, color: scheme.onSurfaceVariant.withValues(alpha: 0.5)),
      ),
    );

    // hasCover 为 false 也照样试一次：服务端对压缩包会按需生成封面，
    // 失败时再退回文字占位。这样假阴性不会变成一屏灰块。
    final url = api.coverUrl(item);
    final Widget child = CachedNetworkImage(
      imageUrl: url,
      // 封面需要鉴权，Image widget 没有拦截器，必须手动带 header。
      httpHeaders: api.authHeaders(),
      cacheKey: url,
      fit: fit,
      memCacheWidth: memCacheWidth,
      fadeInDuration: const Duration(milliseconds: 140),
      placeholder: (context, u) => placeholder,
      errorWidget: (context, u, e) => _CoverFallback(title: item.displayTitle, scheme: scheme),
    );

    return ClipRRect(
      borderRadius: BorderRadius.circular(borderRadius),
      child: enforceAspect ? AspectRatio(aspectRatio: kCoverAspect, child: child) : child,
    );
  }
}

class _CoverFallback extends StatelessWidget {
  const _CoverFallback({required this.title, required this.scheme});

  final String title;
  final ColorScheme scheme;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: scheme.surfaceContainerHighest,
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: Center(
          child: Text(
            title,
            maxLines: 4,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 11, height: 1.3, color: scheme.onSurfaceVariant),
          ),
        ),
      ),
    );
  }
}
