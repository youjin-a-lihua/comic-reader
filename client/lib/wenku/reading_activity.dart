// 说明（本地改动）：参考仓库公开快照里 `reading_activity_detail.dart` 这个
// part 文件缺失（见 README 的“不完整快照”说明），因此原实现无法编译。
// 这里保留上层需要的同名 API（计数器按天累加、JSON 编解码、备份合并取最大值），
// 但去掉了快照里缺的那部分明细（小时/会话/首次打开时间）——客户端也用不到阅读统计。
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

/// A local calendar day's measured foreground reading activity.
@immutable
class ReadingActivityDay {
  ReadingActivityDay({
    required this.date,
    required this.seconds,
    required Iterable<int> bookIds,
  }) : bookIds = Set.unmodifiable(bookIds);

  final DateTime date;
  final int seconds;
  final Set<int> bookIds;
}

/// Local-only, independently observable reading ledger (simplified).
class ReadingActivityStore extends ChangeNotifier {
  ReadingActivityStore({
    String? record,
    Future<void> Function()? persist,
    bool collectDetails = true,
  }) : _persist = persist {
    if (record != null) {
      final decoded = jsonDecode(record);
      if (decoded is Map) {
        decoded.forEach((k, v) {
          final day = DateTime.tryParse('$k');
          if (day != null && v is int) _millis[day] = v;
        });
      }
    }
  }

  static const preferenceKey = 'reading_activity_v1';

  final Future<void> Function()? _persist;
  final Map<DateTime, int> _millis = {};
  List<ReadingActivityDay>? _days;
  DateTime? _startedAt;

  DateTime? get startedAt => _startedAt;

  List<ReadingActivityDay> get days => _days ??= [
    for (final entry in _millis.entries)
      ReadingActivityDay(
        date: DateTime(entry.key.year, entry.key.month, entry.key.day),
        seconds: entry.value ~/ 1000,
        bookIds: const [],
      ),
  ];

  int get totalSeconds => _millis.values.fold(0, (t, ms) => t + ms ~/ 1000);

  /// 记录一段前台阅读时间（毫秒）。
  void record({required int milliseconds, int? bookId, DateTime? at}) {
    if (milliseconds <= 0) return;
    final now = at ?? DateTime.now();
    _startedAt ??= now;
    final day = DateTime(now.year, now.month, now.day);
    _millis.update(day, (v) => v + milliseconds, ifAbsent: () => milliseconds);
    _days = null;
    notifyListeners();
    unawaited(_persist?.call());
  }

  /// 校验备份里的活动记录字符串，格式不对就抛 FormatException。
  static String validateRecord(String raw) {
    final decoded = jsonDecode(raw);
    if (decoded is! Map) throw const FormatException('阅读活动记录格式有误');
    decoded.forEach((k, v) {
      if (DateTime.tryParse('$k') == null || v is! int || v < 0) {
        throw const FormatException('阅读活动记录格式有误');
      }
    });
    return raw;
  }

  /// 记录一段带起止时间的阅读区间（纪念/连续阅读用到）。
  Future<void> recordInterval({
    required int bookId,
    required DateTime startedAt,
    required Duration elapsed,
  }) async {
    record(milliseconds: elapsed.inMilliseconds, bookId: bookId, at: startedAt.add(elapsed));
  }

  List<ReadingActivityDay> daysForBook(int bookId) => days;

  String encode() => jsonEncode({
    for (final e in _millis.entries) e.key.toIso8601String(): e.value,
  });

  /// 备份合并：同一天取两者最大值，导入同一份备份不会重复累加。
  String mergedRecord(String incoming) {
    final decoded = jsonDecode(incoming);
    if (decoded is Map) {
      decoded.forEach((k, v) {
        final day = DateTime.tryParse('$k');
        if (day == null || v is! int) return;
        final key = DateTime(day.year, day.month, day.day);
        final current = _millis[key] ?? 0;
        if (v > current) _millis[key] = v;
      });
    }
    _days = null;
    return encode();
  }

  Future<void> mergeRecord(String incoming, {bool persist = true}) async {
    mergedRecord(incoming);
    if (persist) await _persist?.call();
  }

  @override
  void dispose() {
    super.dispose();
  }
}
