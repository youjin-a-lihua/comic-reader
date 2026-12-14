/// 阅读进度上报：翻页防抖 900ms 批量提交，退出时补最后一笔。
///
/// 服务端 `seconds` 是“本次阅读秒数”，单次上限 3600，所以每次上报只报
/// 上次上报到现在这段时间的秒数。
library;

import 'dart:async';

import '../data/api_failure.dart';
import '../data/comic_api.dart';

class ReadingProgressTracker {
  ReadingProgressTracker({
    required this.api,
    required this.comicId,
    int page = 1,
    int totalPages = 0,
  }) : _page = page,
       _totalPages = totalPages {
    _lastFlushAt = DateTime.now();
  }

  final ComicApi api;
  final String comicId;

  int _page;
  int _totalPages;
  DateTime _lastFlushAt = DateTime.now();
  Timer? _debounce;
  bool _inFlight = false;
  bool _disposed = false;

  /// 最近一次上报的错误（页面上可以装作没看见，但调试时有用）。
  String? lastError;

  /// 累计上报成功次数，用于验证。
  int flushedCount = 0;

  int get page => _page;
  int get totalPages => _totalPages;

  /// 打开阅读器先记一笔，保证“继续阅读”立刻有位置。
  void start() => _schedule();

  void updatePage(int page, {int? totalPages}) {
    if (page <= 0) return;
    _page = page;
    if (totalPages != null && totalPages > 0) _totalPages = totalPages;
    _schedule();
  }

  void updateTotalPages(int total) {
    if (total <= 0 || total == _totalPages) return;
    _totalPages = total;
    _schedule();
  }

  void _schedule() {
    if (_disposed) return;
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 900), () => unawaited(flush()));
  }

  Future<void> flush() async {
    if (_disposed || _inFlight || _page <= 0) return;
    final now = DateTime.now();
    var seconds = now.difference(_lastFlushAt).inSeconds;
    if (seconds < 0) seconds = 0;
    if (seconds > 3600) seconds = 3600;
    _inFlight = true;
    try {
      await api.saveProgress(
        comicId,
        page: _page,
        totalPages: _totalPages,
        seconds: seconds,
      );
      _lastFlushAt = now;
      lastError = null;
      flushedCount++;
    } on ApiFailure catch (e) {
      // 断网时静默失败，下次翻页会再试。
      lastError = e.message;
    } catch (e) {
      lastError = e.toString();
    } finally {
      _inFlight = false;
    }
  }

  void dispose() {
    _debounce?.cancel();
    // 退出前补最后一笔，不等结果。
    final pending = flush();
    _disposed = true;
    unawaited(pending);
  }
}
