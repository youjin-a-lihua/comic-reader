/// PDF 阅读器（100% 复刻网页端体验）：
/// - 默认「卷轴连续竖向滚动（scroll）」模式，并支持一键切换「单页翻页（single）」；
/// - 底层走 Android 原生 `PdfRenderer` 串行单页通道（`NativePdfDocument`），零 `pdfx` 崩溃、回翻/跳页/重试 100% 稳定；
/// - 临时单本缓冲（切书即清上一本，退出可选清），无永久本地囤积、无「下载中」恐惧感；
/// - 全屏沉浸黑底，轻点画面中央丝滑显隐半透明悬浮顶/底控制栏与页码进度滑条。
library;

import 'dart:async';
import 'dart:collection';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/api_failure.dart';
import '../data/models.dart';
import '../data/pdf_cache.dart';
import '../state/session.dart';
import 'native_pdf.dart';
import 'progress_tracker.dart';

enum _PdfReadMode { scroll, single }

class PdfReaderPage extends ConsumerStatefulWidget {
  const PdfReaderPage({super.key, required this.item});

  final ComicItem item;

  @override
  ConsumerState<PdfReaderPage> createState() => _PdfReaderPageState();
}

class _PdfReaderPageState extends ConsumerState<PdfReaderPage> with WidgetsBindingObserver {
  NativePdfDocument? _doc;
  ReadingProgressTracker? _tracker;

  PageController? _pageController;
  final ScrollController _scrollController = ScrollController();
  final TransformationController _zoomCtrl = TransformationController();
  bool _zoomed = false;

  _PdfReadMode _mode = _PdfReadMode.scroll;
  bool _showHud = false;
  bool _preparing = true;
  bool _disposed = false;
  bool _popping = false;
  double _loadProgress = 0;
  String? _error;

  int _page = 1;
  int _total = 0;
  int _prepareGen = 0;
  CancelToken? _cancelToken;

