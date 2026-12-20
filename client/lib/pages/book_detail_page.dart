/// 正版 Wenku8 书籍详情页：
/// - 封面三段式物理飞入（ArchiveRegistration + NovelCover(isDetailCover: true)）
/// - 编辑式裁切入场（ArchivePart / ArchiveReveal 随 ArchivePaperRoute 时钟展开）
/// - 浏览上报 / 点赞 / 收藏 / 卷目列表直达阅读器，返回自动刷新进度。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../adapter/wenku_adapter.dart';
import '../data/api_failure.dart';
import '../data/models.dart';
import '../design/wk_scope.dart';
import '../design/wk_tokens.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../wenku/app_ui.dart' show NovelCover;
import '../wenku/archive_design.dart';
import '../wenku/archive_motion.dart';
import '../wenku/catalog.dart' as wk;
import 'open_reader.dart';

class BookDetailPage extends ConsumerStatefulWidget {
  const BookDetailPage({
    super.key,
    required this.series,
    required this.novel,
    required this.heroTag,
  });

  final SeriesGroup series;
  final wk.Novel novel;
  final Object heroTag;

  @override
  ConsumerState<BookDetailPage> createState() => _BookDetailPageState();
}

class _BookDetailPageState extends ConsumerState<BookDetailPage> {
  bool _liked = false;
  int _totalLikes = 0;
  bool _likeBusy = false;
  bool _bookmarkBusy = false;
  bool? _bookmarkOverride;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_initMeta());
    });
  }

  Future<void> _initMeta() async {
    final api = ref.read(comicApiProvider);
    final primaryId = widget.series.first.id;
    if (primaryId.isEmpty) return;
    unawaited(api.recordView(primaryId));
    try {
      final status = await api.fetchLikeStatus(primaryId);
      if (!mounted) return;
      setState(() {
        _liked = status.liked;
        _totalLikes = status.totalLikes;
      });
    } catch (_) {
      // 离线或无喜欢接口时静默降级。
    }
  }

  SeriesGroup _resolveLiveSeries(LibraryState libraryState) {
    final all = libraryState.data?.series;
    if (all == null) return widget.series;
    final targetId = widget.series.first.id;
    for (final s in all) {
      if (s.items.any((i) => i.id == targetId)) return s;
    }
    return widget.series;
  }

  Future<void> _toggleBookmark(SeriesGroup series) async {
    if (_bookmarkBusy) return;
    setState(() => _bookmarkBusy = true);
    final primaryId = series.first.id;
    try {
      final next = await ref.read(comicApiProvider).toggleBookmark(primaryId);
      if (!mounted) return;
      setState(() => _bookmarkOverride = next);
      ref.read(libraryControllerProvider.notifier).setBookmarkLocal(primaryId, next);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(ApiFailure.fromAny(e).message)));
    } finally {
      if (mounted) setState(() => _bookmarkBusy = false);
    }
  }

  Future<void> _toggleLike(SeriesGroup series) async {
    if (_likeBusy) return;
    setState(() => _likeBusy = true);
    final primaryId = series.first.id;
    try {
      final res = await ref.read(comicApiProvider).toggleLike(primaryId);
      if (!mounted) return;
      setState(() {
        _liked = res.liked;
        _totalLikes = res.totalLikes;
      });
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(ApiFailure.fromAny(e).message)));
    } finally {
      if (mounted) setState(() => _likeBusy = false);
    }
  }

  Future<void> _openItem(ComicItem item) async {
    await openReader(context, item);
    if (!mounted) return;
    await ref.read(libraryControllerProvider.notifier).refreshProgress();
  }

  ComicItem? _preferredReadableItem(SeriesGroup series) {
    ComicItem? best;
    for (final item in series.items) {
      if (item.isEpub) continue;
      final p = item.progress;
      if (p == null) continue;
      if (best == null || (p.updatedAt ?? '').compareTo(best.progress?.updatedAt ?? '') > 0) {
        best = item;
      }
    }
    if (best != null) return best;
    for (final item in series.items) {
      if (!item.isEpub) return item;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final t = context.text;
    final api = ref.watch(comicApiProvider);
    installWenkuCoverLoader(api);

    final libraryState = ref.watch(libraryControllerProvider);
    final series = _resolveLiveSeries(libraryState);
    final isBookmarked = _bookmarkOverride ?? series.items.any((i) => i.bookmarked);
    final first = series.first;
    final readableItem = _preferredReadableItem(series);
    final resumeProgress = readableItem?.progress;
    final latestProgress = series.progress;
    final formats = series.items.map((e) => e.ext.toUpperCase()).toSet().join(' / ');
    final progressLabel = latestProgress == null
        ? '尚未开始阅读'
        : '第 ${latestProgress.page}${latestProgress.totalPages > 0 ? '/${latestProgress.totalPages}' : ''} 页';

    final epubOnly = readableItem == null;
    final ctaLabel = epubOnly
        ? '请使用网页端阅读 EPUB'
        : (resumeProgress == null
            ? '开始阅读'
            : '继续阅读 · 第 ${resumeProgress.page}${resumeProgress.totalPages > 0 ? '/${resumeProgress.totalPages}' : ''} 页');

    return Scaffold(
      backgroundColor: c.bg,
      body: Stack(
        children: [
          ArchiveBackdrop(filmColor: c.dark ? ArchiveDesign.darkMilk : ArchiveDesign.milk),
          SafeArea(
            child: CustomScrollView(
              slivers: [
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(12, 6, 12, 8),
                    child: ArchivePart(
                      start: 0.04,
                      end: 0.44,
                      axis: ArchiveRevealAxis.vertical,
                      travel: const Offset(0, 6),
                      child: Row(
                        children: [
                          IconButton(
                            onPressed: () => Navigator.of(context).maybePop(),
                            icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 19),
                            color: c.ink,
                            tooltip: '返回',
                          ),
                          const SizedBox(width: 4),
                          ArchiveCode(ArchiveDesign.fileCode(widget.novel.id)),
                          const Spacer(),
                          IconButton(
                            onPressed: _bookmarkBusy ? null : () => _toggleBookmark(series),
                            icon: Icon(
                              isBookmarked ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
                              size: 21,
                            ),
                            color: isBookmarked ? c.accent : c.muted,
                            tooltip: isBookmarked ? '取消收藏' : '收藏',
                          ),
                          IconButton(
                            onPressed: _likeBusy ? null : () => _toggleLike(series),
                            icon: Icon(
                              _liked ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                              size: 21,
                            ),
                            color: _liked ? c.danger : c.muted,
                            tooltip: _liked ? '取消喜欢' : '喜欢',
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 18),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        ArchiveRegistration(
                          child: NovelCover(
                            widget.novel,
                            width: 124,
                            height: 170,
                            heroTag: widget.heroTag,
                            isDetailCover: true,
                          ),
                        ),
                        const SizedBox(width: 18),
                        Expanded(
                          child: ArchivePart(
                            start: 0.08,
                            end: 0.50,
                            axis: ArchiveRevealAxis.vertical,
                            travel: const Offset(0, 8),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  series.title,
                                  maxLines: 3,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontFamily: kWkSerif,
                                    fontFamilyFallback: kWkSerifFallback,
                                    fontSize: 20,
                                    height: 1.25,
                                    fontWeight: FontWeight.w700,
                                    color: c.ink,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  first.authors.isNotEmpty ? first.authors.join(' / ') : '佚名',
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: t.meta,
                                ),
                                const SizedBox(height: 10),
                                if (series.tags.isNotEmpty)
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 6,
                                    children: [
                                      for (final tag in series.tags.take(4))
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 8,
                                            vertical: 3,
                                          ),
                                          decoration: BoxDecoration(
                                            color: c.accentSoft,
                                            borderRadius: BorderRadius.circular(999),
                                          ),
                                          child: Text(tag, style: t.tagText),
                                        ),
                                    ],
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 0, 20, 18),
                    child: ArchivePart(
                      start: 0.16,
                      end: 0.64,
                      axis: ArchiveRevealAxis.vertical,
                      travel: const Offset(0, 8),
                      child: Container(
                        decoration: BoxDecoration(
                          color: c.surface,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: c.line),
                        ),
                        child: Column(
                          children: [
                            _MetaRow(label: '系列', value: '${series.title} · 共 ${series.items.length} 卷'),
                            Divider(height: 1, color: c.hairline),
                            _MetaRow(label: '格式', value: formats.isEmpty ? '未知' : formats),
                            Divider(height: 1, color: c.hairline),
                            _MetaRow(label: '进度', value: progressLabel),
                            Divider(height: 1, color: c.hairline),
                            _MetaRow(
                              label: '标签',
                              value: series.tags.isEmpty ? '未分类' : series.tags.join(' · '),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 0, 20, 22),
                    child: ArchivePart(
                      start: 0.22,
                      end: 0.72,
                      axis: ArchiveRevealAxis.vertical,
                      travel: const Offset(0, 10),
                      child: LayoutBuilder(
                        builder: (context, constraints) {
                          final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
                          final compact = constraints.maxWidth < 340 || textScale > 1.2;
                          final primaryBtn = SizedBox(
                            height: 48,
                            child: FilledButton.icon(
                              onPressed: epubOnly ? null : () => _openItem(readableItem),
                              style: FilledButton.styleFrom(
                                backgroundColor: epubOnly ? c.surface2 : c.accent,
                                foregroundColor: epubOnly ? c.muted : c.onAccent,
                                disabledBackgroundColor: c.surface2,
                                disabledForegroundColor: c.muted,
                                shape: const StadiumBorder(),
                                elevation: 0,
                              ),
                              icon: Icon(
                                epubOnly ? Icons.language_rounded : Icons.menu_book_rounded,
                                size: 18,
                              ),
                              label: Text(
                                ctaLabel,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: epubOnly ? c.muted : c.onAccent,
                                ),
                              ),
                            ),
                          );
                          final bookmarkPill = _ActionPill(
                            icon: isBookmarked ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
                            label: isBookmarked ? '已收藏' : '收藏',
                            active: isBookmarked,
                            activeColor: c.accent,
                            onTap: _bookmarkBusy ? null : () => _toggleBookmark(series),
                          );
                          final likePill = _ActionPill(
                            icon: _liked ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                            label: _totalLikes > 0 ? '$_totalLikes' : '喜欢',
                            active: _liked,
                            activeColor: c.danger,
                            onTap: _likeBusy ? null : () => _toggleLike(series),
                          );
                          if (compact) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                primaryBtn,
                                const SizedBox(height: 10),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 8,
                                  children: [bookmarkPill, likePill],
                                ),
                              ],
                            );
                          }
                          return Row(
                            children: [
                              Expanded(child: primaryBtn),
                              const SizedBox(width: 10),
                              bookmarkPill,
                              const SizedBox(width: 8),
                              likePill,
                            ],
                          );
                        },
                      ),
                    ),
                  ),
                ),
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
                    child: ArchivePart(
                      start: 0.24,
                      end: 0.68,
                      axis: ArchiveRevealAxis.vertical,
                      travel: const Offset(0, 6),
                      child: ArchiveSection(
                        title: '目次 · 共 ${series.items.length} 卷',
                        code: 'WK-INDEX',
                      ),
                    ),
                  ),
                ),
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(20, 0, 20, 28),
                  sliver: SliverList.separated(
                    itemCount: series.items.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) {
                      final item = series.items[index];
                      final volNovel = novelFromSeries(
                        SeriesGroup(name: item.displayTitle, count: 1, items: [item]),
                        api: api,
                        accent: c.accent,
                      );
                      return ArchivePart(
                        start: 0.28,
                        end: 0.80,
                        axis: ArchiveRevealAxis.vertical,
                        travel: const Offset(0, 10),
                        child: _VolumeCard(
                          index: index,
                          item: item,
                          novel: volNovel,
                          onTap: item.isEpub ? null : () => _openItem(item),
                        ),
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _MetaRow extends StatelessWidget {
  const _MetaRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 48,
            child: Text(label, style: TextStyle(fontSize: 12.5, color: c.code)),
          ),
          Expanded(
            child: Text(
              value,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 13, height: 1.35, color: c.ink),
            ),
          ),
        ],
      ),
    );
  }
}

