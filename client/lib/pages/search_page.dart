/// 搜索页：300ms 防抖 + 服务端 /api/search，文库纸面明暗风格 + ArchivePart + NovelCover 飞入详情页。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../adapter/wenku_adapter.dart';
import '../core/config.dart';
import '../data/models.dart';
import '../design/wk_scope.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../wenku/app_ui.dart' show CoverHeroTag, NovelCover;
import '../wenku/archive_design.dart';
import '../wenku/archive_motion.dart';
import '../wenku/catalog.dart' as wk;
import '../widgets/archive_routes.dart';
import '../widgets/error_view.dart';

class SearchPage extends ConsumerStatefulWidget {
  const SearchPage({super.key});

  @override
  ConsumerState<SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends ConsumerState<SearchPage> {
  final _controller = TextEditingController();
  Timer? _debounce;
  String _query = '';
  bool _hasText = false;
  final Map<String, Object> _heroScopes = {};

  Object _heroScope(String key) => _heroScopes.putIfAbsent(key, Object.new);

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _onChanged(String value) {
    if (_hasText != value.isNotEmpty) {
      setState(() => _hasText = value.isNotEmpty);
    }
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      if (!mounted) return;
      setState(() => _query = value.trim());
    });
  }

  SeriesGroup _resolveSeries(ComicItem item, List<SeriesGroup> librarySeries) {
    for (final s in librarySeries) {
      if (s.items.any((i) => i.id == item.id)) return s;
    }
    return SeriesGroup(
      name: item.series.isNotEmpty ? item.series : item.displayTitle,
      count: 1,
      items: [item],
    );
  }

  Future<void> _openResult(
    ComicItem item,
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
    ref.invalidate(searchResultsProvider);
    await ref.read(libraryControllerProvider.notifier).refreshProgress();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final api = ref.watch(comicApiProvider);
    installWenkuCoverLoader(api);

    return Scaffold(
      backgroundColor: c.bg,
      body: Stack(
        children: [
          ArchiveBackdrop(filmColor: c.dark ? ArchiveDesign.darkMilk : ArchiveDesign.milk),
          SafeArea(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 8, 16, 6),
                  child: Row(
                    children: [
                      IconButton(
                        onPressed: () => Navigator.of(context).maybePop(),
                        icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 19),
                        color: c.ink,
                        tooltip: '返回',
                      ),
                      Expanded(
                        child: Container(
                          height: 44,
                          decoration: BoxDecoration(
                            color: c.surface,
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: c.line),
                          ),
                          child: TextField(
                            controller: _controller,
                            autofocus: true,
                            textInputAction: TextInputAction.search,
                            style: TextStyle(fontSize: 14, color: c.ink),
                            decoration: InputDecoration(
                              hintText: '搜书名 / 系列 / 作者 / 标签',
                              hintStyle: TextStyle(fontSize: 13.5, color: c.code),
                              prefixIcon: Icon(Icons.search_rounded, size: 19, color: c.muted),
                              border: InputBorder.none,
                              contentPadding: const EdgeInsets.symmetric(vertical: 11),
                              suffixIcon: !_hasText
                                  ? null
                                  : IconButton(
                                      icon: Icon(Icons.clear_rounded, size: 18, color: c.muted),
                                      tooltip: '清空',
                                      onPressed: () {
                                        _debounce?.cancel();
                                        _controller.clear();
                                        setState(() {
                                          _hasText = false;
                                          _query = '';
                                        });
                                      },
                                    ),
                            ),
                            onChanged: _onChanged,
                            onSubmitted: (value) {
                              _debounce?.cancel();
                              setState(() => _query = value.trim());
                            },
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                SizedBox(
                  height: 44,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                    children: [
                      _typeChip('', '全部'),
                      const SizedBox(width: 8),
                      _typeChip('comic', '漫画'),
                      const SizedBox(width: 8),
                      _typeChip('novel', '小说'),
                      const SizedBox(width: 14),
                      const Center(child: ArchiveCode('WK-SEARCH')),
                    ],
                  ),
                ),
                Expanded(child: _buildResults()),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _typeChip(String value, String label) {
    final c = context.colors;
    final selected = ref.watch(searchTypeProvider) == value;
    return GestureDetector(
      onTap: () => ref.read(searchTypeProvider.notifier).state = value,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
        decoration: BoxDecoration(
          color: selected ? c.accent : c.surface,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: selected ? c.accent : c.line),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? c.onAccent : c.ink,
          ),
        ),
      ),
    );
  }

  Widget _buildResults() {
    final c = context.colors;
    final t = context.text;
    final api = ref.watch(comicApiProvider);
    final librarySeries = ref.watch(libraryControllerProvider).data?.series ?? const <SeriesGroup>[];

    if (_query.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.search_rounded, size: 44, color: c.code),
            const SizedBox(height: 10),
            Text('输入关键词开始检索档案馆', style: t.meta),
          ],
        ),
      );
    }

    final results = ref.watch(searchResultsProvider(_query));
    return results.when(
      loading: () => Center(child: CircularProgressIndicator(color: c.accent)),
      error: (error, _) => ErrorStateView(
        message: error.toString(),
        onRetry: () => ref.invalidate(searchResultsProvider(_query)),
      ),
      data: (items) {
        if (items.isEmpty) {
          return Center(
            child: Text('没有找到「$_query」相关的内容', style: t.meta),
          );
        }
        final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
        return GridView.builder(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 20),
          gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
            maxCrossAxisExtent: 138,
            mainAxisExtent: 138 / kCoverAspect + 66 * textScale,
            crossAxisSpacing: 12,
            mainAxisSpacing: 16,
          ),
          itemCount: items.length,
          itemBuilder: (context, index) {
            final item = items[index];
            final series = _resolveSeries(item, librarySeries);
            final novel = novelFromSeries(series, api: api, accent: c.accent);
            final heroTag = CoverHeroTag(
              _heroScope('search-$index-${item.id}'),
              novel.id,
            );
            return ArchivePart(
              start: 0.08,
              end: 0.78,
              axis: ArchiveRevealAxis.vertical,
              travel: const Offset(0, 8),
              child: _SearchResultCard(
                item: item,
                novel: novel,
                heroTag: heroTag,
                onTap: () => _openResult(item, series, novel, heroTag),
              ),
            );
          },
        );
      },
    );
  }
}

