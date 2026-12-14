/// 应用外壳：纸面主题 + 登录态路由 + WkScope（设计令牌）+ AppTonalColors 注入。
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'data/models.dart';
import 'design/wk_scope.dart';
import 'design/wk_tokens.dart';
import 'pages/archive_home_page.dart';
import 'pages/login_page.dart';
import 'pages/search_page.dart';
import 'pages/splash_page.dart';
import 'reader/cbz_reader_page.dart';
import 'reader/pdf_reader_page.dart';
import 'state/session.dart';
import 'wenku/app_palette.dart';
import 'wenku/archive_motion.dart';

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref.listen<SessionState>(sessionProvider, (previous, next) {
    if (previous?.status != next.status) refresh.value++;
  });
  ref.onDispose(refresh.dispose);

  return GoRouter(
    initialLocation: '/library',
    refreshListenable: refresh,
    redirect: (context, state) {
      final status = ref.read(sessionProvider).status;
      final location = state.matchedLocation;
      final atLogin = location == '/login';
      final atSplash = location == '/splash';

      if (status == SessionStatus.booting) return atSplash || atLogin ? null : '/splash';
      if (status == SessionStatus.signedOut) return atLogin ? null : '/login';
      if (atLogin || atSplash) return '/library';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (context, state) => const SplashPage()),
      GoRoute(path: '/login', builder: (context, state) => const LoginPage()),
      GoRoute(path: '/library', builder: (context, state) => const ArchiveHomePage()),
      GoRoute(
        path: '/search',
        pageBuilder: (context, state) => CustomTransitionPage<void>(
          key: state.pageKey,
          transitionDuration: const Duration(milliseconds: 400),
          reverseTransitionDuration: const Duration(milliseconds: 300),
          child: const SearchPage(),
          transitionsBuilder: (context, animation, secondaryAnimation, child) {
            if (MediaQuery.disableAnimationsOf(context)) return child;
            return ArchivePlaneTransition(
              animation: animation,
              kind: ArchivePlaneKind.incoming,
              direction: 1,
              child: ArchiveMotionScope(
                animation: animation,
                child: child,
              ),
            );
          },
        ),
      ),
      GoRoute(
        path: '/read/pdf/:id',
        pageBuilder: (context, state) {
          final item = state.extra;
          final child = item is! ComicItem ? const _MissingItemPage() : PdfReaderPage(item: item);
          return _readerTransitionPage(key: state.pageKey, child: child);
        },
      ),
      GoRoute(
        path: '/read/cbz/:id',
        pageBuilder: (context, state) {
          final item = state.extra;
          final child = item is! ComicItem ? const _MissingItemPage() : CbzReaderPage(item: item);
          return _readerTransitionPage(key: state.pageKey, child: child);
        },
      ),
    ],
  );
});

CustomTransitionPage<void> _readerTransitionPage({
  required LocalKey key,
  required Widget child,
}) {
  return CustomTransitionPage<void>(
    key: key,
    transitionDuration: const Duration(milliseconds: 220),
    reverseTransitionDuration: const Duration(milliseconds: 180),
    child: child,
    transitionsBuilder: (context, animation, secondaryAnimation, child) {
      if (MediaQuery.disableAnimationsOf(context)) return child;
      final opacity = animation.drive(CurveTween(curve: Curves.easeOutCubic));
      final scale = animation.drive(
        Tween<double>(begin: 0.98, end: 1.0).chain(CurveTween(curve: Curves.easeOutCubic)),
      );
      return FadeTransition(
        opacity: opacity,
        child: ScaleTransition(scale: scale, child: child),
      );
    },
  );
}

class ComicReaderApp extends ConsumerWidget {
  const ComicReaderApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    final colors = ref.watch(wkColorsProvider);

    final overlay = SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: colors.dark ? Brightness.light : Brightness.dark,
      statusBarBrightness: colors.dark ? Brightness.dark : Brightness.light,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarIconBrightness: colors.dark ? Brightness.light : Brightness.dark,
    );

    return MaterialApp.router(
      title: '鸽子漫画',
      debugShowCheckedModeBanner: false,
      theme: _materialTheme(colors),
      builder: (context, child) => AnnotatedRegion<SystemUiOverlayStyle>(
        value: overlay,
        child: WkScope(
          colors: colors,
          type: WkType(colors),
          child: child ?? const SizedBox.shrink(),
        ),
      ),
      routerConfig: router,
    );
  }
}

/// Material 主题与 WkColors / 莫奈色板 / AppTonalColors 保持一致，
/// 使 Wenku8 动效控件与原生对话框自动响应明暗与 6 套主色。
ThemeData _materialTheme(WkColors c) {
  final brightness = c.dark ? Brightness.dark : Brightness.light;
  final colorScheme = ColorScheme.fromSeed(
    seedColor: c.accent,
    brightness: brightness,
  ).copyWith(
    surface: c.surface,
    surfaceContainerLow: c.bg,
    surfaceContainer: c.surface2,
    surfaceContainerHigh: c.raised,
    surfaceContainerHighest: c.raisedHi,
    onSurface: c.ink,
    onSurfaceVariant: c.muted,
    primary: c.accent,
    onPrimary: c.onAccent,
    outlineVariant: c.line,
    outline: c.lineStrong,
    surfaceTint: Colors.transparent,
  );
  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    scaffoldBackgroundColor: c.bg,
    colorScheme: colorScheme,
    extensions: <ThemeExtension<dynamic>>[
      AppTonalColors.forScheme(colorScheme, original: c.palette == WkPalette.sea),
    ],
    splashFactory: InkSparkle.splashFactory,
    textTheme: TextTheme(
      bodyMedium: TextStyle(fontSize: 14, color: c.ink),
      bodySmall: TextStyle(fontSize: 13, color: c.muted),
    ),
    appBarTheme: AppBarTheme(
      backgroundColor: c.bg,
      foregroundColor: c.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
    ),
    dividerTheme: DividerThemeData(color: c.hairline, thickness: 0.5, space: 0.5),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: c.ink,
      contentTextStyle: TextStyle(color: c.bg, fontSize: 13),
      behavior: SnackBarBehavior.floating,
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: c.surface,
      surfaceTintColor: Colors.transparent,
    ),
  );
}

class _MissingItemPage extends StatelessWidget {
  const _MissingItemPage();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('打不开')),
      body: const Center(child: Text('缺少书籍信息，请从书库重新打开')),
    );
  }
}
