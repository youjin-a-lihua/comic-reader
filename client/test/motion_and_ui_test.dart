import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:client/adapter/auth_cover.dart';
import 'package:client/adapter/wenku_adapter.dart';
import 'package:client/app.dart';
import 'package:client/data/app_updater.dart';
import 'package:client/data/comic_api.dart';
import 'package:client/data/models.dart';
import 'package:client/data/token_store.dart';
import 'package:client/design/wk_scope.dart';
import 'package:client/design/wk_tokens.dart';
import 'package:client/pages/archive_home_page.dart';
import 'package:client/pages/book_detail_page.dart';
import 'package:client/pages/login_page.dart';
import 'package:client/pages/search_page.dart';
import 'package:client/reader/progress_tracker.dart';
import 'package:client/state/session.dart';
import 'package:client/wenku/app_palette.dart';
import 'package:client/wenku/app_ui.dart' show CoverHeroTag, NovelCover;
import 'package:client/wenku/archive_motion.dart';
import 'package:client/wenku/archive_wave.dart' show ArchiveFileCarousel;
import 'package:client/wenku/glass_dock.dart';
import 'package:client/wenku/legacy_cover.dart';

// 1x1 transparent PNG
final Uint8List _tinyPng = Uint8List.fromList([
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
  0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
  0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
  0x42, 0x60, 0x82,
]);

class _FakeTokenStore implements TokenStore {
  @override
  String? get current => 'test-token';

  @override
  String? get username => 'AKI';

  @override
  String? get role => 'admin';

  @override
  Future<void> preload() async {}

  @override
  Future<void> save({required String token, required String username, required String role}) async {}

  @override
  Future<void> clear() async {}
}

class _FakeComicApi extends ComicApi {
  _FakeComicApi(TokenStore store) : super(baseUrl: 'http://127.0.0.1:6768', tokens: store);

  bool bookmarked = false;
  bool liked = false;
  int likes = 5;

  static final LibraryData sampleLibrary = LibraryData(
    total: 3,
    types: const {'comic': 2, 'novel': 1},
    version: 'v-test',
    recent: const [],
    recentLabel: '今日添加 (0 本)',
    series: [
      SeriesGroup(
        name: '测试漫画甲',
        count: 2,
        items: [
          ComicItem(
            id: '111111111111',
            name: '测试漫画甲 第1卷',
            label: '第1卷',
            volumeNo: '1',
            ext: 'cbz',
            series: '测试漫画甲',
            type: 'comic',
            tags: const ['奇幻', '冒险'],
            authors: const ['作者甲'],
            size: 1024,
            pageCount: 24,
            mtime: '2026-12-01T10:00:00Z',
            hasCover: true,
            coverV: 1,
            bookmarked: false,
            progress: const ProgressInfo(page: 8, totalPages: 24, updatedAt: '2026-12-20T10:00:00Z'),
          ),
          ComicItem(
            id: '222222222222',
            name: '测试漫画甲 第2卷',
            label: '第2卷',
            volumeNo: '2',
            ext: 'pdf',
            series: '测试漫画甲',
            type: 'comic',
            tags: const ['奇幻'],
            authors: const ['作者甲'],
            size: 2048,
            pageCount: 0,
            mtime: '2026-12-02T10:00:00Z',
            hasCover: true,
            coverV: 1,
            bookmarked: false,
          ),
        ],
      ),
      const SeriesGroup(
        name: '测试轻小说乙',
        count: 1,
        items: [
          ComicItem(
            id: '333333333333',
            name: '测试轻小说乙 1',
            label: '测试轻小说乙 1',
            volumeNo: '1',
            ext: 'epub',
            series: '测试轻小说乙',
            type: 'novel',
            tags: ['校园'],
            authors: ['作者乙'],
            size: 512,
            pageCount: 120,
            mtime: '2026-12-03T10:00:00Z',
            hasCover: true,
            coverV: 1,
            bookmarked: true,
          ),
        ],
      ),
    ],
  );

