/* ==========================================================================
   wenku-wave.js — ArchiveFileCarousel（2.5D 斜轴测档案盒波浪矩阵）
   1:1 移植自 GitHub Wenku8_Flutter / lib/archive_wave.dart
   （ArchiveShelfGeometry · _WavePose · archiveSpineRuns）

   · 彻底摒弃旧版木板、彩色书脊与右侧方框卡：每册是一只有厚度、有顶面纸页、
     有落地投影的实心档案盒；选中项沿斜轴抽出并抬升，其余沿「轨道」下沉排开。
   · 画家算法固定为 z-index: 10 + i，选中项不单独抬 z。
   · 静止状态零 RAF / 定时器：只在拖拽、吸附动画与 ResizeObserver 回调里写样式。
   · 样式随脚本注入（#wkWaveStyle），全部锚定 html[data-design="wenku"]，Apple 风不受影响。

    V3：虚拟化滑动窗口 + 2px 档案快速定位轨
    · DOM 常量级：st.liveVols（Map: i → v）只挂载焦点两侧 WINDOW_HALF 册（含 1 册滞回，
      最多 19 个 .wk-wave-vol），100+ 册依旧只渲染十几个节点；画家算法 z-index: 10 + i
      与 appendChild 顺序无关，故无需重排 DOM。
    · .wk-wave-scrub：2px 轨道 + 8px 方形滑块，侧栏与底栏各一，拖动即时定位、松手吸附。

    V4：精装书布面材质 + 建筑搁板
    · 默认 Book 模式（缺失 data-wk-shelf-mat 或="book"）使用 12 色策展书布；
      data-wk-shelf-mat="archive" 才保留旧米色档案盒细节。
    · 封面主色渐进采样（8x8 canvas + 300 条缓存），同步回退色保证挂载零闪烁。
   ========================================================================== */
