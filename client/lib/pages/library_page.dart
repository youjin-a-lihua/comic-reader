/// 书库页：网格 + 系列折叠 + 本地分页 + 类型筛选。
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/config.dart';
import '../data/models.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../widgets/comic_cover.dart';
import '../widgets/error_view.dart';
import '../widgets/pagination_bar.dart';
import 'open_reader.dart';
import 'volume_sheet.dart';

class LibraryPage extends ConsumerStatefulWidget {
  const LibraryPage({super.key});

  @override
  ConsumerState<LibraryPage> createState() => _LibraryPageState();
}

class _LibraryPageState extends ConsumerState<LibraryPage> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(libraryControllerProvider.notifier).load();
    });
  }

  Future<void> _openSeries(SeriesGroup series) async {
    final item = await showVolumeSheet(context, series);
    if (item == null || !mounted) return;
    await openReader(context, item);
    if (!mounted) return;
    // 回来以后把卡片上的进度刷新一下（服务端 /api/progress-summary 是权威）。
    await ref.read(libraryControllerProvider.notifier).refreshProgress();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(libraryControllerProvider);
    final controller = ref.read(libraryControllerProvider.notifier);
    final scheme = Theme.of(context).colorScheme;
    final data = state.data;

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 16,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('书库', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            Text(
              data == null
                  ? '正在加载…'
                  : '共 ${data.total} 本 · ${data.countOf('comic')} 漫画 / ${data.countOf('novel')} 小说',
              style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant),
            ),
          ],
        ),
        actions: [
          IconButton(
            onPressed: () => context.push('/search'),
            icon: const Icon(Icons.search),
            tooltip: '搜索',
          ),
          IconButton(
            onPressed: state.refreshing ? null : () => controller.load(force: true),
            icon: state.refreshing
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh),
            tooltip: '刷新书库',
          ),
          _AccountMenu(),
        ],
      ),
      body: Column(
        children: [
          _FilterChips(state: state, onChanged: controller.setFilter),
          if (state.error != null && state.hasData)
            _InlineError(message: state.error!, onRetry: () => controller.load(force: true)),
          Expanded(child: _buildBody(state, controller)),
        ],
      ),
      bottomNavigationBar: state.hasData
          ? PaginationBar(
              page: state.currentPage,
              pageCount: state.pageCount,
              firstItem: state.firstIndex,
              lastItem: state.lastIndex,
              totalItems: state.visibleSeries.length,
              onPrevious: state.currentPage > 0 ? controller.previousPage : null,
              onNext: state.currentPage < state.pageCount - 1 ? controller.nextPage : null,
              onJump: controller.goToPage,
            )
          : null,
    );
  }

  Widget _buildBody(LibraryState state, LibraryController controller) {
    if (!state.hasData) {
      if (state.loading) {
        return const Center(child: CircularProgressIndicator());
      }
      if (state.error != null) {
        return ErrorStateView(
          message: state.error!,
          onRetry: () => controller.load(force: true),
        );
      }
      return const SizedBox.shrink();
    }

    final series = state.pageSeries;
    if (series.isEmpty) {
      return const Center(child: Text('这类内容还没有'));
    }

    return RefreshIndicator(
      onRefresh: () => controller.load(force: true),
      child: GridView.builder(
        padding: const EdgeInsets.fromLTRB(12, 4, 12, 16),
        physics: const AlwaysScrollableScrollPhysics(),
        gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
          maxCrossAxisExtent: 132,
          mainAxisExtent: 132 / kCoverAspect + 62,
          crossAxisSpacing: 10,
          mainAxisSpacing: 16,
        ),
        itemCount: series.length,
        itemBuilder: (context, index) {
          final group = series[index];
          return _SeriesCard(series: group, onTap: () => _openSeries(group));
        },
      ),
    );
  }
}

class _FilterChips extends StatelessWidget {
  const _FilterChips({required this.state, required this.onChanged});

