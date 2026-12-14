/// 把 comic-reader 的系列/单本适配成 Wenku8_Flutter 的 `Novel` 模型，
/// 并把封面接到我们后端的鉴权接口上。
library;

import 'package:flutter/material.dart';

import '../data/comic_api.dart';
import '../data/models.dart';
import '../wenku/catalog.dart' as wk;
import 'auth_cover.dart';

/// 归档编号：把 12 位 hex id 稳定映射成正整数（参考实现的书号是 int）。
int wenkuIdOf(String comicId) {
  final hex = comicId.replaceAll(RegExp(r'[^0-9a-fA-F]'), '').padRight(12, '0').substring(0, 12);
  return int.tryParse(hex, radix: 16) ?? 1;
}

/// 把参考实现的封面加载接到我们的后端（绑定 api + 装 loader，幂等）。
void installWenkuCoverLoader(ComicApi api) {
  bindCoverApi(api);
  installLegacyCoverLoader();
}

/// 系列 → Novel（一个系列在书架上是一本「书」，章节=各卷）。
wk.Novel novelFromSeries(SeriesGroup series, {required ComicApi api, required Color accent}) {
  final first = series.first;
  final id = wenkuIdOf(first.id);
  final url = api.coverUrl(first);
  registerCoverUrl(id, url);

  final chapters = <wk.NovelChapter>[];
  for (final item in series.items) {
    chapters.add(
      wk.NovelChapter(
        item.displayTitle,
        '',
        id: wenkuIdOf(item.id),
      ),
    );
  }

  return wk.Novel(
    id: id,
    title: series.title,
    author: first.authors.isNotEmpty ? first.authors.first : '佚名',
    genre: series.tags.isNotEmpty ? series.tags.first : '漫画',
    summary: first.series.isNotEmpty ? first.series : first.name,
    colors: [accent, Color.alphaBlend(Colors.black.withValues(alpha: 0.25), accent)],
    coverUrl: url,
    chapters: chapters,
    chapterCount: series.items.length,
    isComplete: true,
    lastUpdate: first.mtime,
  );
}

/// 从 Novel 反查我们自己的单本（书架点开时用）。
Map<int, SeriesGroup> seriesIndex(List<SeriesGroup> series) => {
  for (final s in series) wenkuIdOf(s.first.id): s,
};
