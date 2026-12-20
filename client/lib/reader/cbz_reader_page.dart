/// CBZ/CBR 阅读器（与 PDF 阅读器 / Web 端统一视觉与交互）：
/// - 默认「卷轴连续竖向滚动（scroll）」模式，并支持一键切换「单页翻页（single）」；
/// - 逐页按需拉图（不把整本压缩包永久囤积到本地），自动预热临近页；
/// - 轻点中央丝滑显隐半透明悬浮顶/底控制栏与滑条跳页；
/// - 401 严格校验 `HttpExceptionWithStatus.statusCode == 401` 且比对当前会话 Token；
/// - 退出时带 1.2s 超时刷新阅读进度，绝不卡死返回键。
library;

import 'dart:async';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/api_failure.dart';
import '../data/models.dart';
import '../state/session.dart';
import 'progress_tracker.dart';

enum _CbzReadMode { scroll, single }

class CbzReaderPage extends ConsumerStatefulWidget {
  const CbzReaderPage({super.key, required this.item});

  final ComicItem item;

  @override
  ConsumerState<CbzReaderPage> createState() => _CbzReaderPageState();
}

class _CbzReaderPageState extends ConsumerState<CbzReaderPage> with WidgetsBindingObserver {
  late final PageController _pageController;
  final ScrollController _scrollController = ScrollController();
  final TransformationController _zoomCtrl = TransformationController();
  late final ReadingProgressTracker _tracker;

  _CbzReadMode _mode = _CbzReadMode.scroll;
  bool _showHud = false;
  bool _zoomed = false;
  late int _page;
  late int _total;
  bool _resolvingTotal = false;
  String? _resolveError;
  final Map<int, int> _retryNonce = {};
  final Map<int, double> _pageHeights = {};
  bool _popping = false;
  double _viewportWidth = 390;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scrollController.addListener(_onScrollChanged);
    _zoomCtrl.addListener(_onZoomChanged);

    final progress = widget.item.progress;
    _total = widget.item.pageCount > 0 ? widget.item.pageCount : (progress?.totalPages ?? 0);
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

