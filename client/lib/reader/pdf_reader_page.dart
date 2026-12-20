/// PDF 阅读器：pdfx 的 PdfDocument/PdfPage 直接出图 + 自绘翻页。
///
/// 为什么不用 pdfx 自带的 PdfView / PdfViewPinch：
/// - PdfViewPinch 走 `createTexture()`（Android 外部纹理），Impeller 下会一片黑；
/// - PdfView 内部是 photo_view 画廊，在当前 Flutter 版本上同样不显示（页面其实
///   已经渲染出来了，只是画廊没画）。
/// 所以这里只用最底层的 `page.render()`（离屏渲染成 PNG 字节），自己用 PageView
/// 翻页 + InteractiveViewer 缩放，行为可预期，真机/模拟器都能看到画面。
library;

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdfx/pdfx.dart';
import 'package:synchronized/synchronized.dart';

import '../data/api_failure.dart';
import '../data/models.dart';
import '../data/pdf_cache.dart';
import '../state/session.dart';
import 'progress_tracker.dart';

/// 排查页面空白时置 true：把每页渲染结果写到 app cache 目录。
const bool _dumpRenderedPages = false;

class PdfReaderPage extends ConsumerStatefulWidget {
  const PdfReaderPage({super.key, required this.item});

  final ComicItem item;

  @override
  ConsumerState<PdfReaderPage> createState() => _PdfReaderPageState();
}

