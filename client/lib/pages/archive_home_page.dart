/// 首页（档案馆版）：全面启用 Wenku8_Flutter 动效引擎并与 Web v7.5 对齐。
/// - 同级页签 400ms 斜切平面转场（ArchivePlaneTransition + ArchiveMotionScope）
/// - 3D 波浪书架（animateEntrance: true, showChrome: true）+ 4 种数据源切换
/// - 全库封面统一使用 NovelCover + 稳定 CoverHeroTag，点击经 ArchivePaperRoute 飞入 BookDetailPage
/// - 完整 6 页签（漫画 / 小说 / 全库 / 在线 / 排行 / 我的），全量适配明暗与 6 套莫奈主色。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../adapter/wenku_adapter.dart';
import '../core/config.dart';
import '../data/app_updater.dart';
import '../data/models.dart';
import '../design/wk_scope.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../wenku/app_ui.dart' show CoverHeroTag, NovelCover;
import '../wenku/archive_design.dart';
import '../wenku/archive_icons.dart';
import '../wenku/archive_motion.dart';
import '../wenku/archive_wave.dart' show ArchiveFileCarousel;
import '../wenku/catalog.dart' as wk;
import '../wenku/glass_dock.dart';
import '../widgets/archive_routes.dart';
import '../widgets/update_dialog.dart';
import 'online_tab_view.dart';
import 'profile_tab_view.dart';
import 'ranking_tab_view.dart';

class ArchiveHomePage extends ConsumerStatefulWidget {
  const ArchiveHomePage({super.key});

  @override
  ConsumerState<ArchiveHomePage> createState() => _ArchiveHomePageState();
}