    if (_total == 0) {
      _resolvingTotal = true;
      WidgetsBinding.instance.addPostFrameCallback((_) => _resolveTotal());
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (start > 1) _jumpToPage(start, animate: false);
        _prefetchAround(start);
      });
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final w = MediaQuery.sizeOf(context).width;
    if (w > 0) _viewportWidth = w;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _tracker.setPaused(state != AppLifecycleState.resumed);
  }

  void _onZoomChanged() {
    final nextZoomed = _zoomCtrl.value.getMaxScaleOnAxis() > 1.02;
    if (nextZoomed != _zoomed && mounted) {
      setState(() => _zoomed = nextZoomed);
    }
  }

  void _resetZoom() {
    if (_zoomed) _zoomCtrl.value = Matrix4.identity();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tracker.dispose();
    _scrollController.removeListener(_onScrollChanged);
    _scrollController.dispose();
    _zoomCtrl.removeListener(_onZoomChanged);
    _zoomCtrl.dispose();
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
          _resolveError = '服务端没有统计这本书的页数，无法打开';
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
        _jumpToPage(shown, animate: false);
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

  double _estPageHeight(int index) => _pageHeights[index] ?? (_viewportWidth / 0.72);

  double _offsetForPage(int pageNum) {
    var y = 0.0;
    final targetIndex = (pageNum - 1).clamp(0, _total > 0 ? _total - 1 : 0);
    for (var i = 0; i < targetIndex; i++) {
      y += _estPageHeight(i) + 2.0;
    }
    return y;
  }

  void _onScrollChanged() {
    if (_mode != _CbzReadMode.scroll || _total <= 0 || !_scrollController.hasClients) return;
    final centerOffset = _scrollController.offset + MediaQuery.sizeOf(context).height * 0.35;
    var acc = 0.0;
    var best = 1;
    for (var i = 0; i < _total; i++) {
      final h = _estPageHeight(i) + 2.0;
      if (centerOffset < acc + h) {
        best = i + 1;
        break;
      }
      acc += h;
      best = i + 1;
    }
    if (best != _page) {
      setState(() => _page = best);
      _tracker.updatePage(best, totalPages: _total);
      _prefetchAround(best);
    }
  }

  void _prefetchAround(int page) {
    for (final target in [page + 1, page + 2, page - 1]) {
      if (target < 1 || (_total > 0 && target > _total)) continue;
      unawaited(_warmCache(target));
    }
  }

  Future<void> _warmCache(int page) async {
    final api = ref.read(comicApiProvider);
    try {
      await DefaultCacheManager().getSingleFile(
        api.pageUrl(widget.item.id, page),
        headers: api.authHeaders(),
      );
    } catch (_) {}
  }

  void _jumpToPage(int targetPage, {bool animate = false}) {
    if (_total <= 0) return;
    final clamped = targetPage.clamp(1, _total);
    setState(() => _page = clamped);
    _tracker.updatePage(clamped, totalPages: _total);
    _prefetchAround(clamped);

    if (_mode == _CbzReadMode.scroll) {
      if (_scrollController.hasClients) {
        final maxOff = _scrollController.position.maxScrollExtent;
        final dest = _offsetForPage(clamped).clamp(0.0, maxOff);
        if (animate) {
          _scrollController.animateTo(
            dest,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
          );
        } else {
          _scrollController.jumpTo(dest);
        }
      }
    } else if (_pageController.hasClients) {
      if (animate) {
        _pageController.animateToPage(
          clamped - 1,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOutCubic,
        );
      } else {
        _pageController.jumpToPage(clamped - 1);
      }
    }
  }

  void _toggleMode() {
    final next = _mode == _CbzReadMode.scroll ? _CbzReadMode.single : _CbzReadMode.scroll;
    final target = _page;
    _resetZoom();
    setState(() => _mode = next);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _jumpToPage(target, animate: false);
    });
  }

  Future<void> _handleExit() async {
    if (_popping) return;
    _popping = true;
    try {
      await _tracker.flushNow().timeout(const Duration(milliseconds: 1200));
    } catch (_) {}
    if (mounted) {
      Navigator.of(context).pop();
    }
  }

  void _maybeHandleUnauthorized(Object error, String? sentToken) {
    if (error is HttpExceptionWithStatus && error.statusCode == 401) {
      final api = ref.read(comicApiProvider);
      final current = api.tokens.current;
      if (sentToken != null && sentToken == current) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) api.onUnauthorized?.call();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasPages = _total > 0;
    final showTopBar = _showHud || !hasPages;

    return PopScope<void>(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_handleExit());
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        body: Stack(
          children: [
            Positioned.fill(child: _buildReaderBody(hasPages)),
            // 悬浮半透明顶栏
            Positioned(
              top: 0,
              left: 0,
              right: 0,
              child: IgnorePointer(
                ignoring: !showTopBar,
                child: AnimatedOpacity(
                  opacity: showTopBar ? 1.0 : 0.0,
                  duration: const Duration(milliseconds: 180),
                  curve: Curves.easeOutCubic,
                  child: Container(
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Color(0xD9000000), Color(0x00000000)],
                      ),
                    ),
                    child: SafeArea(
                      bottom: false,
                      child: SizedBox(
                        height: 52,
                        child: Row(
                          children: [
                            IconButton(
                              onPressed: () => unawaited(_handleExit()),
                              icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 19, color: Colors.white),
                              tooltip: '返回',
                            ),
                            Expanded(
                              child: Text(
                                widget.item.displayTitle,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w600,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                            if (hasPages)
                              Padding(
                                padding: const EdgeInsets.only(right: 14),
                                child: Text(
                                  '$_page / $_total',
                                  style: const TextStyle(
                                    fontSize: 13,
                                    color: Colors.white70,
                                    fontFeatures: [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            // 悬浮半透明底栏
            if (hasPages)
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: IgnorePointer(
                  ignoring: !_showHud,
                  child: AnimatedOpacity(
                    opacity: _showHud ? 1.0 : 0.0,
                    duration: const Duration(milliseconds: 180),
                    curve: Curves.easeOutCubic,
                    child: Container(
                      decoration: const BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.bottomCenter,
                          end: Alignment.topCenter,
                          colors: [Color(0xE6000000), Color(0x00000000)],
                        ),
                      ),
                      child: SafeArea(
                        top: false,
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(12, 16, 12, 10),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (_total > 1)
                                Row(
                                  children: [
                                    Text(
                                      '$_page',
                                      style: const TextStyle(
                                        fontSize: 12,
                                        color: Colors.white70,
                                        fontFeatures: [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                    Expanded(
                                      child: SliderTheme(
                                        data: SliderTheme.of(context).copyWith(
                                          trackHeight: 2.5,
                                          thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 7),
                                          activeTrackColor: Theme.of(context).colorScheme.primary,
                                          inactiveTrackColor: Colors.white24,
                                          thumbColor: Colors.white,
                                        ),
                                        child: Slider(
                                          value: _page.toDouble().clamp(1, _total.toDouble()),
                                          min: 1,
                                          max: _total.toDouble(),
                                          onChanged: (v) => setState(() => _page = v.round()),
                                          onChangeEnd: (v) => _jumpToPage(v.round(), animate: false),
                                        ),
                                      ),
                                    ),
                                    Text(
                                      '$_total',
                                      style: const TextStyle(
                                        fontSize: 12,
                                        color: Colors.white70,
                                        fontFeatures: [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                  ],
                                ),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  TextButton.icon(
                                    onPressed: _toggleMode,
                                    style: TextButton.styleFrom(
                                      foregroundColor: Colors.white,
                                      backgroundColor: Colors.white.withValues(alpha: 0.14),
                                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                                      shape: const StadiumBorder(),
                                    ),
                                    icon: Icon(
                                      _mode == _CbzReadMode.scroll
                                          ? Icons.view_day_outlined
                                          : Icons.menu_book_outlined,
                                      size: 16,
                                    ),
                                    label: Text(
                                      _mode == _CbzReadMode.scroll ? '卷轴滚动' : '单页翻页',
                                      style: const TextStyle(fontSize: 12.5),
                                    ),
                                  ),
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      IconButton(
                                        onPressed: _page > 1 ? () => _jumpToPage(_page - 1, animate: true) : null,
                                        icon: const Icon(Icons.chevron_left_rounded, color: Colors.white),
                                        tooltip: '上一页',
                                      ),
                                      IconButton(
                                        onPressed: _page < _total ? () => _jumpToPage(_page + 1, animate: true) : null,
                                        icon: const Icon(Icons.chevron_right_rounded, color: Colors.white),
                                        tooltip: '下一页',
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildReaderBody(bool hasPages) {
    if (!hasPages) {
      return Center(
        child: _resolvingTotal
            ? const Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox(
                    width: 28,
                    height: 28,
                    child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white70),
                  ),
                  SizedBox(height: 14),
                  Text('正在载入漫画…', style: TextStyle(color: Colors.white70, fontSize: 13)),
                ],
              )
            : Padding(
                padding: const EdgeInsets.all(28),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.cloud_off_rounded, size: 42, color: Colors.white38),
                    const SizedBox(height: 12),
                    Text(
                      _resolveError ?? '暂时拿不到页数',
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white70, height: 1.5),
                    ),
                    const SizedBox(height: 16),
                    OutlinedButton(
                      onPressed: () {
                        setState(() {
                          _resolvingTotal = true;
                          _resolveError = null;
                        });
                        _resolveTotal();
                      },
                      style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                      child: const Text('重试'),
                    ),
                  ],
                ),
              ),
      );
    }

    final api = ref.watch(comicApiProvider);
    final sentToken = api.tokens.current;

    if (_mode == _CbzReadMode.scroll) {
      return GestureDetector(
        onTap: () => setState(() => _showHud = !_showHud),
        onDoubleTap: _resetZoom,
        behavior: HitTestBehavior.translucent,
        child: InteractiveViewer(
          transformationController: _zoomCtrl,
          minScale: 1.0,
          maxScale: 3.5,
          panEnabled: _zoomed,
          child: ListView.builder(
            controller: _scrollController,
            padding: EdgeInsets.only(
              top: MediaQuery.paddingOf(context).top,
              bottom: MediaQuery.paddingOf(context).bottom + 16,
            ),
            cacheExtent: 1200,
            itemCount: _total,
            itemBuilder: (context, index) {
              final page = index + 1;
              return Padding(
                padding: const EdgeInsets.only(bottom: 2),
                child: _CbzScrollPage(
                  key: ValueKey('cbz-scroll-${widget.item.id}-$page-${_retryNonce[page] ?? 0}'),
                  imageUrl: api.pageUrl(widget.item.id, page),
                  headers: api.authHeaders(),
                  page: page,
                  minHeight: _estPageHeight(index),
                  onMeasured: (h) {
                    if (h > 40) _pageHeights[index] = h;
                  },
                  onError: (err) => _maybeHandleUnauthorized(err, sentToken),
                  onRetry: () async {
                    await DefaultCacheManager().removeFile(api.pageUrl(widget.item.id, page));
                    if (!mounted) return;
                    setState(() => _retryNonce[page] = (_retryNonce[page] ?? 0) + 1);
                  },
                ),
              );
            },
          ),
        ),
      );
    }

    return GestureDetector(
      onTap: () => setState(() => _showHud = !_showHud),
      behavior: HitTestBehavior.translucent,
      child: PageView.builder(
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
                key: ValueKey('cbz-single-${widget.item.id}-$page-${_retryNonce[page] ?? 0}'),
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
                  _maybeHandleUnauthorized(error, sentToken);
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
    );
  }
}

class _CbzScrollPage extends StatelessWidget {
  const _CbzScrollPage({
    super.key,
    required this.imageUrl,
    required this.headers,
    required this.page,
    required this.minHeight,
    required this.onMeasured,
    required this.onError,
    required this.onRetry,
  });

  final String imageUrl;
  final Map<String, String> headers;
  final int page;
  final double minHeight;
  final ValueChanged<double> onMeasured;
  final ValueChanged<Object> onError;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return CachedNetworkImage(
      imageUrl: imageUrl,
      httpHeaders: headers,
      cacheKey: imageUrl,
      fit: BoxFit.fitWidth,
      width: double.infinity,
      fadeInDuration: const Duration(milliseconds: 100),
      imageBuilder: (context, provider) {
        return LayoutBuilder(
          builder: (context, constraints) {
            return Image(
              image: provider,
              width: constraints.maxWidth,
              fit: BoxFit.fitWidth,
              gaplessPlayback: true,
              frameBuilder: (ctx, child, frame, _) {
                if (frame != null) {
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    final box = ctx.findRenderObject() as RenderBox?;
                    if (box != null && box.hasSize) onMeasured(box.size.height);
                  });
                }
                return child;
              },
            );
          },
        );
      },
      placeholder: (context, url) => Container(
        height: minHeight,
        color: const Color(0xFF101010),
        alignment: Alignment.center,
        child: Text(
          '$page',
          style: const TextStyle(
            color: Colors.white24,
            fontSize: 22,
            fontWeight: FontWeight.w600,
            fontFeatures: [FontFeature.tabularFigures()],
          ),
        ),
      ),
      errorWidget: (context, url, error) {
        onError(error);
        return SizedBox(
          height: minHeight.clamp(240.0, 420.0),
          child: _PageError(page: page, onRetry: onRetry),
        );
      },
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