(function () {
  'use strict';

  var STYLE_ID = 'wkWaveStyle';
  var VERSION = '202612202';
  // 默认最多 120 册（opts.maxBooks > 0 可覆盖）；书脊标题最多 7 个视觉单元
  var MAX_BOOKS = 120;
  var SPINE_UNITS = 7;
  // 滑动窗口半宽：同一时刻至多挂载 17 册（含两侧各 1 册滞回则 19 册）
  var WINDOW_HALF = 8;

  // ── ArchiveShelfGeometry ───────────────────────────────────────────────
  var DEPTH_X = 0.66;     // depthX：斜轴测 x 轴
  var DEPTH_Y = -0.30;    // depthY：斜轴测 y 轴（向上）
  var ROW_STEP = 0;       // rowStep：静止册全部落在同一物理搁板，无轨道下沉
  var RADIUS = 1.48;      // radius：波浪半径（单位：册）
  var DRAG_RADIUS = 1.12; // dragRadius：拖动时温和收敛波浪
  var PULL_RATIO = 0.84;  // pullRatio：抽出距离相对封面宽度
  var DRAG_RATE_MOUSE = 4.4, DRAG_RATE_TOUCH = 5.4, SIM_OMEGA = 12.0, MIN_FLING_VEL = 1.6, HANDOFF_SPEED = 4.0;

  var CSS = [
    '/* 容器去框：官方 discovery.png 的干净留白，不再有方框卡 */',
    'html[data-design="wenku"] .wk-archive-shelf { background: transparent; border: 0; box-shadow: none; border-radius: 0; padding: 0; margin: 4px 0 18px; }',
    'html[data-design="wenku"] .wk-wave {',
    '  --wk-vol-face: #F2F0E9; --wk-vol-face-2: #E3DFD3; --wk-vol-edge: #CFC9BA; --wk-vol-ink: #1C1B18;',
    '  --wk-vol-cover-bg: #E9E5DA; --wk-vol-cap: #F4F1E8; --wk-vol-cap-line: #CFC9BA;',
    '  --wk-vol-shadow: rgba(28, 27, 24, 0.22); --wk-vol-hi: rgba(255, 255, 255, 0.55); --wk-vol-hover: #FEFDF8;',
    '  display: grid; grid-template-columns: minmax(0, 1fr); column-gap: 28px; align-items: center; color: var(--wk-ink);',
    '  font-family: var(--wk-font-sans, inherit); font-variant-numeric: tabular-nums;',
    '}',
    'html[data-design="wenku"][data-theme="dark"] .wk-wave {',
    '  --wk-vol-face: #2A2A2A; --wk-vol-face-2: #1F1F1F; --wk-vol-edge: #4A4A4A; --wk-vol-ink: #F2F2F2;',
    '  --wk-vol-cover-bg: #232323; --wk-vol-cap: #3B3B3B; --wk-vol-cap-line: #5A5A5A;',
    '  --wk-vol-shadow: rgba(0, 0, 0, 0.58); --wk-vol-hi: rgba(255, 255, 255, 0.08); --wk-vol-hover: #363636;',
    '}',
    '', '/* Book 模式（默认，缺失属性也生效）：奶油色多页书芯 */',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-wave { --wk-vol-cap: #F3EEE3; --wk-vol-cap-line: #CFC7B5; }',
    'html[data-design="wenku"][data-theme="dark"]:not([data-wk-shelf-mat="archive"]) .wk-wave { --wk-vol-cap: #B8B0A0; --wk-vol-cap-line: #8F887A; }',
    '', '/* 视口与舞台 */',
    'html[data-design="wenku"] .wk-wave-viewport { position: relative; width: 100%; overflow: hidden; isolation: isolate; touch-action: pan-y; cursor: grab; outline: none;',
    '  -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }',
    'html[data-design="wenku"] .wk-wave-viewport::before, html[data-design="wenku"] .wk-wave-viewport::after { content: ""; position: absolute; top: 0; bottom: 0; width: 28px; z-index: 10; pointer-events: none; }',
    'html[data-design="wenku"] .wk-wave-viewport::before { left: 0; background: linear-gradient(90deg, var(--wk-bg, #FAF9F7) 0%, transparent 100%); }',
    'html[data-design="wenku"] .wk-wave-viewport::after { right: 0; background: linear-gradient(270deg, var(--wk-bg, #FAF9F7) 0%, transparent 100%); }',
    'html[data-design="wenku"] .wk-wave-viewport.is-dragging { cursor: grabbing; }',
    'html[data-design="wenku"] .wk-wave-viewport.is-dragging * { transition: none !important; }',
    'html[data-design="wenku"] .wk-wave-viewport:focus-visible { box-shadow: 0 0 0 3px var(--wk-accent-soft); border-radius: 4px; }',
    'html[data-design="wenku"] .wk-wave-stage, html[data-design="wenku"] .wk-shelf-stage { position: relative; z-index: 5; margin: 0 auto; background: none; touch-action: pan-y; }',
    'html[data-design="wenku"] .wk-wave-track { position: absolute; left: 0; top: 0; width: 100%; height: 100%; will-change: transform; pointer-events: none; }',
    'html[data-design="wenku"] .wk-wave-empty { padding: 28px 0 10px; text-align: center; font-size: 13px; letter-spacing: 0.08em; color: var(--wk-muted); }',
    '', '/* 建筑搁板：横跨整个视口容器，位于舞台之下，避免右侧书本悬空 */',
    'html[data-design="wenku"] .wk-wave-ledge { position: absolute; left: 0; right: 0; height: 14px; border-radius: 5px; z-index: 4; pointer-events: none;',
    '  background: linear-gradient(180deg, #F0EDE7 0%, #E5E0D6 45%, #D4CEC2 100%);',
    '  border-top: 1px solid rgba(255, 255, 255, 0.95);',
    '  box-shadow: 0 10px 22px -8px rgba(24, 23, 20, 0.16), inset 0 -1px 0 rgba(24, 23, 20, 0.08); }',
    'html[data-design="wenku"][data-theme="dark"] .wk-wave-ledge {',
    '  background: linear-gradient(180deg, #2B2A27 0%, #1F1E1C 50%, #141312 100%);',
    '  border-top: 1px solid rgba(255, 255, 255, 0.08);',
    '  box-shadow: 0 12px 24px -6px rgba(0, 0, 0, 0.60); }',
    '', '/* 每册：静态排入单轨 .wk-wave-track；仅处于波浪半径内的 2-3 册激活 .wk-vol-body.is-wave */',
    'html[data-design="wenku"] .wk-wave-vol { position: absolute; left: 0; top: 0; height: 100%; pointer-events: none; contain: layout style;',
    '  --wk-cloth: var(--wk-cloth-light, #35506B); --wk-cloth-ink: var(--wk-cloth-ink-light, #F7F5F0); }',
    'html[data-design="wenku"][data-theme="light"] .wk-wave-vol {',
    '  --wk-cloth: var(--wk-cloth-light, #35506B); --wk-cloth-ink: var(--wk-cloth-ink-light, #F7F5F0); }',
    'html[data-design="wenku"][data-theme="dark"] .wk-wave-vol {',
    '  --wk-cloth: var(--wk-cloth-dark, #294056); --wk-cloth-ink: var(--wk-cloth-ink-dark, #F2EFE9); }',
    'html[data-design="wenku"] .wk-vol-body { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; }',
    'html[data-design="wenku"] .wk-vol-body.is-wave { will-change: transform; }',
    'html[data-design="wenku"] .wk-vol-floor { position: absolute; left: 0; top: 0; pointer-events: none; border-radius: 3px; background: linear-gradient(180deg, var(--wk-vol-shadow) 0%, transparent 100%); }',
    'html[data-design="wenku"] .wk-vol-cap { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }',
    'html[data-design="wenku"] .wk-vol-cap { color: var(--wk-vol-cap-line); }',
    'html[data-design="wenku"] .wk-vol-cap line { opacity: 0.7; stroke-width: 0.6; }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cap line { opacity: 0.55; stroke-width: 0.55; }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cap polygon { stroke-width: 1; }',
    '', '/* 书脊：Book 模式为圆柱布面精装书脊（默认），archive 保留旧米色档案盒 */',
    'html[data-design="wenku"] .wk-vol-spine { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: auto; cursor: pointer; box-sizing: border-box;',
    '  background: var(--wk-vol-face); color: var(--wk-vol-ink); border: 1px solid var(--wk-vol-edge);',
    '  display: flex; flex-direction: column; align-items: center; padding: 7px 0 9px;',
    '  box-shadow: inset -2px 0 0 var(--wk-vol-face-2), inset 1px 0 0 var(--wk-vol-hi);',
    '  transition: background-color 0.25s var(--ease-out), border-color 0.25s var(--ease-out), color 0.25s var(--ease-out), box-shadow 0.25s var(--ease-out); }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-spine {',
    '  background-color: var(--wk-cloth, var(--wk-vol-face));',
    '  background-image: linear-gradient(90deg, rgba(255,255,255,0.20) 0%, rgba(255,255,255,0.04) 24%, rgba(0,0,0,0.03) 76%, rgba(0,0,0,0.24) 100%);',
    '  color: var(--wk-cloth-ink, #F7F5F0); border: 1px solid rgba(15, 14, 12, 0.30); padding: 8px 0 10px;',
    '  box-shadow: inset -2px 0 0 rgba(0, 0, 0, 0.18), inset 1px 0 0 rgba(255, 255, 255, 0.18), 0 1px 2px rgba(0, 0, 0, 0.10); }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-spine::after { content: ""; position: absolute; left: 1px; right: 1px; top: 0; height: 3px; pointer-events: none;',
    '  background: repeating-linear-gradient(90deg, var(--wk-cloth-headband, #E8DCC8) 0 2px, rgba(255,255,255,0.35) 2px 3px, rgba(0,0,0,0.16) 3px 4px); opacity: 0.95; }',
    'html[data-design="wenku"] .wk-vol-spine::before { content: ""; position: absolute; left: -1px; top: 6px; bottom: 6px; width: 2px; background: var(--wk-accent); opacity: 0; transform: scaleY(0.2); transform-origin: center;',
    '  transition: opacity 0.25s var(--ease-out), transform 0.3s var(--wk-ease); }',
    'html[data-design="wenku"] .wk-wave-vol.is-focus .wk-vol-spine::before { opacity: 1; transform: scaleY(1); }',
    'html[data-design="wenku"] .wk-vol-spine-no { flex: none; font-family: var(--wk-font-sans, inherit); font-size: 13px; font-variant-numeric: tabular-nums; letter-spacing: 0.04em; line-height: 1; color: inherit; opacity: 0.78; }',
    'html[data-design="wenku"] .wk-wave-vol.is-focus .wk-vol-spine-no { color: var(--wk-accent); opacity: 1; }',
    'html[data-design="wenku"] .wk-vol-spine-title { flex: 1 1 auto; min-height: 0; overflow: hidden; display: flex; flex-direction: column; align-items: center; gap: 1px; margin-top: 6px;',
    '  font-family: var(--wk-font-sans, inherit); font-size: 13px; font-weight: 600; line-height: 1.12; text-align: center; letter-spacing: 0.01em; }',
    'html[data-design="wenku"] .wk-vol-spine-title .wk-cjk-glyph { display: block; line-height: 1.12; }',
    'html[data-design="wenku"] .wk-vol-spine-title .wk-latin-run { flex: none; white-space: nowrap; writing-mode: vertical-rl; text-orientation: mixed; font-family: var(--wk-font-sans, inherit); font-size: 13px; font-weight: 600; letter-spacing: 0.04em; }',
    'html[data-design="wenku"] .wk-vol-spine-hole { flex: none; width: 6px; height: 6px; margin-top: 6px; box-sizing: border-box; border: 1px solid currentColor; border-radius: 50%; opacity: 0.6; background: transparent; }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-spine-hole { display: none; }',
    'html[data-design="wenku"] .wk-vol-spine-prog { position: absolute; right: 0; bottom: 0; width: 2px; background: var(--wk-accent); opacity: 0.65; pointer-events: none; }',
    'html[data-design="wenku"] .wk-wave-vol.is-focus .wk-vol-spine-prog { opacity: 1; }',
    '', '/* 封面：archive 保留斜轴测复古黑框；Book 模式为整幅精装护封前板 */',
    'html[data-design="wenku"] .wk-vol-cover { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: auto; cursor: pointer; box-sizing: border-box;',
    '  background: var(--wk-vol-cover-bg); color: var(--wk-vol-ink); border: 1px solid var(--wk-vol-edge);',
    '  display: flex; flex-direction: column; padding: 8px 10px 7px; box-shadow: inset 1px 0 0 var(--wk-vol-hi); }',
    'html[data-design="wenku"] .wk-vol-cover-code { font-family: var(--wk-font-sans, inherit); font-size: 10px; font-variant-numeric: tabular-nums; letter-spacing: 0.12em; line-height: 1; opacity: 0.62; }',
    'html[data-design="wenku"] .wk-vol-cover-img { position: relative; flex: 1 1 auto; min-height: 0; margin: 7px 0 6px; background: #1C1B18; border: 3px solid #1C1B18;',
    '  box-shadow: 0 0 0 1px rgba(28, 27, 24, 0.35), 0 0 0 3px var(--wk-vol-cover-bg), 0 0 0 4px rgba(28, 27, 24, 0.18); overflow: hidden; }',
    'html[data-design="wenku"] .wk-vol-cover-img img { display: block; width: 100%; height: 100%; object-fit: cover; }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cover { padding: 0; border-radius: 0 3px 3px 0; overflow: hidden;',
    '  border: 1px solid rgba(28, 27, 24, 0.18); background-color: var(--wk-cloth, var(--wk-vol-cover-bg));',
    '  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.18), inset 1px 0 0 rgba(255, 255, 255, 0.20); }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cover-code,',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cover-id { display: none; }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cover-img { flex: 1 1 auto; width: 100%; height: 100%; min-height: 0; margin: 0; border: 0; box-shadow: none; background: #1C1B18; }',
    'html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cover-img::after { content: ""; position: absolute; inset: 0; pointer-events: none;',
    '  background: linear-gradient(90deg, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.18) 3.5%, rgba(0,0,0,0.09) 7%, transparent 13%); }',
    'html[data-design="wenku"] .wk-vol-cover-blank { display: none; position: absolute; inset: 0; align-items: center; justify-content: center; text-align: center; padding: 8%;',
    '  color: #F4F1E8; font-family: var(--wk-font-sans, inherit); font-weight: 700; font-size: 13px; line-height: 1.45; word-break: break-word; }',
    'html[data-design="wenku"] .wk-vol-cover.is-blank .wk-vol-cover-blank { display: flex; }',
    'html[data-design="wenku"] .wk-vol-cover-id { align-self: flex-end; font-family: var(--wk-font-sans, inherit); font-size: 10px; font-variant-numeric: tabular-nums; letter-spacing: 0.08em; line-height: 1; opacity: 0.7; }',
    '@media (hover: hover) and (pointer: fine) {',
    '  html[data-design="wenku"][data-wk-shelf-mat="archive"] .wk-vol-spine:hover, html[data-design="wenku"][data-wk-shelf-mat="archive"] .wk-vol-cover:hover { background-color: var(--wk-vol-hover); }',
    '  html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-spine:hover { box-shadow: inset -2px 0 0 rgba(0, 0, 0, 0.18), inset 1px 0 0 rgba(255, 255, 255, 0.24), 0 2px 6px rgba(0, 0, 0, 0.18); }',
    '  html[data-design="wenku"]:not([data-wk-shelf-mat="archive"]) .wk-vol-cover:hover { box-shadow: 0 3px 8px rgba(0, 0, 0, 0.24), inset 1px 0 0 rgba(255, 255, 255, 0.26); }',
    '}',
    '', '/* 窄屏：紧凑底部排印信息区（< 900px）；翻页器不在手机端占位 */',
    'html[data-design="wenku"] .wk-wave-footer { display: flex; flex-direction: column; gap: 2px; margin-top: 8px; }',
    'html[data-design="wenku"] .wk-wave-footer-main { display: flex; align-items: center; gap: 12px; min-width: 0; }',
    'html[data-design="wenku"] .wk-wave-footer-text { flex: 1 1 auto; min-width: 0; padding: 2px 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }',
    'html[data-design="wenku"] .wk-wave-title { font-family: var(--wk-font-serif, \'Songti SC\', \'Noto Serif SC\', Georgia, serif); font-size: 18px; font-weight: 700; letter-spacing: -0.015em; line-height: 1.3; color: var(--wk-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    'html[data-design="wenku"] .wk-wave-sub { margin-top: 3px; font-family: var(--wk-font-sans, inherit); font-variant-numeric: tabular-nums; font-size: 13px; line-height: 1.5; color: var(--wk-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    'html[data-design="wenku"] .wk-shelf-hint { display: block; margin-top: 8px; font-family: var(--wk-font-sans, inherit); font-size: 12px; line-height: 1.45; letter-spacing: 0.02em; color: var(--wk-muted); opacity: 0.72;',
    '  -webkit-user-select: none; user-select: none; pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    'html[data-design="wenku"] .wk-wave-footer .wk-shelf-hint { padding-left: 2px; }',
    'html[data-design="wenku"] .wk-wave-side-panel .wk-shelf-hint { margin-top: 12px; }',
    'html[data-design="wenku"] .wk-wave-read-btn { flex: none; height: 32px; padding: 0 14px; border-radius: 999px; border: 0; background: var(--wk-ink); color: var(--wk-bg);',
    '  font-family: var(--wk-font-sans, inherit); font-size: 13px; font-weight: 600; line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;',
    '  transition: opacity 0.18s var(--ease-out), transform 0.14s var(--ease-out); }',
    'html[data-design="wenku"] .wk-wave-read-btn:active { transform: scale(0.96); }',
    'html[data-design="wenku"] .wk-wave-pager { display: none; }',
    'html[data-design="wenku"] .wk-pager-btn { width: 28px; height: 28px; border: 0; background: transparent; border-radius: 50%; color: var(--wk-ink);',
    '  font-family: var(--wk-font-sans, inherit); font-size: 14px; font-weight: 600; line-height: 1; cursor: pointer; display: grid; place-items: center;',
    '  transition: background-color 0.18s var(--ease-out), color 0.18s var(--ease-out), opacity 0.18s var(--ease-out); }',
    'html[data-design="wenku"] .wk-pager-btn:disabled { opacity: 0.3; cursor: default; background: transparent; }',
    'html[data-design="wenku"] .wk-pager-btn--sm { width: 28px; height: 28px; font-size: 13px; }',
    'html[data-design="wenku"] .wk-pager-label { font-family: var(--wk-font-sans, inherit); font-size: 13px; font-variant-numeric: tabular-nums; letter-spacing: 0.04em; }',
    'html[data-design="wenku"] .wk-side-pager { display: inline-flex; align-items: center; gap: 8px; }',
    '@media (hover: hover) and (pointer: fine) { html[data-design="wenku"] .wk-pager-btn:not(:disabled):hover { background: var(--wk-surface-2); } }',
    '', '/* 2px 档案快速定位轨（> 10 册时出现于侧栏与底栏） */',
    'html[data-design="wenku"] .wk-wave-scrub { position: relative; height: 24px; display: flex; align-items: center; cursor: pointer; touch-action: none; margin: 2px 0 0; outline: none; }',
    'html[data-design="wenku"] .wk-wave-scrub { -webkit-user-select: none; user-select: none; }',
    'html[data-design="wenku"] .wk-wave-scrub:focus-visible .wk-scrub-thumb { box-shadow: 0 0 0 3px var(--wk-accent-soft); }',
    'html[data-design="wenku"] .wk-scrub-track { position: relative; width: 100%; height: 2px; background: var(--wk-line-strong); border-radius: 1px; }',
    'html[data-design="wenku"] .wk-scrub-fill { display: block; height: 100%; width: var(--wk-scrub-pct, 0%); background: var(--wk-accent); border-radius: 1px; }',
    'html[data-design="wenku"] .wk-scrub-thumb { position: absolute; top: 50%; left: var(--wk-scrub-pct, 0%); width: 8px; height: 8px; border-radius: 1px; background: var(--wk-accent); transform: translate(-50%, -50%); box-shadow: 0 1px 3px rgba(0,0,0,0.2); transition: transform 0.12s ease; }',
    'html[data-design="wenku"] .wk-wave-scrub.is-scrubbing .wk-scrub-thumb { transform: translate(-50%, -50%) scale(1.35); }',
    '', '/* 宽屏：舞台右侧无框档案信息区（>= 900px） */',
    'html[data-design="wenku"] .wk-wave-side-panel { display: none; min-width: 0; padding: 10px 0 10px 18px; border-left: 0; }',
    'html[data-design="wenku"] .wk-wave-side-code { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-family: var(--wk-font-sans, inherit); font-size: 13px; font-variant-numeric: tabular-nums; letter-spacing: 0.04em; color: var(--wk-code); }',
    'html[data-design="wenku"] .wk-wave-side-title { margin: 12px 0 8px; font-family: var(--wk-font-serif, \'Songti SC\', \'Noto Serif SC\', Georgia, serif); font-size: 24px; font-weight: 700; line-height: 1.32; letter-spacing: -0.02em; color: var(--wk-ink);',
    '  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
    'html[data-design="wenku"] .wk-wave-side-sub { font-family: var(--wk-font-sans, inherit); font-variant-numeric: tabular-nums; font-size: 13px; line-height: 1.5; color: var(--wk-muted); }',
    'html[data-design="wenku"] .wk-wave-side-tags { margin-top: 10px; font-family: var(--wk-font-sans, inherit); font-variant-numeric: tabular-nums; font-size: 13px; line-height: 1.5; letter-spacing: 0.01em; color: var(--wk-muted); }',
    'html[data-design="wenku"] .wk-wave-side-tags:empty { display: none; }',
    'html[data-design="wenku"] .wk-wave-side-progress { margin-top: 16px; display: flex; flex-direction: column; gap: 7px; font-family: var(--wk-font-sans, inherit); font-size: 13px; font-variant-numeric: tabular-nums; color: var(--wk-muted); }',
    'html[data-design="wenku"] .wk-wave-side-progress-text { font-family: var(--wk-font-sans, inherit); font-size: 13px; font-variant-numeric: tabular-nums; }',
    'html[data-design="wenku"] .wk-wave-side-bar { display: block; height: 2px; background: var(--wk-raised-hi); overflow: hidden; }',
    'html[data-design="wenku"] .wk-wave-side-bar i { display: block; height: 100%; width: var(--wk-pct, 0%); background: var(--wk-accent); transition: width 0.45s var(--wk-ease); }',
    'html[data-design="wenku"] .wk-wave-side-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 20px; }',
    'html[data-design="wenku"] .wk-wave-primary-btn { background: var(--wk-ink); color: var(--wk-bg); border-radius: 999px; height: 38px; padding: 0 20px; font-family: var(--wk-font-sans, inherit); font-size: 13.5px; font-weight: 600;',
    '  border: 0; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: opacity 0.18s var(--ease-out), transform 0.14s var(--ease-out); }',
    'html[data-design="wenku"] .wk-wave-quiet-btn { background: transparent; border: 0; color: var(--wk-muted); padding: 0 8px; height: 38px; font-family: var(--wk-font-sans, inherit); font-size: 13.5px; font-weight: 500;',
    '  cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: color 0.18s var(--ease-out), opacity 0.18s var(--ease-out); }',
    'html[data-design="wenku"] .wk-wave-primary-btn:active, html[data-design="wenku"] .wk-wave-quiet-btn:active { transform: scale(0.96); }',
    '@media (hover: hover) and (pointer: fine) { html[data-design="wenku"] .wk-wave-primary-btn:hover { opacity: 0.88; } html[data-design="wenku"] .wk-wave-quiet-btn:hover { color: var(--wk-ink); } }',
    '@keyframes wkWaveSwap { from { opacity: 0; clip-path: inset(0 0 24% 0); transform: translate3d(0, 8px, 0); } to { opacity: 1; clip-path: inset(0 0 0% 0); transform: none; } }',
    'html[data-design="wenku"] .wk-wave-side-panel.is-swapping .wk-wave-side-body { animation: wkWaveSwap 260ms var(--wk-ease) backwards; }',
    '@media (min-width: 900px) {',
    '  html[data-design="wenku"] .wk-wave { grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr); }',
    '  html[data-design="wenku"] .wk-wave-footer { display: none; }',
    '  html[data-design="wenku"] .wk-wave-side-panel { display: block; }',
    '}',
    '@media (prefers-reduced-motion: reduce) {',
    '  html[data-design="wenku"] .wk-wave *, html[data-design="wenku"] .wk-wave *::before, html[data-design="wenku"] .wk-wave *::after { animation: none !important; transition: none !important; }',
    '}'
  ].join('\n');

  var _scopes = Object.create(null);
  var _enteredScopes = Object.create(null);
  function cubicBezierY(x, x1, y1, x2, y2) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var lo = 0, hi = 1, t = x;
    for (var i = 0; i < 10; i++) {
      t = (lo + hi) * 0.5;
      var mt = 1 - t;
      var bx = 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t;
      if (bx < x) lo = t; else hi = t;
    }
    var mt = 1 - t;
    return 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t;
  }

  // ── Bookcloth 色板 / 采样缓存 ──────────────────────────────────────────
  var CLOTH_LIGHT = ['#35506B', '#2F5446', '#6F343D', '#7E5E30', '#3E416A', '#7D483A', '#2F5B5F', '#583D5B', '#3A3F47', '#505C38', '#65594E', '#485A73'];
  var CLOTH_DARK = ['#294056', '#234237', '#582830', '#634A24', '#313456', '#63382C', '#24484B', '#462F49', '#2E3239', '#3F4A2B', '#50463D', '#39485D'];
  var _spineColorCache = new Map();
  var _sampleCanvas = null;

  function idHash(id) {
    var h = 5381, s = String(id || '');
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h;
  }
  function shelfMaterial() {
    return (document.documentElement.getAttribute('data-wk-shelf-mat') || 'book');
  }

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-f]{6}$/i.test(h)) return { r: 0, g: 0, b: 0 };
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  function rgbToHex(r, g, b) {
    var to = function (n) { var v = Math.round(clamp(n, 0, 255)).toString(16).toUpperCase(); return v.length < 2 ? '0' + v : v; };
    return '#' + to(r) + to(g) + to(b);
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var l = (max + min) / 2, h = 0, s = 0;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h * 360, s: s, l: l };
  }
  function hue2rgb(p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }
  function hslToRgb(h, s, l) {
    var r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
      h = ((h % 360) + 360) % 360 / 360;
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      var p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
  }
  function hslToHex(h, s, l) { var c = hslToRgb(h, s, l); return rgbToHex(c.r, c.g, c.b); }
  function relLumHex(hex) {
    var c = hexToRgb(hex);
    var f = function (n) { n /= 255; return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function contrastRatio(a, b) {
    var x = relLumHex(a), y = relLumHex(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  function headbandFromHex(hex) {
    var c = hexToRgb(hex), hsl = rgbToHsl(c.r, c.g, c.b);
    return hslToHex(hsl.h + 165, clamp(hsl.s * 0.55, 0.08, 0.22), clamp(hsl.l + 0.40, 0.68, 0.82));
  }
  function applyBookClothVars(volEl, lightBg, darkBg, headband) {
    if (!volEl) return;
    var light = lightBg || CLOTH_LIGHT[0], dark = darkBg || CLOTH_DARK[0];
    volEl.style.setProperty('--wk-cloth-light', light);
    volEl.style.setProperty('--wk-cloth-dark', dark);
    volEl.style.setProperty('--wk-cloth-ink-light', '#F7F5F0');
    volEl.style.setProperty('--wk-cloth-ink-dark', '#F2EFE9');
    volEl.style.setProperty('--wk-cloth-headband', headband || headbandFromHex(light));
  }
  function fallbackCloth(id) {
    var idx = idHash(id) % CLOTH_LIGHT.length;
    return { light: CLOTH_LIGHT[idx], dark: CLOTH_DARK[idx] };
  }

  // 8x8 离屏采样：主色 -> HSL 夹取 -> 深/浅布面与 WCAG 墨色；跨域失败静默回退。
  function sampleCoverSpine(img, id, volEl) {
    if (shelfMaterial() === 'archive') return;
    var key = String(id == null ? '' : id);
    var cached = _spineColorCache.get(key);
    if (cached) {
      applyBookClothVars(volEl, cached.lightHex, cached.darkHex, cached.headband);
      return;
    }
    if (!img || !img.complete || !img.naturalWidth) return;
    var canvas = _sampleCanvas;
    if (!canvas) {
      canvas = _sampleCanvas = document.createElement('canvas');
      canvas.width = 8; canvas.height = 8;
    } else if (canvas.width !== 8 || canvas.height !== 8) {
      canvas.width = 8; canvas.height = 8;
    }
    var ctx = canvas.getContext ? canvas.getContext('2d', { willReadFrequently: true }) : null;
    if (!ctx) return;
    try {
      ctx.clearRect(0, 0, 8, 8);
      ctx.drawImage(img, 0, 0, 8, 8);
    } catch (err) { return; }
    var data;
    try { data = ctx.getImageData(0, 0, 8, 8).data; } catch (err) { return; }

    var all = [], keep = [];
    for (var i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 24) continue;
      var r = data[i], g = data[i + 1], b = data[i + 2];
      var l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      var px = { r: r, g: g, b: b };
      all.push(px);
      if (l >= 0.08 && l <= 0.92) keep.push(px);
    }
    var use = keep.length ? keep : all;
    if (!use.length) return;
    var sr = 0, sg = 0, sb = 0;
    for (var k = 0; k < use.length; k++) { sr += use[k].r; sg += use[k].g; sb += use[k].b; }
    var hsl = rgbToHsl(sr / use.length, sg / use.length, sb / use.length);
    var sat = clamp(hsl.s, 0.18, 0.38);

    var lightL = clamp(hsl.l, 0.28, 0.44);
    var lightHex = hslToHex(hsl.h, sat, lightL);
    while (lightL > 0.28 && contrastRatio(lightHex, '#F7F5F0') < 5.5) {
      lightL = Math.max(0.28, lightL - 0.01);
      lightHex = hslToHex(hsl.h, sat, lightL);
    }

    var darkL = clamp(hsl.l, 0.22, 0.35);
    var darkHex = hslToHex(hsl.h, sat, darkL);
    while (darkL > 0.22 && contrastRatio(darkHex, '#F2EFE9') < 5.5) {
      darkL = Math.max(0.22, darkL - 0.01);
      darkHex = hslToHex(hsl.h, sat, darkL);
    }

    var headband = headbandFromHex(lightHex);
    _spineColorCache.set(key, { lightHex: lightHex, darkHex: darkHex, ink: '#F7F5F0', headband: headband });
    if (_spineColorCache.size > 300) {
      var oldest = _spineColorCache.keys().next();
      if (!oldest.done) _spineColorCache.delete(oldest.value);
    }
    applyBookClothVars(volEl, lightHex, darkHex, headband);
  }

  // ── 工具 ──────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function pad3(n) { return (n < 100 ? (n < 10 ? '00' : '0') : '') + n; }
  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  // 档案编号 WK-xxxxx：由 book id 派生的稳定五位数字（archive 模式封面用）
  function wkCodeOf(id) {
    return 'WK-' + String(10000 + (idHash(id) % 89999));
  }

  // 移植 archiveSpineRuns：拉丁字母/数字连成一个旋转 run，CJK 一字一行
  function spineRuns(title) {
    var runs = [], latin = '';
    var flush = function () { var t = latin.trim(); if (t) runs.push(t); latin = ''; };
    Array.from(String(title || '')).forEach(function (glyph) {
      if (/^[\x20-\x7e]+$/.test(glyph)) latin += glyph;
      else { flush(); if (glyph.trim()) runs.push(glyph); }
    });
    flush();
    return runs;
  }
  function spineTitleHtml(title) {
    var runs = spineRuns(title);
    var shown = runs.slice(0, SPINE_UNITS);
    var html = shown.map(function (run) {
      if (/^[\x20-\x7e]+$/.test(run)) {
        var text = run.length > 18 ? run.slice(0, 17) + '…' : run;
        return '<span class="wk-latin-run">' + esc(text) + '</span>';
      }
      return '<span class="wk-cjk-glyph">' + esc(run) + '</span>';
    }).join('');
    if (runs.length > SPINE_UNITS) html += '<span class="wk-cjk-glyph">…</span>';
    return html || '<span class="wk-cjk-glyph">' + esc(String(title || '卷').trim().slice(0, 1) || '卷') + '</span>';
  }

  // ── ArchiveShelfGeometry ───────────────────────────────────────────────
  function geometry(stageWidth) {
    var vw = Math.min(stageWidth, 520);
    var spine = Math.min(22, Math.max(18, vw * 0.046));
    var pitch = Math.round(spine + (vw <= 440 ? 14 : 12));
    var cover = Math.min(132, Math.max(106, vw * 0.32));
    var height = Math.round(cover / 0.71);
    var baseY = Math.round(-cover * DEPTH_Y + height * 0.34 + 14);
    var rowHeight = Math.round(baseY + height + 34);
    // 派生量（只用于 DOM 尺寸，不改变公式）
    var depthW = cover * DEPTH_X;                  // 封面在 x 轴上的投影宽
    var pullW = cover * PULL_RATIO * DEPTH_X;      // 抽出时的最大左移量
    var c30 = cover * 0.30;                        // 封面顶边在 y 轴上的投影高
    var s10 = spine * 0.10;                        // 书脊顶边斜率
    var originX = (vw / 2) - ((spine + depthW) / 2);
    return { vw: vw, spine: spine, pitch: pitch, cover: cover, height: height, baseY: baseY, rowHeight: rowHeight,
      depthW: depthW, pullW: pullW, c30: c30, s10: s10, originX: originX };
  }

  // ── _WavePose ──────────────────────────────────────────────────────────
  function pose(g, i, focus) {
    var d = i - focus, ad = Math.abs(d);
    var weight = ad >= RADIUS ? 0 : Math.pow(Math.cos(ad / RADIUS * Math.PI / 2), 2);
    var railY = 0;
    var pull = g.cover * PULL_RATIO * weight * (1.24 - 0.24 * weight);
    var lift = weight * weight * (3 - 2 * weight);
    var ox = -pull * DEPTH_X;
    var oy = g.baseY + railY - pull * DEPTH_Y - g.height * 0.28 * lift;
    var slotX = (g.vw / 2) - ((g.spine + g.cover * DEPTH_X) / 2) + (g.cover * PULL_RATIO * DEPTH_X) + d * g.pitch;
    return { d: d, weight: weight, railY: railY, pull: pull, lift: lift, ox: ox, oy: oy, slotX: slotX };
  }

  // ── DOM 构建 ───────────────────────────────────────────────────────────
  function shape(g) {
    var W = g.spine + g.depthW, H = g.c30 + g.s10 + 2;
    return {
      W: W, H: H,
      vb: '0 ' + (-g.c30 - 1).toFixed(2) + ' ' + W.toFixed(2) + ' ' + H.toFixed(2),
      pts: '0,0 ' + g.spine.toFixed(2) + ',' + g.s10.toFixed(2) + ' ' + W.toFixed(2) + ',' + (g.s10 - g.c30).toFixed(2) + ' ' + g.depthW.toFixed(2) + ',' + (-g.c30).toFixed(2)
    };
  }
  function capLines(g) {
    return [0.2, 0.4, 0.6, 0.8].map(function (t) {
      return { x1: (g.depthW * t).toFixed(2), y1: (-g.c30 * t).toFixed(2), x2: (g.spine + g.depthW * t).toFixed(2), y2: (g.s10 - g.c30 * t).toFixed(2) };
    });
  }

  // 册号 / 翻页标签：≥ 100 册时三位补零，否则两位
  function padNo(n, total) { return total >= 100 ? pad3(n) : pad2(n); }

  function volHtml(e, i, scope, total) {
    var blank = e.cover ? '' : ' is-blank';
    var pct = clamp(Math.round(e.pct || 0), 0, 100);
    return '<div class="wk-wave-vol" id="wk-wave-' + scope + '-vol-' + i + '" data-index="' + i + '" data-book-id="' + esc(e.id) + '"' +
      ' role="option" aria-selected="false" aria-label="' + esc(e.title) + '" style="z-index:' + (10 + i) + '">' +
      '<div class="wk-vol-floor" aria-hidden="true"></div>' +
      '<div class="wk-vol-body">' +
        '<div class="wk-vol-cover' + blank + '">' +
          '<span class="wk-vol-cover-code">NO.' + pad3(i + 1) + '</span>' +
          '<div class="wk-vol-cover-img">' + (e.cover
            ? '<img src="' + esc(e.cover) + '" alt="" decoding="async" onerror="this.closest(\'.wk-vol-cover\').classList.add(\'is-blank\');this.remove()">'
            : '') + '<div class="wk-vol-cover-blank">' + esc(e.title) + '</div></div>' +
          '<span class="wk-vol-cover-id">' + wkCodeOf(e.id) + '</span>' +
        '</div>' +
        '<svg class="wk-vol-cap" aria-hidden="true"><polygon points="" fill="var(--wk-vol-cap)" stroke="currentColor" stroke-width="0.8" stroke-linejoin="round"></polygon></svg>' +
        '<div class="wk-vol-spine">' +
          '<span class="wk-vol-spine-no">' + padNo(i + 1, total) + '</span>' +
          '<span class="wk-vol-spine-title">' + spineTitleHtml(e.title) + '</span>' +
          '<span class="wk-vol-spine-hole" aria-hidden="true"></span>' +
          (pct > 0 ? '<span class="wk-vol-spine-prog" style="height:' + clamp(pct, 4, 100) + '%" aria-hidden="true"></span>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function scrubHtml(n) {
    return '<div class="wk-wave-scrub" role="slider" tabindex="0" aria-label="快速定位书架" aria-valuemin="1" aria-valuemax="' + n + '" aria-valuenow="1">' +
      '<span class="wk-scrub-track"><i class="wk-scrub-fill"></i><b class="wk-scrub-thumb"></b></span></div>';
  }

  function rootHtml(st) {
    var n = st.entries.length;
    var prevBtn = '<button type="button" class="wk-pager-btn" data-act="prev" aria-label="上一册">&lt;</button>';
    var nextBtn = '<button type="button" class="wk-pager-btn" data-act="next" aria-label="下一册">&gt;</button>';
    var pager = prevBtn + '<span class="wk-pager-label">-- / --</span>' + nextBtn;
    var sidePager = '<span class="wk-pager-label">-- / --</span><span class="wk-side-pager">' +
      prevBtn.replace(/wk-pager-btn/g, 'wk-pager-btn wk-pager-btn--sm') +
      nextBtn.replace(/wk-pager-btn/g, 'wk-pager-btn wk-pager-btn--sm') + '</span>';
    var scrub = n > 10 ? scrubHtml(n) : '';
    // 舞台内的 .wk-wave-vol 由 syncWindow() 按需挂载（虚拟化滑动窗口），此处不再静态输出
    return '<div class="wk-wave-viewport" tabindex="0" role="listbox" aria-label="档案书架，共 ' + n + ' 册，左右拖动或使用方向键翻阅">' +
        '<div class="wk-wave-ledge" aria-hidden="true"></div>' +
        '<div class="wk-wave-stage wk-shelf-stage"><div class="wk-wave-track"></div></div>' +
      '</div>' +
      '<aside class="wk-wave-side-panel" aria-live="polite">' +
        '<div class="wk-wave-side-code">' + sidePager + '</div>' +
        scrub +
        '<div class="wk-wave-side-body">' +
          '<h2 class="wk-wave-side-title"></h2>' +
          '<div class="wk-wave-side-sub"></div>' +
          '<div class="wk-wave-side-tags"></div>' +
          '<div class="wk-wave-side-progress"><span class="wk-wave-side-progress-text"></span><span class="wk-wave-side-bar"><i></i></span></div>' +
        '</div>' +
        '<div class="wk-wave-side-actions">' +
          '<button type="button" class="wk-wave-primary-btn" data-act="read">开始阅读</button>' +
          '<button type="button" class="wk-wave-quiet-btn" data-act="open">查看详情 ›</button>' +
        '</div>' +
        '<span class="wk-shelf-hint">滑动或滚轮选书 · 点居中封面打开</span>' +
      '</aside>' +
      '<div class="wk-wave-footer">' +
        '<div class="wk-wave-footer-main">' +
          '<div class="wk-wave-footer-text" data-act="open" role="button" tabindex="0" aria-label="查看详情"><div class="wk-wave-title"></div><div class="wk-wave-sub"></div></div>' +
          '<button type="button" class="wk-wave-read-btn" data-act="read">阅读</button>' +
        '</div>' +
        scrub +
        '<div class="wk-wave-pager">' + pager + '</div>' +
        '<span class="wk-shelf-hint">滑动或滚轮选书 · 点居中封面打开</span>' +
      '</div>';
  }

  function render(hostEl, entries, scope, opts) {
    injectStyle();
    destroy(scope);
    if (!hostEl) return;
    opts = opts || {};
    var clampLimit = opts.maxBooks > 0 ? opts.maxBooks : MAX_BOOKS;
    var st = {
      host: hostEl, scope: scope, opts: opts,
      entries: (Array.isArray(entries) ? entries : []).slice(0, clampLimit),
      focus: 0, target: 0, from: 0, vel: 0, raf: 0, dragRaf: 0, dirty: false, t0: 0, dur: 0, geo: null, radiusCur: RADIUS, _radT: 0, dragging: false, entrance: 1, entranceRaf: 0,
      liveVols: new Map(), focusIdx: -1, lastFocusElIdx: -1, lastFocusUiAt: 0, lastScrubPct: '', lastAriaNow: '',
      pendingSamples: [], sampleTimer: 0,
      drag: null, scrubId: null, ro: null, onResize: null, listeners: [],
      wheelTimer: 0, lastDragAt: 0, lastTouchTapAt: 0,
      root: null, vp: null, stage: null, track: null, ui: {}
    };
    _scopes[scope] = st;
    if (!st.entries.length) {
      hostEl.insertAdjacentHTML('beforeend', '<div class="wk-wave"><div class="wk-wave-empty">' + esc(st.opts.emptyText || '书架暂无藏书') + '</div></div>');
      st.root = hostEl.querySelector('.wk-wave');
      return;
    }
    var n = st.entries.length;
    var want = Number.isInteger(st.opts.focus) ? st.opts.focus : (n >= 6 ? 3 : (n > 1 ? Math.floor((n - 1) / 2) : 0));
    st.focus = st.target = st.from = clamp(want, 0, n - 1);

    st.root = document.createElement('div');
    st.root.className = 'wk-wave';
    st.root.setAttribute('data-wk-scope', scope);
    st.root.innerHTML = rootHtml(st);
    hostEl.appendChild(st.root);

    st.vp = st.root.querySelector('.wk-wave-viewport');
    st.stage = st.root.querySelector('.wk-wave-stage');
    st.track = st.root.querySelector('.wk-wave-track');
    var q = function (sel) { return st.root.querySelector(sel); };
    var qa = function (sel) { return Array.prototype.slice.call(st.root.querySelectorAll(sel)); };
    st.ui = {
      ledge: q('.wk-wave-ledge'), sideBody: q('.wk-wave-side-panel'),
      sideTitle: q('.wk-wave-side-title'), sideSub: q('.wk-wave-side-sub'), sideTags: q('.wk-wave-side-tags'),
      sideProgress: q('.wk-wave-side-progress'), sideProg: q('.wk-wave-side-progress-text'), sideBar: q('.wk-wave-side-bar'),
      sideCta: q('.wk-wave-primary-btn'),
      footTitle: q('.wk-wave-title'), footSub: q('.wk-wave-sub'),
      labels: qa('.wk-pager-label'), prevs: qa('[data-act="prev"]'), nexts: qa('[data-act="next"]'),
      scrubs: qa('.wk-wave-scrub')
    };

    layout(st);
    bind(st);
    syncFocus(st);
    var modeSig = scope + ':' + String(opts.sourceMode || 'default');
    var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!reduced && _enteredScopes[scope] !== modeSig) {
      _enteredScopes[scope] = modeSig;
      runEntrance(st);
    }
  }

  // 逐册波浪涌起入场（1:1 对标 Wenku8 ArchiveFileCarousel 520ms inkProgress 编排）
  function applyEntranceFrame(st) {
    if (!st || !st.liveVols) return;
    var prog = st.entrance;
    st.liveVols.forEach(function (v, idx) {
      if (prog >= 1) {
        if (v._entDirty) {
          v._entDirty = false;
          v.el.style.transform = '';
          v.el.style.opacity = '';
        }
        return;
      }
      var start = clamp((idx - st.focus + 8) / 24, 0, 0.65);
      var u = clamp((prog - start) / 0.35, 0, 1);
      var p = 1 - Math.pow(1 - u, 3);
      v._entDirty = true;
      var dy = (1 - p) * 26;
      var sy = 0.92 + 0.08 * p;
      v.el.style.transform = 'translate3d(0,' + dy.toFixed(2) + 'px,0) scale3d(1,' + sy.toFixed(4) + ',1)';
      v.el.style.opacity = (0.04 + 0.96 * p).toFixed(3);
    });
  }
  function finishEntrance(st) {
    if (!st) return;
    if (st.entranceRaf) { cancelAnimationFrame(st.entranceRaf); st.entranceRaf = 0; }
    if (st.entrance < 1) {
      st.entrance = 1;
      applyEntranceFrame(st);
    }
  }
  function runEntrance(st) {
    finishEntrance(st);
    st.entrance = 0;
    applyEntranceFrame(st);
    var t0 = performance.now();
    var dur = 520;
    st.entranceRaf = requestAnimationFrame(function step(now) {
      st.entranceRaf = 0;
      var raw = clamp((now - t0) / dur, 0, 1);
      st.entrance = raw;
      applyEntranceFrame(st);
      if (raw < 1) st.entranceRaf = requestAnimationFrame(step);
    });
  }

  // ── 虚拟化滑动窗口 ─────────────────────────────────────────────────────
  function windowHalf(st) {
    var base = (st && st.geo && st.geo.vw <= 440) ? 10 : 12;
    // 静止时多挂 8 册（一次约 25-44ms 的 DOM 构建，放在静止时付掉）。
    // 拖动中窗口收窄但不会删除已有节点，于是整段拖动都不再 createVol ——
    // 实测拖动 7 本书会现建 7 册，正好对应 7 个 25-44ms 的长帧。
    var idle = st && !st.drag && !st.dragging && !st.raf;
    return idle ? base + 8 : base;
  }

  function flushSamples(st) {
    if (!st || st.drag || st.raf || !st.pendingSamples || !st.pendingSamples.length) return;
    if (st.sampleTimer) return;
    st.sampleTimer = setTimeout(function stepSample() {
      st.sampleTimer = 0;
      if (st.drag || st.raf || !st.pendingSamples.length) return;
      var batch = st.pendingSamples.splice(0, 3);
      for (var k = 0; k < batch.length; k++) {
        var job = batch[k];
        if (job && job.el && job.el.isConnected && job.img && job.img.complete && job.img.naturalWidth > 0) {
          sampleCoverSpine(job.img, job.id, job.el);
        }
      }
      if (st.pendingSamples.length && !st.drag && !st.raf) {
        st.sampleTimer = setTimeout(stepSample, 32);
      }
    }, 32);
  }

  // 从 volHtml 构建单个 .wk-wave-vol；若已有几何则立即写入静态尺寸与斜轴测基位。
  function createVol(e, i, st) {
    var tpl = document.createElement('div');
    tpl.innerHTML = volHtml(e, i, st.scope, st.entries.length);
    var el = tpl.firstElementChild;
    var v = { el: el, body: el.querySelector('.wk-vol-body'), floor: el.querySelector('.wk-vol-floor'),
      cover: el.querySelector('.wk-vol-cover'), cap: el.querySelector('.wk-vol-cap'), spine: el.querySelector('.wk-vol-spine'),
      inWave: false };
    var cloth = fallbackCloth(e.id);
    applyBookClothVars(el, cloth.light, cloth.dark);
    var img = el.querySelector('.wk-vol-cover-img img');
    if (img && shelfMaterial() !== 'archive') {
      var queueOrSample = function () {
        if (st.drag || st.raf) {
          st.pendingSamples.push({ img: img, id: e.id, el: el });
        } else {
          sampleCoverSpine(img, e.id, el);
        }
      };
      if (img.complete && img.naturalWidth > 0) queueOrSample();
      else img.addEventListener('load', queueOrSample, { once: true });
    }
    var curFi = clamp(Math.round(st.focus), 0, Math.max(0, st.entries.length - 1));
    if (i === curFi) { el.classList.add('is-focus'); el.setAttribute('aria-selected', 'true'); }
    if (st.geo) sizeVol(v, st.geo, i);
    return v;
  }

  // 预热窗口：拖拽与弹簧动画期间只增量挂载（batch DocumentFragment），停止后才裁剪旧节点。
  function syncWindow(st, force) {
    var n = st.entries.length;
    if (!n) return;
    var half = windowHalf(st);
    var center = clamp(Math.round(st.focus), 0, n - 1);
    var lo = Math.max(0, center - half);
    var hi = Math.min(n - 1, center + half);
    if (force || (!st.drag && !st.raf)) {
      var drop = [];
      st.liveVols.forEach(function (v, idx) {
        if (idx < lo - 2 || idx > hi + 2) drop.push(idx);
      });
      for (var k = 0; k < drop.length; k++) {
        var dv = st.liveVols.get(drop[k]);
        if (dv && dv.el.parentNode) dv.el.parentNode.removeChild(dv.el);
        st.liveVols.delete(drop[k]);
      }
    }
    var frag = null;
    for (var i = lo; i <= hi; i++) {
      if (st.liveVols.has(i)) continue;
      var v = createVol(st.entries[i], i, st);
      if (!frag) frag = document.createDocumentFragment();
      frag.appendChild(v.el);
      st.liveVols.set(i, v);
    }
    if (frag && st.track) st.track.appendChild(frag);
  }

  // 静态几何与内部斜轴测投影仅在创建或视口变化时写入一次；每帧完全零写入。
  function sizeVol(v, g, i) {
    var s = shape(g), lines = capLines(g);
    v.el.style.width = (g.pullW + g.spine + g.depthW).toFixed(2) + 'px';
    v.el.style.left = (g.originX + i * g.pitch).toFixed(2) + 'px';
    v.spine.style.width = g.spine.toFixed(2) + 'px';
    v.spine.style.height = g.height + 'px';
    v.spine.style.transform = 'matrix(1, 0.10, 0, 1, ' + g.pullW.toFixed(2) + ', ' + g.baseY.toFixed(2) + ')';
    v.cover.style.width = g.cover.toFixed(2) + 'px';
    v.cover.style.height = g.height + 'px';
    v.cover.style.transform = 'matrix(' + DEPTH_X + ', ' + DEPTH_Y + ', 0, 1, ' + (g.pullW + g.spine).toFixed(2) + ', ' + (g.baseY + g.s10).toFixed(2) + ')';
    v.cap.setAttribute('width', s.W.toFixed(2));
    v.cap.setAttribute('height', s.H.toFixed(2));
    v.cap.setAttribute('viewBox', s.vb);
    v.cap.querySelector('polygon').setAttribute('points', s.pts);
    v.cap.style.transform = 'translate(' + g.pullW.toFixed(2) + 'px,' + (g.baseY - g.c30 - 1).toFixed(2) + 'px)';
    var lineEls = v.cap.querySelectorAll('line');
    for (var k = 0; k < lines.length; k++) {
      var ln = lineEls[k];
      if (!ln) { ln = document.createElementNS('http://www.w3.org/2000/svg', 'line'); ln.setAttribute('stroke', 'currentColor'); v.cap.appendChild(ln); }
      ln.setAttribute('x1', lines[k].x1); ln.setAttribute('y1', lines[k].y1);
      ln.setAttribute('x2', lines[k].x2); ln.setAttribute('y2', lines[k].y2);
    }
    v.floor.style.width = (g.spine + g.depthW).toFixed(2) + 'px';
    v.floor.style.height = Math.round(g.c30 * 0.55 + 8) + 'px';
    v.floor.style.left = g.pullW.toFixed(2) + 'px';
    v.floor.style.top = (g.baseY + g.height - 2).toFixed(2) + 'px';
    v.floor.style.opacity = '0.32';
  }

  function layout(st) {
    if (!st.vp || !st.entries.length) return;
    var w = st.vp.clientWidth;
    if (!w) return;
    var g = st.geo = geometry(w);
    st.stage.style.width = g.vw + 'px';
    st.stage.style.height = g.rowHeight + 'px';
    if (st.ui.ledge) {
      st.ui.ledge.style.top = (g.baseY + g.height - 3) + 'px';
    }
    st.liveVols.forEach(function (v, idx) {
      v.inWave = false;
      v.body.classList.remove('is-wave');
      v.body.style.transform = '';
      v.floor.style.transform = '';
      sizeVol(v, g, idx);
    });
    applyPoses(st, true);
    syncFocus(st, true);
  }

  // 单轨刚体：每帧仅 1 次 st.track transform + 对半径 RADIUS 内最多 3 册写 .wk-vol-body transform。
  function applyPoses(st, settled) {
    var g = st.geo;
    if (!g || !st.track) return;
    // 窗口检查要遍历 liveVols 并按 focus 重算边界，滑动时 focus 每帧都在变，
    // 逐帧跑会让 createVol / removeChild 反复触发（移动端掉帧主因之一）。
    // 静止（settled）立刻同步，滑动中节流到 120ms —— 窗口两侧本来就各留了 2 册缓冲。
    var winNow = Date.now();
    if (settled || !st._winAt || winNow - st._winAt > 120) {
      st._winAt = winNow;
      syncWindow(st, !!settled);
    }
    var n = st.entries.length;
    var fi = clamp(Math.round(st.focus), 0, n - 1);
    var trackX = -st.focus * g.pitch;
    if (st._trackX === undefined || Math.abs(trackX - st._trackX) >= 0.05) {
      st._trackX = trackX;
      st.track.style.transform = 'translate3d(' + trackX.toFixed(2) + 'px,0,0)';
    }
    // 原来 forEach 遍历全部挂载册（21-25 本），只为命中其中 3 本。
    // 改成只扫 focus±RADIUS 前后各留 1 本，并与上一帧的跨度取并集，
    // 保证刚离开波浪的书也能被复位。
    // 拖动中温和收敛波浪半径，松手时指数平滑插值回 RADIUS（消除松手瞬间 1 帧跳变）。
    var nowRad = performance.now();
    var wantRadius = st.dragging ? DRAG_RADIUS : RADIUS;
    if (settled) {
      st.radiusCur = RADIUS;
    } else {
      var rDt = st._radT ? clamp((nowRad - st._radT) / 1000, 0.001, 0.05) : 0.016;
      if (typeof st.radiusCur !== 'number' || !isFinite(st.radiusCur)) st.radiusCur = wantRadius;
      st.radiusCur += (wantRadius - st.radiusCur) * (1 - Math.exp(-14 * rDt));
      if (Math.abs(wantRadius - st.radiusCur) < 0.004) st.radiusCur = wantRadius;
    }
    st._radT = nowRad;
    var radiusNow = st.radiusCur;
    var nAll = st.entries.length;
    var cLo = Math.max(0, Math.floor(st.focus - radiusNow) - 1);
    var cHi = Math.min(nAll - 1, Math.ceil(st.focus + radiusNow) + 1);
    var prevSpan = st._waveSpan;
    var sLo = prevSpan ? Math.min(cLo, prevSpan[0]) : cLo;
    var sHi = prevSpan ? Math.max(cHi, prevSpan[1]) : cHi;
    st._waveSpan = [cLo, cHi];
    for (var wi = sLo; wi <= sHi; wi++) {
      var v = st.liveVols.get(wi);
      if (!v) continue;
      var i = wi;
      var ad = Math.abs(i - st.focus);
      if (ad < radiusNow) {
        var weight = Math.pow(Math.cos(ad / radiusNow * Math.PI / 2), 2);
        var pull = g.cover * PULL_RATIO * weight * (1.24 - 0.24 * weight);
        var lift = weight * weight * (3 - 2 * weight);
        var dx = -pull * DEPTH_X;
        var dy = -pull * DEPTH_Y - g.height * 0.28 * lift;
        if (!v.inWave) { v.inWave = true; v.body.classList.add('is-wave'); }
        // 每帧对 3 册各写 3 次 style，120Hz 下就是 1080 次/秒的 DOM 写入。
        // 位移变化 < 0.05px、透明度变化 < 0.01 时不写，合成器不做无谓更新。
        var dxs = dx.toFixed(2), dys = dy.toFixed(2);
        var posKey = dxs + ',' + dys;
        if (v._posKey !== posKey) {
          v._posKey = posKey;
          v.body.style.transform = 'translate3d(' + dxs + 'px,' + dys + 'px,0)';
          v.floor.style.transform = 'translate3d(' + dxs + 'px,0,0)';
        }
        var fo = 0.32 - lift * 0.20;
        if (v._floorO === undefined || Math.abs(fo - v._floorO) >= 0.01) {
          v._floorO = fo;
          v.floor.style.opacity = fo.toFixed(2);
        }
      } else if (v.inWave) {
        v.inWave = false;
        v._posKey = undefined;
        v._floorO = undefined;
        v.body.classList.remove('is-wave');
        v.body.style.transform = '';
        v.floor.style.transform = '';
        v.floor.style.opacity = '0.32';
      }
    }
    if (fi !== st.lastFocusElIdx) {
      var prevV = st.liveVols.get(st.lastFocusElIdx);
      if (prevV) { prevV.el.classList.remove('is-focus'); prevV.el.setAttribute('aria-selected', 'false'); }
      var nextV = st.liveVols.get(fi);
      if (nextV) { nextV.el.classList.add('is-focus'); nextV.el.setAttribute('aria-selected', 'true'); }
      st.lastFocusElIdx = fi;
    }
    // 2px 定位轨：仅在变化时写入属性
    var spct = n > 1 ? (clamp(st.focus / (n - 1), 0, 1) * 100).toFixed(2) + '%' : '0%';
    var now = String(fi + 1);
    if (spct !== st.lastScrubPct || now !== st.lastAriaNow) {
      var scrubs = st.ui.scrubs || [];
      for (var s = 0; s < scrubs.length; s++) {
        if (spct !== st.lastScrubPct) scrubs[s].style.setProperty('--wk-scrub-pct', spct);
        if (now !== st.lastAriaNow) scrubs[s].setAttribute('aria-valuenow', now);
      }
      st.lastScrubPct = spct;
      st.lastAriaNow = now;
    }
  }

  // 聚焦册变化时同步信息区（拖拽与弹簧期间节流 65ms，定格时立即同步）
  function syncFocus(st, force) {
    var n = st.entries.length;
    if (!n) return;
    var fi = clamp(Math.round(st.focus), 0, n - 1);
    if (fi === st.focusIdx) return;
    var nowMs = performance.now();
    if (!force && (st.drag || st.raf) && st.focusIdx >= 0 && (nowMs - st.lastFocusUiAt) < 65) {
      return;
    }
    st.lastFocusUiAt = nowMs;
    var changed = st.focusIdx >= 0;
    st.focusIdx = fi;
    var e = st.entries[fi] || {};
    var u = st.ui, label = padNo(fi + 1, n) + ' / ' + padNo(n, n);
    u.labels.forEach(function (el) { el.textContent = label; });
    u.prevs.forEach(function (b) { b.disabled = fi <= 0; });
    u.nexts.forEach(function (b) { b.disabled = fi >= n - 1; });
    if (u.sideTitle) u.sideTitle.textContent = e.title || '';
    if (u.footTitle) { u.footTitle.textContent = e.title || ''; u.footTitle.title = e.title || ''; }
    var sub = [e.author, e.status].filter(Boolean).join(' · ');
    if (u.sideSub) u.sideSub.textContent = sub;
    if (u.footSub) u.footSub.textContent = [sub, label].filter(Boolean).join(' · ');
    var tags = (e.tags || []).slice(0, 4).map(esc).join(' · ');
    if (u.sideTags) {
      u.sideTags.innerHTML = tags;
      u.sideTags.style.display = tags ? 'block' : 'none';
    }
    var cleanProg = (e.progressText && e.progressText.indexOf('?') === -1) ? e.progressText : '';
    var pct = clamp(Math.round(e.pct || 0), 0, 100);
    if (u.sideProg) u.sideProg.textContent = cleanProg;
    if (u.sideProgress) u.sideProgress.style.display = cleanProg ? 'flex' : 'none';
    if (u.sideBar) {
      u.sideBar.style.display = pct > 0 ? 'block' : 'none';
      u.sideBar.style.setProperty('--wk-pct', pct + '%');
    }
    if (u.sideCta) u.sideCta.textContent = e.readLabel || '开始阅读';
    if (u.sideBody && changed && !st.drag && window.innerWidth >= 900) {
      u.sideBody.classList.remove('is-swapping');
      requestAnimationFrame(function () { if (u.sideBody) u.sideBody.classList.add('is-swapping'); });
    }
    if (st.vp) {
      var fv = st.liveVols.get(fi);
      st.vp.setAttribute('aria-activedescendant', fv ? fv.el.id : ('wk-wave-' + st.scope + '-vol-' + fi));
    }
  }

  // ── 动画：每帧合批渲染 + 临界阻尼弹簧（零滞后、速度连续、结束归零） ──
  function scheduleRender(st) {
    if (!st) return;
    st.dirty = true;
    if (st.dragRaf) return;
    st.dragRaf = requestAnimationFrame(function () {
      st.dragRaf = 0;
      if (!st.dirty) return;
      st.dirty = false;
      applyPoses(st);
      syncFocus(st);
    });
  }
  function clearWheelSnap(st) {
    if (st && st.wheelTimer) { clearTimeout(st.wheelTimer); st.wheelTimer = 0; }
  }
  function scheduleWheelSnap(st) {
    clearWheelSnap(st);
    st.wheelTimer = setTimeout(function () {
      st.wheelTimer = 0;
      setTarget(st, st.target);
    }, 140);
  }
  function setTarget(st, idx, initVel) {
    var n = st.entries.length;
    if (!n) return;
    var v = Number(idx);
    if (!isFinite(v)) v = st.focus;
    springTo(st, clamp(Math.round(v), 0, n - 1), initVel || 0);
  }
  function springTo(st, target, initVel) {
    var n = st.entries.length;
    if (!n || !st.geo) return;
    clearWheelSnap(st);
    st.target = clamp(target, 0, n - 1);
    stopAnim(st);
    var vel = clamp(Number(initVel) || 0, -24, 24);
    var dist = Math.abs(st.target - st.focus);
    var radDiff = Math.abs((st.radiusCur || RADIUS) - RADIUS);
    if ((dist < 0.001 && Math.abs(vel) < 0.01 && radDiff < 0.005) || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      st.focus = st.target;
      st.vel = 0;
      applyPoses(st, true); syncFocus(st, true); flushSamples(st);
      return;
    }
    var omega = SIM_OMEGA;
    var prevT = performance.now();
    st.vel = vel;
    st.raf = requestAnimationFrame(function frame(now) {
      st.raf = 0;
      var dt = clamp((now - prevT) / 1000, 0.001, 0.032);
      prevT = now;
      var disp = st.focus - st.target;
      var decay = Math.exp(-omega * dt);
      var c1 = disp;
      var c2 = vel + omega * disp;
      var newDisp = (c1 + c2 * dt) * decay;
      vel = (vel - (omega * c2) * dt) * decay;
      st.focus = st.target + newDisp;
      st.vel = vel;
      applyPoses(st, false); syncFocus(st, false);
      if (Math.abs(newDisp) < 0.0015 && Math.abs(vel) < 0.015 && Math.abs((st.radiusCur || RADIUS) - RADIUS) <= 0.005) {
        st.focus = st.target;
        st.vel = 0;
        applyPoses(st, true); syncFocus(st, true); flushSamples(st);
      } else {
        st.raf = requestAnimationFrame(frame);
      }
    });
  }

  // 两阶段单调滚动物理（移植自 Wenku8 ArchiveScrollSimulation）：
  // Phase 1 指数摩擦滑行至交接速度，Phase 2 有限时间三次曲线收停于目标整数册，绝不越界回弹。
  function runArchiveSim(st, target, releaseV, dragRate) {
    var n = st.entries.length;
    if (!n || !st.geo) return;
    clearWheelSnap(st);
    var safeTarget = clamp(target, 0, n - 1);
    st.target = safeTarget;
    stopAnim(st);
    var v = Number(releaseV) || 0;
    var v0 = Math.abs(v);
    var startPos = st.focus;
    var dir = v >= 0 ? 1 : -1;
    var totalDist = (safeTarget - startPos) * dir;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      st.focus = safeTarget; st.vel = 0;
      applyPoses(st, true); syncFocus(st, true); flushSamples(st);
      return;
    }
    if (v0 < MIN_FLING_VEL || totalDist <= 0.02) {
      springTo(st, safeTarget, clamp(v, -6, 6));
      return;
    }
    var kDrag = dragRate || DRAG_RATE_MOUSE;
    var tCoast = 0, handoffPos = startPos, handoffSpeed = v0;
    if (v0 > HANDOFF_SPEED) {
      var dCoast = (v0 - HANDOFF_SPEED) / kDrag;
      if (dCoast < totalDist * 0.72) {
        tCoast = Math.log(v0 / HANDOFF_SPEED) / kDrag;
        handoffPos = startPos + dir * dCoast;
        handoffSpeed = HANDOFF_SPEED;
      }
    }
    var rem = safeTarget - handoffPos;
    var tLand = clamp(3 * Math.abs(rem) / Math.max(0.5, handoffSpeed), 0.14, 0.55);
    var tTotal = tCoast + tLand;
    var tStart = performance.now();
    st.vel = v;
    st.raf = requestAnimationFrame(function frame(now) {
      st.raf = 0;
      var elapsed = Math.max(0, (now - tStart) / 1000);
      if (elapsed < tCoast) {
        var exp = Math.exp(-kDrag * elapsed);
        st.focus = startPos + dir * (v0 * (1 - exp) / kDrag);
        st.vel = dir * v0 * exp;
      } else {
        var u = clamp((elapsed - tCoast) / tLand, 0, 1);
        var inv = 1 - u;
        st.focus = safeTarget - rem * inv * inv * inv;
        st.vel = rem * 3 * inv * inv / tLand;
      }
      applyPoses(st, false); syncFocus(st, false);
      if (elapsed >= tTotal && Math.abs((st.radiusCur || RADIUS) - RADIUS) <= 0.005) {
        st.focus = safeTarget;
        st.vel = 0;
        applyPoses(st, true); syncFocus(st, true); flushSamples(st);
      } else {
        st.raf = requestAnimationFrame(frame);
      }
    });
  }
  // 点选侧册 / 按钮步进：移植 Wenku8 Cubic(.2, 1.06, .35, 1) 420ms 轻过冲回正手感
  function glideTo(st, target) {
    var n = st.entries.length;
    if (!n || !st.geo) return;
    finishEntrance(st);
    clearWheelSnap(st);
    var safeTarget = clamp(Math.round(Number(target) || 0), 0, n - 1);
    st.target = safeTarget;
    stopAnim(st);
    var startPos = st.focus;
    var delta = safeTarget - startPos;
    if (Math.abs(delta) < 0.002 || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      st.focus = safeTarget; st.vel = 0;
      applyPoses(st, true); syncFocus(st, true); flushSamples(st);
      return;
    }
    var dur = clamp(320 + Math.abs(delta) * 24, 340, 480);
    var t0 = performance.now();
    st.raf = requestAnimationFrame(function frame(now) {
      st.raf = 0;
      var raw = clamp((now - t0) / dur, 0, 1);
      var eased = cubicBezierY(raw, 0.2, 1.06, 0.35, 1.0);
      st.focus = clamp(startPos + delta * eased, -0.35, n - 1 + 0.35);
      applyPoses(st, false); syncFocus(st, false);
      if (raw >= 1 && Math.abs((st.radiusCur || RADIUS) - RADIUS) <= 0.005) {
        st.focus = safeTarget; st.vel = 0;
        applyPoses(st, true); syncFocus(st, true); flushSamples(st);
      } else {
        st.raf = requestAnimationFrame(frame);
      }
    });
  }
  function animateTo(st, target) { glideTo(st, target); }
  function stopAnim(st) {
    finishEntrance(st);
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    if (st.dragRaf) { cancelAnimationFrame(st.dragRaf); st.dragRaf = 0; st.dirty = false; }
    if (st.sampleTimer) { clearTimeout(st.sampleTimer); st.sampleTimer = 0; }
    st.vel = 0;
  }

  function openEntry(st, key) {
    var e = st.entries[st.focusIdx];
    if (!e) return;
    var fn = st.opts[key] || st.opts.onOpen;
    if (typeof fn === 'function') fn(e, st.focusIdx);
  }

  function handleTap(st, target) {
    if (!st || !st.entries.length) return;
    if (st.lastDragAt > 0 && performance.now() - st.lastDragAt < 280) return;
    var el = target && target.closest ? target.closest('.wk-wave-vol') : null;
    if (!el) return;
    var idx = +el.dataset.index;
    if (!isFinite(idx)) return;
    // 未居中的侧册滑入焦点（Wenku8 420ms 轻过冲回正），绝不直接打开详情 / 阅读器。
    if (Math.abs(st.focus - idx) > 0.25) { glideTo(st, idx); return; }
    openEntry(st, 'onOpen');
  }

  // ── 事件：原生 1:1 触控 (touch*) + 桌面鼠标 (pointer*) ─────────────────
  function releaseDrag(st, dr, endX, now, isCancel) {
    var hadPendingRaf = !!(dr && dr.raf);
    if (hadPendingRaf) { try { cancelAnimationFrame(dr.raf); } catch (e) {} dr.raf = 0; }
    if (hadPendingRaf && dr && dr.moved && dr.locked === 'x') {
      applyPoses(st, false); syncFocus(st, false);
    }
    st.dragging = false;
    st.drag = null;
    st.vp.classList.remove('is-dragging');
    var maxIdx = Math.max(0, st.entries.length - 1);
    if (isCancel) {
      st.lastDragAt = now;
      setTarget(st, clamp(Math.round(st.focus), 0, maxIdx), 0);
      return;
    }
    if (dr.moved && dr.locked === 'x') {
      st.lastDragAt = now;
      var unit = (st.geo && st.geo.pitch) ? st.geo.pitch : 32;
      var releaseV = 0;
      if (dr.samples.length >= 2) {
        var first = dr.samples[0];
        var last = dr.samples[dr.samples.length - 1];
        if (now - last.t <= 65) {
          var dtSec = Math.max(0.016, (last.t - first.t) / 1000);
          releaseV = clamp(-((last.x - first.x) / unit) / dtSec, -22, 22);
        }
      }
      if (st.focus < 0) { springTo(st, 0, 0); return; }
      if (st.focus > maxIdx) { springTo(st, maxIdx, 0); return; }
      var dragRate = dr.isTouch ? DRAG_RATE_TOUCH : DRAG_RATE_MOUSE;
      var maxFling = dr.isTouch ? 4 : 8;
      var rawTarget = st.focus + clamp(releaseV / dragRate, -maxFling, maxFling);
      var targetIdx = clamp(Math.round(rawTarget), 0, maxIdx);
      // 跑道保障：有效速度甩动时落点不回退到手指方向之后，保证单调滑入。
      if (Math.abs(releaseV) >= MIN_FLING_VEL && Math.abs(rawTarget - st.focus) >= 0.35) {
        if (releaseV > 0) targetIdx = clamp(Math.max(targetIdx, Math.ceil(st.focus)), 0, maxIdx);
        else targetIdx = clamp(Math.min(targetIdx, Math.floor(st.focus)), 0, maxIdx);
      }
      runArchiveSim(st, targetIdx, releaseV, dragRate);
      return;
    }
    if (dr.moved) return;
    var dist = Math.abs(endX - dr.x0);
    if (dist <= 8 && !(st.lastDragAt > 0 && now - st.lastDragAt < 280)) {
      if (dr.isTouch) st.lastTouchTapAt = now;
      handleTap(st, dr.target);
      if (Math.abs(st.target - Math.round(st.target)) > 0.001) setTarget(st, st.target);
    }
  }

  function moveDrag1to1(st, dr, clientX, now) {
    var unit = (st.geo && st.geo.pitch) ? st.geo.pitch : 32;
    dr.samples.push({ x: clientX, t: now });
    while (dr.samples.length > 2 && now - dr.samples[0].t > 85) {
      dr.samples.shift();
    }
    var maxIdx = Math.max(0, st.entries.length - 1);
    var rawFocus = dr.f0 - (clientX - dr.x0) / unit;
    var bounded;
    if (rawFocus < 0) bounded = Math.max(-0.45, rawFocus * 0.28);
    else if (rawFocus > maxIdx) bounded = Math.min(maxIdx + 0.45, maxIdx + (rawFocus - maxIdx) * 0.28);
    else bounded = rawFocus;
    st.focus = st.target = bounded;
  }

  function bind(st) {
    var vp = st.vp;
    var on = function (el, type, fn, o) { el.addEventListener(type, fn, o); st.listeners.push([el, type, fn, o]); };

    // 1. 移动端原生触控（0 合成延迟，直接跟随手指 1:1 移动）
    on(vp, 'touchstart', function (e) {
      if (!e.touches || e.touches.length !== 1 || !st.geo) return;
      var t = e.touches[0];
      if (t.clientX < 18) return;
      stopAnim(st);
      clearWheelSnap(st);
      st.target = st.focus;
      var now = performance.now();
      st.drag = {
        isTouch: true, touchId: t.identifier,
        x0: t.clientX, y0: t.clientY, f0: st.focus,
        samples: [{ x: t.clientX, t: now }],
        locked: null, moved: false, target: e.target
      };
    }, { passive: true });

    on(vp, 'touchmove', function (e) {
      var dr = st.drag;
      if (!dr || !dr.isTouch || !st.geo) return;
      var t = null;
      for (var i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === dr.touchId) { t = e.touches[i]; break; }
      }
      if (!t) return;
      var now = performance.now();
      var dx = t.clientX - dr.x0, dy = t.clientY - dr.y0;
      var adx = Math.abs(dx), ady = Math.abs(dy);
      if (!dr.locked) {
        if (adx <= 5 && ady <= 5) return;
        if (ady > adx * 1.1) {
          if (dr.raf) { try { cancelAnimationFrame(dr.raf); } catch (err) {} dr.raf = 0; }
          st.dragging = false;
          st.drag = null;
          vp.classList.remove('is-dragging');
          return;
        }
        dr.locked = 'x';
        dr.moved = true;
        st.dragging = true;
        e.preventDefault();
        dr.x0 = t.clientX;
        dr.f0 = st.focus;
        dr.samples = [{ x: t.clientX, t: now }];
        vp.classList.add('is-dragging');
      }
      if (dr.locked !== 'x') return;
      e.preventDefault();
      moveDrag1to1(st, dr, t.clientX, now);
      // 触控事件可达 120Hz，每个事件都 applyPoses 会一帧写十几次 DOM。
      // 合并到下一个 rAF：手指位置立刻记录，绘制每帧最多一次。
      if (!dr.raf) {
        dr.raf = requestAnimationFrame(function () {
          dr.raf = 0;
          if (st.drag !== dr) return;
          applyPoses(st, false);
          syncFocus(st, false);
        });
      }
    }, { passive: false });

    var onTouchEnd = function (e) {
      var dr = st.drag;
      if (!dr || !dr.isTouch) return;
      var ended = null;
      for (var i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === dr.touchId) { ended = e.changedTouches[i]; break; }
      }
      if (!ended) return;
      releaseDrag(st, dr, ended.clientX, performance.now(), e.type === 'touchcancel');
    };
    on(vp, 'touchend', onTouchEnd);
    on(vp, 'touchcancel', onTouchEnd);

    // 2. 桌面鼠标 / 手写笔（忽略 touch，避免双触发）
    on(vp, 'pointerdown', function (e) {
      if (e.pointerType === 'touch') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.isPrimary === false) return;
      var now = performance.now();
      if (st.lastTouchTapAt && now - st.lastTouchTapAt < 450) return;
      if (st.drag) return;
      stopAnim(st);
      clearWheelSnap(st);
      st.target = st.focus;
      st.drag = {
        id: e.pointerId, isTouch: false,
        x0: e.clientX, y0: e.clientY, f0: st.focus,
        samples: [{ x: e.clientX, t: now }],
        locked: null, moved: false, target: e.target
      };
    });
    on(vp, 'pointermove', function (e) {
      var dr = st.drag;
      if (!dr || dr.isTouch || e.pointerId !== dr.id || !st.geo) return;
      var now = performance.now();
      var dx = e.clientX - dr.x0, dy = e.clientY - dr.y0;
      var adx = Math.abs(dx), ady = Math.abs(dy);
      if (!dr.locked) {
        if (adx <= 6 && ady <= 6) return;
        if (ady > adx * 1.15) { st.dragging = false; st.drag = null; vp.classList.remove('is-dragging'); return; }
        dr.locked = 'x'; dr.moved = true; st.dragging = true;
        dr.x0 = e.clientX; dr.f0 = st.focus; dr.samples = [{ x: e.clientX, t: now }];
        vp.classList.add('is-dragging');
        try { vp.setPointerCapture(e.pointerId); } catch (err) {}
      }
      if (dr.locked !== 'x') return;
      moveDrag1to1(st, dr, e.clientX, now);
      scheduleRender(st);
    });
    var up = function (e) {
      var dr = st.drag;
      if (!dr || dr.isTouch || e.pointerId !== dr.id) return;
      if (st.dragRaf) { cancelAnimationFrame(st.dragRaf); st.dragRaf = 0; }
      if (st.dirty) { st.dirty = false; applyPoses(st, false); syncFocus(st, false); }
      try { vp.releasePointerCapture(e.pointerId); } catch (err) {}
      releaseDrag(st, dr, e.clientX, performance.now(), e.type === 'pointercancel');
    };
    on(vp, 'pointerup', up);
    on(vp, 'pointercancel', up);

    // ── 桌面滚轮：横向滚动优先，纵向在书架边界处放行页面滚动 ─────────────
    on(st.stage, 'wheel', function (e) {
      var n = st.entries.length;
      if (!n || !st.geo) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        st.target = clamp(st.target + e.deltaX / 110, 0, n - 1);
        springTo(st, st.target, 0);
        scheduleWheelSnap(st);
        return;
      }
      var canGlide = (e.deltaY < 0 && st.target > 0.05) || (e.deltaY > 0 && st.target < n - 1.05);
      if (!canGlide) return;
      e.preventDefault();
      st.target = clamp(st.target + clamp(e.deltaY / 110, -2, 2), 0, n - 1);
      springTo(st, st.target, 0);
      scheduleWheelSnap(st);
    }, { passive: false });

    on(vp, 'keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(st.scope, -1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(st.scope, 1); }
      else if (e.key === 'Home') { e.preventDefault(); animateTo(st, 0); }
      else if (e.key === 'End') { e.preventDefault(); animateTo(st, st.entries.length - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEntry(st, 'onOpen'); }
    });
    on(st.root, 'click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var act = b.dataset.act;
      if (act === 'prev') step(st.scope, -1);
      else if (act === 'next') step(st.scope, 1);
      else if (act === 'open') openEntry(st, 'onOpen');
      else if (act === 'read') openEntry(st, 'onRead');
    });

    // ── 2px 定位轨：指针拖动即时定位，松手吸附到最近整数 ──────────────────
    var scrubTo = function (el, clientX) {
      if (!st.geo) return;
      var n = st.entries.length;
      var rect = el.getBoundingClientRect();
      var ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      st.focus = st.target = ratio * (n - 1);
      applyPoses(st); syncFocus(st);
    };
    for (var si = 0; si < st.ui.scrubs.length; si++) {
      (function (sc) {
        on(sc, 'pointerdown', function (e) {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          stopAnim(st);
          clearWheelSnap(st);
          st.scrubId = e.pointerId;
          sc.classList.add('is-scrubbing');
          try { sc.setPointerCapture(e.pointerId); } catch (err) {}
          scrubTo(sc, e.clientX);
        });
        on(sc, 'pointermove', function (e) {
          if (st.scrubId !== e.pointerId) return;
          e.preventDefault();
          scrubTo(sc, e.clientX);
        });
        var end = function (e) {
          if (st.scrubId !== e.pointerId) return;
          st.scrubId = null;
          sc.classList.remove('is-scrubbing');
          try { sc.releasePointerCapture(e.pointerId); } catch (err) {}
          animateTo(st, Math.round(st.focus));
        };
        on(sc, 'pointerup', end);
        on(sc, 'pointercancel', end);
        on(sc, 'keydown', function (e) {
          if (e.key === 'ArrowLeft') { e.preventDefault(); step(st.scope, -1); }
          else if (e.key === 'ArrowRight') { e.preventDefault(); step(st.scope, 1); }
          else if (e.key === 'Home') { e.preventDefault(); animateTo(st, 0); }
          else if (e.key === 'End') { e.preventDefault(); animateTo(st, st.entries.length - 1); }
        });
      })(st.ui.scrubs[si]);
    }

    if ('ResizeObserver' in window) {
      st.ro = new ResizeObserver(function () { layout(st); });
      st.ro.observe(vp);
    } else {
      st.onResize = function () { layout(st); };
      window.addEventListener('resize', st.onResize);
    }
  }

  // ── 对外 API ───────────────────────────────────────────────────────────
  function step(scope, delta) {
    var st = _scopes[scope];
    if (!st || !st.entries.length) return;
    animateTo(st, Math.round(st.target) + (delta > 0 ? 1 : -1));
  }
  function select(scope, idx) {
    var st = _scopes[scope];
    if (!st || !st.entries.length) return;
    // 跨 50+ 册跳转：animateTo 的每帧 applyPoses 会驱动 syncWindow 沿途挂载 / 卸载窗口
    animateTo(st, clamp(Number(idx) || 0, 0, st.entries.length - 1));
  }
  function destroy(scope) {
    var st = _scopes[scope];
    if (!st) return;
    delete _scopes[scope];
    stopAnim(st);
    clearWheelSnap(st);
    st.drag = null; st.scrubId = null;
    if (st.ro) { st.ro.disconnect(); st.ro = null; }
    if (st.onResize) { window.removeEventListener('resize', st.onResize); st.onResize = null; }
    st.listeners.forEach(function (l) { l[0].removeEventListener(l[1], l[2], l[3]); });
    st.listeners = [];
    if (st.root && st.root.parentNode) st.root.parentNode.removeChild(st.root);
    if (st.liveVols) st.liveVols.clear();
    st.entries = []; st.ui = {}; st.geo = null;
  }

  window.WenkuWave = { render: render, step: step, select: select, destroy: destroy, geometry: geometry, pose: pose,
    MAX_BOOKS: MAX_BOOKS, SPINE_UNITS: SPINE_UNITS, WINDOW_HALF: WINDOW_HALF, spineRuns: spineRuns, VERSION: VERSION, _getState: function (sc) { return _scopes[sc] || null; } };
})();