class _SearchResultCard extends StatelessWidget {
  const _SearchResultCard({
    required this.item,
    required this.novel,
    required this.heroTag,
    required this.onTap,
  });

  final ComicItem item;
  final wk.Novel novel;
  final Object heroTag;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final progress = item.progress;

    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final w = constraints.maxWidth;
          final h = w / kCoverAspect;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                width: w,
                height: h,
                child: Stack(
                  children: [
                    NovelCover(
                      novel,
                      width: w,
                      height: h,
                      heroTag: heroTag,
                    ),
                    Positioned(
                      top: 6,
                      left: 6,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                        decoration: BoxDecoration(
                          color: Colors.black.withValues(alpha: 0.62),
                          borderRadius: BorderRadius.circular(5),
                        ),
                        child: Text(
                          item.ext.toUpperCase(),
                          style: const TextStyle(fontSize: 9, color: Colors.white),
                        ),
                      ),
                    ),
                    if (progress != null && progress.totalPages > 0)
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: ClipRRect(
                          borderRadius: const BorderRadius.vertical(
                            bottom: Radius.circular(ArchiveDesign.coverRadius),
                          ),
                          child: LinearProgressIndicator(
                            value: progress.ratio,
                            minHeight: 3,
                            backgroundColor: Colors.black.withValues(alpha: 0.35),
                            valueColor: AlwaysStoppedAnimation<Color>(c.accent),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 6),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.displayTitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12.5, height: 1.25, color: c.ink),
                    ),
                    const Spacer(),
                    Text(
                      item.series.isNotEmpty && item.series != item.displayTitle
                          ? item.series
                          : (item.pageCount > 0 ? '${item.pageCount} 页' : '页数待读取'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11, color: c.muted),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}
