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
  bool _dirty = false;
  bool _hasUserUpdate = false;
  bool _paused = false;
  int _accumulatedSeconds = 0;
  Future<void>? _activeFlush;
  bool _disposed = false;

  /// 最近一次上报的错误（页面上可以装作没看见，但调试时有用）。
  String? lastError;

  /// 累计上报成功次数，用于验证。
  int flushedCount = 0;

  int get page => _page;
  int get totalPages => _totalPages;
  bool get isInFlight => _inFlight;

  /// 重置计时起点（不主动回写本地旧页码，避免打开时覆盖别端最新进度）。
  void start() {
    _lastFlushAt = DateTime.now();
    _accumulatedSeconds = 0;
    _paused = false;
  }

  /// 切到后台时暂停累计阅读秒数，切回前台时恢复。
  void setPaused(bool paused) {
    if (_disposed || _paused == paused) return;
    final now = DateTime.now();
    if (paused) {
      final delta = now.difference(_lastFlushAt).inSeconds;
      if (delta > 0) {
        _accumulatedSeconds = (_accumulatedSeconds + delta).clamp(0, 3600);
      }
      _paused = true;
    } else {
      _paused = false;
      _lastFlushAt = now;
    }
  }

  void updatePage(int page, {int? totalPages}) {
    if (_disposed || page <= 0) return;
    _page = page;
    if (totalPages != null && totalPages > 0) _totalPages = totalPages;
    _hasUserUpdate = true;
    _dirty = true;
    _schedule();
  }

  void updateTotalPages(int total) {
    if (_disposed || total <= 0 || total == _totalPages) return;
    _totalPages = total;
    if (_hasUserUpdate) {
      _dirty = true;
      _schedule();
    }
  }

  void _schedule() {
    if (_disposed) return;
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 900), () => unawaited(flush()));
  }

  Future<void> flush() {
    if (_disposed || _page <= 0) return Future.value();
    final active = _activeFlush;
    if (active != null) {
      return active;
    }
    final future = _runFlushLoop();
    _activeFlush = future;
    return future.whenComplete(() {
      if (identical(_activeFlush, future)) {
        _activeFlush = null;
      }
    });
  }

  Future<void> _runFlushLoop() async {
    _inFlight = true;
    try {
      while (!_disposed && _page > 0) {
        _dirty = false;
        final now = DateTime.now();
        final activeDelta = _paused ? 0 : now.difference(_lastFlushAt).inSeconds;
        final seconds = (_accumulatedSeconds + (activeDelta > 0 ? activeDelta : 0)).clamp(0, 3600);
        final pageToSend = _page;
        final totalToSend = _totalPages;
        try {
          await api.saveProgress(
            comicId,
            page: pageToSend,
            totalPages: totalToSend,
            seconds: seconds,
          );
          _accumulatedSeconds = 0;
          _lastFlushAt = now;
          lastError = null;
          flushedCount++;
        } on ApiFailure catch (e) {
          // 断网时静默失败，下次翻页或退出时会再试。
          lastError = e.message;
          if (!_dirty) break;
        } catch (e) {
          lastError = e.toString();
          if (!_dirty) break;
        }
        if (!_dirty) break;
      }
    } finally {
      _inFlight = false;
    }
  }

  /// 退出前立即同步：取消防抖、等待在途请求完成，并确保最新翻页落库后再返回。
  Future<void> flushNow() async {
    if (_disposed) return;
    final hadPendingDebounce = _debounce?.isActive ?? false;
    _debounce?.cancel();
    _debounce = null;
    if (hadPendingDebounce) {
      _dirty = true;
    }
    final active = _activeFlush;
    if (active != null) {
      await active;
    }
    if (_dirty && !_disposed && _page > 0) {
      await flush();
    }
  }

  void dispose() {
    final hadPendingDebounce = _debounce?.isActive ?? false;
    _debounce?.cancel();
    _debounce = null;
    if (hadPendingDebounce) {
      _dirty = true;
    }
    if (_dirty && !_disposed && _page > 0 && _activeFlush == null) {
      unawaited(flush());
    }
    _disposed = true;
  }
}
