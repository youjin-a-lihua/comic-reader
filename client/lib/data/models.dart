/// 数据模型：与服务端 `/api/library`、`/api/search`、`/api/progress-summary`、`/api/ranking` 对齐。
///
/// 字段来自 2026-12-07 对 6768 测试实例的实际响应（比企划书多了 artists /
/// source / sourceId / isTranslated / bookmarked，缺了 progress.bookmarked），
/// 因此所有可选字段都做了容错解析。
library;

import 'dart:convert';

/// 顶层函数：在 compute() 的 isolate 里解析 2MB 书库 JSON，避免掉帧。
LibraryData parseLibraryJson(String raw) {
  final decoded = jsonDecode(raw);
  if (decoded is! Map) {
    throw const FormatException('书库响应不是 JSON 对象');
  }
  return LibraryData.fromJson(decoded.cast<String, dynamic>());
}

/// 顶层函数：在 isolate 里解析搜索/单本列表。
List<ComicItem> parseComicListJson(String raw) {
  final decoded = jsonDecode(raw);
  if (decoded is! List) return const <ComicItem>[];
  return decoded
      .whereType<Map>()
      .map((e) => ComicItem.fromJson(e.cast<String, dynamic>()))
      .toList();
}

int _asInt(Object? v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  if (v is String) return int.tryParse(v) ?? 0;
  return 0;
}

double _asDouble(Object? v) {
  if (v is double) return v;
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v) ?? 0.0;
  return 0.0;
}

String _asString(Object? v) => v == null ? '' : v.toString();

List<String> _asStringList(Object? v) {
  if (v is List) return v.map(_asString).where((e) => e.isNotEmpty).toList();
  return const <String>[];
}

/// 阅读进度。`page` 为 1 起的页码。
class ProgressInfo {
  const ProgressInfo({
    required this.page,
    required this.totalPages,
    this.updatedAt,
    this.seconds = 0,
    this.bookmarked = false,
  });

  final int page;
  final int totalPages;
  final String? updatedAt;
  final int seconds;
  final bool bookmarked;

  static ProgressInfo? tryParse(Object? json) {
    if (json is! Map) return null;
    final page = _asInt(json['page']);
    if (page <= 0) return null;
    return ProgressInfo(
      page: page,
      totalPages: _asInt(json['totalPages']),
      updatedAt: json['updatedAt']?.toString(),
      seconds: _asInt(json['seconds']),
      bookmarked: json['bookmarked'] == true,
    );
  }

  Map<String, dynamic> toJson() => {
    'page': page,
    'totalPages': totalPages,
    'updatedAt': updatedAt,
    'seconds': seconds,
    'bookmarked': bookmarked,
  };

  /// 0~1 的阅读比例，用于卡片上的细进度条。
  double get ratio {
    if (totalPages <= 0) return 0;
    return (page / totalPages).clamp(0.0, 1.0);
  }

  ProgressInfo copyWith({int? page, int? totalPages, int? seconds}) => ProgressInfo(
    page: page ?? this.page,
    totalPages: totalPages ?? this.totalPages,
    updatedAt: updatedAt,
    seconds: seconds ?? this.seconds,
    bookmarked: bookmarked,
  );
}

/// 单本（一个文件）。`id` 是 12 位 hex，所有后续接口都用它。
class ComicItem {
  const ComicItem({
    required this.id,
    required this.name,
    required this.label,
    required this.volumeNo,
    required this.ext,
    required this.series,
    required this.type,
    required this.tags,
    required this.authors,
    required this.size,
    required this.pageCount,
    required this.mtime,
    required this.hasCover,
    required this.coverV,
    required this.bookmarked,
    this.progress,
  });

  final String id;

  /// 完整文件名，很长，列表卡片截断显示。
  final String name;

  /// 选集里用的短名。
  final String label;

  /// 合集内的卷号，可能为空字符串。
  final String volumeNo;

  /// pdf | cbz | cbr | epub
  final String ext;
  final String series;

  /// comic | novel
  final String type;
  final List<String> tags;
  final List<String> authors;
  final int size;

  /// PDF 服务端不统计（恒为 0），要用 PDF 库自己读。
  final int pageCount;
  final String mtime;
  final bool hasCover;

  /// 封面缓存版本号，作 URL 参数用，换封面后旧缓存自然失效。
  final int coverV;
  final bool bookmarked;
  final ProgressInfo? progress;

  factory ComicItem.fromJson(Map<String, dynamic> json) => ComicItem(
    id: _asString(json['id']),
    name: _asString(json['name']),
    label: _asString(json['label']),
    volumeNo: _asString(json['volumeNo']),
    ext: _asString(json['ext']).toLowerCase(),
    series: _asString(json['series']),
    type: _asString(json['type']).isEmpty ? 'comic' : _asString(json['type']),
    tags: _asStringList(json['tags']),
    // 服务端有些条目作者是 'N/A' 占位，别显示成一屏 N/A。
    authors: _asStringList(json['authors']).where((a) => a.trim().toUpperCase() != 'N/A').toList(),
    size: _asInt(json['size']),
    pageCount: _asInt(json['pageCount']),
    mtime: _asString(json['mtime']),
    hasCover: json['hasCover'] == true,
    coverV: _asInt(json['coverV']),
    bookmarked: json['bookmarked'] == true,
    progress: ProgressInfo.tryParse(json['progress']),
  );