  @override
  Future<({String username, String role})?> me() async => (username: 'AKI', role: 'admin');

  @override
  Future<LibraryData> fetchLibrary() async => sampleLibrary;

  @override
  Future<RankingData> fetchRanking() async => const RankingData(
        weekly: [
          RankingEntry(
            id: '111111111111',
            name: '测试漫画甲',
            type: 'comic',
            views: 120,
            likes: 18,
            score: 98.5,
            lastView: '2026-12-10',
            hasCover: true,
            coverV: 1,
          ),
        ],
        allTime: [
          RankingEntry(
            id: '333333333333',
            name: '测试轻小说乙',
            type: 'novel',
            views: 420,
            likes: 64,
            score: 210.0,
            lastView: '2026-12-10',
            hasCover: true,
            coverV: 1,
          ),
        ],
      );

  @override
  Future<List<String>> fetchRecommendationIds(String scope) async => const ['111111111111'];

  @override
  Future<({bool liked, int totalLikes})> fetchLikeStatus(String comicId) async =>
      (liked: liked, totalLikes: likes);

  @override
  Future<({bool liked, int totalLikes})> toggleLike(String comicId) async {
    liked = !liked;
    likes += liked ? 1 : -1;
    return (liked: liked, totalLikes: likes);
  }

  @override
  Future<bool> toggleBookmark(String comicId) async {
    bookmarked = !bookmarked;
    return bookmarked;
  }

  final List<String> searchQueries = [];

  @override
  Future<List<ComicItem>> search(String query, {String? type, int limit = 120}) async {
    searchQueries.add(query);
    return const [];
  }

  ClientReleaseInfo? mockRelease;

  @override
  Future<ClientReleaseInfo?> fetchLatestClient({String? abi}) async => mockRelease;

  @override
  Future<void> recordView(String comicId) async {}

  @override
  Future<Map<String, ProgressInfo>> progressSummary() async => const {};

  final List<({String comicId, int page, int totalPages, int seconds})> savedProgressCalls = [];
  Future<ProgressInfo?> Function(String comicId, int page, int totalPages, int seconds)?
      onSaveProgress;

  @override
  Future<ProgressInfo?> saveProgress(
    String comicId, {
    required int page,
    int totalPages = 0,
    int seconds = 0,
  }) async {
    savedProgressCalls.add((
      comicId: comicId,
      page: page,
      totalPages: totalPages,
      seconds: seconds,
    ));
    if (onSaveProgress != null) {
      return onSaveProgress!(comicId, page, totalPages, seconds);
    }
    return ProgressInfo(page: page, totalPages: totalPages, seconds: seconds);
  }
}

Future<Widget> _buildTestApp() async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  final store = _FakeTokenStore();
  final api = _FakeComicApi(store);
  LegacyCover.seedLocalBytes(wenkuIdOf('111111111111'), _tinyPng);
  LegacyCover.seedLocalBytes(wenkuIdOf('222222222222'), _tinyPng);
  LegacyCover.seedLocalBytes(wenkuIdOf('333333333333'), _tinyPng);
  return ProviderScope(
    overrides: [
      sharedPrefsProvider.overrideWithValue(prefs),
      tokenStoreProvider.overrideWithValue(store),
      comicApiProvider.overrideWithValue(api),
    ],
    child: const ComicReaderApp(),
  );
}

