/// 打开阅读器的统一入口：按扩展名分流，使用 ReaderFadeRoute（220ms/180ms）保持与详情页同栈。
library;

import 'package:flutter/material.dart';

import '../data/models.dart';
import '../reader/cbz_reader_page.dart';
import '../reader/pdf_reader_page.dart';
import '../wenku/performance_preferences.dart';
import '../widgets/archive_routes.dart';

Future<void> openReader(BuildContext context, ComicItem item) async {
  if (item.isEpub) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        const SnackBar(content: Text('EPUB 阅读器还没做（第二阶段），这本可以先在网页端看')),
      );
    return;
  }
  final reduceMotion =
      PerformanceScope.reduceMotionOf(context) || MediaQuery.disableAnimationsOf(context);
  if (item.isPdf) {
    await Navigator.of(context).push<void>(
      ReaderFadeRoute<void>(
        reduceMotion: reduceMotion,
        builder: (_) => PdfReaderPage(item: item),
      ),
    );
    return;
  }
  if (item.isArchive) {
    await Navigator.of(context).push<void>(
      ReaderFadeRoute<void>(
        reduceMotion: reduceMotion,
        builder: (_) => CbzReaderPage(item: item),
      ),
    );
    return;
  }
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text('不支持的格式：${item.ext}')));
}
