# 前端改为复用 Wenku8_Flutter（2026-12-09）

## 为什么改

第一版客户端是我自己用 Material 3 画的一套界面，和 docker 里跑着的网页端（Wenku8 档案风）
完全是两种视觉语言。用户指出：**不要从零造轮子，直接用 `mikufoxxx/Wenku8_Flutter` 的 UI**。

## 复用了什么

参考仓库：<https://github.com/mikufoxxx/Wenku8_Flutter>（master，约 104 MB）
参考上游：`https://github.com/mikufoxxx/Wenku8_Flutter`（仅 UI 层复用）

按依赖闭包把 UI 层 87 个文件原样拷进 `lib/wenku/`：

| 模块 | 文件 | 用途 |
|---|---|---|
| 立体书架 | `archive_wave.dart`(1913 行) `archive_shelf_geometry.dart` `archive_spine_title.dart` `archive_scroll_simulation.dart` `archive_shelf_loading.dart` | 斜投影书脊阵列、抽书、波浪、惯性吸附 |
| 设计系统 | `archive_design.dart` `app_palette.dart` `app_typography.dart` `app_ui.dart` `archive_motion.dart` `archive_icons*.dart` | 纸面配色、刊头/区块/编号组件、动效曲线、图标 |
| 玻璃 Dock | `glass_dock.dart` `dock_layout.dart` + `third_party/`（liquid_glass_easy 5.0.0，path 依赖） | 液态玻璃胶囊底栏、滑块 |
| 数据模型 | `catalog.dart`（`Novel`/`NovelChapter`） `library_state.dart` 等 | 书架要吃的书本模型 |

新增适配层（我们自己的代码，不在参考仓库里）：

- `lib/adapter/wenku_adapter.dart`：`SeriesGroup → Novel`，书号 = 12 位 hex id 取前 12 位转 int
- `lib/adapter/auth_cover.dart`：封面要带 `Authorization`，实现了自定义 `ImageProvider`，
  并把参考仓库的 `LegacyCover.remoteLoader` 接到我们的 `/api/comic/:id/cover?v=coverV`
- `lib/pages/archive_home_page.dart`：首页 = 参考仓库的刊头 + 区块 + 立体书架 + 玻璃 Dock，
  数据仍来自 `/api/library`，点书走我们自己的选集面板和 PDF/CBZ 阅读器

## 对参考代码做的 3 处本地改动（都在文件里写了注释）

1. `legacy_cover.dart`：公开快照里取图函数被硬编码成“永远不可用”（`unavailableOnline()`），
   改成可注入的 `remoteLoader`，由 app 侧绑定到 comic-reader 的鉴权封面接口。
2. `glass_dock.dart`：`items.length <= 5` 的断言放宽到 6（网页端底栏就是 6 项：
   漫画/小说/全库/在线/排行/我的），并按屏宽均分 `itemWidth`。
3. `reading_activity.dart`：快照里 `reading_activity_detail.dart`（part 文件）缺失，
   原实现无法编译。用同名文件补了一个**功能等价的精简版**（按天累加、JSON 编解码、
   备份合并取最大值），去掉了客户端用不到的明细统计。文件头有说明。

## 现在长什么样

`lib/pages/archive_home_page.dart` 一屏：`漫画 / WK-COMIC · 02702 册` 刊头 →
`WK-SHELF / 立体书架 / 107 / 2780 册 · 第 1 / 31 架` → 立体书架（可左右拖、点开）→
海报网格（30:41 封面 + 标题 + 作者·卷数）→ 液态玻璃 Dock（6 项，选中蓝字）。

## 还差的（按优先级）

1. 网格/列表卡片还没换成参考仓库的 `BookGrid` 系列组件（现在是自绘的简化版）。
2. 详情页、阅读器外壳仍是我们的旧样式，没换成参考仓库的 `detail/reader` 版式。
3. 明暗主题、六套莫奈主色还没接（参考仓库有 `AppPalettePreferences`，我们只用了默认色）。
4. 参考仓库的书架内部还有“选中书目 + 翻页”chrome（`showChrome`），现在关掉了，
   换成我们自己的分页条；要不要开回来需要确认。