  bool get isPdf => ext == 'pdf';
  bool get isArchive => ext == 'cbz' || ext == 'cbr';
  bool get isEpub => ext == 'epub';
  bool get isNovel => type == 'novel';

  /// 卡片主标题：优先用短标签，兜底截断的文件名。
  String get displayTitle {
    if (label.isNotEmpty) return label;
    if (series.isNotEmpty) return series;
    return name;
  }

  ComicItem copyWith({ProgressInfo? progress, bool? bookmarked}) => ComicItem(
    id: id,
    name: name,
    label: label,
    volumeNo: volumeNo,
    ext: ext,
    series: series,
    type: type,
    tags: tags,
    authors: authors,
    size: size,
    pageCount: pageCount,
    mtime: mtime,
    hasCover: hasCover,
    coverV: coverV,
    bookmarked: bookmarked ?? this.bookmarked,
    progress: progress ?? this.progress,
  );
}

/// 服务端已经把同一部作品的多个卷合并成一个系列，客户端不要再合并。
class SeriesGroup {
  const SeriesGroup({required this.name, required this.count, required this.items});

  final String name;
  final int count;
  final List<ComicItem> items;

  factory SeriesGroup.fromJson(Map<String, dynamic> json) => SeriesGroup(
    name: _asString(json['name']),
    count: _asInt(json['count']),
    items: (json['items'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => ComicItem.fromJson(e.cast<String, dynamic>()))
        .toList(),
  );

  bool get isEmpty => items.isEmpty;

  ComicItem get first => items.first;

  String get title {
    if (name.isNotEmpty) return name;
    return items.isEmpty ? '' : first.displayTitle;
  }

  /// 系列内所有卷的最新修改时间（用于「按最新」排序与「最新入库」书架）。
  String get latestMtime {
    var best = '';
    for (final it in items) {
      if (it.mtime.compareTo(best) > 0) best = it.mtime;
    }
    return best;
  }

  /// 系列里最近读过的进度（用于卡片进度条）。
  ProgressInfo? get progress {
    ProgressInfo? best;
    for (final it in items) {
      final p = it.progress;
      if (p == null) continue;
      if (best == null || (p.updatedAt ?? '').compareTo(best.updatedAt ?? '') > 0) {
        best = p;
      }
    }
    return best;
  }

  List<String> get tags {
    final seen = <String>{};
    final out = <String>[];
    for (final it in items.take(3)) {
      for (final t in it.tags) {
        if (seen.add(t)) out.add(t);
      }
    }
    return out;
  }
}

/// `/api/library?all=1` 的完整响应。
class LibraryData {
  const LibraryData({
    required this.series,
    required this.total,
    required this.types,
    required this.version,
    required this.recent,
    required this.recentLabel,
  });

  final List<SeriesGroup> series;
  final int total;
  final Map<String, int> types;
  final String version;

  /// 最近添加，服务端给的是扁平数组（企划书写“按天分组”，实际不是）。
  final List<ComicItem> recent;
  final String recentLabel;

  factory LibraryData.fromJson(Map<String, dynamic> json) {
    final rawTypes = json['types'];
    final types = <String, int>{};
    if (rawTypes is Map) {
      rawTypes.forEach((k, v) => types[k.toString()] = _asInt(v));
    }
    return LibraryData(
      series: (json['series'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => SeriesGroup.fromJson(e.cast<String, dynamic>()))
          .where((s) => s.items.isNotEmpty)
          .toList(),
      total: _asInt(json['total']),
      types: types,
      version: _asString(json['version']),
      recent: (json['recent'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => ComicItem.fromJson(e.cast<String, dynamic>()))
          .toList(),
      recentLabel: _asString(json['recentLabel']),
    );
  }

  int countOf(String type) => types[type] ?? 0;
}

/// `/api/ranking` 单条排行项。
class RankingEntry {
  const RankingEntry({
    required this.id,
    required this.name,
    required this.type,
    required this.views,
    required this.likes,
    required this.score,
    required this.lastView,
    required this.hasCover,
    required this.coverV,
  });

  final String id;
  final String name;
  final String type;
  final int views;
  final int likes;
  final double score;
  final String lastView;
  final bool hasCover;
  final int coverV;

  factory RankingEntry.fromJson(Map<String, dynamic> json) => RankingEntry(
    id: _asString(json['id']),
    name: _asString(json['name']),
    type: _asString(json['type']).isEmpty ? 'comic' : _asString(json['type']),
    views: _asInt(json['views']),
    likes: _asInt(json['likes']),
    score: _asDouble(json['score']),
    lastView: _asString(json['lastView']),
    hasCover: json['hasCover'] == true,
    coverV: _asInt(json['coverV']),
  );
}

/// `/api/ranking` 周榜与总榜响应。
class RankingData {
  const RankingData({required this.weekly, required this.allTime});

  final List<RankingEntry> weekly;
  final List<RankingEntry> allTime;

  factory RankingData.fromJson(Map<String, dynamic> json) => RankingData(
    weekly: (json['weekly'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => RankingEntry.fromJson(e.cast<String, dynamic>()))
        .where((e) => e.id.isNotEmpty)
        .toList(),
    allTime: ((json['allTime'] ?? json['all_time']) as List? ?? const [])
        .whereType<Map>()
        .map((e) => RankingEntry.fromJson(e.cast<String, dynamic>()))
        .where((e) => e.id.isNotEmpty)
        .toList(),
  );
}
