/// 「排行」页签：接入 `/api/ranking`（本周热榜 / 总榜），点击条目通过 `ArchivePaperRoute`
/// 直入 `BookDetailPage` 并触发 `PaperCoverFlight`。
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../adapter/wenku_adapter.dart';
import '../data/models.dart';
import '../design/wk_scope.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../wenku/app_ui.dart' show CoverHeroTag, NovelCover;
import '../wenku/archive_design.dart';
import '../wenku/catalog.dart' as wk;
import '../widgets/archive_routes.dart';

class RankingTabView extends ConsumerStatefulWidget {
  const RankingTabView({super.key});

  @override
  ConsumerState<RankingTabView> createState() => _RankingTabViewState();
}

class _RankingTabViewState extends ConsumerState<RankingTabView> {
  int _mode = 0; // 0: 本周热榜, 1: 总榜
  final Map<String, Object> _heroScopes = {};

  Object _heroScope(String key) => _heroScopes.putIfAbsent(key, Object.new);

  SeriesGroup _resolveSeries(RankingEntry entry, List<SeriesGroup> librarySeries) {
    for (final s in librarySeries) {
      if (s.items.any((i) => i.id == entry.id)) return s;
    }
    return SeriesGroup(
      name: entry.name,
      count: 1,
      items: [
        ComicItem(
          id: entry.id,
          name: entry.name,
          label: entry.name,
          volumeNo: '',
          ext: entry.type == 'novel' ? 'epub' : 'cbz',
          series: entry.name,
          type: entry.type,
          tags: const [],
          authors: const [],
          size: 0,
          pageCount: 0,
          mtime: entry.lastView,
          hasCover: entry.hasCover,
          coverV: entry.coverV,
          bookmarked: false,
        ),
      ],
    );
  }

  Future<void> _openEntry(
    RankingEntry entry,
    SeriesGroup series,
    wk.Novel novel,
    Object heroTag,
  ) async {
    await pushBookDetail(
      context,
      series: series,
      novel: novel,
      heroTag: heroTag,
    );
    if (!mounted) return;
    await ref.read(libraryControllerProvider.notifier).refreshProgress();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final t = context.text;
    final api = ref.watch(comicApiProvider);
    installWenkuCoverLoader(api);

    final rankingAsync = ref.watch(rankingProvider);
    final librarySeries = ref.watch(libraryControllerProvider).data?.series ?? const <SeriesGroup>[];

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 10, 20, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const ArchiveSection(title: '阅览排行', code: 'WK-RANK'),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(
                  color: c.surface2,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: c.line),
                ),
                child: Row(
                  children: [
                    for (final (idx, label) in [(0, '本周热榜'), (1, '总榜')])
                      Expanded(
                        child: GestureDetector(
                          onTap: () => setState(() => _mode = idx),
                          behavior: HitTestBehavior.opaque,
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 180),
                            curve: Curves.easeOutCubic,
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            decoration: BoxDecoration(
                              color: _mode == idx ? c.surface : Colors.transparent,
                              borderRadius: BorderRadius.circular(8),
                              boxShadow: _mode == idx ? c.shadowCover : null,
                            ),
                            alignment: Alignment.center,
                            child: Text(
                              label,
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: _mode == idx ? FontWeight.w700 : FontWeight.w500,
                                color: _mode == idx ? c.ink : c.muted,
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: rankingAsync.when(
            loading: () => Center(child: CircularProgressIndicator(color: c.accent)),
            error: (err, _) => Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.bar_chart_rounded, size: 38, color: c.code),
                    const SizedBox(height: 10),
                    Text(err.toString(), textAlign: TextAlign.center, style: t.meta),
                    const SizedBox(height: 14),
                    FilledButton.tonal(
                      onPressed: () => ref.invalidate(rankingProvider),
                      child: const Text('重新加载'),
                    ),
                  ],
                ),
              ),
            ),
            data: (ranking) {
              final list = _mode == 0 ? ranking.weekly : ranking.allTime;
              if (list.isEmpty) {
                return Center(
                  child: Text('暂无排行记录，多看几本书就会上榜', style: t.meta),
                );
              }
              return RefreshIndicator(
                color: c.accent,
                onRefresh: () async => ref.refresh(rankingProvider.future),
                child: ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 108),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                  itemBuilder: (context, index) {
                    final entry = list[index];
                    final series = _resolveSeries(entry, librarySeries);
                    final novel = novelFromSeries(series, api: api, accent: c.accent);
                    final heroTag = CoverHeroTag(
                      _heroScope('rank-$_mode-$index-${entry.id}'),
                      novel.id,
                    );
                    final topThree = index < 3;
                    return Material(
                      color: c.surface,
                      borderRadius: BorderRadius.circular(12),
                      child: InkWell(
                        onTap: () => _openEntry(entry, series, novel, heroTag),
                        borderRadius: BorderRadius.circular(12),
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: c.line),
                            boxShadow: c.shadowCard,
                          ),
                          child: Row(
                            children: [
                              SizedBox(
                                width: 32,
                                child: Text(
                                  (index + 1).toString().padLeft(2, '0'),
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    fontFamily: 'monospace',
                                    fontSize: topThree ? 16 : 14,
                                    fontWeight: FontWeight.w700,
                                    color: topThree ? c.accent : c.code,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              NovelCover(
                                novel,
                                width: 54,
                                height: 74,
                                heroTag: heroTag,
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      series.title,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: t.rowTitle,
                                    ),
                                    const SizedBox(height: 6),
                                    Wrap(
                                      spacing: 8,
                                      runSpacing: 4,
                                      crossAxisAlignment: WrapCrossAlignment.center,
                                      children: [
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 6,
                                            vertical: 2,
                                          ),
                                          decoration: BoxDecoration(
                                            color: c.accentSoft,
                                            borderRadius: BorderRadius.circular(999),
                                          ),
                                          child: Text(
                                            entry.type == 'novel' ? '小说' : '漫画',
                                            style: t.tagText,
                                          ),
                                        ),
                                        Text('${entry.views} 浏览', style: t.small),
                                        Text('${entry.likes} 喜欢', style: t.small),
                                        if (entry.score > 0)
                                          Text(
                                            '热度 ${entry.score == entry.score.roundToDouble() ? entry.score.toInt().toString() : entry.score.toStringAsFixed(1)}',
                                            style: TextStyle(
                                              fontSize: 11.5,
                                              fontWeight: FontWeight.w600,
                                              color: c.accent,
                                            ),
                                          ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 4),
                              Icon(Icons.chevron_right_rounded, size: 20, color: c.code),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}