class _PdfReaderPageState extends ConsumerState<PdfReaderPage>
    with WidgetsBindingObserver {
  PdfDocument? _doc;
  PageController? _pageController;
  ReadingProgressTracker? _tracker;

  bool _preparing = true;
  double? _downloadProgress;
  String? _error;
  bool _disposed = false;
  bool _popping = false;

  int _page = 1;
  int _total = 0;

  /// 已渲染页面的缓存（index 是 0 起的页序），只留最近几页，避免吃内存。
  final Map<int, Future<Uint8List>> _pages = {};
  static const int _cacheLimit = 6;

  /// Android 的 PdfRenderer 同一时刻只能打开一页，并发 getPage 会抛
  /// PdfRendererException: Unknown error（实测翻到第 3 页就炸）。
  /// 所有渲染都串行排队，预渲染也不例外。
  final Lock _renderLock = Lock();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _prepare();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _tracker?.setPaused(state != AppLifecycleState.resumed);
  }

  Future<void> _closeDoc(PdfDocument? doc) async {
    if (doc == null) return;
    await _renderLock.synchronized(() async {
      try {
        await doc.close();
      } catch (_) {}
    });
  }

  Future<void> _prepare() async {
    if (_disposed) return;
    final oldDoc = _doc;
    _doc = null;
    _pages.clear();
    if (oldDoc != null) {
      await _closeDoc(oldDoc);
    }
    if (!mounted || _disposed) return;

    setState(() {
      _preparing = true;
      _error = null;
      _downloadProgress = null;
    });

    try {
      final api = ref.read(comicApiProvider);
      final cache = PdfCache(api);
      final file = await cache.ensure(
        widget.item,
        onProgress: (received, total) {
          if (!mounted || _disposed) return;
          setState(() {
            _downloadProgress = total > 0 ? (received / total).clamp(0.0, 1.0) : null;
          });
        },
      );

      final PdfDocument doc;
      try {
        doc = await PdfDocument.openFile(file.path);
      } catch (_) {
        await cache.evict(widget.item);
        rethrow;
      }

      if (!mounted || _disposed) {
        await doc.close();
        return;
      }

      final total = doc.pagesCount;
      final start = (_tracker?.page ?? widget.item.progress?.page ?? 1).clamp(
        1,
        total > 0 ? total : 1,
      );

      final tracker = _tracker ??
          (ReadingProgressTracker(
            api: api,
            comicId: widget.item.id,
            page: start,
            totalPages: total,
          )..start());
      tracker.updateTotalPages(total);

      final controller = PageController(initialPage: start - 1);
      final oldController = _pageController;

      setState(() {
        _doc = doc;
        _total = total;
        _page = start;
        _pageController = controller;
        _tracker = tracker;
        _preparing = false;
      });
      oldController?.dispose();
      _prefetch(start);
    } on ApiFailure catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _preparing = false;
      });
    } on FileSystemException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = '本地缓存读写失败：${e.message}';
        _preparing = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'PDF 打开失败：${ApiFailure.fromAny(e).message}';
        _preparing = false;
      });
    }
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _tracker?.dispose();
    final doc = _doc;
    _doc = null;
    if (doc != null) {
      unawaited(_closeDoc(doc));
    }
    _pageController?.dispose();
    super.dispose();
  }

  /// 渲染第 [pageNum]（1 起）页为 PNG 字节。失败时抛出可读错误。
  Future<Uint8List> _renderPage(int pageNum) async {
    if (_disposed) throw ApiFailure('阅读器已关闭');
    return _renderLock.synchronized(() async {
      if (_disposed) throw ApiFailure('阅读器已关闭');
      final doc = _doc;
      if (doc == null) throw ApiFailure('PDF 还没打开');
      final page = await doc.getPage(pageNum);
      // 不调用 page.close()：pdfx 2.11.1 会保留已关闭的 PdfPagePigeon，
      // 驱逐后重绘同页会触发 PdfPageAlreadyClosedException；由 doc.close() 统一释放。
      // 1.5 倍出图：字够清楚，内存也不至于爆。
      final image = await page.render(
        width: page.width * 1.5,
        height: page.height * 1.5,
        format: PdfPageImageFormat.png,
        backgroundColor: '#ffffff',
      );
      if (image == null || image.bytes.isEmpty) {
        throw ApiFailure('第 $pageNum 页渲染失败（PDFium 返回空图）');
      }
      // 调试用：把渲染结果落一份到 cache，方便 `adb pull` 出来核对像素。
      // 平时关掉，排查渲染问题把下面常量改成 true 再打包。
      if (_dumpRenderedPages) {
        try {
          final dir = await getApplicationCacheDirectory();
          await File('${dir.path}/dbg_page_$pageNum.png').writeAsBytes(image.bytes, flush: true);
        } catch (_) {}
      }
      return image.bytes;
    });
  }

  Future<Uint8List> _pageFuture(int pageNum) {
    final index = pageNum - 1;
    return _pages.putIfAbsent(index, () => _renderPage(pageNum));
  }

  void _prefetch(int page) {
    for (final target in [page, page + 1, page + 2, page - 1]) {
      if (target < 1 || (_total > 0 && target > _total)) continue;
      // 只是提前触发渲染，失败在下一次真正显示时会重试。
      _pageFuture(target).catchError((Object _) => Uint8List(0));
    }
    if (_pages.length > _cacheLimit) {
      final keep = {page - 2, page - 1, page, page + 1, page + 2, page + 3};
      _pages.removeWhere((index, _) => !keep.contains(index + 1));
    }
  }

  void _reportPage(int page) {
    if (!mounted) return;
    setState(() => _page = page);
    _tracker?.updatePage(page, totalPages: _total);
    _prefetch(page);
  }

  void _goToPage(int page) {
    final controller = _pageController;
    if (controller == null) return;
    final target = page.clamp(1, _total);
    if (target == _page) return;
    controller.animateToPage(
      target - 1,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOut,
    );
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop || _popping) return;
        _popping = true;
        try {
          await _tracker?.flushNow();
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
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
            ),
            Text(
              widget.item.ext.toUpperCase(),
              style: TextStyle(fontSize: 10, color: Colors.white.withValues(alpha: 0.6)),
            ),
          ],
        ),
        actions: [
          Center(
            child: Padding(
              padding: const EdgeInsets.only(right: 14),
              child: Text(
                _total > 0 ? '$_page / $_total' : '$_page',
                style: const TextStyle(fontSize: 12.5, color: Colors.white70),
              ),
            ),
          ),
        ],
      ),
      body: SafeArea(bottom: false, child: _buildBody()),
      bottomNavigationBar: _total > 0 && _error == null ? _buildPageBar() : null,
    ),
    );
  }

  Widget _buildBody() {
    if (_error != null) {
      return _ReaderError(message: _error!, onRetry: _prepare);
    }

    if (_preparing) {
      final progress = _downloadProgress;
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              width: 200,
              child: LinearProgressIndicator(value: progress, minHeight: 4),
            ),
            const SizedBox(height: 14),
            Text(
              progress == null ? '正在打开 PDF…' : '正在下载 PDF ${(progress * 100).toStringAsFixed(0)}%',
              style: const TextStyle(color: Colors.white70, fontSize: 12.5),
            ),
          ],
        ),
      );
    }

    final controller = _pageController;
    if (controller == null || _total <= 0) {
      return const _ReaderError(message: '这份 PDF 没有可显示的页面', onRetry: null);
    }

    return PageView.builder(
      controller: controller,
      itemCount: _total,
      onPageChanged: (index) => _reportPage(index + 1),
      itemBuilder: (context, index) => _PdfPageView(
        pageNum: index + 1,
        bytes: _pageFuture(index + 1),
        onRetry: (error) {
          final isClosed = error is PdfPageAlreadyClosedException ||
              (error != null && error.toString().contains('PdfPageAlreadyClosedException')) ||
              _doc == null;
          if (isClosed) {
            unawaited(_prepare());
          } else {
            setState(() => _pages.remove(index));
          }
        },
      ),
    );
  }

  Widget _buildPageBar() {
    final total = _total;
    return Container(
      color: Colors.black.withValues(alpha: 0.75),
      child: SafeArea(
        top: false,
        child: SizedBox(
          // 同上：底栏必须限高，否则 Row 里的 Slider 会撑满剩余高度盖住正文。
          height: 56,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 0, 8, 0),
            child: Row(
              children: [
                IconButton(
                  onPressed: _page > 1 ? () => _goToPage(_page - 1) : null,
                  icon: const Icon(Icons.chevron_left, size: 22),
                  color: Colors.white,
                  tooltip: '上一页',
                ),
                Expanded(
                  child: total <= 1
                      ? const SizedBox.shrink()
                      : Slider(
                          value: _page.clamp(1, total).toDouble(),
                          min: 1,
                          max: total.toDouble(),
                          divisions: total > 1 ? total - 1 : null,
                          label: '第 $_page 页',
                          onChanged: (value) {
                            final target = value.round();
                            if (target != _page) _goToPage(target);
                          },
                        ),
                ),
                IconButton(
                  onPressed: _page < total ? () => _goToPage(_page + 1) : null,
                  icon: const Icon(Icons.chevron_right, size: 22),
                  color: Colors.white,
                  tooltip: '下一页',
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PdfPageView extends StatelessWidget {
  const _PdfPageView({required this.pageNum, required this.bytes, required this.onRetry});

  final int pageNum;
  final Future<Uint8List> bytes;
  final void Function(Object? error) onRetry;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Uint8List>(
      future: bytes,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          // 只给一句人话，detail 折叠成一行，别把整段堆栈铺满屏幕。
          final detail = ApiFailure.fromAny(snapshot.error!).message.replaceAll(RegExp(r'\s+'), ' ');
          return Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.broken_image_outlined, size: 38, color: Colors.white38),
                  const SizedBox(height: 10),
                  Text(
                    '第 $pageNum 页渲染失败',
                    style: const TextStyle(color: Colors.white70, fontSize: 13),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    detail,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white38, fontSize: 10),
                  ),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: () => onRetry(snapshot.error),
                    style: OutlinedButton.styleFrom(foregroundColor: Colors.white70),
                    child: const Text('重试'),
                  ),
                ],
              ),
            ),
          );
        }
        if (!snapshot.hasData) {
          return const Center(
            child: SizedBox(
              width: 26,
              height: 26,
              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white54),
            ),
          );
        }
        return InteractiveViewer(
          maxScale: 4,
          minScale: 1,
          child: Center(
            child: Image.memory(
              snapshot.data!,
              fit: BoxFit.contain,
              gaplessPlayback: true,
              filterQuality: FilterQuality.medium,
            ),
          ),
        );
      },
    );
  }
}

class _ReaderError extends StatelessWidget {
  const _ReaderError({required this.message, required this.onRetry});

  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.cloud_off_rounded, size: 44, color: Colors.white54),
            const SizedBox(height: 14),
            Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white70, height: 1.5),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: 18),
              FilledButton.tonal(onPressed: onRetry, child: const Text('重试')),
            ],
          ],
        ),
      ),
    );
  }
}