void main() {
  testWidgets('WkSettings 持久化暗黑模式与 6 套莫奈主色，并向 ThemeData 注入 AppTonalColors', (
    tester,
  ) async {
    final app = await _buildTestApp();
    await tester.pumpWidget(app);
    await tester.pumpAndSettle();

    final container = ProviderScope.containerOf(tester.element(find.byType(ArchiveHomePage)));
    final notifier = container.read(wkSettingsProvider.notifier);

    // 初始默认 sea + light
    var materialTheme = Theme.of(tester.element(find.byType(ArchiveHomePage)));
    expect(materialTheme.brightness, Brightness.light);
    expect(materialTheme.extension<AppTonalColors>(), isNotNull);

    // 切暗黑 + 切到 6 套莫奈主色
    notifier.toggleDark();
    await tester.pumpAndSettle();
    final prefs = container.read(sharedPrefsProvider);
    expect(prefs.getString(WkSettings.themeKey), 'dark');

    for (final palette in WkPalette.values) {
      notifier.setPalette(palette);
      await tester.pumpAndSettle();
      expect(prefs.getString(WkSettings.paletteKey), palette.name);
      materialTheme = Theme.of(tester.element(find.byType(ArchiveHomePage)));
      expect(materialTheme.brightness, Brightness.dark);
      expect(materialTheme.colorScheme.primary, palette.accentDark);
      expect(materialTheme.extension<AppTonalColors>(), isNotNull);
    }
  });

  testWidgets('ArchiveHomePage 启用 3D 书架入场、6 项底栏与 ArchivePlaneTransition 切页', (
    tester,
  ) async {
    final app = await _buildTestApp();
    await tester.pumpWidget(app);
    await tester.pumpAndSettle();

    final carousel = tester.widget<ArchiveFileCarousel>(find.byType(ArchiveFileCarousel));
    expect(carousel.animateEntrance, isTrue);
    expect(carousel.showChrome, isTrue);

    final dock = tester.widget<GlassDock>(find.byType(GlassDock));
    expect(dock.items.length, 6);

    // 验证懒加载 SliverGrid 与悬浮玻璃底栏（extendBody: true），禁用全量 shrinkWrap GridView
    final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
    expect(scaffold.extendBody, isTrue);
    expect(find.byType(SliverGrid, skipOffstage: false), findsOneWidget);
    expect(find.byType(GridView, skipOffstage: false), findsNothing);

    // 切换到「小说」页签，过渡期间应挂载带不透明底色的 ArchivePlaneTransition 且无异常
    await tester.tap(find.text('小说').last);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));
    expect(find.byType(ArchivePlaneTransition), findsWidgets);
    expect(
      find.descendant(
        of: find.byType(ArchivePlaneTransition).first,
        matching: find.byType(ColoredBox),
      ),
      findsWidgets,
    );
    await tester.pumpAndSettle();
    expect(find.text('测试轻小说乙'), findsWidgets);
  });

  testWidgets('点击书籍经 ArchivePaperRoute 飞入 BookDetailPage 并可返回', (tester) async {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final app = await _buildTestApp();
    await tester.pumpWidget(app);
    await tester.pumpAndSettle();

    final targetBook = find.text('测试漫画甲').first;
    await tester.ensureVisible(targetBook);
    await tester.tap(targetBook);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 160));
    expect(find.byType(ArchiveMotionScope), findsWidgets);

    await tester.pumpAndSettle();
    expect(find.byType(BookDetailPage), findsOneWidget);

    final detailCovers = tester.widgetList<NovelCover>(
      find.descendant(of: find.byType(BookDetailPage), matching: find.byType(NovelCover)),
    );
    final heroCover = detailCovers.firstWhere((c) => c.isDetailCover);
    expect(heroCover.heroTag, isA<CoverHeroTag>());
    expect(find.text('目次 · 共 2 卷'), findsOneWidget);

    // 返回首页
    await tester.tap(find.byTooltip('返回'));
    await tester.pumpAndSettle();
    expect(find.byType(BookDetailPage), findsNothing);
    expect(find.byType(ArchiveHomePage), findsOneWidget);
  });

  testWidgets('排行与我的页签渲染周榜/总榜、暗黑开关与 6 套莫奈色板', (tester) async {
    final app = await _buildTestApp();
    await tester.pumpWidget(app);
    await tester.pumpAndSettle();

    // 切到「排行」
    await tester.tap(find.text('排行').last);
    await tester.pumpAndSettle();
    expect(find.text('本周热榜'), findsOneWidget);
    expect(find.text('总榜'), findsOneWidget);
    expect(find.text('测试漫画甲'), findsOneWidget);

    await tester.tap(find.text('总榜'));
    await tester.pumpAndSettle();
    expect(find.text('测试轻小说乙'), findsOneWidget);

    // 切到「我的」
    await tester.tap(find.text('我的').last);
    await tester.pumpAndSettle();
    expect(find.text('暗色纸面'), findsOneWidget);
    for (final name in ['深海蓝', '松针绿', '鸢尾紫', '胭脂红', '麦穗金', '石墨灰']) {
      expect(find.text(name), findsOneWidget);
    }

    // 点击「松针绿」立即切换主色
    await tester.tap(find.text('松针绿'));
    await tester.pumpAndSettle();
    final container = ProviderScope.containerOf(tester.element(find.byType(ArchiveHomePage)));
    expect(container.read(wkSettingsProvider).palette, WkPalette.pine);
  });

  testWidgets('ReadingProgressTracker 不在 start 时回写、支持在途 dirty 追发与 flushNow 阻塞等待', (
    tester,
  ) async {
    final api = _FakeComicApi(_FakeTokenStore());
    final firstCallStarted = Completer<void>();
    final firstCallGate = Completer<ProgressInfo?>();
    final thirdCallGate = Completer<ProgressInfo?>();
    var callIndex = 0;

    api.onSaveProgress = (comicId, page, totalPages, seconds) {
      callIndex++;
      if (callIndex == 1) {
        firstCallStarted.complete();
        return firstCallGate.future;
      }
      if (callIndex == 3) {
        return thirdCallGate.future;
      }
      return Future.value(ProgressInfo(page: page, totalPages: totalPages, seconds: seconds));
    };

    final tracker = ReadingProgressTracker(
      api: api,
      comicId: '111111111111',
      page: 3,
      totalPages: 24,
    )..start();

    // start() 不应立即触发上报
    await tester.pump(const Duration(seconds: 2));
    expect(api.savedProgressCalls, isEmpty);

    // 翻页到第 4 页并等待防抖触发第一次请求
    tracker.updatePage(4, totalPages: 24);
    await tester.pump(const Duration(milliseconds: 950));
    expect(firstCallStarted.isCompleted, isTrue);
    expect(api.savedProgressCalls.map((e) => e.page).toList(), [4]);

    // 在第一次请求仍未返回时继续翻页到第 6 页
    tracker.updatePage(6, totalPages: 24);
    firstCallGate.complete(const ProgressInfo(page: 4, totalPages: 24));
    await tester.pump();
    await tester.pump();
    expect(api.savedProgressCalls.map((e) => e.page).toList(), [4, 6]);

    // 翻页到第 9 页并立即调用 flushNow()，必须等第 9 页请求完成后才返回
    tracker.updatePage(9, totalPages: 24);
    var flushDone = false;
    final flushFuture = tracker.flushNow().then((_) => flushDone = true);
    await tester.pump();
    expect(api.savedProgressCalls.map((e) => e.page).toList(), [4, 6, 9]);
    expect(flushDone, isFalse);

    thirdCallGate.complete(const ProgressInfo(page: 9, totalPages: 24));
    await flushFuture;
    expect(flushDone, isTrue);
    tracker.dispose();
  });

  test('LegacyCover.reset 清空已缓存封面字节，registerCoverUrl 换封面版本时驱逐旧缓存', () {
    const aid = 987654;
    LegacyCover.seedLocalBytes(aid, _tinyPng);
    expect(LegacyCover.peek(aid), isNotNull);

    LegacyCover.reset();
    expect(LegacyCover.peek(aid), isNull);

    registerCoverUrl(aid, 'http://127.0.0.1:6768/api/comic/a/cover?v=1');
    LegacyCover.seedLocalBytes(aid, _tinyPng);
    expect(LegacyCover.peek(aid), isNotNull);

    registerCoverUrl(aid, 'http://127.0.0.1:6768/api/comic/a/cover?v=2');
    expect(LegacyCover.peek(aid), isNull);
    resetCoverUrls();
  });

  testWidgets('ArchiveHomePage 切页保留已访问页签状态且默认按最新使用 latestMtime 排序', (tester) async {
    final app = await _buildTestApp();
    await tester.pumpWidget(app);
    await tester.pumpAndSettle();

    final tab0Carousel = find.descendant(
      of: find.byKey(const ValueKey('tab-slot-0')),
      matching: find.byType(ArchiveFileCarousel),
    );
    final tab0StateBefore = tester.state(tab0Carousel);

    // 切换到「小说」页签，记录过渡中的 Carousel State，动画完成后应保持同一个 State 实例
    await tester.tap(find.text('小说').last);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));
    final incomingCarousel = find.descendant(
      of: find.byKey(const ValueKey('tab-slot-1')),
      matching: find.byType(ArchiveFileCarousel),
    );
    final stateDuring = tester.state(incomingCarousel);
    await tester.pumpAndSettle();
    final stateAfter = tester.state(incomingCarousel);
    expect(identical(stateAfter, stateDuring), isTrue);

    // 切回「漫画」页签，原书架 State 仍保留，不触发重建或二次入场
    await tester.tap(find.text('漫画').last);
    await tester.pumpAndSettle();
    expect(identical(tester.state(tab0Carousel), tab0StateBefore), isTrue);

    // 切换到「全库」，验证默认「按最新」严格按 latestMtime 排序（12-03 小说排在 12-02 漫画前，不被 12-20 阅读进度顶走）
    await tester.tap(find.text('全库').last);
    await tester.pumpAndSettle();

    final tab2Scroll = find.descendant(
      of: find.byKey(const ValueKey('tab-slot-2')),
      matching: find.byType(CustomScrollView),
    );
    final scrollView = tester.widget<CustomScrollView>(tab2Scroll);
    scrollView.controller!.jumpTo(scrollView.controller!.position.maxScrollExtent);
    await tester.pumpAndSettle();

    final gridFinder = find.descendant(
      of: find.byKey(const ValueKey('tab-slot-2')),
      matching: find.byType(SliverGrid),
    );
    final novelFinder = find.descendant(of: gridFinder, matching: find.text('测试轻小说乙'));
    final comicFinder = find.descendant(of: gridFinder, matching: find.text('测试漫画甲'));
    expect(novelFinder, findsOneWidget);
    expect(comicFinder, findsOneWidget);
    expect(
      tester.getTopLeft(novelFinder).dx,
      lessThan(tester.getTopLeft(comicFinder).dx),
    );
  });

  testWidgets('ReadingProgressTracker 网络失败恢复 _dirty 并在退出 flushNow 时重试落库', (tester) async {
    final api = _FakeComicApi(_FakeTokenStore());
    var attempt = 0;
    api.onSaveProgress = (comicId, page, totalPages, seconds) async {
      attempt++;
      if (attempt == 1) {
        throw Exception('network down');
      }
      return ProgressInfo(page: page, totalPages: totalPages, seconds: seconds);
    };

    final tracker = ReadingProgressTracker(
      api: api,
      comicId: '111111111111',
      page: 1,
      totalPages: 24,
    )..start();

    tracker.updatePage(7, totalPages: 24);
    await tester.pump(const Duration(milliseconds: 950));
    expect(attempt, 1);
    expect(tracker.flushedCount, 0);
    expect(tracker.lastError, isNotNull);

    // 网络恢复后退出触发 flushNow()，必须补发第 7 页并成功落库
    await tracker.flushNow();
    expect(attempt, 2);
    expect(tracker.flushedCount, 1);
    expect(tracker.lastError, isNull);
    expect(api.savedProgressCalls.last.page, 7);
    tracker.dispose();
  });

  test('SeriesGroup.latestMtime 取多卷中的最新入库时间', () {
    final multiVol = _FakeComicApi.sampleLibrary.series.first;
    expect(multiVol.first.mtime, '2026-12-01T10:00:00Z');
    expect(multiVol.latestMtime, '2026-12-02T10:00:00Z');
  });

  testWidgets('BookDetailPage 兜底书目收藏不回弹且 EPUB 卷显示仅网页端标识', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = _FakeTokenStore();
    final api = _FakeComicApi(store);
    const epubSeries = SeriesGroup(
      name: '外链轻小说丙',
      count: 1,
      items: [
        ComicItem(
          id: '999999999999',
          name: '外链轻小说丙 1',
          label: '外链轻小说丙 1',
          volumeNo: '1',
          ext: 'epub',
          series: '外链轻小说丙',
          type: 'novel',
          tags: ['日常'],
          authors: ['作者丙'],
          size: 512,
          pageCount: 80,
          mtime: '2026-12-05T10:00:00Z',
          hasCover: false,
          coverV: 1,
          bookmarked: false,
        ),
      ],
    );
    final novel = novelFromSeries(epubSeries, api: api, accent: WkPalette.sea.accent);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPrefsProvider.overrideWithValue(prefs),
          tokenStoreProvider.overrideWithValue(store),
          comicApiProvider.overrideWithValue(api),
        ],
        child: WkScope(
          colors: const WkColors(dark: false, palette: WkPalette.sea),
          type: WkType(const WkColors(dark: false, palette: WkPalette.sea)),
          child: MaterialApp(
            home: BookDetailPage(
              series: epubSeries,
              novel: novel,
              heroTag: 'test-epub-hero',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('请使用网页端阅读 EPUB'), findsOneWidget);
    expect(find.text('仅网页端'), findsOneWidget);

    await tester.tap(find.byTooltip('收藏'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('取消收藏'), findsOneWidget);
  });

  testWidgets('SearchPage 清空按钮取消待触发的防抖搜索', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = _FakeTokenStore();
    final api = _FakeComicApi(store);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPrefsProvider.overrideWithValue(prefs),
          tokenStoreProvider.overrideWithValue(store),
          comicApiProvider.overrideWithValue(api),
        ],
        child: WkScope(
          colors: const WkColors(dark: false, palette: WkPalette.sea),
          type: WkType(const WkColors(dark: false, palette: WkPalette.sea)),
          child: const MaterialApp(home: SearchPage()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), '异世界');
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byTooltip('清空'));
    await tester.pump(const Duration(milliseconds: 400));

    expect(api.searchQueries, isEmpty);
    expect(find.text('输入关键词开始检索档案馆'), findsOneWidget);
  });

  testWidgets('ArchiveHomePage 与 LoginPage 在 320x640 与 2.0x 字号下无 RenderFlex 溢出异常', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1.0;
    tester.platformDispatcher.textScaleFactorTestValue = 2.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

    final errors = <FlutterErrorDetails>[];
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      errors.add(details);
    };
    addTearDown(() => FlutterError.onError = previousOnError);

    final app = await _buildTestApp();
    await tester.pumpWidget(app);
    await tester.pumpAndSettle();

    await tester.drag(find.byType(CustomScrollView).first, const Offset(0, -300));
    await tester.pumpAndSettle();
    final sv = tester.widget<CustomScrollView>(find.byType(CustomScrollView).first);
    sv.controller?.jumpTo(sv.controller!.position.maxScrollExtent);
    await tester.pumpAndSettle();

    // 同时检验 LoginPage 在 320x640 + 2.0x 字号下无溢出
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = _FakeTokenStore();
    final api = _FakeComicApi(store);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPrefsProvider.overrideWithValue(prefs),
          tokenStoreProvider.overrideWithValue(store),
          comicApiProvider.overrideWithValue(api),
        ],
        child: WkScope(
          colors: const WkColors(dark: false, palette: WkPalette.sea),
          type: WkType(const WkColors(dark: false, palette: WkPalette.sea)),
          child: const MaterialApp(home: LoginPage()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    final overflowErrors = errors
        .where((e) => e.exceptionAsString().contains('overflowed'))
        .toList();
    expect(overflowErrors, isEmpty);
  });

  test('AppUpdater 版本比较正确处理 --split-per-abi 偏移与语义化版本', () {
    const installedArm64 = InstalledAppInfo(
      versionName: '1.7.3',
      versionCode: 2019,
      primaryAbi: 'arm64-v8a',
    );
    expect(installedArm64.baseBuildNumber, 19);

    const sameRelease = ClientReleaseInfo(
      version: '1.7.3',
      buildNumber: 19,
      notes: '',
      file: 'comic-reader-v1.7.3-arm64.apk',
      size: 25000000,
      sha256: 'abc',
      downloadUrl: '/api/client/download/comic-reader-v1.7.3-arm64.apk',
    );
    expect(AppUpdater.isRemoteNewer(installedArm64, sameRelease), isFalse);

    const newerRelease = ClientReleaseInfo(
      version: '1.7.4',
      buildNumber: 20,
      notes: '新版本说明',
      file: 'comic-reader-v1.7.4-arm64.apk',
      size: 25100000,
      sha256: 'def',
      downloadUrl: '/api/client/download/comic-reader-v1.7.4-arm64.apk',
    );
    expect(AppUpdater.isRemoteNewer(installedArm64, newerRelease), isTrue);
    expect(AppUpdater.compareSemver('1.8.0', '1.7.9'), greaterThan(0));
    expect(AppUpdater.compareSemver('1.7.3', '1.7.3'), 0);
  });

  testWidgets('ProfileTabView 检查客户端更新可拉起发现新版本弹窗', (tester) async {
    const updaterChannel = MethodChannel('app.comicreader.client/updater');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      updaterChannel,
      (call) async {
        if (call.method == 'getAppInfo') {
          return {'versionName': '1.7.3', 'versionCode': 2019, 'primaryAbi': 'arm64-v8a'};
        }
        return null;
      },
    );
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(updaterChannel, null),
    );

    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = _FakeTokenStore();
    final api = _FakeComicApi(store)
      ..mockRelease = const ClientReleaseInfo(
        version: '1.8.0',
        buildNumber: 99,
        notes: '支持在线一键更新测试',
        file: 'comic-reader-v1.8.0-arm64.apk',
        size: 26214400,
        sha256: '0123456789abcdef',
        downloadUrl: '/api/client/download/comic-reader-v1.8.0-arm64.apk',
      );
    LegacyCover.seedLocalBytes(wenkuIdOf('111111111111'), _tinyPng);
    LegacyCover.seedLocalBytes(wenkuIdOf('222222222222'), _tinyPng);
    LegacyCover.seedLocalBytes(wenkuIdOf('333333333333'), _tinyPng);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPrefsProvider.overrideWithValue(prefs),
          tokenStoreProvider.overrideWithValue(store),
          comicApiProvider.overrideWithValue(api),
        ],
        child: const ComicReaderApp(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('我的').last);
    await tester.pumpAndSettle();
    await tester.drag(
      find.descendant(
        of: find.byKey(const ValueKey('tab-slot-5')),
        matching: find.byType(ListView),
      ),
      const Offset(0, -320),
    );
    await tester.pumpAndSettle();
    final updateTile = find.text('检查客户端更新');
    await tester.tap(updateTile);
    await tester.pumpAndSettle();

    expect(find.text('发现新版本'), findsOneWidget);
    expect(find.text('支持在线一键更新测试'), findsOneWidget);
    expect(find.text('立即更新'), findsOneWidget);

    await tester.tap(find.text('稍后再说'));
    await tester.pumpAndSettle();
    expect(find.text('发现新版本'), findsNothing);
  });
}
