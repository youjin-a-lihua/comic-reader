/// Android 原生 `PdfRenderer` 渲染通道：
/// - 全部操作在 Kotlin 单线程串行队列中执行，每页渲染完立刻 `use { close() }`；
/// - 彻底杜绝 Android 单页打开约束冲突（PdfRendererException）与 pdfx 关闭页复用崩溃；
/// - 打开文档时一次性读取全部页面宽高比（<5ms），卷轴模式首帧即有精准高度、零滚动跳动。
library;

import 'package:flutter/services.dart';

import '../data/api_failure.dart';

class NativePdfDocument {
  NativePdfDocument._({
    required this.docId,
    required this.pageCount,
    required this.aspects,
  });

  static const MethodChannel _channel = MethodChannel('app.comicreader.client/pdf');

  final int docId;
  final int pageCount;

  /// 每页的 `width / height` 宽高比（长度 == pageCount）。
  final List<double> aspects;
  bool _closed = false;

  bool get isClosed => _closed;

  static Future<NativePdfDocument> open(String filePath) async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('open', {'path': filePath});
      if (res == null) throw ApiFailure('打开 PDF 失败：引擎无响应');
      final docId = (res['docId'] as num?)?.toInt() ?? -1;
      final pageCount = (res['pageCount'] as num?)?.toInt() ?? 0;
      final rawAspects = (res['aspects'] as List?) ?? const [];
      final aspects = rawAspects
          .map((e) => (e is num && e > 0.1 && e < 10) ? e.toDouble() : 0.72)
          .toList(growable: false);
      if (docId < 0 || pageCount <= 0) {
        throw ApiFailure('PDF 没有可渲染的页面（可能已损坏或需要密码解密）');
      }
      return NativePdfDocument._(
        docId: docId,
        pageCount: pageCount,
        aspects: aspects.length == pageCount
            ? aspects
            : List<double>.filled(pageCount, 0.72, growable: false),
      );
    } on PlatformException catch (e) {
      throw ApiFailure(e.message?.isNotEmpty == true ? '打开 PDF 失败：${e.message}' : '打开 PDF 失败');
    }
  }

  /// 渲染指定页（`pageIndex` 从 0 开始），返回 JPEG 字节。
  Future<Uint8List> renderPage(int pageIndex, {required int widthPx}) async {
    if (_closed) throw ApiFailure('PDF 已关闭');
    try {
      final bytes = await _channel.invokeMethod<Uint8List>('renderPage', {
        'docId': docId,
        'pageIndex': pageIndex,
        'widthPx': widthPx,
      });
      if (bytes == null || bytes.isEmpty) {
        throw ApiFailure('第 ${pageIndex + 1} 页渲染为空');
      }
      return bytes;
    } on PlatformException catch (e) {
      throw ApiFailure(e.message?.isNotEmpty == true ? e.message! : '渲染第 ${pageIndex + 1} 页失败');
    }
  }

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    try {
      await _channel.invokeMethod<void>('close', {'docId': docId});
    } catch (_) {}
  }
}
