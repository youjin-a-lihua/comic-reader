/// 书库状态：一次拉全量（约 2MB），本地按系列分页（60 个系列/页）。
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/config.dart';
import '../data/api_failure.dart';
import '../data/models.dart';
import 'session.dart';

class LibraryState {
  const LibraryState({
    this.data,
    this.loading = false,
    this.refreshing = false,
    this.error,
    this.filter = 'all',
    this.page = 0,
  });

  final LibraryData? data;
  final bool loading;

  /// 已有数据时的后台刷新（下拉刷新 / 换页保持画面）。
  final bool refreshing;

  final String? error;

  /// all | comic | novel
  final String filter;

  /// 0 起的页索引。
  final int page;

  LibraryState copyWith({
    LibraryData? data,
    bool? loading,
    bool? refreshing,
    String? error,
    bool clearError = false,
    String? filter,
    int? page,
  }) {
    return LibraryState(
      data: data ?? this.data,
      loading: loading ?? this.loading,
      refreshing: refreshing ?? this.refreshing,
      error: clearError ? null : (error ?? this.error),
      filter: filter ?? this.filter,
      page: page ?? this.page,
    );
  }

  bool get hasData => data != null;

  /// 按类型过滤后的系列列表（系列里只要有一本属于该类型就算）。
  List<SeriesGroup> get visibleSeries {
    final all = data?.series ?? const <SeriesGroup>[];
    if (filter == 'all') return all;
    return all.where((s) => s.items.any((i) => i.type == filter)).toList();
  }

  int get pageCount {
    final total = visibleSeries.length;
    if (total == 0) return 1;
    return (total + kPageSize - 1) ~/ kPageSize;
  }

  int get currentPage => page.clamp(0, pageCount - 1);

  List<SeriesGroup> get pageSeries {
    final start = currentPage * kPageSize;
    return visibleSeries.skip(start).take(kPageSize).toList();
  }

  int get firstIndex => visibleSeries.isEmpty ? 0 : currentPage * kPageSize + 1;
  int get lastIndex => (currentPage + 1) * kPageSize > visibleSeries.length
      ? visibleSeries.length
      : (currentPage + 1) * kPageSize;
}

class LibraryController extends StateNotifier<LibraryState> {
  LibraryController(this._ref) : super(const LibraryState(loading: true));

  final Ref _ref;

  Future<void> load({bool force = false}) async {
    if (state.loading && !force && state.hasData) return;
    state = state.copyWith(
      loading: !state.hasData,
      refreshing: state.hasData,
      clearError: true,
    );
    try {
      final data = await _ref.read(comicApiProvider).fetchLibrary();
      if (!mounted) return;
      state = state.copyWith(data: data, loading: false, refreshing: false, page: 0);
    } on ApiFailure catch (e) {
      if (!mounted) return;
      state = state.copyWith(loading: false, refreshing: false, error: e.message);
    } catch (e) {
      if (!mounted) return;
      state = state.copyWith(
        loading: false,
        refreshing: false,
        error: ApiFailure.fromAny(e).message,
      );
    }
  }

  /// 从阅读器返回后，用 /api/progress-summary 把卡片进度刷成服务端的最新值。
  Future<void> refreshProgress() async {
    final data = state.data;
    if (data == null) return;
    try {
      final summary = await _ref.read(comicApiProvider).progressSummary();
      if (summary.isEmpty || !mounted) return;
      final series = data.series.map((s) {
        final items = s.items
            .map(
              (i) => summary.containsKey(i.id)
                  ? i.copyWith(progress: summary[i.id], bookmarked: summary[i.id]!.bookmarked)
                  : i,
            )
            .toList();
        return SeriesGroup(name: s.name, count: s.count, items: items);
      }).toList();
      state = state.copyWith(
        data: LibraryData(
          series: series,
          total: data.total,
          types: data.types,
          version: data.version,
          recent: data.recent,
          recentLabel: data.recentLabel,
        ),
      );
    } catch (_) {
      // 刷新进度失败不影响阅读体验。
    }
  }

  /// 在详情页切换收藏后，立即同步本地书库与 3D 书架「收藏」源。
  void setBookmarkLocal(String comicId, bool bookmarked) {
    final data = state.data;
    if (data == null) return;
    final series = data.series.map((s) {
      final changed = s.items.any((i) => i.id == comicId);
      if (!changed) return s;
      final items = s.items
          .map((i) => i.id == comicId ? i.copyWith(bookmarked: bookmarked) : i)
          .toList();
      return SeriesGroup(name: s.name, count: s.count, items: items);
    }).toList();
    final recent = data.recent
        .map((i) => i.id == comicId ? i.copyWith(bookmarked: bookmarked) : i)
        .toList();
    state = state.copyWith(
      data: LibraryData(
        series: series,
        total: data.total,
        types: data.types,
        version: data.version,
        recent: recent,
        recentLabel: data.recentLabel,
      ),
    );
  }

  void setFilter(String filter) {
    if (state.filter == filter) return;
    state = state.copyWith(filter: filter, page: 0);
  }

  void goToPage(int page) {
    final target = page.clamp(0, state.pageCount - 1);
    if (target == state.currentPage) return;
    state = state.copyWith(page: target);
  }

  void nextPage() => goToPage(state.currentPage + 1);

  void previousPage() => goToPage(state.currentPage - 1);
}

final libraryControllerProvider = StateNotifierProvider<LibraryController, LibraryState>((ref) {
  // 跟随账号：登录、退出、换账号都会重建 controller，不会把上一个账号的
  // 书库/进度带到新人身上（之前用 ref.invalidate 会撞上“旧 controller 已 dispose”）。
  ref.watch(sessionProvider.select((s) => s.username));
  return LibraryController(ref);
});

/// 搜索：300ms 防抖在页面里做，这里只负责请求；query 为空时返回空列表。
final searchTypeProvider = StateProvider<String>((ref) => '');

final searchResultsProvider = FutureProvider.autoDispose.family<List<ComicItem>, String>((
  ref,
  query,
) async {
  final q = query.trim();
  if (q.isEmpty) return const <ComicItem>[];
  final type = ref.watch(searchTypeProvider);
  return ref
      .watch(comicApiProvider)
      .search(q, type: type.isEmpty ? null : type);
});

/// 排行榜（周榜 + 总榜）。
final rankingProvider = FutureProvider.autoDispose<RankingData>((ref) {
  return ref.watch(comicApiProvider).fetchRanking();
});

/// 3D 书架「为你推荐」ID 列表，按 scope（comic / novel / all）拉取。
final recommendationIdsProvider = FutureProvider.autoDispose.family<List<String>, String>((
  ref,
  scope,
) {
  return ref.watch(comicApiProvider).fetchRecommendationIds(scope);
});

/// 单个系列内某本书的最新进度（用于从阅读器返回后刷新卡片）。
final progressOverridesProvider = StateProvider<Map<String, ProgressInfo>>((ref) => const {});
