/// 阅读进度上报（防抖 + 串行 `_dirty` 队列 + 失败恢复 + 前台毫秒精准计时）：
/// - `start()` 不在打开时回写旧页，避免覆盖其他设备的新进度；
/// - 在途请求期间的新翻页自动置 `_dirty = true`，当前请求完成后追发最新页；
/// - 网络失败时恢复 `_dirty = true` 并暂停热循环，待下次翻页或退出 `flushNow()` 重试；
/// - 前台活跃时间用毫秒累加器，跨在途请求暂停/恢复也不会错算阅读秒数。
library;

import 'dart:async';

import '../data/api_failure.dart';
import '../data/comic_api.dart';

class ReadingProgressTracker {
  ReadingProgressTracker({
    required this.api,
    required this.comicId,
    required int page,
    int totalPages = 0,
  }) : _page = page,
       _totalPages = totalPages,
       _lastSavedPage = 0,
       _lastSavedTotal = 0,
       _activeSince = DateTime.now();

  final ComicApi api;
  final String comicId;

  int _page;
  int _totalPages;
  int _lastSavedPage;
  int _lastSavedTotal;

  Timer? _debounce;
  bool _dirty = false;
  bool _hasUserUpdate = false;
  bool _disposed = false;
  bool _paused = false;
  DateTime? _activeSince;
  int _activeMs = 0;
  Future<void>? _activeFlush;

  String? lastError;
  int flushedCount = 0;

  int get page => _page;
  int get totalPages => _totalPages;

  void start() {
    if (_disposed) return;
    _paused = false;
    _activeSince = DateTime.now();
    _activeMs = 0;
  }

  void setPaused(bool paused) {
    if (_disposed || _paused == paused) return;
    final now = DateTime.now();
    if (paused) {
      if (_activeSince != null) {
        final delta = now.difference(_activeSince!).inMilliseconds;
        if (delta > 0) _activeMs += delta;
        _activeSince = null;
      }
      _paused = true;
    } else {
      _paused = false;
      _activeSince = now;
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
    _debounce = Timer(const Duration(milliseconds: 800), () => unawaited(_ensureFlushLoop()));
  }

  int _takeActiveSeconds() {
    final now = DateTime.now();
    if (!_paused && _activeSince != null) {
      final delta = now.difference(_activeSince!).inMilliseconds;
      if (delta > 0) _activeMs += delta;
      _activeSince = now;
    }
    final secs = _activeMs ~/ 1000;
    _activeMs -= secs * 1000;
    return secs.clamp(0, 3600);
  }

  void _restoreActiveSeconds(int secs) {
    if (secs > 0) _activeMs += secs * 1000;
  }

  Future<void> _ensureFlushLoop() {
    final running = _activeFlush;
    if (running != null) return running;
    final loop = _runFlushLoop();
    _activeFlush = loop;
    return loop.whenComplete(() {
      if (identical(_activeFlush, loop)) _activeFlush = null;
    });
  }

  Future<void> _runFlushLoop() async {
    while (!_disposed && _dirty && _page > 0) {
      _dirty = false;
      final pageToSend = _page;
      final totalToSend = _totalPages;
      final seconds = _takeActiveSeconds();
      try {
        await api.saveProgress(
          comicId,
          page: pageToSend,
          totalPages: totalToSend,
          seconds: seconds,
        );
        _lastSavedPage = pageToSend;
        _lastSavedTotal = totalToSend;
        lastError = null;
        flushedCount++;
      } on ApiFailure catch (e) {
        lastError = e.message;
        _restoreActiveSeconds(seconds);
        // 失败恢复 _dirty 以便下次翻页或退出时重试，同时 break 防止断网热循环。
        _dirty = true;
        break;
      } catch (e) {
        lastError = e.toString();
        _restoreActiveSeconds(seconds);
        _dirty = true;
        break;
      }
    }
  }

  /// 退出阅读前同步补发：如有未落库页码或失败脏数据则立即尝试一次。
  Future<void> flushNow() async {
    if (_disposed) return;
    final hadTimer = _debounce?.isActive ?? false;
    _debounce?.cancel();
    final needsSync = _dirty ||
        hadTimer ||
        (_hasUserUpdate && (_page != _lastSavedPage || _totalPages != _lastSavedTotal));
    if (needsSync && _page > 0) {
      _dirty = true;
    }
    final active = _activeFlush;
    if (active != null) {
      await active;
    }
    if (!_disposed && _dirty && _page > 0) {
      await _ensureFlushLoop();
    }
  }

  void dispose() {
    if (_disposed) return;
    _debounce?.cancel();
    final needsFinal = _dirty ||
        (_hasUserUpdate && (_page != _lastSavedPage || _totalPages != _lastSavedTotal));
    if (needsFinal && _page > 0 && _activeFlush == null) {
      final p = _page;
      final t = _totalPages;
      final s = _takeActiveSeconds();
      unawaited(
        api.saveProgress(comicId, page: p, totalPages: t, seconds: s).catchError((_) => null),
      );
    }
    _disposed = true;
  }
}