  /// 有界 LRU 渲染页字节缓存（最多 10 页 JPEG，约 6–10MB RAM）。
  static const int _maxCachedPages = 10;
  final LinkedHashMap<int, Future<Uint8List>> _pageFutures = LinkedHashMap();
  final Map<int, Uint8List> _decodedBytes = {};
  double _viewportWidth = 390;
  double _devicePixelRatio = 2.0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scrollController.addListener(_onScrollChanged);
    _zoomCtrl.addListener(_onZoomChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) => _prepare());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final mq = MediaQuery.of(context);
    _viewportWidth = mq.size.width > 0 ? mq.size.width : 390;
    _devicePixelRatio = mq.devicePixelRatio.clamp(1.0, 3.0);
  }

  void _onZoomChanged() {
    final scale = _zoomCtrl.value.getMaxScaleOnAxis();
    final nextZoomed = scale > 1.02;
    if (nextZoomed != _zoomed && mounted) {
      setState(() => _zoomed = nextZoomed);
    }
  }

  void _resetZoom() {
    if (_zoomed) {
      _zoomCtrl.value = Matrix4.identity();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _tracker?.setPaused(state != AppLifecycleState.resumed);
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _cancelToken?.cancel();
    _tracker?.dispose();
    _scrollController.removeListener(_onScrollChanged);
    _scrollController.dispose();
    _zoomCtrl.removeListener(_onZoomChanged);
    _zoomCtrl.dispose();
    _pageController?.dispose();
    final doc = _doc;
    _doc = null;
    if (doc != null) unawaited(doc.close());
    super.dispose();
  }

  Future<void> _prepare({bool forceReload = false}) async {
    final gen = ++_prepareGen;
    _cancelToken?.cancel();
    final token = CancelToken();
    _cancelToken = token;

    final prevDoc = _doc;
    _doc = null;
    _pageFutures.clear();
    _decodedBytes.clear();
    if (prevDoc != null) {
      unawaited(prevDoc.close());
    }

    if (mounted) {
      setState(() {
        _preparing = true;
        _error = null;
        _loadProgress = 0;
      });
    }

    final api = ref.read(comicApiProvider);
    final cache = PdfCache(api);
    if (forceReload) {
      await cache.evict(widget.item);
    }

    try {
      final file = await cache.ensure(
        widget.item,
        cancelToken: token,
        onProgress: (received, total) {
          if (!mounted || gen != _prepareGen) return;
          if (total > 0) {
            final ratio = (received / total).clamp(0.0, 1.0);
            if ((ratio - _loadProgress).abs() >= 0.04 || ratio >= 1.0) {
              setState(() => _loadProgress = ratio);
            }
          }
        },
      );
      if (_disposed || gen != _prepareGen) return;

      NativePdfDocument doc;
      try {
        doc = await NativePdfDocument.open(file.path);
      } catch (openErr) {
        // 文件若损坏，清理临时文件并重试一次。
        await cache.evict(widget.item);
        if (!forceReload && !_disposed && gen == _prepareGen) {
          final fresh = await cache.ensure(widget.item, cancelToken: token);
          doc = await NativePdfDocument.open(fresh.path);
        } else {
          rethrow;
        }
      }

      if (_disposed || gen != _prepareGen) {
        unawaited(doc.close());
        return;
      }

      final start = (widget.item.progress?.page ?? 1).clamp(1, doc.pageCount);
      _pageController?.dispose();
      _pageController = PageController(initialPage: start - 1);

      _tracker?.dispose();
      _tracker = ReadingProgressTracker(
        api: api,
        comicId: widget.item.id,
        page: start,
        totalPages: doc.pageCount,
      )..start();

      setState(() {
        _doc = doc;
        _total = doc.pageCount;
        _page = start;
        _preparing = false;
      });

      if (start > 1) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted || gen != _prepareGen) return;
          _jumpToPage(start, animate: false);
        });
      }
      _prefetchAround(start);
    } on ApiFailure catch (e) {
      if (!mounted || gen != _prepareGen) return;
      setState(() {
        _preparing = false;
        _error = e.message;
      });
    } catch (e) {
      if (!mounted || gen != _prepareGen) return;
      setState(() {
        _preparing = false;
        _error = ApiFailure.fromAny(e).message;
      });
    }
  }

  double _pageHeight(int index, double width) {
    final doc = _doc;
    if (doc == null || index < 0 || index >= doc.aspects.length) {
      return width / 0.72;
    }
    return width / doc.aspects[index];
  }

  double _offsetForPage(int pageNum, double width) {
    var y = 0.0;
    final targetIndex = (pageNum - 1).clamp(0, _total > 0 ? _total - 1 : 0);
    for (var i = 0; i < targetIndex; i++) {
      y += _pageHeight(i, width) + 2.0;
    }
    return y;
  }

  void _onScrollChanged() {
    if (_mode != _PdfReadMode.scroll || _total <= 0 || !_scrollController.hasClients) return;
    final width = _viewportWidth;
    final centerOffset = _scrollController.offset + MediaQuery.sizeOf(context).height * 0.35;
    var acc = 0.0;
    var best = 1;
    for (var i = 0; i < _total; i++) {
      final h = _pageHeight(i, width) + 2.0;
      if (centerOffset < acc + h) {
        best = i + 1;
        break;
      }
      acc += h;
      best = i + 1;
    }
    if (best != _page) {
      setState(() => _page = best);
      _tracker?.updatePage(best, totalPages: _total);
      _prefetchAround(best);
    }
  }

  Future<Uint8List> _loadPage(int index) {
    final existing = _pageFutures.remove(index);
    if (existing != null) {
      _pageFutures[index] = existing;
      return existing;
    }
    final doc = _doc;
    if (doc == null) {
      return Future<Uint8List>.error(ApiFailure('文档尚未就绪'));
    }
    final targetWidthPx = (_viewportWidth * _devicePixelRatio).round().clamp(720, 1800);
    final fut = doc.renderPage(index, widthPx: targetWidthPx).then((bytes) {
      if (!_disposed && identical(_doc, doc)) {
        _decodedBytes[index] = bytes;
      }
      return bytes;
    }).catchError((Object err, StackTrace st) {
      // 失败的 Future 不滞留在缓存里，下次滚回或点重试即可立即重新渲染。
      _pageFutures.remove(index);
      _decodedBytes.remove(index);
      Error.throwWithStackTrace(err, st);
    });

    _pageFutures[index] = fut;
    while (_pageFutures.length > _maxCachedPages) {
      final oldestKey = _pageFutures.keys.first;
      _pageFutures.remove(oldestKey);
      _decodedBytes.remove(oldestKey);
    }
    return fut;
  }

  void _prefetchAround(int currentPage) {
    if (_doc == null || _total <= 0) return;
    for (final p in [currentPage, currentPage + 1, currentPage + 2, currentPage - 1]) {
      if (p < 1 || p > _total) continue;
      final idx = p - 1;
      if (!_pageFutures.containsKey(idx)) {
        unawaited(_loadPage(idx).catchError((_) => Uint8List(0)));
      }
    }
  }

  void _jumpToPage(int targetPage, {bool animate = false}) {
    if (_total <= 0) return;
    final clamped = targetPage.clamp(1, _total);
    setState(() => _page = clamped);
    _tracker?.updatePage(clamped, totalPages: _total);
    _prefetchAround(clamped);

    if (_mode == _PdfReadMode.scroll) {
      if (_scrollController.hasClients) {
        final offset = _offsetForPage(clamped, _viewportWidth);
        final maxOff = _scrollController.position.maxScrollExtent;
        final dest = offset.clamp(0.0, maxOff);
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
    } else {
      final ctrl = _pageController;
      if (ctrl != null && ctrl.hasClients) {
        if (animate) {
          ctrl.animateToPage(
            clamped - 1,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
          );
        } else {
          ctrl.jumpToPage(clamped - 1);
        }
      }
    }
  }

  void _toggleMode() {
    final next = _mode == _PdfReadMode.scroll ? _PdfReadMode.single : _PdfReadMode.scroll;
    final target = _page;
    setState(() => _mode = next);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _jumpToPage(target, animate: false);
    });
  }

  Future<void> _handleExit() async {
    if (_popping) return;
    _popping = true;
    _cancelToken?.cancel();
    final tracker = _tracker;
    if (tracker != null) {
      try {
        await tracker.flushNow().timeout(const Duration(milliseconds: 1200));
      } catch (_) {}
    }
    if (mounted) {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope<void>(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_handleExit());
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        body: Stack(
          children: [
            Positioned.fill(child: _buildReaderBody()),
            // 顶部细载入进度线（非侵入式，类似网页端）
            if (_preparing)
              Positioned(
                top: MediaQuery.paddingOf(context).top,
                left: 0,
                right: 0,
                child: LinearProgressIndicator(
                  value: _loadProgress > 0.02 ? _loadProgress : null,
                  minHeight: 2.5,
                  backgroundColor: Colors.white12,
                  valueColor: AlwaysStoppedAnimation<Color>(Theme.of(context).colorScheme.primary),
                ),
              ),
            // 悬浮半透明顶栏（轻点中央显隐）
            Positioned(
              top: 0,
              left: 0,
              right: 0,
              child: IgnorePointer(
                ignoring: !_showHud && !_preparing && _error == null,
                child: AnimatedOpacity(
                  opacity: (_showHud || _preparing || _error != null) ? 1.0 : 0.0,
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
                            if (_total > 0)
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
            // 悬浮半透明底栏（滑条跳页 + 卷轴/单页切换）
            if (_doc != null && _total > 0)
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
                                      _mode == _PdfReadMode.scroll
                                          ? Icons.view_day_outlined
                                          : Icons.menu_book_outlined,
                                      size: 16,
                                    ),
                                    label: Text(
                                      _mode == _PdfReadMode.scroll ? '卷轴滚动' : '单页翻页',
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

  Widget _buildReaderBody() {
    if (_preparing) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(
              width: 28,
              height: 28,
              child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white70),
            ),
            const SizedBox(height: 14),
            Text(
              _loadProgress > 0.02
                  ? '正在载入漫画 · ${(_loadProgress * 100).round()}%'
                  : '正在载入漫画…',
              style: const TextStyle(color: Colors.white70, fontSize: 13),
            ),
          ],
        ),
      );
    }

    if (_error != null || _doc == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline_rounded, size: 42, color: Colors.white54),
              const SizedBox(height: 12),
              Text(
                _error ?? '打开失败',
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white70, fontSize: 13.5),
              ),
              const SizedBox(height: 18),
              OutlinedButton(
                onPressed: () => _prepare(forceReload: true),
                style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                child: const Text('重试'),
              ),
            ],
          ),
        ),
      );
    }

    if (_mode == _PdfReadMode.scroll) {
      return GestureDetector(
        onTap: () => setState(() => _showHud = !_showHud),
        onDoubleTap: _resetZoom,
        behavior: HitTestBehavior.translucent,
        child: InteractiveViewer(
          transformationController: _zoomCtrl,
          minScale: 1.0,
          maxScale: 3.5,
          panEnabled: _zoomed,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final width = constraints.maxWidth > 0 ? constraints.maxWidth : _viewportWidth;
              return ListView.builder(
                controller: _scrollController,
                padding: EdgeInsets.only(
                  top: MediaQuery.paddingOf(context).top,
                  bottom: MediaQuery.paddingOf(context).bottom + 16,
                ),
                cacheExtent: 1200,
                itemCount: _total,
                itemBuilder: (context, index) {
                  final h = _pageHeight(index, width);
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: SizedBox(
                      width: width,
                      height: h,
                      child: _PdfPageTile(
                        key: ValueKey('pdf-scroll-${widget.item.id}-$index'),
                        pageNum: index + 1,
                        initialBytes: _decodedBytes[index],
                        future: _loadPage(index),
                        fit: BoxFit.fitWidth,
                        onRetry: () {
                          _pageFutures.remove(index);
                          _decodedBytes.remove(index);
                          setState(() {});
                        },
                      ),
                    ),
                  );
                },
              );
            },
          ),
        ),
      );
    }

    // 单页翻页模式
    return GestureDetector(
      onTap: () => setState(() => _showHud = !_showHud),
      behavior: HitTestBehavior.translucent,
      child: PageView.builder(
        controller: _pageController,
        itemCount: _total,
        onPageChanged: (index) {
          final nextPage = index + 1;
          setState(() => _page = nextPage);
          _tracker?.updatePage(nextPage, totalPages: _total);
          _prefetchAround(nextPage);
        },
        itemBuilder: (context, index) {
          return InteractiveViewer(
            minScale: 1.0,
            maxScale: 4.0,
            child: Center(
              child: _PdfPageTile(
                key: ValueKey('pdf-single-${widget.item.id}-$index'),
                pageNum: index + 1,
                initialBytes: _decodedBytes[index],
                future: _loadPage(index),
                fit: BoxFit.contain,
                onRetry: () {
                  _pageFutures.remove(index);
                  _decodedBytes.remove(index);
                  setState(() {});
                },
              ),
            ),
          );
        },
      ),
    );
  }
}

