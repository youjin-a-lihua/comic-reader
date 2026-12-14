/// 系列选集面板：一个系列折叠成一张卡，点开在抽屉里选卷。
library;

import 'package:flutter/material.dart';

import '../data/models.dart';
import '../widgets/comic_cover.dart';

/// 返回用户选中的那一本；用户直接关掉抽屉则返回 null。
Future<ComicItem?> showVolumeSheet(BuildContext context, SeriesGroup series) {
  return showModalBottomSheet<ComicItem>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: Theme.of(context).colorScheme.surface,
    builder: (context) => DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.55,
      minChildSize: 0.3,
      maxChildSize: 0.92,
      builder: (context, controller) => _VolumeSheet(series: series, scrollController: controller),
    ),
  );
}

class _VolumeSheet extends StatelessWidget {
  const _VolumeSheet({required this.series, required this.scrollController});

  final SeriesGroup series;
  final ScrollController scrollController;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final tags = series.tags;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                series.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700, height: 1.3),
              ),
              const SizedBox(height: 6),
              Text(
                '${series.items.length} 卷${tags.isEmpty ? '' : ' · ${tags.take(4).join(' / ')}'}',
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
              ),
            ],
          ),
        ),
        Divider(height: 1, color: scheme.outlineVariant.withValues(alpha: 0.4)),
        Expanded(
          child: ListView.separated(
            controller: scrollController,
            padding: const EdgeInsets.symmetric(vertical: 6),
            itemCount: series.items.length,
            separatorBuilder: (context, index) => Divider(
              height: 1,
              indent: 74,
              color: scheme.outlineVariant.withValues(alpha: 0.25),
            ),
            itemBuilder: (context, index) {
              final item = series.items[index];
              final progress = item.progress;
              final subtitle = <String>[
                item.ext.toUpperCase(),
                if (item.pageCount > 0) '${item.pageCount} 页' else '页数未知',
                if (progress != null)
                  '读到 ${progress.page}${progress.totalPages > 0 ? '/${progress.totalPages}' : ''}',
              ].join(' · ');

              return ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                leading: SizedBox(
                  width: 44,
                  child: ComicCover(item: item, borderRadius: 6, memCacheWidth: 140),
                ),
                title: Text(
                  item.displayTitle,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13.5, height: 1.25),
                ),
                subtitle: Text(subtitle, style: const TextStyle(fontSize: 11.5)),
                trailing: Icon(Icons.chevron_right, size: 20, color: scheme.onSurfaceVariant),
                onTap: () => Navigator.of(context).pop(item),
              );
            },
          ),
        ),
      ],
    );
  }
}