class _ActionPill extends StatelessWidget {
  const _ActionPill({
    required this.icon,
    required this.label,
    required this.active,
    required this.activeColor,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool active;
  final Color activeColor;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final fg = active ? activeColor : c.ink;
    return Material(
      color: active ? activeColor.withValues(alpha: 0.12) : c.surface,
      shape: StadiumBorder(side: BorderSide(color: active ? activeColor : c.line)),
      child: InkWell(
        onTap: onTap,
        customBorder: const StadiumBorder(),
        child: SizedBox(
          height: 48,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(icon, size: 17, color: fg),
                const SizedBox(width: 5),
                Text(
                  label,
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: fg),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _VolumeCard extends StatelessWidget {
  const _VolumeCard({
    required this.index,
    required this.item,
    required this.novel,
    required this.onTap,
  });

  final int index;
  final ComicItem item;
  final wk.Novel novel;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final progress = item.progress;
    final epubDisabled = item.isEpub || onTap == null;
    final finished = progress != null && progress.totalPages > 0 && progress.ratio >= 0.98;
    final subtitle = <String>[
      item.ext.toUpperCase(),
      if (item.isEpub) '请使用网页端阅读' else if (item.pageCount > 0) '${item.pageCount} 页' else if (!item.isPdf) '页数待读取',
      if (progress != null)
        '读到 ${progress.page}${progress.totalPages > 0 ? '/${progress.totalPages}' : ''}',
    ].join(' · ');

    return Opacity(
      opacity: epubDisabled ? 0.66 : 1.0,
      child: Material(
        color: c.surface,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(10),
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: c.line),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 24,
                child: Text(
                  (index + 1).toString().padLeft(2, '0'),
                  style: TextStyle(
                    fontFamily: 'monospace',
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: c.code,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              NovelCover(
                novel,
                width: 42,
                height: 58,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            item.displayTitle,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 14,
                              height: 1.3,
                              fontWeight: FontWeight.w600,
                              color: c.ink,
                            ),
                          ),
                        ),
                        if (item.isEpub) ...[
                          const SizedBox(width: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: c.surface2,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              '仅网页端',
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w600,
                                color: c.muted,
                              ),
                            ),
                          ),
                        ] else if (progress != null) ...[
                          const SizedBox(width: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: (finished ? c.ok : c.accent).withValues(alpha: 0.14),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              finished ? '已读' : '在读',
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w600,
                                color: finished ? c.ok : c.accent,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 5),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: c.muted),
                    ),
                    if (progress != null && progress.totalPages > 0) ...[
                      const SizedBox(height: 6),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(2),
                        child: LinearProgressIndicator(
                          value: progress.ratio,
                          minHeight: 3,
                          backgroundColor: c.surface2,
                          valueColor: AlwaysStoppedAnimation<Color>(finished ? c.ok : c.accent),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 6),
              Icon(
                epubDisabled ? Icons.language_rounded : Icons.chevron_right_rounded,
                size: 18,
                color: c.code,
              ),
            ],
          ),
        ),
      ),
      ),
    );
  }
}
