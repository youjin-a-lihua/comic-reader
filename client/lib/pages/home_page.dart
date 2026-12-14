/// 首页：与网页端同构的「漫画 / 小说 / 全库」三个页签。
/// 顶栏 51px + 区块头 + 分段控件 + 立体书架 + 网格/列表 + 分页 + 底栏 dock。
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/config.dart';
import '../data/models.dart';
import '../design/wk_scope.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../widgets/wk_cards.dart';
import '../widgets/wk_chrome.dart';
import '../widgets/wk_shelf.dart';
import 'open_reader.dart';
import 'volume_sheet.dart';

class HomePage extends ConsumerStatefulWidget {
  const HomePage({super.key});

  @override
  ConsumerState<HomePage> createState() => _HomePageState();
}

class _HomePageState extends ConsumerState<HomePage> {
  int _tab = 0; // 0 漫画 / 1 小说 / 2 全库
  int _seg = 0; // 最新入库 / 为你推荐 / 正在阅读 / 收藏
  bool _listLayout = false;
  int _sort = 0; // 按最新 / 按系列 / 按书名
  int _page = 0;

  static const _tabs = [
    (label: '漫画', type: 'comic'),
    (label: '小说', type: 'novel'),
    (label: '全库', type: ''),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(libraryControllerProvider.notifier).load();
    });
  }

  Future<void> _open(SeriesGroup series) async {
    final item = await showVolumeSheet(context, series);
    if (item == null || !mounted) return;
    await openReader(context, item);
    if (!mounted) return;
    await ref.read(libraryControllerProvider.notifier).refreshProgress();
  }

  int _totalBooks(List<SeriesGroup> all) {
    final type = _tabs[_tab].type;
    if (type.isEmpty) return ref.watch(libraryControllerProvider).data?.total ?? 0;
    return ref.watch(libraryControllerProvider).data?.countOf(type) ?? 0;
  }

  List<SeriesGroup> _units(List<SeriesGroup> all) {
    final type = _tabs[_tab].type;
    final filtered = type.isEmpty
        ? List<SeriesGroup>.of(all)
        : all.where((s) => s.items.any((i) => i.type == type)).toList();
    switch (_sort) {
      case 1:
        filtered.sort((a, b) => a.title.compareTo(b.title));
        break;
      case 2:
        filtered.sort((a, b) => a.first.displayTitle.compareTo(b.first.displayTitle));
        break;
      default:
        filtered.sort((a, b) {
          final pa = a.progress?.updatedAt ?? a.first.mtime;
          final pb = b.progress?.updatedAt ?? b.first.mtime;
          return pb.compareTo(pa);
        });
    }
    return filtered;
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(libraryControllerProvider);
    final c = context.colors;
    final all = state.data?.series ?? const <SeriesGroup>[];
    final units = _units(all);
    final pageCount = units.isEmpty ? 1 : ((units.length + kPageSize - 1) ~/ kPageSize);
    final page = _page.clamp(0, pageCount - 1);
    final pageUnits = units.skip(page * kPageSize).take(kPageSize).toList();

    return Scaffold(
      backgroundColor: c.bg,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            WkTopBar(
              title: _tabs[_tab].label,
              actions: [
                WkIconButton(
                  icon: Icons.search,
                  tooltip: '搜索',
                  onPressed: () => context.push('/search'),
                ),
                WkIconButton(
                  icon: Icons.tune,
                  tooltip: '标签筛选',
                  onPressed: () => _showFilterHint(),
                ),
                WkIconButton(
                  icon: _listLayout ? Icons.grid_view_rounded : Icons.view_list_rounded,
                  tooltip: '切换视图',
                  onPressed: () => setState(() => _listLayout = !_listLayout),
                ),
                WkIconButton(
                  icon: c.dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
                  tooltip: '切换主题',
                  onPressed: () => ref.read(wkSettingsProvider.notifier).toggleDark(),
                ),
                WkAvatar(
                  label: (ref.watch(sessionProvider).username ?? '?').characters.first.toUpperCase(),
                  onTap: () => _showAccountSheet(),
                ),
              ],
            ),
            Expanded(
              child: _buildBody(state, units, pageUnits, page, pageCount, _totalBooks(all)),
            ),
          ],
        ),
      ),
      bottomNavigationBar: WkDock(
        index: _tab,
        items: const [
          WkDockItem(icon: Icons.grid_view_rounded, label: '漫画'),
          WkDockItem(icon: Icons.menu_book_outlined, label: '小说'),
          WkDockItem(icon: Icons.layers_outlined, label: '全库'),
          WkDockItem(icon: Icons.public, label: '在线'),
          WkDockItem(icon: Icons.bar_chart_rounded, label: '排行'),
          WkDockItem(icon: Icons.person_outline, label: '我的'),
        ],
        onTap: (i) {
          if (i <= 2) {
            setState(() {
              _tab = i;
              _page = 0;
            });
          } else if (i == 5) {
            _showAccountSheet();
          } else {
            ScaffoldMessenger.of(context)
              ..hideCurrentSnackBar()
              ..showSnackBar(SnackBar(content: Text('${['在线', '排行'][i - 3]}还没做，先看书库吧')));
          }
        },
      ),
    );
  }

  Widget _buildBody(
    LibraryState state,
    List<SeriesGroup> units,
    List<SeriesGroup> pageUnits,
    int page,
    int pageCount,
    int totalBooks,
  ) {
    if (!state.hasData) {
      if (state.loading) return const Center(child: CircularProgressIndicator());
      if (state.error != null) {
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.wifi_off_rounded, size: 40, color: context.colors.code),
                const SizedBox(height: 12),
                Text(state.error!, textAlign: TextAlign.center, style: context.text.meta),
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
      return const SizedBox.shrink();
    }

    return RefreshIndicator(
      onRefresh: () => ref.read(libraryControllerProvider.notifier).load(force: true),
      child: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 18, 16, 0),
            sliver: SliverToBoxAdapter(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  WkSectionHead(
                    title: '立体书架',
                    count: '${pageUnits.fold<int>(0, (n, s) => n + s.items.length)} / $totalBooks 册',
                  ),
                  const SizedBox(height: 12),
                  WkSegmented(
                    labels: const ['最新入库', '为你推荐', '正在阅读', '收藏'],
                    index: _seg,
                    onChanged: (i) => setState(() => _seg = i),
                  ),
                  const SizedBox(height: 12),
                  Divider(height: 0.5, thickness: 0.5, color: context.colors.hairline),
                ],
              ),
            ),
          ),
          if (!_listLayout)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(8, 16, 0, 8),
                child: WkShelf(series: pageUnits, onTap: _open),
              ),
            ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            sliver: _listLayout
                ? SliverList.separated(
                    itemCount: pageUnits.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (context, i) =>
                        WkListRow(series: pageUnits[i], onTap: () => _open(pageUnits[i])),
                  )
                : SliverGrid(
                    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: 2,
                      mainAxisSpacing: 18,
                      crossAxisSpacing: 12,
                      childAspectRatio: 0.62,
                    ),
                    delegate: SliverChildBuilderDelegate(
                      (context, i) => WkPosterCard(
                        series: pageUnits[i],
                        onTap: () => _open(pageUnits[i]),
                      ),
                      childCount: pageUnits.length,
                    ),
                  ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 26, 16, 24),
            sliver: SliverToBoxAdapter(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(_tab == 2 ? '全部藏书' : (_tab == 1 ? '全部小说' : '全部漫画'),
                          style: context.text.sectionTitle),
                      const SizedBox(width: 8),
                      Text('${units.length} 册', style: context.text.sectionCount),
                      const Spacer(),
                      WkSegmented(
                        labels: const ['按最新', '按系列', '按书名'],
                        index: _sort,
                        compact: true,
                        onChanged: (i) => setState(() {
                          _sort = i;
                          _page = 0;
                        }),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      WkPager(
                        page: page + 1,
                        pageCount: pageCount,
                        onPrevious: page > 0 ? () => setState(() => _page = page - 1) : null,
                        onNext: page < pageCount - 1 ? () => setState(() => _page = page + 1) : null,
                        onJump: _showJumpDialog,
                      ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  Divider(height: 0.5, thickness: 0.5, color: context.colors.hairline),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _showFilterHint() {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(const SnackBar(content: Text('标签筛选在网页端有，客户端下一版补')));
  }

  Future<void> _showJumpDialog() async {
    final controller = TextEditingController(text: '${_page + 1}');
    final result = await showDialog<int>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('跳到第几页'),
        content: TextField(
          controller: controller,
          keyboardType: TextInputType.number,
          autofocus: true,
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
    if (result != null) setState(() => _page = (result - 1).clamp(0, 9999));
  }

  Future<void> _showAccountSheet() async {
    final session = ref.watch(sessionProvider);
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: context.colors.surface,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              title: Text(session.username ?? '未登录', style: context.text.rowTitle),
              subtitle: Text(ref.watch(serverUrlProvider), style: context.text.small),
            ),
            const Divider(height: 1),
            ListTile(
              leading: const Icon(Icons.logout, size: 20),
              title: Text('退出登录', style: context.text.rowTitle),
              onTap: () async {
                Navigator.pop(context);
                await ref.read(sessionProvider.notifier).logout();
              },
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }
}