class _ArchiveHomePageState extends ConsumerState<ArchiveHomePage>
    with TickerProviderStateMixin {
  int _tab = 0; // 0 漫画, 1 小说, 2 全库, 3 在线, 4 排行, 5 我的
  int _prevTab = 0;
  double _tabDir = 1.0;
  final Set<int> _visitedTabs = {0};
  late final AnimationController _tabAnim = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 340),
    value: 1.0,
  );
  late final AnimationController _catalogFade = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 180),
    value: 1.0,
  );
  late final Animation<double> _catalogOpacity = CurvedAnimation(
    parent: _catalogFade,
    curve: Curves.easeOutCubic,
  );
  final List<ScrollController> _tabScrollControllers = List.generate(3, (_) => ScrollController());
  final List<int> _pageByTab = [0, 0, 0];
  final List<String?> _tagByTab = [null, null, null];

  int _sort = 0; // 0 按最新, 1 按系列, 2 按书名
  int _shelfSource = 0; // 0 最新入库, 1 为你推荐, 2 正在阅读, 3 收藏
  bool _listLayout = false;
  bool _showTags = false;
  final Map<String, Object> _heroScopes = {};

  ScrollController _scrollCtrlFor(int tabIndex) => _tabScrollControllers[tabIndex.clamp(0, 2)];
  String? get _activeTag => _tab <= 2 ? _tagByTab[_tab] : null;

  Object _heroScope(String key) => _heroScopes.putIfAbsent(key, Object.new);

  static const _headerMeta = [
    (title: '漫画', type: 'comic', prefix: 'WK-COMIC'),
    (title: '小说', type: 'novel', prefix: 'WK-NOVEL'),
    (title: '全库', type: 'all', prefix: 'WK-ALL'),
    (title: '在线', type: '', prefix: 'WK-ONLINE'),
    (title: '排行', type: '', prefix: 'WK-RANK'),
    (title: '我的', type: '', prefix: 'WK-PROFILE'),
  ];

  static const _shelfSources = ['最新入库', '为你推荐', '正在阅读', '收藏'];
  static const _sortLabels = ['按最新', '按系列', '按书名'];

  @override
  void initState() {
    super.initState();
    _tabAnim.addStatusListener((status) {
      if ((status == AnimationStatus.completed || status == AnimationStatus.dismissed) && mounted) {
        setState(() {});
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(libraryControllerProvider.notifier).load();
      unawaited(AppUpdater.clearUpdateTemp());
      unawaited(_silentCheckUpdate());
    });
  }

  static bool _checkedUpdateThisSession = false;
  Timer? _updateCheckTimer;

  Future<void> _silentCheckUpdate() async {
    if (_checkedUpdateThisSession) return;
    _checkedUpdateThisSession = true;
    _updateCheckTimer?.cancel();
    _updateCheckTimer = Timer(const Duration(milliseconds: 1200), () async {
      if (!mounted) return;
      try {
        final api = ref.read(comicApiProvider);
        final prefs = ref.read(sharedPrefsProvider);
        final res = await AppUpdater.checkForUpdate(api);
        if (!mounted || !res.hasUpdate || res.latest == null) return;
        final dismissed = prefs.getString(AppUpdater.dismissedVersionKey);
        if (dismissed == res.latest!.version) return;
        await showAppUpdateDialog(
          context,
          api: api,
          currentVersion: res.installed.versionName,
          release: res.latest!,
          prefs: prefs,
          isAutoPrompt: true,
        );
      } catch (_) {
        // 静默检查失败不打扰用户阅读。
      }
    });
  }

  @override
  void dispose() {
    _updateCheckTimer?.cancel();
    _tabAnim.dispose();
    _catalogFade.dispose();
    for (final sc in _tabScrollControllers) {
      sc.dispose();
    }
    super.dispose();
  }

  void _pulseCatalog({bool scrollTop = false}) {
    if (!MediaQuery.disableAnimationsOf(context)) {
      _catalogFade.forward(from: 0.0);
    } else {
      _catalogFade.value = 1.0;
    }
    if (scrollTop && _tab <= 2) {
      final sc = _scrollCtrlFor(_tab);
      if (sc.hasClients && sc.offset > 0) {
        sc.animateTo(
          0,
          duration: const Duration(milliseconds: 260),
          curve: Curves.easeOutCubic,
        );
      }
    }
  }

  void _scrollToTop(int index) {
    if (index <= 2) {
      final sc = _scrollCtrlFor(index);
      if (sc.hasClients && sc.offset > 0) {
        sc.animateTo(
          0,
          duration: const Duration(milliseconds: 280),
          curve: Curves.easeOutCubic,
        );
      }
    }
  }

  void _selectTab(int next) {
    if (next == _tab) return;
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    setState(() {
      _prevTab = _tab;
      _tabDir = next > _tab ? 1.0 : -1.0;
      _tab = next;
      _visitedTabs.add(next);
    });
    if (disableAnim) {
      _tabAnim.value = 1.0;
    } else {
      _tabAnim.forward(from: 0.0);
    }
  }

  Future<void> _openSeries(
    SeriesGroup series,
    wk.Novel novel,
    Object heroTag,
  ) async {
    await pushBookDetail(
      context,
      series: series,
      novel: novel,
      heroTag: heroTag,
    );
    if (!mounted) return;
    await ref.read(libraryControllerProvider.notifier).refreshProgress();
  }

  Future<void> _openSeriesFromNovel(
    wk.Novel novel,
    Object heroTag,
    Map<int, SeriesGroup> index,
  ) async {
    final series = index[novel.id];
    if (series != null) {
      await _openSeries(series, novel, heroTag);
    }
  }

  List<SeriesGroup> _unitsForTab(List<SeriesGroup> all, int tabIndex) {
    final type = _headerMeta[tabIndex].type;
    final units = type == 'all'
        ? List<SeriesGroup>.of(all)
        : all.where((s) => s.items.any((i) => i.type == type)).toList();
    if (_sort == 1) {
      units.sort((a, b) => a.title.compareTo(b.title));
    } else if (_sort == 2) {
      units.sort((a, b) => a.first.displayTitle.compareTo(b.first.displayTitle));
    } else {
      units.sort((a, b) => b.latestMtime.compareTo(a.latestMtime));
    }
    return units;
  }

  List<String> _topTags(List<SeriesGroup> units) {
    final counts = <String, int>{};
    for (final s in units) {
      for (final tag in s.tags) {
        counts[tag] = (counts[tag] ?? 0) + 1;
      }
    }
    final entries = counts.entries.toList()..sort((a, b) => b.value.compareTo(a.value));
    return entries.take(24).map((e) => e.key).toList();
  }

  List<SeriesGroup> _shelfUnitsFor({
    required List<SeriesGroup> tabUnits,
    required String scope,
  }) {
    switch (_shelfSource) {
      case 1:
        final recIds = ref.watch(recommendationIdsProvider(scope)).valueOrNull;
        if (recIds != null && recIds.isNotEmpty) {
          final byId = <String, SeriesGroup>{};
          for (final s in tabUnits) {
            for (final item in s.items) {
              byId[item.id] = s;
            }
          }
          final seen = <SeriesGroup>{};
          final matched = <SeriesGroup>[];
          for (final id in recIds) {
            final s = byId[id];
            if (s != null && seen.add(s)) matched.add(s);
          }
          if (matched.isNotEmpty) return matched.take(18).toList();
        }
        return tabUnits.take(18).toList();
      case 2:
        final reading = tabUnits.where((s) => s.progress != null).toList()
          ..sort((a, b) => (b.progress?.updatedAt ?? '').compareTo(a.progress?.updatedAt ?? ''));
        return reading.take(18).toList();
      case 3:
        final bookmarked = tabUnits.where((s) => s.items.any((i) => i.bookmarked)).toList();
        return bookmarked.take(18).toList();
      default:
        final newest = List<SeriesGroup>.of(tabUnits)
          ..sort((a, b) => b.latestMtime.compareTo(a.latestMtime));
        return newest.take(18).toList();
    }
  }

  Future<void> _showJumpDialog(int currentPage, int pageCount) async {
    final controller = TextEditingController(text: '${currentPage + 1}');
    final result = await showDialog<int>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('跳到第几页'),
        content: TextField(
          controller: controller,
          keyboardType: TextInputType.number,
          autofocus: true,
          decoration: InputDecoration(hintText: '1 ~ $pageCount'),
          onSubmitted: (_) => Navigator.pop(context, int.tryParse(controller.text.trim())),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('取消')),
          FilledButton(
            onPressed: () => Navigator.pop(context, int.tryParse(controller.text.trim())),
            child: const Text('跳转'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (result != null && mounted && _tab <= 2) {
      setState(() => _pageByTab[_tab] = (result - 1).clamp(0, pageCount - 1));
      _pulseCatalog(scrollTop: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final state = ref.watch(libraryControllerProvider);
    final api = ref.watch(comicApiProvider);
    installWenkuCoverLoader(api);

    final meta = _headerMeta[_tab];
    final total = _tab > 2
        ? 0
        : meta.type == 'all'
            ? (state.data?.total ?? 0)
            : (state.data?.countOf(meta.type) ?? 0);
    final headerCode = _tab <= 2
        ? '${meta.prefix} · ${total.toString().padLeft(5, '0')} 册'
        : '${meta.prefix} · ARCHIVE';

    final animating = _tabAnim.isAnimating && _prevTab != _tab;
    final orderedTabs = <int>[
      for (var i = 0; i < _headerMeta.length; i++)
        if (_visitedTabs.contains(i) && i != _tab && !(animating && i == _prevTab)) i,
      if (animating && _visitedTabs.contains(_prevTab)) _prevTab,
      _tab,
    ];

    return Scaffold(
      backgroundColor: c.bg,
      extendBody: true,
      body: Stack(
        children: [
          ArchiveBackdrop(filmColor: c.dark ? ArchiveDesign.darkMilk : ArchiveDesign.milk),
          SafeArea(
            bottom: false,
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 6, 8, 4),
                  child: Row(
                    children: [
                      Expanded(
                        child: ArchiveMasthead(
                          title: meta.title,
                          code: headerCode,
                        ),
                      ),
                      if (_tab <= 2) ...[
                        _iconButton(Icons.search, '搜索', () => context.push('/search')),
                        _iconButton(
                          _showTags || _activeTag != null
                              ? Icons.sell_rounded
                              : Icons.sell_outlined,
                          '标签筛选',
                          () => setState(() => _showTags = !_showTags),
                          active: _showTags || _activeTag != null,
                        ),
                        _iconButton(
                          _listLayout ? Icons.grid_view_rounded : Icons.view_list_rounded,
                          '切换视图',
                          () {
                            setState(() => _listLayout = !_listLayout);
                            _pulseCatalog();
                          },
                        ),
                      ],
                      _iconButton(
                        c.dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
                        c.dark ? '切换到浅色纸面' : '切换到暗色纸面',
                        () => ref.read(wkSettingsProvider.notifier).toggleDark(),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      for (final i in orderedTabs) _buildRetainedTabSlot(i, state, animating, c.bg),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              GlassDock(
                // 网页端底栏 6 项，按屏宽均分且居中胶囊，避免宽屏拉伸错位。
                itemWidth: ((MediaQuery.sizeOf(context).width - 28) / 6).clamp(48.0, 64.0),
                selectedIndex: _tab,
                onSelected: _selectTab,
                onReselected: _scrollToTop,
                items: const [
                  GlassDockItem(Icons.auto_stories_outlined, '漫画', symbol: ArchiveSymbol.shelf),
                  GlassDockItem(Icons.menu_book_outlined, '小说', symbol: ArchiveSymbol.book),
                  GlassDockItem(Icons.layers_outlined, '全库', symbol: ArchiveSymbol.folder),
                  GlassDockItem(Icons.public, '在线'),
                  GlassDockItem(Icons.bar_chart_rounded, '排行'),
                  GlassDockItem(Icons.person_outline, '我的', symbol: ArchiveSymbol.profile),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildRetainedTabSlot(int i, LibraryState state, bool animating, Color bgColor) {
    final isActive = i == _tab;
    final isOutgoing = animating && i == _prevTab;
    final visible = isActive || isOutgoing;
    final kind = isOutgoing ? ArchivePlaneKind.outgoing : ArchivePlaneKind.incoming;
    final planeAnim = (isActive || isOutgoing) ? _tabAnim : kAlwaysCompleteAnimation;

    return KeyedSubtree(
      key: ValueKey('tab-slot-$i'),
      child: Offstage(
        offstage: !visible,
        child: TickerMode(
          enabled: visible,
          child: HeroMode(
            enabled: isActive,
            child: IgnorePointer(
              ignoring: !isActive,
              child: ArchivePlaneTransition(
                animation: planeAnim,
                kind: kind,
                direction: _tabDir,
                child: ColoredBox(
                  color: bgColor,
                  child: ArchiveMotionScope(
                    animation: isActive ? _tabAnim : kAlwaysCompleteAnimation,
                    child: _pageForTab(i, state),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _pageForTab(int tabIndex, LibraryState state) {
    if (tabIndex == 3) return const OnlineTabView();
    if (tabIndex == 4) return const RankingTabView();
    if (tabIndex == 5) return const ProfileTabView();
    return _buildCatalogTab(tabIndex, state);
  }

  Widget _iconButton(
    IconData icon,
    String tooltip,
    VoidCallback onTap, {
    bool active = false,
  }) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(left: 2),
      child: IconButton(
        onPressed: onTap,
        icon: Icon(icon, size: 20),
        color: active ? c.accent : c.muted,
        tooltip: tooltip,
        constraints: const BoxConstraints.tightFor(width: 34, height: 34),
        padding: EdgeInsets.zero,
      ),
    );
  }

  Widget _buildCatalogTab(int tabIndex, LibraryState state) {
    final c = context.colors;
    final t = context.text;
    final api = ref.watch(comicApiProvider);

    if (!state.hasData) {
      if (state.loading) return Center(child: CircularProgressIndicator(color: c.accent));
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.wifi_off_rounded, size: 40, color: c.code),
              const SizedBox(height: 12),
              Text(state.error ?? '加载失败', textAlign: TextAlign.center, style: t.meta),
              const SizedBox(height: 16),
              FilledButton.tonal(
                onPressed: () => ref.read(libraryControllerProvider.notifier).load(force: true),
                child: const Text('重试'),
              ),
            ],
          ),
        ),
      );
    }

    final all = state.data?.series ?? const <SeriesGroup>[];
    final tabRawUnits = _unitsForTab(all, tabIndex);
    final tags = _topTags(tabRawUnits);
    final selectedTag = _tagByTab[tabIndex];
    final units = (selectedTag == null || selectedTag.isEmpty)
        ? tabRawUnits
        : tabRawUnits.where((s) => s.items.any((i) => i.tags.contains(selectedTag))).toList();

    final pageCount = units.isEmpty ? 1 : ((units.length + kPageSize - 1) ~/ kPageSize);
    final page = _pageByTab[tabIndex].clamp(0, pageCount - 1);
    final pageUnits = units.skip(page * kPageSize).take(kPageSize).toList();

    final scope = _headerMeta[tabIndex].type;
    final shelfUnits = _shelfUnitsFor(tabUnits: units, scope: scope);
    final shelfBooks = [
      for (final s in shelfUnits) novelFromSeries(s, api: api, accent: c.accent),
    ];
    final shelfLookup = seriesIndex(shelfUnits);

    final continueUnits = tabRawUnits.where((s) => s.progress != null).toList()
      ..sort((a, b) => (b.progress?.updatedAt ?? '').compareTo(a.progress?.updatedAt ?? ''));
    final continuePreview = continueUnits.take(12).toList();

    final width = MediaQuery.sizeOf(context).width;
    final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final colW = (width - 32 - 12) / 2;
    final gridMainExtent = (colW / kCoverAspect) + 18 + 64 * textScale;

    final sectionCount = selectedTag != null
        ? '${units.length} 系列（标签：$selectedTag）'
        : '${pageUnits.fold<int>(0, (n, s) => n + s.items.length)} / ${state.data?.total ?? 0} 册 · 第 ${page + 1} / $pageCount 架';

    return RefreshIndicator(
      color: c.accent,
      onRefresh: () => ref.read(libraryControllerProvider.notifier).load(force: true),
      child: CustomScrollView(
        controller: _scrollCtrlFor(tabIndex),
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverToBoxAdapter(
            child: AnimatedSize(
              duration: const Duration(milliseconds: 240),
              curve: Curves.easeOutCubic,
              child: !_showTags || tags.isEmpty
                  ? const SizedBox.shrink()
                  : Padding(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
                      child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: c.surface,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: c.line),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Text('标签筛选', style: t.cardTitle),
                                const Spacer(),
                                if (selectedTag != null)
                                  GestureDetector(
                                    onTap: () {
                                      setState(() {
                                        _tagByTab[tabIndex] = null;
                                        _pageByTab[tabIndex] = 0;
                                      });
                                      _pulseCatalog();
                                    },
                                    child: Text(
                                      '清除',
                                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.accent),
                                    ),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                _TagPill(
                                  label: '全部',
                                  selected: selectedTag == null,
                                  onTap: () {
                                    setState(() {
                                      _tagByTab[tabIndex] = null;
                                      _pageByTab[tabIndex] = 0;
                                    });
                                    _pulseCatalog();
                                  },
                                ),
                                for (final tag in tags)
                                  _TagPill(
                                    label: tag,
                                    selected: selectedTag == tag,
                                    onTap: () {
                                      setState(() {
                                        _tagByTab[tabIndex] = selectedTag == tag ? null : tag;
                                        _pageByTab[tabIndex] = 0;
                                      });
                                      _pulseCatalog();
                                    },
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
            ),
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ArchiveSection(
                    title: '立体书架',
                    code: 'WK-SHELF',
                    subtitle: sectionCount,
                  ),
                  const SizedBox(height: 12),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        for (final (idx, label) in _shelfSources.indexed)
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: _ShelfSourceChip(
                              label: label,
                              selected: _shelfSource == idx,
                              onTap: () => setState(() => _shelfSource = idx),
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
              child: shelfBooks.isEmpty
                  ? _EmptyShelfCard(shelfSource: _shelfSource)
                  : ArchiveFileCarousel(
                      key: ValueKey('shelf-$tabIndex-$_shelfSource'),
                      books: shelfBooks,
                      animateEntrance: true,
                      showChrome: true,
                      repeatFill: shelfBooks.length >= 4,
                      onOpen: (novel, heroTag) => _openSeriesFromNovel(novel, heroTag, shelfLookup),
                    ),
            ),
          ),
          if (continuePreview.isNotEmpty)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(0, 10, 0, 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Padding(
                      padding: EdgeInsets.symmetric(horizontal: 20),
                      child: ArchiveSection(
                        title: '继续阅读',
                        code: 'WK-RESUME',
                      ),
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 124 + 50 * textScale,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(horizontal: 20),
                        itemCount: continuePreview.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 12),
                        itemBuilder: (context, idx) {
                          final s = continuePreview[idx];
                          final novel = novelFromSeries(s, api: api, accent: c.accent);
                          final heroTag = CoverHeroTag(
                            _heroScope('continue-$tabIndex-${s.first.id}'),
                            novel.id,
                          );
                          return _ContinueTile(
                            series: s,
                            novel: novel,
                            heroTag: heroTag,
                            onTap: () => _openSeries(s, novel, heroTag),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ArchiveSection(
                    title: tabIndex == 2 ? '全部藏书' : (tabIndex == 1 ? '全部小说' : '全部漫画'),
                    code: 'WK-CATALOG',
                    subtitle: '共 ${units.length} 个系列',
                  ),
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      color: c.surface2,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: c.line),
                    ),
                    child: Row(
                      children: [
                        for (final (idx, label) in _sortLabels.indexed)
                          Expanded(
                            child: GestureDetector(
                              onTap: () {
                                setState(() {
                                  _sort = idx;
                                  _pageByTab[tabIndex] = 0;
                                });
                                _pulseCatalog();
                              },
                              behavior: HitTestBehavior.opaque,
                              child: AnimatedContainer(
                                duration: const Duration(milliseconds: 160),
                                padding: const EdgeInsets.symmetric(vertical: 6),
                                decoration: BoxDecoration(
                                  color: _sort == idx ? c.surface : Colors.transparent,
                                  borderRadius: BorderRadius.circular(8),
                                  boxShadow: _sort == idx ? c.shadowCover : null,
                                ),
                                alignment: Alignment.center,
                                child: Text(
                                  label,
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: _sort == idx ? FontWeight.w700 : FontWeight.w500,
                                    color: _sort == idx ? c.ink : c.muted,
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (pageUnits.isEmpty)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 36, horizontal: 20),
                child: Center(
                  child: Text('当前筛选条件下没有藏书', style: t.meta),
                ),
              ),
            )
          else if (_listLayout)
            SliverFadeTransition(
              opacity: _catalogOpacity,
              sliver: SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                sliver: SliverList.separated(
                  itemCount: pageUnits.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                  itemBuilder: (context, i) {
                    final series = pageUnits[i];
                    final novel = novelFromSeries(series, api: api, accent: c.accent);
                    final heroTag = CoverHeroTag(
                      _heroScope('list-$tabIndex-$page-${series.first.id}'),
                      novel.id,
                    );
                    return _RowTile(
                      series: series,
                      novel: novel,
                      heroTag: heroTag,
                      onTap: () => _openSeries(series, novel, heroTag),
                    );
                  },
                ),
              ),
            )
          else
            SliverFadeTransition(
              opacity: _catalogOpacity,
              sliver: SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                sliver: SliverGrid(
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    mainAxisSpacing: 18,
                    crossAxisSpacing: 12,
                    mainAxisExtent: gridMainExtent,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (context, i) {
                      final series = pageUnits[i];
                      final novel = novelFromSeries(series, api: api, accent: c.accent);
                      final heroTag = CoverHeroTag(
                        _heroScope('grid-$tabIndex-$page-${series.first.id}'),
                        novel.id,
                      );
                      return _PosterTile(
                        series: series,
                        novel: novel,
                        heroTag: heroTag,
                        onTap: () => _openSeries(series, novel, heroTag),
                      );
                    },
                    childCount: pageUnits.length,
                  ),
                ),
              ),
            ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 22, 20, 108),
              child: _Pager(
                page: page + 1,
                pageCount: pageCount,
                onPrevious: page > 0
                    ? () {
                        setState(() => _pageByTab[tabIndex] = page - 1);
                        _pulseCatalog(scrollTop: true);
                      }
                    : null,
                onNext: page < pageCount - 1
                    ? () {
                        setState(() => _pageByTab[tabIndex] = page + 1);
                        _pulseCatalog(scrollTop: true);
                      }
                    : null,
                onJump: pageCount > 1 ? () => _showJumpDialog(page, pageCount) : null,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TagPill extends StatelessWidget {
  const _TagPill({required this.label, required this.selected, required this.onTap});

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: selected ? c.accent : c.surface2,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: selected ? c.accent : c.line),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? c.onAccent : c.ink,
          ),
        ),
      ),
    );
  }
}

class _ShelfSourceChip extends StatelessWidget {
  const _ShelfSourceChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: selected ? c.accentSoft : c.surface,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: selected ? c.accent : c.line),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? c.accent : c.muted,
          ),
        ),
      ),
    );
  }
}

class _EmptyShelfCard extends StatelessWidget {
  const _EmptyShelfCard({required this.shelfSource});

  final int shelfSource;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final t = context.text;
    final message = switch (shelfSource) {
      2 => '暂无正在阅读的书籍，点击任意书籍即可开始',
      3 => '暂无收藏书籍，可在书籍详情页点击收藏',
      _ => '当前书架暂无书目',
    };
    return Container(
      constraints: const BoxConstraints(minHeight: 140),
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.line),
      ),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              shelfSource == 3 ? Icons.bookmark_border_rounded : Icons.auto_stories_outlined,
              size: 28,
              color: c.code,
            ),
            const SizedBox(height: 8),
            Text(message, textAlign: TextAlign.center, style: t.meta),
          ],
        ),
      ),
    );
  }
}

class _ContinueTile extends StatelessWidget {
  const _ContinueTile({
    required this.series,
    required this.novel,
    required this.heroTag,
    required this.onTap,
  });

  final SeriesGroup series;
  final wk.Novel novel;
  final Object heroTag;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = series.progress!;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: SizedBox(
        width: 82,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            NovelCover(
              novel,
              width: 78,
              height: 108,
              heroTag: heroTag,
            ),
            const SizedBox(height: 6),
            Text(
              series.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.ink),
            ),
            const SizedBox(height: 3),
            Text(
              p.totalPages > 0 ? '第 ${p.page}/${p.totalPages} 页' : '第 ${p.page} 页',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 11, color: c.accent),
            ),
            const SizedBox(height: 4),
            ClipRRect(
              borderRadius: BorderRadius.circular(2),
              child: LinearProgressIndicator(
                value: p.ratio,
                minHeight: 2.5,
                backgroundColor: c.surface2,
                valueColor: AlwaysStoppedAnimation<Color>(c.accent),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 海报卡：统一使用 NovelCover + CoverArrival + PaperCoverFlight。
class _PosterTile extends StatelessWidget {
  const _PosterTile({
    required this.series,
    required this.novel,
    required this.heroTag,
    required this.onTap,
  });

  final SeriesGroup series;
  final wk.Novel novel;
  final Object heroTag;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final first = series.first;
    final progress = series.progress;
    final meta = [
      if (first.authors.isNotEmpty) first.authors.first,
      if (series.items.length > 1) '共 ${series.items.length} 卷',
    ].join(' · ');

    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final w = constraints.maxWidth;
          final h = w / kCoverAspect;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: w,
                height: h,
                child: Stack(
                  children: [
                    NovelCover(
                      novel,
                      width: w,
                      height: h,
                      heroTag: heroTag,
                    ),
                    if (series.items.length > 1)
                      Positioned(
                        top: 6,
                        right: 6,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.62),
                            borderRadius: BorderRadius.circular(5),
                          ),
                          child: Text(
                            '${series.items.length} 卷',
                            style: const TextStyle(
                              fontSize: 10,
                              color: Colors.white,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ),
                    if (progress != null && progress.totalPages > 0)
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: ClipRRect(
                          borderRadius: const BorderRadius.vertical(
                            bottom: Radius.circular(ArchiveDesign.coverRadius),
                          ),
                          child: LinearProgressIndicator(
                            value: progress.ratio,
                            minHeight: 3,
                            backgroundColor: Colors.black.withValues(alpha: 0.3),
                            valueColor: AlwaysStoppedAnimation<Color>(c.accent),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 7),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      series.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14,
                        height: 1.28,
                        fontWeight: FontWeight.w500,
                        color: c.ink,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      meta,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: c.muted),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _RowTile extends StatelessWidget {
  const _RowTile({
    required this.series,
    required this.novel,
    required this.heroTag,
    required this.onTap,
  });

  final SeriesGroup series;
  final wk.Novel novel;
  final Object heroTag;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final progress = series.progress;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: c.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: c.line),
          boxShadow: c.shadowCard,
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            NovelCover(
              novel,
              width: 64,
              height: 88,
              heroTag: heroTag,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    series.title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 15,
                      height: 1.3,
                      fontWeight: FontWeight.w600,
                      color: c.ink,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    [
                      if (series.first.authors.isNotEmpty) series.first.authors.first else '佚名',
                      series.first.ext.toUpperCase(),
                      if (series.items.length > 1) '共 ${series.items.length} 卷',
                    ].join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12.5, color: c.muted),
                  ),
                  if (progress != null && progress.totalPages > 0) ...[
                    const SizedBox(height: 8),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(2),
                      child: LinearProgressIndicator(
                        value: progress.ratio,
                        minHeight: 3,
                        backgroundColor: c.surface2,
                        valueColor: AlwaysStoppedAnimation<Color>(c.accent),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            Icon(Icons.chevron_right_rounded, size: 20, color: c.code),
          ],
        ),
      ),
    );
  }
}

class _Pager extends StatelessWidget {
  const _Pager({
    required this.page,
    required this.pageCount,
    this.onPrevious,
    this.onNext,
    this.onJump,
  });

  final int page;
  final int pageCount;
  final VoidCallback? onPrevious;
  final VoidCallback? onNext;
  final VoidCallback? onJump;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Center(
      child: Container(
        constraints: const BoxConstraints(minHeight: 38),
        decoration: BoxDecoration(
          color: c.surface,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: c.lineStrong),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            IconButton(
              onPressed: onPrevious,
              icon: const Icon(Icons.chevron_left, size: 18),
              color: onPrevious != null ? c.ink : c.code,
              constraints: const BoxConstraints.tightFor(width: 36, height: 32),
              padding: EdgeInsets.zero,
            ),
            GestureDetector(
              onTap: onJump,
              behavior: HitTestBehavior.opaque,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                child: Text(
                  '$page / $pageCount',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: c.ink,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
            IconButton(
              onPressed: onNext,
              icon: const Icon(Icons.chevron_right, size: 18),
              color: onNext != null ? c.ink : c.code,
              constraints: const BoxConstraints.tightFor(width: 36, height: 32),
              padding: EdgeInsets.zero,
            ),
          ],
        ),
      ),
    );
  }
}
