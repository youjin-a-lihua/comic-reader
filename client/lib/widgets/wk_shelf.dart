/// 立体书架：把当前页的系列画成一排「立」在搁板上的书。
///
/// 只是视觉复刻（透视 + 草面书脊 + 拉开距离的封面），交互保持简单：
/// 左右拖动浏览，点一本打开选集。
library;

import 'package:flutter/material.dart';

import '../data/models.dart';
import '../design/wk_scope.dart';
import 'comic_cover.dart';

class WkShelf extends StatefulWidget {
  const WkShelf({
    super.key,
    required this.series,
    required this.onTap,
    this.height = 262,
  });

  final List<SeriesGroup> series;
  final void Function(SeriesGroup) onTap;
  final double height;

  @override
  State<WkShelf> createState() => _WkShelfState();
}

class _WkShelfState extends State<WkShelf> {
  final _controller = ScrollController();
  double _offset = 0;

  static const double _bookWidth = 132; // 书脊 + 透视封面的总投影宽度
  static const double _coverWidth = 100;
  static const double _coverHeight = 148;

  @override
  void initState() {
    super.initState();
    _controller.addListener(() {
      if (mounted) setState(() => _offset = _controller.offset);
    });
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    const ledgeTop = 214.0;

    return SizedBox(
      height: widget.height,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          // 搁板
          Positioned(
            left: 0,
            right: 0,
            top: ledgeTop,
            child: Container(
              height: 1,
              color: c.lineStrong,
              margin: const EdgeInsets.symmetric(horizontal: 8),
            ),
          ),
          // 书
          Positioned.fill(
            child: ListView.builder(
              controller: _controller,
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.only(left: 8, right: 24),
              itemCount: widget.series.length,
              itemBuilder: (context, index) {
                final s = widget.series[index];
                // 越靠近屏幕中央的书抬得越高，做出「波浪」感。
                final centerX = _bookWidth * index + _bookWidth / 2 - _offset + 8;
                final screenW = MediaQuery.sizeOf(context).width;
                final dist = ((centerX - screenW / 2) / screenW).clamp(-1.0, 1.0);
                final lift = (1 - dist.abs()) * 12;
                final tilt = dist * 0.28;
                return _Book(
                  series: s,
                  lift: lift,
                  tilt: tilt,
                  width: _bookWidth,
                  coverWidth: _coverWidth,
                  coverHeight: _coverHeight,
                  ledgeTop: ledgeTop,
                  onTap: () => widget.onTap(s),
                );
              },
            ),
          ),
          // 两侧渐隐，模拟远处的书淡出
          Positioned(
            left: 0,
            top: 0,
            bottom: 0,
            width: 24,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [c.bg, c.bg.withValues(alpha: 0)],
                    begin: Alignment.centerLeft,
                    end: Alignment.centerRight,
                  ),
                ),
              ),
            ),
          ),
          Positioned(
            right: 0,
            top: 0,
            bottom: 0,
            width: 24,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [c.bg.withValues(alpha: 0), c.bg],
                    begin: Alignment.centerLeft,
                    end: Alignment.centerRight,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Book extends StatelessWidget {
  const _Book({
    required this.series,
    required this.lift,
    required this.tilt,
    required this.width,
    required this.coverWidth,
    required this.coverHeight,
    required this.ledgeTop,
    required this.onTap,
  });

  final SeriesGroup series;
  final double lift;
  final double tilt;
  final double width;
  final double coverWidth;
  final double coverHeight;
  final double ledgeTop;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final item = series.first;
    final spineWidth = width - coverWidth;

    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: SizedBox(
        width: width,
        height: ledgeTop + 8,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            // 地面投影
            Positioned(
              left: 10,
              right: 4,
              bottom: 0,
              child: Container(
                height: 10,
                decoration: BoxDecoration(
                  gradient: RadialGradient(
                    colors: [Colors.black.withValues(alpha: 0.22), Colors.black.withValues(alpha: 0)],
                  ),
                ),
              ),
            ),
            Positioned(
              left: 0,
              bottom: 6 + lift,
              child: Transform(
                alignment: Alignment.bottomLeft,
                // 先给透视，再后退一段再绕 Y 转，才能看出书脊+封面的立体感
                transform: Matrix4.identity()
                  ..setEntry(3, 2, 0.0016)
                  ..translate(0.0, 0.0, -46.0)
                  ..rotateZ(tilt * 0.05)
                  ..rotateY(-0.52 - tilt * 0.08),
                child: SizedBox(
                  width: width,
                  height: coverHeight,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // 书脊
                      Container(
                        width: spineWidth + 6,
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.centerLeft,
                            end: Alignment.centerRight,
                            colors: [
                              c.volSpine,
                              Color.alphaBlend(c.accent.withValues(alpha: 0.10), c.volSpine),
                              c.volSpine,
                            ],
                          ),
                          border: Border(
                            left: BorderSide(color: c.volLine, width: 0.5),
                            top: BorderSide(color: c.volLine, width: 0.5),
                            bottom: BorderSide(color: c.volLine, width: 0.5),
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 3),
                          child: RotatedBox(
                            quarterTurns: 3,
                            child: Text(
                              _spineLabel(series),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textAlign: TextAlign.center,
                              style: TextStyle(fontSize: 10, height: 1.1, color: c.ink.withValues(alpha: 0.82)),
                            ),
                          ),
                        ),
                      ),
                      // 封面（略带透视）
                      Expanded(
                        child: Container(
                          decoration: BoxDecoration(
                            color: c.volFace,
                            border: Border(
                              top: BorderSide(color: c.volLine, width: 0.5),
                              right: BorderSide(color: c.volLine, width: 0.5),
                              bottom: BorderSide(color: c.volLine, width: 0.5),
                            ),
                            boxShadow: c.shadowCover,
                          ),
                          child: ClipRect(
                            child: FittedBox(
                              fit: BoxFit.cover,
                              child: SizedBox(
                                width: coverWidth,
                                height: coverHeight,
                                child: ComicCover(
                                  item: item,
                                  borderRadius: 0,
                                  enforceAspect: false,
                                  memCacheWidth: 320,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _spineLabel(SeriesGroup s) {
    final no = s.first.volumeNo.isNotEmpty ? s.first.volumeNo : (s.items.length > 1 ? '${s.items.length}' : '');
    return s.title + (no.isEmpty ? '' : '  $no');
  }
}
