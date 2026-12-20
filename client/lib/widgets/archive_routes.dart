/// Wenku8 路由动效体系：
/// - `ArchivePaperRoute`：420ms 进 / 320ms 退，点击进入与返回采用原地纸面微升淡入（绝不与封面
///   `PaperCoverFlight` 发生左右拉扯打架）；用户手势边缘右滑返回时自动切回跟手 `CupertinoPageTransition`。
/// - `ArchivePlaneRoute`：340ms 进 / 260ms 退，斜切刀锋平面切入（对齐 Web v7.6 节奏）。
/// - `ReaderFadeRoute`：220ms 进 / 180ms 退，阅读器轻量 GPU 缩放淡入。
library;

import 'package:flutter/cupertino.dart';

import '../data/models.dart';
import '../pages/book_detail_page.dart';
import '../wenku/archive_motion.dart';
import '../wenku/catalog.dart' as wk;
import '../wenku/performance_preferences.dart';
import '../wenku/route_identity.dart';

class ArchivePaperRoute<T> extends CupertinoPageRoute<T> {
  ArchivePaperRoute({
    required super.builder,
    this.reduceMotion = false,
    super.settings,
  });

  final bool reduceMotion;

  @override
  Duration get transitionDuration =>
      reduceMotion ? Duration.zero : const Duration(milliseconds: 420);

  @override
  Duration get reverseTransitionDuration =>
      reduceMotion ? Duration.zero : const Duration(milliseconds: 320);

  @override
  Widget buildPage(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
  ) {
    return RouteIdentity(
      route: this,
      child: ArchiveMotionScope(
        animation: animation,
        enabled: !reduceMotion,
        child: RepaintBoundary(
          child: super.buildPage(context, animation, secondaryAnimation),
        ),
      ),
    );
  }

  @override
  Widget buildTransitions(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (reduceMotion || MediaQuery.disableAnimationsOf(context)) return child;

    // 边缘右滑返回手势期间保留原汁原味的跟手侧滑；
    // 常规点击进入与点返回键走原地纸面淡入微升，让封面 Hero 轨迹顺滑无打架。
    if (popGestureInProgress) {
      return super.buildTransitions(
        context,
        animation,
        secondaryAnimation,
        child,
      );
    }

    final fade = CurvedAnimation(
      parent: animation,
      curve: const Interval(0.0, 0.52, curve: Curves.easeOutCubic),
      reverseCurve: const Interval(0.0, 0.72, curve: Curves.easeInCubic),
    );
    final settle = CurvedAnimation(
      parent: animation,
      curve: const Interval(0.0, 0.65, curve: Curves.easeOutCubic),
      reverseCurve: Curves.easeInCubic,
    );

    return FadeTransition(
      opacity: fade,
      child: AnimatedBuilder(
        animation: settle,
        builder: (context, content) {
          final dy = 12.0 * (1.0 - settle.value);
          if (dy.abs() < 0.1) return content!;
          return Transform.translate(offset: Offset(0, dy), child: content);
        },
        child: child,
      ),
    );
  }
}

class ArchivePlaneRoute<T> extends PageRoute<T> {
  ArchivePlaneRoute({
    required this.builder,
    this.reduceMotion = false,
    super.settings,
  });

  final WidgetBuilder builder;
  final bool reduceMotion;

  @override
  Duration get transitionDuration =>
      reduceMotion ? Duration.zero : const Duration(milliseconds: 340);

  @override
  Duration get reverseTransitionDuration =>
      reduceMotion ? Duration.zero : const Duration(milliseconds: 260);

  @override
  Color? get barrierColor => null;

  @override
  String? get barrierLabel => null;

  @override
  bool get maintainState => true;

  @override
  Widget buildPage(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
  ) {
    return RouteIdentity(
      route: this,
      child: ArchiveMotionScope(
        animation: animation,
        enabled: !reduceMotion,
        child: RepaintBoundary(
          child: builder(context),
        ),
      ),
    );
  }

  @override
  Widget buildTransitions(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (reduceMotion || MediaQuery.disableAnimationsOf(context)) return child;
    return ArchivePlaneTransition(
      animation: animation,
      kind: ArchivePlaneKind.incoming,
      direction: 1,
      child: child,
    );
  }
}

/// 阅读器专用的轻量 GPU 缩放淡入路由（220ms 进 / 180ms 退），
/// 与 `ArchivePaperRoute` 同处一条 Navigator 栈，返回时精准回到 `BookDetailPage`。
class ReaderFadeRoute<T> extends PageRoute<T> {
  ReaderFadeRoute({
    required this.builder,
    this.reduceMotion = false,
    super.settings,
  });

  final WidgetBuilder builder;
  final bool reduceMotion;

  @override
  Duration get transitionDuration =>
      reduceMotion ? Duration.zero : const Duration(milliseconds: 220);

  @override
  Duration get reverseTransitionDuration =>
      reduceMotion ? Duration.zero : const Duration(milliseconds: 180);

  @override
  Color? get barrierColor => null;

  @override
  String? get barrierLabel => null;

  @override
  bool get maintainState => true;

  @override
  Widget buildPage(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
  ) => RepaintBoundary(child: builder(context));

  @override
  Widget buildTransitions(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (reduceMotion || MediaQuery.disableAnimationsOf(context)) return child;
    final curved = CurvedAnimation(
      parent: animation,
      curve: Curves.easeOutCubic,
      reverseCurve: Curves.easeInCubic,
    );
    return FadeTransition(
      opacity: curved,
      child: ScaleTransition(
        scale: Tween<double>(begin: 0.98, end: 1.0).animate(curved),
        child: child,
      ),
    );
  }
}

/// 推入正版 Wenku8 书籍详情页（驱动封面三段式飞入与编辑式裁切入场）。
Future<T?> pushBookDetail<T>(
  BuildContext context, {
  required SeriesGroup series,
  required wk.Novel novel,
  required Object heroTag,
}) {
  final reduceMotion =
      PerformanceScope.reduceMotionOf(context) || MediaQuery.disableAnimationsOf(context);
  return Navigator.of(context).push<T>(
    ArchivePaperRoute<T>(
      reduceMotion: reduceMotion,
      builder: (_) => BookDetailPage(
        series: series,
        novel: novel,
        heroTag: heroTag,
      ),
    ),
  );
}