class _PdfPageTile extends StatelessWidget {
  const _PdfPageTile({
    super.key,
    required this.pageNum,
    required this.initialBytes,
    required this.future,
    required this.fit,
    required this.onRetry,
  });

  final int pageNum;
  final Uint8List? initialBytes;
  final Future<Uint8List> future;
  final BoxFit fit;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    if (initialBytes != null) {
      return Image.memory(
        initialBytes!,
        fit: fit,
        gaplessPlayback: true,
        filterQuality: FilterQuality.medium,
      );
    }
    return FutureBuilder<Uint8List>(
      future: future,
      builder: (context, snapshot) {
        final bytes = snapshot.data;
        if (bytes != null && bytes.isNotEmpty) {
          return Image.memory(
            bytes,
            fit: fit,
            gaplessPlayback: true,
            filterQuality: FilterQuality.medium,
          );
        }
        if (snapshot.hasError) {
          return Container(
            color: const Color(0xFF141414),
            alignment: Alignment.center,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('第 $pageNum 页渲染失败', style: const TextStyle(color: Colors.white60, fontSize: 13)),
                const SizedBox(height: 8),
                OutlinedButton(
                  onPressed: onRetry,
                  style: OutlinedButton.styleFrom(foregroundColor: Colors.white70),
                  child: const Text('重试'),
                ),
              ],
            ),
          );
        }
        return Container(
          color: const Color(0xFF101010),
          alignment: Alignment.center,
          child: Text(
            '$pageNum',
            style: const TextStyle(
              color: Colors.white24,
              fontSize: 22,
              fontWeight: FontWeight.w600,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        );
      },
    );
  }
}
