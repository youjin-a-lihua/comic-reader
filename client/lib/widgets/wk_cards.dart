/// 卡片：双列海报卡（网页 spatial 网格）与列表行（网页 pragmatic 列表）。
library;

import 'package:flutter/material.dart';

import '../data/models.dart';
import '../design/wk_scope.dart';
import 'comic_cover.dart';
import 'wk_chrome.dart';

/// 双列海报卡：封面 30:41 + 标题 2 行 + 「作者 · 共 N 卷」。
class WkPosterCard extends StatelessWidget {
  const WkPosterCard({super.key, required this.series, required this.onTap});

  final SeriesGroup series;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final first = series.first;
    final authors = first.authors.isNotEmpty ? first.authors.first : '';
    final volText = series.items.length > 1 ? '共 ${series.items.length} 卷' : '';

    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: DecoratedBox(
              decoration: BoxDecoration(boxShadow: c.shadowCover),
              child: AspectRatio(
                aspectRatio: 30 / 41,
                child: ComicCover(item: first, borderRadius: 4, enforceAspect: false, memCacheWidth: 480),
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            series.title,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: context.text.cardTitle,
          ),
          const SizedBox(height: 3),
          Text(
            [authors, volText].where((e) => e.isNotEmpty).join(' · '),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: context.text.meta,
          ),
        ],
      ),
    );
  }
}

/// 列表行：白卡 12 圆角 + 64×88 缩略图 + 标题 + 作者胶囊 + 标签胶囊。
class WkListRow extends StatelessWidget {
  const WkListRow({super.key, required this.series, required this.onTap});

  final SeriesGroup series;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final first = series.first;
    final tags = series.tags.take(3).toList();

    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: c.surface,
          borderRadius: BorderRadius.circular(12),
          boxShadow: c.shadowCard,
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 64,
              child: ClipRRect(
                borderRadius: const BorderRadius.horizontal(
                  left: Radius.circular(5),
                  right: Radius.circular(7),
                ),
                child: AspectRatio(
                  aspectRatio: 64 / 88,
                  child: ComicCover(item: first, borderRadius: 0, enforceAspect: false, memCacheWidth: 200),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(series.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: context.text.rowTitle),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      Flexible(
                        child: WkPill(
                          icon: Icons.edit_outlined,
                          text: [
                            first.authors.isNotEmpty ? first.authors.first : '未知作者',
                            first.ext.toUpperCase(),
                            if (series.items.length > 1) '共 ${series.items.length} 卷',
                          ].join(' · '),
                        ),
                      ),
                    ],
                  ),
                  if (tags.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 4,
                      runSpacing: 4,
                      children: [for (final t in tags) WkPill(text: t, tint: true)],
                    ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(top: 32, left: 4),
              child: Icon(Icons.chevron_right, size: 20, color: c.code),
            ),
          ],
        ),
      ),
    );
  }
}
