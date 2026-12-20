/// CBZ/CBR 阅读器：逐页取图，横向 PageView + 双指缩放 + 进度上报。
library;

import 'dart:async';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models.dart';
import '../data/api_failure.dart';
import '../state/session.dart';
import 'progress_tracker.dart';

class CbzReaderPage extends ConsumerStatefulWidget {
  const CbzReaderPage({super.key, required this.item});

  final ComicItem item;

  @override
  ConsumerState<CbzReaderPage> createState() => _CbzReaderPageState();
}

class _CbzReaderPageState extends ConsumerState<CbzReaderPage>
    with WidgetsBindingObserver {
  late final PageController _pageController;
  late final ReadingProgressTracker _tracker;

  late int _page;
  late int _total;
  bool _resolvingTotal = false;
  String? _resolveError;
  final Map<int, int> _retryNonce = {};
  bool _popping = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final progress = widget.item.progress;
    _total = widget.item.pageCount > 0
        ? widget.item.pageCount
        : (progress?.totalPages ?? 0);
    final start = (progress?.page ?? 1).clamp(1, _total > 0 ? _total : 1 << 30);
    _page = start;
    _pageController = PageController(initialPage: start - 1);

    final api = ref.read(comicApiProvider);
    _tracker = ReadingProgressTracker(
      api: api,
      comicId: widget.item.id,
      page: start,
      totalPages: _total,
    )..start();

    // 书库接口对压缩包可能不给 pageCount（实测 0），用 /info 补齐。
    if (_total == 0) {
      _resolvingTotal = true;
      WidgetsBinding.instance.addPostFrameCallback((_) => _resolveTotal());
    } else {
      // 首屏前后各预热一张，滑过去不闪白。
      WidgetsBinding.instance.addPostFrameCallback((_) => _prefetchAround(start));
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _tracker.setPaused(state != AppLifecycleState.resumed);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tracker.dispose();
    _pageController.dispose();
    super.dispose();
  }

  Future<void> _resolveTotal() async {
    try {
      final info = await ref.read(comicApiProvider).fetchComicInfo(widget.item.id);
      if (!mounted) return;
      if (info.pageCount <= 0) {
        setState(() {
          _resolvingTotal = false;
          _resolveError = '服务端没有统计这本书的页数，无法翻页';
        });
        return;
      }
      final shown = _page.clamp(1, info.pageCount);
      setState(() {
        _total = info.pageCount;
        _page = shown;
        _resolvingTotal = false;
      });
      _tracker.updateTotalPages(info.pageCount);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (_pageController.hasClients) _pageController.jumpToPage(shown - 1);
        _prefetchAround(shown);
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _resolvingTotal = false;
        _resolveError = ApiFailure.fromAny(e).message;
      });
    }
  }

  void _prefetchAround(int page) {
    for (final target in [page + 1, page + 2, page - 1]) {
      if (target < 1 || (_total > 0 && target > _total)) continue;
      _prefetch(target);
    }
  }

  void _prefetch(int page) => unawaited(_warmCache(page));

  /// 直接写进 flutter_cache_manager 的磁盘缓存，翻到该页时能命中。
  Future<void> _warmCache(int page) async {
    final api = ref.read(comicApiProvider);
    try {
      await DefaultCacheManager().getSingleFile(
        api.pageUrl(widget.item.id, page),
        headers: api.authHeaders(),
      );
    } catch (_) {
      // 预热失败不影响正式加载
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = ref.watch(comicApiProvider);
    final hasPages = _total > 0;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop || _popping) return;
        _popping = true;
        try {
          await _tracker.flushNow();
        } finally {
          if (context.mounted) Navigator.of(context).pop();
        }
      },
      child: Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black.withValues(alpha: 0.6),
        foregroundColor: Colors.white,
        elevation: 0,
        titleSpacing: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.item.displayTitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            Text(
              widget.item.ext.toUpperCase(),
              style: TextStyle(fontSize: 11, color: Colors.white.withValues(alpha: 0.6)),
            ),
          ],
        ),
        actions: [
          Center(
            child: Padding(
              padding: const EdgeInsets.only(right: 14),
              child: Text(
                hasPages ? '$_page / $_total' : '$_page',
                style: const TextStyle(fontSize: 13, color: Colors.white70),
              ),
            ),
          ),
        ],
      ),
      body: SafeArea(
        bottom: false,
        child: !hasPages
            ? Center(
                child: _resolvingTotal
                    ? const CircularProgressIndicator(color: Colors.white54)
                    : Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.cloud_off_rounded, size: 42, color: Colors.white38),
                          const SizedBox(height: 12),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 28),
                            child: Text(
                              _resolveError ?? '暂时拿不到页数',
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white70, height: 1.5),
                            ),
                          ),
                          const SizedBox(height: 16),
                          FilledButton.tonal(
                            onPressed: () {
                              setState(() {
                                _resolvingTotal = true;
                                _resolveError = null;
                              });
                              _resolveTotal();
                            },
                            child: const Text('重试'),
                          ),
                        ],
                      ),
              )
            : PageView.builder(
                controller: _pageController,
                itemCount: _total,
                onPageChanged: (index) {
                  final page = index + 1;
                  setState(() => _page = page);
                  _tracker.updatePage(page, totalPages: _total);
                  _prefetchAround(page);
                },
                itemBuilder: (context, index) {
                  final page = index + 1;
                  return InteractiveViewer(
                    maxScale: 5,
                    minScale: 1,
                    child: Center(
                      child: CachedNetworkImage(
                        key: ValueKey('cbz-${widget.item.id}-$page-${_retryNonce[page] ?? 0}'),
                        imageUrl: api.pageUrl(widget.item.id, page),
                        httpHeaders: api.authHeaders(),
                        cacheKey: api.pageUrl(widget.item.id, page),
                        fit: BoxFit.contain,
                        fadeInDuration: const Duration(milliseconds: 120),
                        placeholder: (context, url) => const Center(
                          child: SizedBox(
                            width: 26,
                            height: 26,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white54),
                          ),
                        ),
                        errorWidget: (context, url, error) {
                          if (error.toString().contains('401')) {
                            WidgetsBinding.instance.addPostFrameCallback((_) {
                              if (mounted) api.onUnauthorized?.call();
                            });
                          }
                          return _PageError(
                            page: page,
                            onRetry: () async {
                              await DefaultCacheManager().removeFile(url);
                              if (!mounted) return;
                              setState(() => _retryNonce[page] = (_retryNonce[page] ?? 0) + 1);
                            },
                          );
                        },
                      ),
                    ),
                  );
                },
              ),
      ),
      bottomNavigationBar: !hasPages
          ? null
          : Container(
              color: Colors.black.withValues(alpha: 0.75),
              child: SafeArea(
                top: false,
                child: SizedBox(
                  // 必须给底栏固定高度：Row 里的 Slider 在“高度松约束”下会一直撑到
                  // 屏幕底部，把整个正文盖住（企划书里没提这个坑）。
                  height: 56,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(8, 0, 8, 0),
                    child: Row(
                      children: [
                        IconButton(
                          onPressed: _page > 1
                              ? () => _pageController.animateToPage(
                                  _page - 2,
                                  duration: const Duration(milliseconds: 220),
                                  curve: Curves.easeOut,
                                )
                              : null,
                          icon: const Icon(Icons.chevron_left),
                          color: Colors.white,
                          tooltip: '上一页',
                        ),
                        Expanded(
                          child: _total <= 1
                              ? const SizedBox.shrink()
                              : Slider(
                                  value: _page.clamp(1, _total).toDouble(),
                                  min: 1,
                                  max: _total.toDouble(),
                                  divisions: _total > 1 ? _total - 1 : null,
                                  label: '第 $_page 页',
                                  onChanged: (value) {
                                    final target = value.round();
                                    if (target == _page) return;
                                    _pageController.animateToPage(
                                      target - 1,
                                      duration: const Duration(milliseconds: 220),
                                      curve: Curves.easeOut,
                                    );
                                  },
                                ),
                        ),
                        IconButton(
                          onPressed: _page < _total
                              ? () => _pageController.animateToPage(
                                  _page,
                                  duration: const Duration(milliseconds: 220),
                                  curve: Curves.easeOut,
                                )
                              : null,
                          icon: const Icon(Icons.chevron_right),
                          color: Colors.white,
                          tooltip: '下一页',
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
    ),
    );
  }
}

class _PageError extends StatelessWidget {
  const _PageError({required this.page, required this.onRetry});

  final int page;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.broken_image_outlined, size: 40, color: Colors.white38),
          const SizedBox(height: 10),
          Text(
            '第 $page 页加载失败',
            style: const TextStyle(color: Colors.white70, fontSize: 13),
          ),
          const SizedBox(height: 10),
          OutlinedButton(
            onPressed: onRetry,
            style: OutlinedButton.styleFrom(foregroundColor: Colors.white70),
            child: const Text('重试'),
          ),
        ],
      ),
    );
  }
}