  final LibraryState state;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final data = state.data;
    final items = <(String, String, int)>[
      ('all', '全部', data?.series.length ?? 0),
      ('comic', '漫画', data?.countOf('comic') ?? 0),
      ('novel', '小说', data?.countOf('novel') ?? 0),
    ];

    return SizedBox(
      height: 48,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        itemCount: items.length,
        separatorBuilder: (context, index) => const SizedBox(width: 8),
        itemBuilder: (context, index) {
          final (value, label, count) = items[index];
          final selected = state.filter == value;
          return ChoiceChip(
            label: Text(count > 0 ? '$label $count' : label),
            selected: selected,
            showCheckmark: false,
            onSelected: (_) => onChanged(value),
          );
        },
      ),
    );
  }
}

class _SeriesCard extends StatelessWidget {
  const _SeriesCard({required this.series, required this.onTap});

  final SeriesGroup series;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final progress = series.progress;
    final authors = series.first.authors;
    final subtitle = authors.isNotEmpty ? authors.take(2).join(' / ') : series.tags.take(2).join(' · ');

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final coverHeight = constraints.maxWidth / kCoverAspect;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                height: coverHeight,
                child: Stack(
                  children: [
                    Positioned.fill(
                      child: ComicCover(item: series.first, borderRadius: 10, enforceAspect: false),
                    ),
                    if (series.items.length > 1)
                      Positioned(
                        top: 6,
                        right: 6,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                          decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.62),
                            borderRadius: BorderRadius.circular(5),
                          ),
                          child: Text(
                            '${series.items.length} 卷',
                            style: const TextStyle(fontSize: 9.5, color: Colors.white, fontWeight: FontWeight.w600),
                          ),
                        ),
                      ),
                    if (progress != null)
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: ClipRRect(
                          borderRadius: const BorderRadius.vertical(bottom: Radius.circular(10)),
                          child: LinearProgressIndicator(
                            value: progress.ratio,
                            minHeight: 3,
                            backgroundColor: Colors.black.withValues(alpha: 0.35),
                            valueColor: AlwaysStoppedAnimation<Color>(scheme.primary),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 6),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      series.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, height: 1.25, color: scheme.onSurface),
                    ),
                    const Spacer(),
                    Text(
                      subtitle.isEmpty ? '${series.items.length} 册' : subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 10.5, color: scheme.onSurfaceVariant),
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

class _InlineError extends StatelessWidget {
  const _InlineError({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 0, 12, 8),
      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
      decoration: BoxDecoration(
        color: scheme.errorContainer.withValues(alpha: 0.7),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        children: [
          Icon(Icons.wifi_off_rounded, size: 16, color: scheme.onErrorContainer),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: scheme.onErrorContainer),
            ),
          ),
          TextButton(onPressed: onRetry, child: const Text('重试')),
        ],
      ),
    );
  }
}

class _AccountMenu extends ConsumerWidget {
  const _AccountMenu();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final serverUrl = ref.watch(serverUrlProvider);
    return PopupMenuButton<String>(
      icon: const Icon(Icons.account_circle_outlined),
      tooltip: '账号',
      onSelected: (value) async {
        if (value == 'logout') {
          final ok = await showDialog<bool>(
            context: context,
            builder: (context) => AlertDialog(
              title: const Text('退出登录'),
              content: const Text('退出后本机保存的 token 会被清掉。'),
              actions: [
                TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('取消')),
                FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('退出')),
              ],
            ),
          );
          if (ok == true) {
            await ref.read(sessionProvider.notifier).logout();
          }
        }
      },
      itemBuilder: (context) => [
        PopupMenuItem<String>(
          enabled: false,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                session.username ?? '未登录',
                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 2),
              Text(serverUrl, style: const TextStyle(fontSize: 11)),
            ],
          ),
        ),
        const PopupMenuDivider(),
        const PopupMenuItem<String>(
          value: 'logout',
          child: Row(
            children: [
              Icon(Icons.logout, size: 18),
              SizedBox(width: 8),
              Text('退出登录'),
            ],
          ),
        ),
      ],
    );
  }
}
