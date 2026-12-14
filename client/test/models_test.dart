import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';

import 'package:client/data/models.dart';

void main() {
  group('ProgressInfo', () {
    test('解析服务端进度并算比例', () {
      final p = ProgressInfo.tryParse({'page': 12, 'totalPages': 35, 'seconds': 320});
      expect(p, isNotNull);
      expect(p!.page, 12);
      expect(p.totalPages, 35);
      expect(p.ratio, closeTo(12 / 35, 1e-6));
    });

    test('page 为 0 / 缺失时当没有进度', () {
      expect(ProgressInfo.tryParse(null), isNull);
      expect(ProgressInfo.tryParse({'page': 0, 'totalPages': 10}), isNull);
      expect(ProgressInfo.tryParse('oops'), isNull);
    });

    test('totalPages 为 0 时比例是 0，不是 NaN', () {
      final p = ProgressInfo.tryParse({'page': 3, 'totalPages': 0})!;
      expect(p.ratio, 0);
    });
  });

  group('书库解析', () {
    const raw = '''
    {
      "series": [
        {"name": "某系列", "count": 2, "items": [
          {"id":"aaaaaaaaaaaa","name":"[组] 某系列 1 [中文]","label":"某系列 1","volumeNo":"1",
           "ext":"pdf","series":"某系列","type":"comic","tags":["中文"],"authors":["作者"],
           "size":1024,"pageCount":0,"mtime":"2026-12-02T13:00:00.000Z",
           "hasCover":true,"coverV":1795321507,
           "progress":{"page":12,"totalPages":35,"seconds":320,"updatedAt":"2026-12-03T00:00:00Z","bookmarked":false}},
          {"id":"bbbbbbbbbbbb","name":"[组] 某系列 2 [中文]","label":"某系列 2","volumeNo":"2",
           "ext":"cbz","series":"某系列","type":"comic","tags":["中文"],"authors":["作者"],
           "size":2048,"pageCount":18,"mtime":"2026-12-02T13:00:00.000Z",
           "hasCover":false,"coverV":0,"progress":null}
        ]}
      ],
      "total": 2,
      "recent": [],
      "recentLabel": "今日添加 (0 本)",
      "version": "abc",
      "types": {"comic": 2, "novel": 0}
    }
    ''';

    test('系列折叠 + 字段容错', () {
      final data = parseLibraryJson(raw);
      expect(data.series.length, 1);
      expect(data.series.first.count, 2);
      expect(data.series.first.title, '某系列');
      expect(data.total, 2);
      expect(data.countOf('comic'), 2);
      expect(data.series.first.first.isPdf, isTrue);
      expect(data.series.first.items.last.isArchive, isTrue);
      expect(data.series.first.items.last.isEpub, isFalse);
    });

    test('系列进度取最新的一本', () {
      final series = parseLibraryJson(raw).series.first;
      final p = series.progress;
      expect(p, isNotNull);
      expect(p!.page, 12);
      expect(series.first.displayTitle, '某系列 1');
    });

    test('搜索结果是扁平数组', () {
      final items = parseComicListJson(jsonEncode([
        {'id': 'cccccccccccc', 'name': 'n', 'ext': 'pdf', 'type': 'comic', 'series': 's'},
      ]));
      expect(items.length, 1);
      expect(items.first.ext, 'pdf');
      expect(items.first.progress, isNull);
    });
  });
}
