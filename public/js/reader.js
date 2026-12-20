// Reader for PDF (pdf.js) and CBZ/CBR/EPUB: paged and scrolling modes, zoom, gestures, shortcuts.

let readerState = null;

let pdfjsLib = null;
let pdfDoc = null;
let pdfState = null;

async function openReader(comic, startPage) {
  if (typeof window.__cancelReaderTeardown === 'function') window.__cancelReaderTeardown();
  window._epubCloseToken = (window._epubCloseToken || 0) + 1;
  const _rc = document.getElementById('reader');
  if (_rc) { _rc.classList.remove('exiting', 'entering'); _rc.style.transform = ''; }
// Destroy any leftover pdf.js document first, or loadPdfPage silently reuses the previous book.
  releasePdfDoc();
  cancelTurnAnimation();

  if (comic.ext === 'epub') {
    return openEpubReader(comic);
  }
  if (comic.ext === 'pdf') ensurePdfJs();
// replaceState, not pushState: closing the reader replaces the hash again, so pushing here
// left two identical entries behind and the browser back button appeared dead once.
  try { history.replaceState(history.state, '', '#reader/' + encodeURIComponent(String(comic.sourceId || comic.id))); } catch (e) {}

  let info = comic;
  if (!info.pageCount && info.ext === 'pdf') {
    try {
      const res = await ComicAPI.getComicInfo(comic.id);
      info = res;
    } catch {}
  }

  pdfState = comic.ext === 'pdf'
    ? { toc: [], hasToc: false, sidebarOpen: false, tocLoaded: false }
    : null;

  if (typeof removeFloatingBackButton === 'function') removeFloatingBackButton();
  if (typeof setFloatingBackVisible === 'function') setFloatingBackVisible(false);

  // 阅读模式：宽屏(>=960px)记住用户偏好；没有记忆时 PDF 走原有滚动流程，图片类默认单页。
  const mode = resolveInitialMode(info.ext);
  const page = startPage || info.progress?.page || 1;

  readerState = {
    comic: info,
    sessionStartedAt: Date.now(),
    currentPage: page,
    lastGoodPage: page,
    totalPages: info.pageCount || 0,
    zoom: 'fit-width',
    mode,
    direction: 'ltr',
    bookmarked: info.progress?.bookmarked || false,
    controlsVisible: true,
    renderedPages: new Set(),
    scrollObserver: null,
    turnDir: null,
    turnSeq: 0,
    loadSeq: 0,
  };
  if (readerState.mode === 'double') {
    readerState.currentPage = alignSpreadStart(readerState.currentPage);
    readerState.lastGoodPage = readerState.currentPage;
  }
  if (typeof _flushPendingOfflineProgress === 'function') _flushPendingOfflineProgress();

  buildReaderUI();

  await loadPage();
}

// 宽屏才记忆模式；手机端每次都按文件类型给默认值，避免桌面偏好污染手机。
function resolveInitialMode(ext) {
  const wide = window.innerWidth >= 960;
  const saved = wide ? (localStorage.getItem('fn_reader_mode') || '') : '';
  let mode = saved;
  const allowed = (ext === 'pdf') ? ['single', 'double', 'scroll'] : ['single', 'double'];
  if (!allowed.includes(mode)) {
    mode = ext === 'pdf' ? 'scroll' : 'single';
  }
// 手机端双页没意义，强制单页。
  if (mode === 'double' && window.innerWidth < 500) mode = 'single';
  return mode;
}

// 当前是否真正以双页展示（窄屏自动降级为单页）。
function isDoubleNow() {
  return !!(readerState && readerState.mode === 'double' && window.innerWidth >= 500);
}

function isPagedMode() {
  return !!(readerState && (readerState.mode === 'single' || readerState.mode === 'double'));
}

// 跨页对齐（封面单排）：默认开启。'1' = 第 1 页封面单独居中，从 2-3、4-5 起两两配对。
function spreadOffsetOn() {
  return isDoubleNow() && (localStorage.getItem('fn_reader_spread_offset') || '1') === '1';
}

// 把任意页码对齐到当前跨页的起始页。
function alignSpreadStart(page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  if (!isDoubleNow()) return p;
  if (spreadOffsetOn()) {
    if (p === 1) return 1;
    return p - ((p - 2) % 2);
  }
  return p % 2 === 1 ? p : p - 1;
}

// 当前跨页是否允许并排两页（封面单排时第 1 页独占，最后一页不够凑对时也单排）。
function canPairSpread(pageNum) {
  const total = readerState.totalPages || 0;
  if (spreadOffsetOn() && pageNum === 1) return false;
  return !total || pageNum + 1 <= total;
}

// P1: 阅读器背景/工具栏颜色跟随主题变量，不再硬编码纯黑
function applyReaderTheme() {
  const container = document.getElementById('reader');
  if (!container) return;
  const cs = getComputedStyle(document.body);
  const bg = cs.getPropertyValue('--bg-ambient').trim() || '#0f0f12';
  const glass = cs.getPropertyValue('--glass-panel').trim() || 'rgba(28,28,32,0.92)';
  container.style.setProperty('--reader-bg', bg);
  container.style.setProperty('--reader-glass', glass);
}

/* ---------- 莫奈主色挂载 ----------
   与 login.html 预绘引导同一契约：localStorage fn_wk_palette → html[data-wk-palette]。
   index.html / app.js 不在本次改动范围，这里补上主应用侧的挂载，缺省 sea。 */
(function wkMountPalette() {
  try {
    const palettes = ['sea', 'pine', 'iris', 'carmine', 'wheat', 'graphite'];
    const saved = localStorage.getItem('fn_wk_palette');
    document.documentElement.dataset.wkPalette = palettes.indexOf(saved) >= 0 ? saved : 'sea';
  } catch (e) {}
})();

/* ==========================================================================
   Wenku 极简悬浮阅读器（1:1 对齐 Wenku8_Flutter reader.png）
   仅在 body[data-design="wenku"] 下渲染；apple 模式沿用原工具栏，DOM 与行为完全不变。
   所有浮动件都带 .wk-reader-only：非文库风时由 wenku-theme.css 首条规则隐藏。
   ========================================================================== */
function wkReaderOn() {
  const body = document.body;
  const d = (body && body.dataset && body.dataset.design) || (document.documentElement.dataset && document.documentElement.dataset.design) || '';
  return d === 'wenku';
}

// 顶栏等宽副标：READ / WK-{id}
function wkReaderCode(comic) {
  const id = comic && comic.id != null ? comic.id : '0000';
  return 'READ / WK-' + escHtml(String(id));
}

function wkSheetOpen() {
  const s = document.getElementById('wkReaderSheet');
  return !!(s && s.classList.contains('open'));
}
function wkScrubOpen() {
  const s = document.getElementById('wkReaderScrubber');
  return !!(s && s.classList.contains('open'));
}

// AA 钮：开关浮动设置卡（与拖条互斥，避免两块浮层叠在一起）。
function wkSheetToggle(force) {
  const sheet = document.getElementById('wkReaderSheet');
  if (!sheet) return;
  const open = typeof force === 'boolean' ? force : !sheet.classList.contains('open');
  sheet.classList.toggle('open', open);
  const btn = document.getElementById('btnReaderAA') || document.getElementById('epubBtnAA');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) wkScrubToggle(false);
}

// 胶囊中格：在胶囊上方展开 / 收起快速拖条。
function wkScrubToggle(force) {
  const sc = document.getElementById('wkReaderScrubber');
  if (!sc) return;
  const open = typeof force === 'boolean' ? force : !sc.classList.contains('open');
  sc.classList.toggle('open', open);
  const btn = document.getElementById('wkPillPage');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    wkSheetToggle(false);
    const r = document.getElementById('wkScrubberRange');
    if (r) wkScrubPreview(r.value);
  }
}

// 设置卡里一行：按钮隐藏时整行一起隐藏（apple 模式下按钮不在 .wk-sheet-row 内，无副作用）。
function wkSyncSheetRow(btn) {
  if (!btn) return;
  const row = btn.closest('.wk-sheet-row');
  if (row) row.style.display = btn.style.display === 'none' ? 'none' : '';
}

function wkSyncScrubber(cur, total) {
  const r = document.getElementById('wkScrubberRange');
  if (!r) return;
  r.max = total || 100;
  r.value = cur;
  const lab = document.getElementById('wkScrubberLabel');
  if (lab) lab.textContent = cur + ' / ' + (total || '?');
}

// 拖动中只预览（图片：页码；EPUB：章节名），松手 onchange 才真正跳转。
function wkScrubPreview(v) {
  const r = document.getElementById('wkScrubberRange');
  const lab = document.getElementById('wkScrubberLabel');
  if (!r || !lab) return;
  let text = v + ' / ' + (r.max || '?');
  if (epubState && Array.isArray(epubState.toc) && epubState.toc[v - 1]) {
    text += ' · ' + (epubState.toc[v - 1].title || '');
  }
  lab.textContent = text;
}

function wkScrollToPage(p) {
  const t = document.getElementById('scroll-page-' + p);
  if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function wkScrubCommit(v) {
  if (!readerState) return;
  const page = parseInt(v, 10);
  if (!(page >= 1)) return;
  wkScrubToggle(false);
  if (readerState.mode === 'scroll') {
    readerState.currentPage = page;
    if (pdfDoc) readerState.lastGoodPage = page;
    wkScrollToPage(page);
    updateUI();
    saveProgress();
  } else {
    jumpToPage(page);
  }
}

// 胶囊左右格：卷轴模式直接滚动到相邻页，其它模式走原 nextPage / prevPage（含对页步进与翻页动效）。
function wkPillStep(delta) {
  if (!readerState) return;
  if (readerState.mode === 'scroll') {
    const p = Math.max(1, Math.min(readerState.totalPages || 99999, readerState.currentPage + delta));
    if (p === readerState.currentPage) return;
    readerState.currentPage = p;
    if (pdfDoc) readerState.lastGoodPage = p;
    wkScrollToPage(p);
    updateUI();
    saveProgress();
    return;
  }
  if (delta > 0) nextPage(); else prevPage();
}

// 章末跳转：图片阅读器 → 末页
function wkPillEnd() {
  if (!readerState) return;
  const total = readerState.totalPages;
  if (!total) { toast('页数未知'); return; }
  wkScrubToggle(false);
  if (readerState.mode === 'scroll') {
    readerState.currentPage = total;
    if (pdfDoc) readerState.lastGoodPage = total;
    wkScrollToPage(total);
    updateUI();
    saveProgress();
  } else {
    jumpToPage(total);
  }
}

// 章末跳转：EPUB → 指定章 / 末章（不经过 epubToggleSidebar）
function wkEpubGoChapter(i) {
  if (!epubState) return;
  const idx = Math.max(0, Math.min(epubState.toc.length - 1, i));
  if (!(idx >= 0) || idx === epubState.currentChapter) return;
  wkScrubToggle(false);
  epubState.currentChapter = idx;
  loadEpubChapter();
}
function wkEpubScrubCommit(v) { wkEpubGoChapter(parseInt(v, 10) - 1); }

// 设置卡一行：左侧 key，右侧 chip（保留原 DOM ID，updateXxxBtn 继续负责刷新其内容）。
function wkSheetRow(key, inner, opts) {
  const hint = opts && opts.hint ? `<span class="wk-sheet-hint">${opts.hint}</span>` : '';
  const hidden = opts && opts.hidden ? ' style="display:none"' : '';
  return `<div class="wk-sheet-row"${hidden}><span class="wk-sheet-key">${key}${hint}</span>${inner}</div>`;
}

// 图片阅读器设置卡：原顶栏 / 底栏的全部快捷功能都在这里（按钮 ID 与 apple 模式一致）。
function wkImageSheetHtml() {
  const s = readerState;
  const row = wkSheetRow;
  return `
    <div class="wk-sheet-sec">
      <div class="wk-sheet-title">Display · 版式</div>
      ${row('模式', `<button class="tool-btn" id="btnMode" onclick="toggleMode()" title="切换模式">${ico('page')}<span class="tool-label">${MODE_LABELS[s.mode] || '模式'}</span></button>`)}
      ${row('方向', `<button class="tool-btn" id="btnDirection" onclick="toggleDirection()" title="阅读方向">${ico('swap')}<span class="tool-label">方向</span></button>`)}
      ${row('首页单排', `<button class="tool-btn" id="btnSpreadOffset" onclick="toggleSpreadOffset()" title="首页单排对齐" style="display:none">${ico('pages')}<span class="tool-label">首页单排</span></button>`, { hidden: true })}
      ${row('翻页动效', `<button class="tool-btn" id="btnTurnAnim" onclick="cycleTurnAnim()" title="翻页动效" style="display:none">${ico('chevron-right')}<span class="tool-label">仿真</span></button>`, { hidden: true })}
      <div class="wk-sheet-row"><span class="wk-sheet-key">缩放</span><div class="wk-sheet-group">
        <button class="tool-btn" onclick="changeZoom('fit-width')" title="适应宽度">适宽</button>
        <button class="tool-btn" onclick="changeZoom('fit-height')" title="适应高度">适高</button>
        <button class="tool-btn" onclick="changeZoom('100')" title="100%">1:1</button>
      </div></div>
    </div>
    <div class="wk-sheet-sec">
      <div class="wk-sheet-title">Book · 书籍</div>
      ${s.comic.online ? '' : row('收藏', `<button class="tool-btn" id="btnBookmark" onclick="toggleBookmark()" title="收藏">${ico('star-o')}</button>`)}
      ${s.comic.online ? '' : row('点赞', `<button class="tool-btn" id="btnLike" onclick="toggleLikeComic()" title="点赞">${ico('heart-o')}</button>`)}
      ${row('下一话', `<button class="tool-btn" id="btnNextChapter" onclick="goNextChapter()" title="下一话" style="display:none">${ico('chevron-right')}<span class="tool-label">下一话</span></button>`, { hidden: true, hint: '<span id="wkNextName"></span>' })}
      ${s.comic.online ? row('下载', `<button class="tool-btn" id="btnDlOnline" onclick="dlCurrentOnlineChapter()" title="下载本话到本地库">${ico('download')}<span class="tool-label">下载本话</span></button>`) : ''}
      ${s.comic.ext === 'pdf' ? row('目录', `<button class="tool-btn" id="pdfBtnToc" onclick="pdfToggleSidebar()" title="目录" style="display:none">${ico('menu')}<span class="tool-label">目录</span></button>`, { hidden: true }) : ''}
    </div>`;
}

// 图片阅读器：悬浮顶栏（‹ / 书名 / AA）+ 舞台 + 设置卡 + 拖条 + 底部胶囊
function wkImageReaderHtml(paged) {
  const s = readerState;
  return `
    <div class="reader-topbar" id="readerTopbar">
      <button class="back-btn" onclick="closeReader()" title="返回" aria-label="返回">‹</button>
      <div class="wk-reader-center wk-reader-only">
        <span class="wk-reader-title">${escHtml(s.comic.name)}</span>
        <span class="wk-reader-sub">${wkReaderCode(s.comic)}</span>
      </div>
      <button class="wk-reader-aa wk-reader-only" id="btnReaderAA" onclick="wkSheetToggle()" title="阅读设置" aria-label="阅读设置" aria-expanded="false" aria-controls="wkReaderSheet">AA</button>
    </div>

    ${s.comic.ext === 'pdf' ? `
    <div class="pdf-sidebar" id="pdfSidebar">
      <div class="pdf-sidebar-header"><span>目录</span><button class="tool-btn" onclick="pdfToggleSidebar()">${ico('x')}</button></div>
      <div class="pdf-toc" id="pdfToc"></div>
    </div>` : ''}

    <div class="reader-viewport ${s.mode === 'scroll' ? 'scroll-mode' : ''} ${s.direction === 'rtl' ? 'rtl' : ''}" id="readerViewport">
      ${paged ? `
        <div class="tap-zone prev" onclick="prevPage()"><span class="tap-hint">‹</span></div>
        <div class="tap-zone next" onclick="nextPage()"><span class="tap-hint">›</span></div>
      ` : ''}
      <div class="zoom-indicator" id="zoomIndicator"></div>
      <div class="reader-loading" id="readerLoading">
        <div class="spinner"></div>
      </div>
    </div>

    <div class="next-chapter-entry" id="nextChapterEntry" style="display:none" onclick="goNextChapter()">
      <span class="next-hint">已经是最后一页</span>
      <span class="next-title">下一话</span>
      <span class="next-arrow">→</span>
    </div>

    <div class="wk-reader-sheet wk-reader-only" id="wkReaderSheet" role="dialog" aria-label="阅读设置">
      ${wkImageSheetHtml()}
    </div>

    <div class="wk-reader-scrubber wk-reader-only" id="wkReaderScrubber" role="group" aria-label="快速跳转">
      <div class="wk-scrub-head"><span>SCRUBBER</span><span class="wk-scrub-label" id="wkScrubberLabel"></span><button class="wk-scrub-jump" onclick="wkPillEnd()" title="跳至末页">末页 ↧</button></div>
      <input type="range" class="wk-scrub-range" id="wkScrubberRange" min="1" max="${s.totalPages || 100}" value="${s.currentPage}" oninput="wkScrubPreview(this.value)" onchange="wkScrubCommit(this.value)" aria-label="页码">
    </div>

    <div class="wk-reader-pill wk-reader-only" id="wkReaderPill">
      <button class="wk-pill-btn" onclick="wkPillStep(-1)" title="上一页" aria-label="上一页">←</button>
      <button class="wk-pill-page" id="wkPillPage" onclick="wkScrubToggle()" aria-expanded="false" aria-controls="wkReaderScrubber" title="快速跳转">${ico('book', 'wk-pill-ico')}<span class="wk-pill-label" id="pageInfoBottom">${pageLabel()}</span><i class="wk-pill-line"></i></button>
      <button class="wk-pill-btn" onclick="wkPillStep(1)" title="下一页" aria-label="下一页">→</button>
    </div>
  `;
}

function buildReaderUI() {
  const container = document.getElementById('reader');
  container.classList.remove('exiting');
  const isScroll = readerState.mode === 'scroll';
  const isWebtoon = readerState.mode === 'webtoon';
  const paged = !isScroll && !isWebtoon;

  // wenku 模式渲染极简悬浮三件套；apple 模式沿用原工具栏模板（一字不改）。
  container.innerHTML = wkReaderOn() ? wkImageReaderHtml(paged) : `
    <div class="reader-topbar" id="readerTopbar">
      <button class="back-btn" onclick="closeReader()" title="返回">←</button>
      <span class="comic-title">${escHtml(readerState.comic.name)}</span>
      <span class="page-info" id="pageInfo">- / -</span>
      ${readerState.comic.online ? '' : `
      <button class="tool-btn" id="btnBookmark" onclick="toggleBookmark()" title="收藏">
        ${readerState.bookmarked ? ico('star', 'fill') : ico('star-o')}<span class="tool-label">收藏</span>
      </button>
      <button class="tool-btn" id="btnLike" onclick="toggleLikeComic()" title="点赞">${ico('heart-o')}<span class="tool-label">点赞</span></button>`}
      <button class="tool-btn" id="btnMode" onclick="toggleMode()" title="切换模式">${ico('page')}<span class="tool-label">模式</span></button>
      <button class="tool-btn" id="btnSpreadOffset" onclick="toggleSpreadOffset()" title="首页单排对齐" style="display:none">${ico('pages')}<span class="tool-label">首页单排</span></button>
      <button class="tool-btn" id="btnTurnAnim" onclick="cycleTurnAnim()" title="翻页动效" style="display:none">${ico('chevron-right')}<span class="tool-label">仿真</span></button>
      <button class="tool-btn" id="btnNextChapter" onclick="goNextChapter()" title="下一话" style="display:none">${ico('chevron-right')}<span class="tool-label">下一话</span></button>
      <button class="tool-btn" id="btnDirection" onclick="toggleDirection()" title="阅读方向">${ico('swap')}<span class="tool-label">方向</span></button>
      ${readerState.comic.online ? `<button class="tool-btn" id="btnDlOnline" onclick="dlCurrentOnlineChapter()" title="下载本话到本地库">${ico('download')}<span class="tool-label">下载</span></button>` : ''}
      ${readerState.comic.ext === 'pdf' ? `<button class="tool-btn" id="pdfBtnToc" onclick="pdfToggleSidebar()" title="目录" style="display:none">${ico('menu')}<span class="tool-label">目录</span></button>` : ''}
    </div>

    ${readerState.comic.ext === 'pdf' ? `
    <div class="pdf-sidebar" id="pdfSidebar">
      <div class="pdf-sidebar-header"><span>目录</span><button class="tool-btn" onclick="pdfToggleSidebar()">${ico('x')}</button></div>
      <div class="pdf-toc" id="pdfToc"></div>
    </div>` : ''}

    <div class="reader-viewport ${isScroll ? 'scroll-mode' : ''} ${readerState.direction === 'rtl' ? 'rtl' : ''}" id="readerViewport">
      ${paged ? `
        <div class="tap-zone prev" onclick="prevPage()"><span class="tap-hint">‹</span></div>
        <div class="tap-zone next" onclick="nextPage()"><span class="tap-hint">›</span></div>
      ` : ''}
      <div class="zoom-indicator" id="zoomIndicator"></div>
      <div class="reader-loading" id="readerLoading">
        <div class="spinner"></div>
      </div>
    </div>

    <div class="next-chapter-entry" id="nextChapterEntry" style="display:none" onclick="goNextChapter()">
      <span class="next-hint">已经是最后一页</span>
      <span class="next-title">下一话</span>
      <span class="next-arrow">→</span>
    </div>

    <div class="reader-bottombar" id="readerBottombar">
      <div class="bottombar-actions">
        <span class="prefetch-spinner" id="prefetchSpinner" style="display:none"></span>
        <button class="bottombar-btn" onclick="changeZoom('fit-width')" title="适应宽度">${ico('h-arrows')}</button>
        <button class="bottombar-btn" onclick="changeZoom('fit-height')" title="适应高度">${ico('v-arrows')}</button>
        <button class="bottombar-btn" onclick="changeZoom('100')" title="100%">1:1</button>
      </div>
      <input type="range" class="page-slider" id="pageSlider" min="1" max="${readerState.totalPages || 100}" value="${readerState.currentPage}" oninput="jumpToPage(this.value)">
      <span class="page-info" id="pageInfoBottom" style="font-size:12px;color:rgba(255,255,255,0.7);min-width:60px;text-align:right;">
        ${readerState.currentPage} / ${readerState.totalPages || '?'}
      </span>
    </div>
  `;

  const _enteringImg = container.style.display !== 'flex';
  container.style.display = 'flex';
  if (_enteringImg && !(matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    container.classList.remove('exiting');
    container.classList.add('entering');
    setTimeout(() => container.classList.remove('entering'), 240);
  }
  document.body.classList.add('reader-mode');
  // P1: 阅读器背景跟随主题变量，不再硬编码纯黑
  applyReaderTheme();

  updateBookmarkBtn();
  updateModeBtn();
  updateDirectionBtn();
  updateSpreadOffsetBtn();
  updateTurnAnimBtn();
  if (paged) bindStageGestures(document.getElementById('readerViewport'));

  if (pdfState && pdfState.hasToc) {
    const btn = document.getElementById('pdfBtnToc');
    if (btn) { btn.style.display = ''; wkSyncSheetRow(btn); }
    renderPdfToc();
  }
}

async function loadPage() {
  if (readerState.mode === 'scroll') {
    return loadScrollMode();
  }
  if (readerState.mode === 'webtoon') {
    readerState.mode = 'single';
  }

  const loading = document.getElementById('readerLoading');
  const viewport = document.getElementById('readerViewport');
  const token = ++readerState.loadSeq;

  // 翻页动效：先给旧页面拍快照（离屏 canvas，不用 toDataURL），再清空舞台加载新页。
  // 新页在底层渲染，快照层压在上面播放动画，动画结束/兜底定时器清理。
  const dir = readerState.turnDir;
  readerState.turnDir = null;
  const wantAnim = (dir === 'next' || dir === 'prev') && isTurnAnimEnabled();
  resetStageDrag(false); // 先归位拖拽位移，快照才不会拍到偏移的页面
  const snap = wantAnim ? captureStageSnapshot() : null;
  cancelTurnAnimation(); // 旧动画立即作废；有快照时 playTurnAnimation 会重新建层
  if (loading && !snap) loading.style.display = 'flex';
  viewport.querySelectorAll('.reader-book-stage').forEach(el => el.remove());

  const stage = document.createElement('div');
  stage.className = 'reader-book-stage ' + (isDoubleNow() ? 'is-double' : 'is-single');
  stage.id = 'readerBookStage';
  if (readerState.direction === 'rtl') stage.classList.add('rtl');
  viewport.appendChild(stage);

  const { comic, currentPage, mode } = readerState;
  let played = false;
  const play = () => {
    if (played) return;
    played = true;
    if (snap) playTurnAnimation(snap, dir);
  };

  // 新页加载过久时也别让快照一直冻结：1.2s 后强制播放。
  const fallback = snap ? setTimeout(play, 1200) : null;

  let loadOk = true;
  try {
    if (comic.ext === 'pdf') {
      await loadPdfPage(currentPage, mode, stage, token);
    } else {
      const ok = await loadCbzPage(currentPage, stage, token);
      if (ok === false) loadOk = false;
    }
  } catch (err) {
    loadOk = false;
    console.error('加载页面失败:', err);
    if (token === readerState.loadSeq) {
      viewport.insertAdjacentHTML('beforeend', '<div class="page-error" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);text-align:center"><div>页面加载失败</div><button type="button" class="action-btn" style="margin-top:10px" onclick="loadPage()">重试</button></div>');
    }
  }

  if (fallback) clearTimeout(fallback);
  if (loading) loading.style.display = 'none';
  if (token !== readerState.loadSeq) return; // 被更新的加载取代，由后者负责收尾
  play();
  if (loadOk) {
    readerState.lastGoodPage = readerState.currentPage;
    updateUI();
    saveProgress();
  } else {
    updateUI();
  }
}

async function loadPdfPage(pageNum, mode, stage, token) {
  if (!pdfjsLib) {
    for (var i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      if (pdfjsLib) break;
    }
    if (!pdfjsLib) { console.error('pdfjs not loaded'); return; }
  }

  if (!pdfDoc) {
    const url = ComicAPI.getFileUrl(readerState.comic.id);
    const loadingTask = pdfjsLib.getDocument({
      url,
      withCredentials: true,
      httpHeaders: {}
    });
    pdfDoc = await loadingTask.promise;
    readerState.totalPages = pdfDoc.numPages;
    loadPdfOutline();
  }

  stage = stage || document.getElementById('readerBookStage');
  if (!stage) return;

  // P7: 手机端双页模式没意义，强制单页
  if (window.innerWidth < 500 && mode === 'double') {
    mode = 'single';
  }

  if (mode === 'double' && canPairSpread(pageNum)) {
    const [canvas1, canvas2] = await Promise.all([
      getPdfCanvas(pageNum, 'double'),
      getPdfCanvas(pageNum + 1, 'double')
    ]);
    if (token !== readerState.loadSeq || !stage.isConnected) return;
    clearStagePages(stage);
    canvas1.classList.add('page-fade-in');
    canvas2.classList.add('page-fade-in');
    stage.appendChild(canvas1);
    stage.appendChild(canvas2);
    finishStage(stage);
    prefetchPdfPage(pageNum + 2, 'double');
    prefetchPdfPage(pageNum + 3, 'double');
  } else {
    const canvas = await getPdfCanvas(pageNum, 'single');
    if (token !== readerState.loadSeq || !stage.isConnected) return;
    clearStagePages(stage);
    canvas.classList.add('page-fade-in');
    stage.appendChild(canvas);
    finishStage(stage);
    prefetchPdfPage(pageNum + 1, 'single');
    prefetchPdfPage(pageNum + 2, 'single');
  }
}

function clearStagePages(stage) {
  if (stage) stage.querySelectorAll('canvas, img.page-image').forEach(c => c.remove());
}

// Pre-render the next page into an offscreen canvas; the cache key includes zoom and viewport so it self-invalidates.
const pageCanvasCache = new Map();
const _prefetching = new Set();

function pdfCacheKey(pageNum, mode) {
  const vp = document.getElementById('readerViewport');
  const sig = vp ? Math.round(vp.clientWidth) + 'x' + Math.round(vp.clientHeight) : '0x0';
  const comicId = readerState && readerState.comic ? readerState.comic.id : '';
  return comicId + '|' + readerState.zoom + '|' + sig + '|' + mode + '|' + pageNum;
}

async function getPdfCanvas(pageNum, mode) {
  const key = pdfCacheKey(pageNum, mode);
  const hit = pageCanvasCache.get(key);
  if (hit) {
    pageCanvasCache.delete(key);
    return hit;
  }
  const page = await pdfDoc.getPage(pageNum);
  return renderPdfPageToCanvas(page, mode);
}

function prefetchPdfPage(pageNum, mode) {
  if (!pdfDoc || !readerState || pageNum < 1) return;
  if (readerState.totalPages && pageNum > readerState.totalPages) return;
  const key = pdfCacheKey(pageNum, mode);
  if (pageCanvasCache.has(key) || _prefetching.has(key)) return;
  _prefetching.add(key);
  // P6: 显示预加载 spinner
  const sp = document.getElementById('prefetchSpinner');
  if (sp) sp.style.display = 'inline-block';
  pdfDoc.getPage(pageNum)
    .then(p => renderPdfPageToCanvas(p, mode))
    .then(c => {
      pageCanvasCache.set(key, c);
// Cap at 3 canvases: one A4 page at DPR2 is about 20MB of VRAM.
      while (pageCanvasCache.size > 3) pageCanvasCache.delete(pageCanvasCache.keys().next().value);
      // P6: 隐藏预加载 spinner
      const sp = document.getElementById('prefetchSpinner');
      if (sp && _prefetching.size === 0) sp.style.display = 'none';
    })
    .catch(() => {})
    .finally(() => _prefetching.delete(key));
}

// Preload the next image URLs; the server already sends max-age=86400.
const _imgPreload = new Map();

function preloadCbzPage(pageNum) {
  const comic = readerState && readerState.comic;
  if (!comic || pageNum < 1) return;
  if (readerState.totalPages && pageNum > readerState.totalPages) return;
  let url;
  if (comic.online && Array.isArray(comic.images)) {
    if (pageNum > comic.images.length) return;
    url = `/api/online/img?url=${encodeURIComponent(comic.images[pageNum - 1])}`;
  } else {
    url = ComicAPI.getPageUrl(comic.id, pageNum);
  }
  if (_imgPreload.has(url)) return;
  const im = new Image();
  im.decoding = 'async';
  im.src = url;
  _imgPreload.set(url, im);
  while (_imgPreload.size > 4) _imgPreload.delete(_imgPreload.keys().next().value);
}

async function renderPdfPageToCanvas(page, displayMode) {
  const viewportEl = document.getElementById('readerViewport');
  const rect = viewportEl.getBoundingClientRect();
// Cap DPR at 2: a scan page at DPR3 allocates tens of MB of canvas.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const maxW = displayMode === 'double' ? rect.width * 0.48 : rect.width;
  const maxH = rect.height;

  let scale;
  const origViewport = page.getViewport({ scale: 1 });

  switch (readerState.zoom) {
    case 'fit-width':
      scale = (maxW * dpr) / origViewport.width;
      break;
    case 'fit-height':
      scale = (maxH * dpr) / origViewport.height;
      break;
    default:
      scale = (parseInt(readerState.zoom) / 100) * dpr;
  }

  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.style.width = (viewport.width / dpr) + 'px';
  canvas.style.height = (viewport.height / dpr) + 'px';

  await page.render({ canvasContext: ctx, viewport }).promise;

  return canvas;
}

function cbzPageUrl(pageNum) {
  const comic = readerState.comic;
  if (comic.online && Array.isArray(comic.images)) {
    return `/api/online/img?url=${encodeURIComponent(comic.images[pageNum - 1])}`;
  }
  return ComicAPI.getPageUrl(comic.id, pageNum);
}

// 单张页面图片；resolve 在加载完成或超时后返回 ok 标记。
function makePageImage(pageNum, timeoutMs) {
  const img = document.createElement('img');
  img.className = 'page-image';
  img.decoding = 'async';
  img.alt = '';
  const status = { ok: false, done: false };
  const settle = (ok) => {
    if (status.done) return;
    status.done = true;
    status.ok = ok;
    img.onload = img.onerror = null;
  };
  img.onload = () => settle(true);
  img.onerror = () => settle(false);
  img.src = cbzPageUrl(pageNum);
  setTimeout(() => settle(status.ok), timeoutMs || 1200);
  status.img = img;
  return status;
}

async function loadCbzPage(pageNum, stage, token) {
  stage = stage || document.getElementById('readerBookStage');
  if (!stage) return;
  const comic = readerState.comic;
  const pair = isDoubleNow() && canPairSpread(pageNum);

  const first = makePageImage(pageNum);
  let second = null;
  if (pair) second = makePageImage(pageNum + 1);

  // 等图片解码（有上限），这样动效播放时新页已在底层就位。
  await new Promise(r => setTimeout(r, 0));
  const deadline = Date.now() + 1200;
  for (const s of [first, second]) {
    while (s && !s.done && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 30));
    }
  }
  if (token !== readerState.loadSeq || !stage.isConnected) return;

  clearStagePages(stage);
  const pages = [];
  if (first.ok) pages.push(first.img);
  if (second && second.ok) pages.push(second.img);
  if (!first.ok && !(second && second.ok)) {
    stage.insertAdjacentHTML('beforeend', '<div class="page-error"><div>页面加载失败</div><button type="button" class="action-btn" style="margin-top:10px" onclick="loadPage()">重试</button></div>');
    finishStage(stage);
    return false;
  }
  pages.forEach(img => { img.classList.add('page-fade-in'); stage.appendChild(img); });
  finishStage(stage);

  if (!readerState.totalPages) {
    if (comic.online && Array.isArray(comic.images)) {
      readerState.totalPages = comic.images.length;
    } else {
      try {
        const info = await ComicAPI.getComicInfo(comic.id);
        readerState.totalPages = info.pageCount || 0;
      } catch {}
    }
  }

  const step = pages.length === 2 ? 2 : 1;
  preloadCbzPage(pageNum + step);
  preloadCbzPage(pageNum + step + 1);
}

// 双页舞台的"实体书"装饰：中央书缝 + 外侧纸张厚度。按实际页面位置测量定位。
function finishStage(stage) {
  if (!stage) return;
  const pages = stage.querySelectorAll('canvas, img.page-image').length;
  stage.classList.toggle('is-double', pages === 2);
  stage.classList.toggle('is-single', pages !== 2);
  stage.querySelectorAll('.reader-spine-gutter, .reader-paper-stack, .reader-stage-shadow').forEach(el => el.remove());
  if (pages === 2) {
    const gutter = document.createElement('div');
    gutter.className = 'reader-spine-gutter';
    gutter.setAttribute('aria-hidden', 'true');
    stage.appendChild(gutter);
    for (const side of ['left', 'right']) {
      const stack = document.createElement('div');
      stack.className = 'reader-paper-stack ' + side;
      stack.setAttribute('aria-hidden', 'true');
      stage.appendChild(stack);
    }
  }
  const shadow = document.createElement('div');
  shadow.className = 'reader-stage-shadow';
  shadow.setAttribute('aria-hidden', 'true');
  stage.appendChild(shadow);
  layoutStageChrome(stage);
  stage.querySelectorAll('img.page-image').forEach(img => {
    img.addEventListener('load', () => layoutStageChrome(stage), { once: true });
  });
}

function layoutStageChrome(stage) {
  if (!stage || !stage.isConnected) return;
  const els = Array.from(stage.querySelectorAll('canvas, img.page-image')).filter(el => el.offsetWidth > 0 && el.offsetHeight > 0);
  if (!els.length) return;
  const sr = stage.getBoundingClientRect();
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    left = Math.min(left, r.left); top = Math.min(top, r.top);
    right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
  }
  const place = (el, l, t, w, h) => {
    el.style.left = (l - sr.left) + 'px';
    el.style.top = (t - sr.top) + 'px';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
  };
  const gutter = stage.querySelector('.reader-spine-gutter');
  if (gutter) place(gutter, (left + right) / 2 - 9, top, 18, bottom - top);
  const stackL = stage.querySelector('.reader-paper-stack.left');
  const stackR = stage.querySelector('.reader-paper-stack.right');
  if (stackL) place(stackL, left - 8, top + 3, 8, bottom - top - 6);
  if (stackR) place(stackR, right, top + 3, 8, bottom - top - 6);
  const shadow = stage.querySelector('.reader-stage-shadow');
  if (shadow) {
    const side = shadow.dataset.side === 'right' ? 'right' : 'left';
    place(shadow, side === 'left' ? left - 30 : right - 2, top, 32, bottom - top);
  }
}

// 窗口尺寸变化时重新测量书缝/纸边位置（只对当前舞台生效，不绑定到旧元素）。
let _stageResizeTimer = null;
window.addEventListener('resize', () => {
  if (!readerState || !isPagedMode()) return;
  clearTimeout(_stageResizeTimer);
  _stageResizeTimer = setTimeout(() => layoutStageChrome(document.getElementById('readerBookStage')), 200);
});

// 条漫模式：整卷垂直滚动，相邻两页拼接成一张长图，屏幕适配高度。
// 与 scroll 模式的区别：scroll 是逐页渲染 + IntersectionObserver 懒加载，
// webtoon 是预渲染全部页 + 垂直连续滚动，适合 3000px+ 的条漫长页。
async function loadWebtoonMode() {
  const viewport = document.getElementById('readerViewport');
  const loading = document.getElementById('readerLoading');
  if (loading) loading.style.display = 'flex';

  if (!pdfjsLib) {
    for (var i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      if (pdfjsLib) break;
    }
    if (!pdfjsLib) return;
  }

  if (!pdfDoc) {
    const url = ComicAPI.getFileUrl(readerState.comic.id);
    const loadingTask = pdfjsLib.getDocument({ url, withCredentials: true, httpHeaders: {} });
    pdfDoc = await loadingTask.promise;
    readerState.totalPages = pdfDoc.numPages;
    loadPdfOutline();
  }

  viewport.innerHTML = '<div class="webtoon-container" id="webtoonContainer"></div>';
  const container = document.getElementById('webtoonContainer');

  // 全部页渲染成长图，垂直排列
  for (let p = 1; p <= readerState.totalPages; p++) {
    const page = await pdfDoc.getPage(p);
    const vp = viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const orig = page.getViewport({ scale: 1 });

    // 条漫模式：宽度撑满，高度按比例
    const scale = (vp.width * dpr) / orig.width;
    const viewport2 = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = viewport2.width;
    canvas.height = viewport2.height;
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    canvas.style.display = 'block';
    canvas.dataset.page = p;

    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport: viewport2 }).promise;

    container.appendChild(canvas);
  }

  if (loading) loading.style.display = 'none';

  // 滚到底自动加载下一页（如果还没渲染）
  const scrollHandler = debounce(() => {
    const canvases = container.querySelectorAll('canvas');
    const last = canvases[canvases.length - 1];
    if (last) {
      const rect = last.getBoundingClientRect();
      if (rect.bottom < window.innerHeight + 200) {
        // 已经到底，尝试渲染下一页
        const nextPage = parseInt(last.dataset.page) + 1;
        if (nextPage <= readerState.totalPages && !container.querySelector(`canvas[data-page="${nextPage}"]`)) {
          renderWebtoonPage(nextPage, container);
        }
      }
    }
    updateUI();
  }, 300);

  viewport.removeEventListener('scroll', readerState._scrollProgressHandler || (() => {}));
  readerState._scrollProgressHandler = scrollHandler;
  viewport.addEventListener('scroll', scrollHandler);

  updateUI();
}

async function renderWebtoonPage(pageNum, container) {
  if (!pdfDoc) return;
  try {
    const page = await pdfDoc.getPage(pageNum);
    const vp = document.getElementById('readerViewport').getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const orig = page.getViewport({ scale: 1 });
    const scale = (vp.width * dpr) / orig.width;
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    canvas.style.display = 'block';
    canvas.dataset.page = pageNum;

    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    container.appendChild(canvas);
  } catch (e) {
    console.warn('webtoon render page', pageNum, e.message);
  }
}

async function loadScrollMode() {
  const viewport = document.getElementById('readerViewport');
  const loading = document.getElementById('readerLoading');
  if (!readerState || !readerState.comic || readerState.comic.ext !== 'pdf') {
    if (loading) loading.style.display = 'none';
    if (readerState) {
      readerState.mode = 'single';
      updateModeBtn();
      buildReaderUI();
      loadPage();
    }
    return;
  }
  const expectId = readerState.comic.id;
  const seq = readerState.loadSeq;
  if (loading) loading.style.display = 'flex';

  if (!pdfjsLib) {
    for (var i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      if (!readerState || !readerState.comic || readerState.comic.id !== expectId || readerState.loadSeq !== seq) return;
      if (pdfjsLib) break;
    }
    if (!pdfjsLib) {
      if (loading) loading.style.display = 'none';
      if (viewport && viewport.isConnected) viewport.innerHTML = '<div class="page-error" style="padding:32px;text-align:center"><div>PDF 引擎加载失败</div><button type="button" class="action-btn" style="margin-top:10px" onclick="loadPage()">重试</button></div>';
      return;
    }
  }

  if (!pdfDoc) {
    const url = ComicAPI.getFileUrl(expectId);
    const loadingTask = pdfjsLib.getDocument({
      url, withCredentials: true,
      httpHeaders: {}
    });
    const doc = await loadingTask.promise;
    if (!readerState || !readerState.comic || readerState.comic.id !== expectId || readerState.loadSeq !== seq || !viewport || !viewport.isConnected) {
      try { doc.destroy(); } catch (e) {}
      return;
    }
    pdfDoc = doc;
    readerState.totalPages = pdfDoc.numPages;
    loadPdfOutline();
  }

  if (!readerState || !readerState.comic || readerState.comic.id !== expectId || readerState.loadSeq !== seq || !viewport || !viewport.isConnected) return;
  viewport.innerHTML = '<div class="scroll-pages" id="scrollPages"></div>';
  const scrollPages = document.getElementById('scrollPages');
  if (!scrollPages) return;

  for (let p = 1; p <= readerState.totalPages; p++) {
    const div = document.createElement('div');
    div.className = 'scroll-page';
    div.id = 'scroll-page-' + p;
    div.dataset.page = p;
    div.innerHTML = '<div class="scroll-page-placeholder" style="aspect-ratio:3/4;background:rgba(255,255,255,0.02)"></div>';
    scrollPages.appendChild(div);
  }

  if (loading) loading.style.display = 'none';

// Unload canvases far outside the viewport; hundreds of live pages will OOM a phone.
  if (readerState.scrollObserver) readerState.scrollObserver.disconnect();
  readerState.scrollObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const pn = parseInt(entry.target.dataset.page);
      if (entry.isIntersecting) {
        if (!readerState.renderedPages.has(pn)) {
          readerState.renderedPages.add(pn);
          renderScrollPage(pn);
        }
      } else {
        if (readerState.renderedPages.has(pn)) {
          const el = document.getElementById('scroll-page-' + pn);
          if (el) {
            const c = el.querySelector('canvas');
            if (c) {
              const ctx = c.getContext('2d');
              ctx && ctx.clearRect && ctx.clearRect(0, 0, 1, 1);
              c.width = 0;
              c.height = 0;
              c.remove();
            }
            readerState.renderedPages.delete(pn);
          }
        }
      }
    }
  }, { rootMargin: '800px 0px' });

  document.querySelectorAll('.scroll-page').forEach(el => {
    readerState.scrollObserver.observe(el);
    const pn = parseInt(el.dataset.page);
    if (pn <= 2 && !readerState.renderedPages.has(pn)) {
      readerState.renderedPages.add(pn);
      renderScrollPage(pn);
    }
  });

  if (readerState.currentPage > 1) {
    setTimeout(() => {
      const t = document.getElementById('scroll-page-' + readerState.currentPage);
      if (t) t.scrollIntoView({ behavior: 'instant' });
    }, 600);
  }

// The viewport survives re-entry; remove the old scroll listener or they stack.
  if (readerState._scrollProgressHandler) {
    viewport.removeEventListener('scroll', readerState._scrollProgressHandler);
  }
  readerState._scrollProgressHandler = debounce(updateScrollProgress, 300);
  viewport.addEventListener('scroll', readerState._scrollProgressHandler);
  attachScrollSnapFallback();
  if (pdfDoc) readerState.lastGoodPage = readerState.currentPage;
  updateUI();
}

async function renderScrollPage(pageNum) {
  if (!pdfDoc) return;
  try {
    const page = await pdfDoc.getPage(pageNum);
    const vp = document.getElementById('readerViewport');
    const rect = vp.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxW = rect.width;

    const orig = page.getViewport({ scale: 1 });
    let scale;
    switch (readerState.zoom) {
      case 'fit-width': scale = (maxW * dpr) / orig.width; break;
      case 'fit-height': scale = (rect.height * dpr) / orig.height; break;
      default: scale = (parseInt(readerState.zoom) / 100) * dpr;
    }

    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.maxWidth = '100%';
    canvas.style.maxHeight = '100%';
    canvas.style.width = 'auto';
    canvas.style.height = 'auto';
    canvas.style.objectFit = 'contain';
    canvas.style.display = 'block';
    canvas.style.margin = '0';

    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;

    const div = document.getElementById('scroll-page-' + pageNum);
    if (div) { div.innerHTML = ''; div.appendChild(canvas); }
  } catch (e) { if (!e || e.name !== 'RenderingCancelledException') console.error('scroll render err', pageNum, e); }
}

function updateScrollProgress() {
  if (!readerState || readerState.mode !== 'scroll') return;
  const vp = document.getElementById('readerViewport');
  const pages = vp.querySelectorAll('.scroll-page');
  let best = 1, bestRatio = 0;
  const vpRect = vp.getBoundingClientRect();
  for (const page of pages) {
    const r = page.getBoundingClientRect();
    const top = Math.max(r.top, vpRect.top);
    const bot = Math.min(r.bottom, vpRect.bottom);
    const ratio = Math.max(0, bot - top) / r.height;
    if (ratio > bestRatio) { bestRatio = ratio; best = parseInt(page.dataset.page); }
  }
  if (best !== readerState.currentPage) {
    readerState.currentPage = best;
    if (pdfDoc) readerState.lastGoodPage = best;
    updateUI();
    saveProgress();
  }
}

function debounce(fn, ms) {
  let t;
  return function() { clearTimeout(t); t = setTimeout(fn, ms); };
}

// iOS does not honour scroll-snap-stop reliably, so snap to the nearest page on scroll end.
function attachScrollSnapFallback() {
  const vp = document.getElementById('readerViewport');
  if (!vp) return;
  if (readerState._snapHandler) {
    vp.removeEventListener('scroll', readerState._snapHandler);
    readerState._snapHandler = null;
  }
  let timer = null;
  const handler = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const pages = vp.querySelectorAll('.scroll-page');
      if (!pages.length) return;
      const vpTop = vp.getBoundingClientRect().top;
      let nearest = null, nearestDist = Infinity;
      pages.forEach(p => {
        const top = p.getBoundingClientRect().top - vpTop;
        const dist = Math.abs(top);
        if (dist < nearestDist) { nearestDist = dist; nearest = p; }
      });
      if (nearest && nearestDist > 2) {
        nearest.scrollIntoView({ behavior: 'auto' });
      }
    }, 80);
  };
  vp.addEventListener('scroll', handler, { passive: true });
  readerState._snapHandler = handler;
}

function pageStep() {
  return isDoubleNow() ? 2 : 1;
}

// 翻页步进：单页 1；双页 2；开启封面单排时第 1 页（封面）单独成排，下一步到 2-3。
function nextPage() {
  const maxPage = readerState.totalPages || 99999;
  if (spreadOffsetOn() && readerState.currentPage === 1) {
    readerState.currentPage = 2;
    readerState.turnDir = 'next';
    loadPage();
    return;
  }
  const step = pageStep();
  if (readerState.currentPage + step <= maxPage) {
    readerState.currentPage += step;
    readerState.turnDir = 'next';
    loadPage();
  }
}

function prevPage() {
  // 从 2-3 退回封面单排的第 1 页。
  if (spreadOffsetOn() && readerState.currentPage === 2) {
    readerState.currentPage = 1;
    readerState.turnDir = 'prev';
    loadPage();
    return;
  }
  const step = pageStep();
  if (readerState.currentPage - step >= 1) {
    readerState.currentPage -= step;
    readerState.turnDir = 'prev';
    loadPage();
  } else if (readerState.currentPage > 1) {
    readerState.currentPage = 1;
    readerState.turnDir = 'prev';
    loadPage();
  }
}

function jumpToPage(val) {
  const page = parseInt(val, 10);
  if (page >= 1 && page <= (readerState.totalPages || 99999)) {
    readerState.currentPage = alignSpreadStart(page);
    loadPage();
  }
}

function pageLabel() {
  const cur = readerState.currentPage;
  const total = readerState.totalPages || '?';
  const totalNum = readerState.totalPages || 0;
  if (isDoubleNow() && canPairSpread(cur)) {
    const end = totalNum ? Math.min(cur + 1, totalNum) : cur + 1;
    if (end > cur) return `${cur}-${end} / ${total}`;
  }
  return `${cur} / ${total}`;
}

function updateUI() {
  const slider = document.getElementById('pageSlider');
  if (slider) {
    slider.max = readerState.totalPages || 100;
    slider.value = readerState.currentPage;
  }
  const label = pageLabel();
  const info = document.getElementById('pageInfo');
  if (info) info.textContent = label;
  const infoB = document.getElementById('pageInfoBottom');
  if (infoB) infoB.textContent = label;
  // 顶栏「下一话」按钮：有下一话才出现（wenku 设置卡内整行同步）
  const next = findNextChapter();
  const nextBtn = document.getElementById('btnNextChapter');
  if (nextBtn) { nextBtn.style.display = next ? '' : 'none'; wkSyncSheetRow(nextBtn); }
  const nextName = document.getElementById('wkNextName');
  if (nextName) nextName.textContent = next ? (next.name || '') : '';
  // wenku 拖条同步当前页
  wkSyncScrubber(readerState.currentPage, readerState.totalPages);
  updateNextChapterEntry();
}

// 图标 + 文字标签。innerHTML 整段重写时必须把 label 一起写回，
// 否则工具栏的文字标签会被更新逻辑冲掉。
function setToolBtn(btn, icon, label) {
  if (!btn) return;
  btn.innerHTML = icon + '<span class="tool-label">' + label + '</span>';
}

// 找同系列的下一话。按名字自然序排，当前书的下一个就是下一话。
// 单本作品（系列只有它自己）返回 null。
function findNextChapter() {
  const cur = readerState && readerState.comic;
  if (!cur || !cur.series) return null;
  if (typeof allSeries === 'undefined') return null;
  const siblings = [];
  for (const key of Object.keys(allSeries)) {
    const list = allSeries[key];
    if (!Array.isArray(list)) continue;
    for (const s of list) {
      for (const c of (s.items || [])) {
        if (c.id !== cur.id && c.series === cur.series) siblings.push(c);
      }
    }
  }
  if (!siblings.length) return null;
  const cmp = typeof naturalCompare === 'function'
    ? naturalCompare
    : (a, b) => String(a).localeCompare(String(b), 'zh', { numeric: true });
  const ordered = [cur, ...siblings].sort((a, b) => cmp(a.name, b.name));
  const idx = ordered.findIndex(c => c.id === cur.id);
  if (idx < 0 || idx >= ordered.length - 1) return null;
  return ordered[idx + 1];
}

function goNextChapter() {
  const next = findNextChapter();
  if (!next) { toast('已经是最后一话了'); return; }
  if (typeof releasePdfDoc === 'function') releasePdfDoc();
  const readerEl = document.getElementById('reader');
  if (readerEl) readerEl.style.display = 'none';
  openReaderById(next.id);
}

// 翻到最后一页时浮出「下一话」，这是同类漫画 App 的通行做法。
function updateNextChapterEntry() {
  const entry = document.getElementById('nextChapterEntry');
  if (!entry) return;
  const next = findNextChapter();
  if (!next) { entry.style.display = 'none'; return; }
  const atEnd = readerState.totalPages > 0 && readerState.currentPage >= readerState.totalPages;
  entry.style.display = atEnd ? 'flex' : 'none';
  entry.querySelector('.next-title').textContent = next.name || '下一话';
}

function updateBookmarkBtn() {
  setToolBtn(document.getElementById('btnBookmark'),
    readerState.bookmarked ? ico('star', 'fill') : ico('star-o'), '收藏');
}

const MODE_LABELS = { single: '单页', double: '对页', scroll: '卷轴', webtoon: '条漫' };

function updateModeBtn() {
  const icon = readerState.mode === 'scroll' ? ico('flow')
    : readerState.mode === 'double' ? ico('pages')
    : readerState.mode === 'webtoon' ? ico('flow')
    : ico('page');
  setToolBtn(document.getElementById('btnMode'), icon, MODE_LABELS[readerState.mode] || '模式');
}

function updateSpreadOffsetBtn() {
  const btn = document.getElementById('btnSpreadOffset');
  if (!btn) return;
  btn.style.display = isDoubleNow() ? '' : 'none';
  wkSyncSheetRow(btn);
  setToolBtn(btn, ico('pages'), spreadOffsetOn() ? '首页单排' : '首跨双页');
}

function toggleSpreadOffset() {
  if (!readerState) return;
  const next = spreadOffsetOn() ? '0' : '1';
  localStorage.setItem('fn_reader_spread_offset', next);
  updateSpreadOffsetBtn();
  // 对齐方式变了，把当前页吸附到新跨页的起始页再重绘。
  readerState.currentPage = alignSpreadStart(readerState.currentPage);
  if (isDoubleNow()) loadPage();
}

// 5 档翻页动效：curl 仿真 → spine 书缝 → slide 平移 → cover 覆盖 → none 无。
const TURN_ANIMS = ['curl', 'spine', 'slide', 'cover', 'none'];
const TURN_ANIM_LABELS = { curl: '仿真', spine: '书缝', slide: '平移', cover: '覆盖', none: '无' };
const TURN_ANIM_MS = { curl: 620, spine: 620, slide: 360, cover: 420 };

function getTurnAnim() {
  const v = localStorage.getItem('fn_reader_anim') || 'curl';
  return TURN_ANIMS.includes(v) ? v : 'curl';
}

function prefersReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
}

function isTurnAnimEnabled() {
  return isPagedMode() && getTurnAnim() !== 'none' && !prefersReducedMotion();
}

function updateTurnAnimBtn() {
  const btn = document.getElementById('btnTurnAnim');
  if (!btn) return;
  btn.style.display = isPagedMode() ? '' : 'none';
  wkSyncSheetRow(btn);
  setToolBtn(btn, ico('chevron-right'), TURN_ANIM_LABELS[getTurnAnim()]);
}

function cycleTurnAnim() {
  if (!readerState) return;
  const idx = TURN_ANIMS.indexOf(getTurnAnim());
  const next = TURN_ANIMS[(idx + 1) % TURN_ANIMS.length];
  localStorage.setItem('fn_reader_anim', next);
  updateTurnAnimBtn();
  showZoomIndicator('翻页动效：' + TURN_ANIM_LABELS[next]);
}

function updateDirectionBtn() {
  setToolBtn(document.getElementById('btnDirection'),
    readerState.direction === 'rtl' ? ico('arrow-left') : ico('swap'), '方向');
}

const PENDING_PROG_KEY = 'fn_pending_progress';
let _progTimer = null;
let _progInFlight = false;
let _progQueued = null;

function _saveOfflineProgress(payload) {
  try {
    const map = JSON.parse(localStorage.getItem(PENDING_PROG_KEY) || '{}');
    if (map && typeof map === 'object') {
      map[payload.id] = { page: payload.page, totalPages: payload.totalPages, seconds: payload.seconds, ts: Date.now() };
      localStorage.setItem(PENDING_PROG_KEY, JSON.stringify(map));
    }
  } catch {}
}

function _clearOfflineProgress(id) {
  try {
    const map = JSON.parse(localStorage.getItem(PENDING_PROG_KEY) || '{}');
    if (map && map[id]) {
      delete map[id];
      localStorage.setItem(PENDING_PROG_KEY, JSON.stringify(map));
    }
  } catch {}
}

function _flushPendingOfflineProgress() {
  try {
    const map = JSON.parse(localStorage.getItem(PENDING_PROG_KEY) || '{}');
    if (!map || typeof map !== 'object') return;
    for (const [id, v] of Object.entries(map)) {
      if (!v || !v.page) continue;
      ComicAPI.saveProgress(id, v.page, v.totalPages || 0, v.seconds || 0)
        .then(() => _clearOfflineProgress(id))
        .catch(() => {});
    }
  } catch {}
}

async function _dispatchProgressFlush() {
  if (_progInFlight || !_progQueued) return;
  _progInFlight = true;
  const payload = _progQueued;
  _progQueued = null;
  try {
    await ComicAPI.saveProgress(payload.id, payload.page, payload.totalPages, payload.seconds);
    _clearOfflineProgress(payload.id);
  } catch {
    _saveOfflineProgress(payload);
  } finally {
    _progInFlight = false;
    if (_progQueued) _dispatchProgressFlush();
  }
}

function saveProgress(immediate = false) {
  if (!readerState || !readerState.comic || readerState.comic.online) return;
  const pageToSave = readerState.lastGoodPage || readerState.currentPage;
  const now = Date.now();
  const elapsed = readerState.sessionStartedAt ? Math.max(0, (now - readerState.sessionStartedAt) / 1000) : 0;
  readerState.sessionStartedAt = now;
  const addSec = Math.min(1800, Math.round(elapsed));
  const prevSec = (_progQueued && _progQueued.id === readerState.comic.id) ? (_progQueued.seconds || 0) : 0;
  _progQueued = {
    id: readerState.comic.id,
    page: pageToSave,
    totalPages: readerState.totalPages || 0,
    seconds: Math.min(1800, prevSec + addSec),
  };
  if (immediate) {
    if (_progTimer) { clearTimeout(_progTimer); _progTimer = null; }
    _dispatchProgressFlush();
    return;
  }
  if (_progTimer) clearTimeout(_progTimer);
  _progTimer = setTimeout(() => {
    _progTimer = null;
    _dispatchProgressFlush();
  }, 700);
}

window.addEventListener('pagehide', () => {
  if (_progTimer) { clearTimeout(_progTimer); _progTimer = null; }
  let payload = _progQueued;
  if (!payload && readerState && readerState.comic && !readerState.comic.online) {
    const now = Date.now();
    const elapsed = readerState.sessionStartedAt ? Math.max(0, (now - readerState.sessionStartedAt) / 1000) : 0;
    payload = {
      id: readerState.comic.id,
      page: readerState.lastGoodPage || readerState.currentPage,
      totalPages: readerState.totalPages || 0,
      seconds: Math.min(1800, Math.round(elapsed)),
    };
  }
  if (payload && payload.id && payload.page) {
    _progQueued = null;
    try {
      fetch(`${API_BASE}/api/comic/${encodeURIComponent(payload.id)}/progress`, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'comic-reader' },
        body: JSON.stringify({ page: payload.page, totalPages: payload.totalPages || 0, seconds: payload.seconds || 0 })
      }).catch(() => {});
    } catch {}
  }
});

function toggleBookmark() {
  readerState.bookmarked = !readerState.bookmarked;
  updateBookmarkBtn();
  ComicAPI.toggleBookmark(readerState.comic.id).catch(() => {});
}

function toggleMode() {
  if (!readerState || !readerState.comic) return;
  const isPdf = readerState.comic.ext === 'pdf';
  const isMobile = window.innerWidth < 500;
  const order = isPdf
    ? (isMobile ? ['single', 'scroll'] : ['single', 'double', 'scroll'])
    : (isMobile ? ['single'] : ['single', 'double']);
  if (order.length <= 1) {
    readerState.mode = order[0];
    if (typeof toast === 'function') toast('当前格式在手机端仅支持单页阅读');
    return;
  }
  const idx = order.indexOf(readerState.mode);
  readerState.mode = order[(idx + 1) % order.length];
  // 宽屏记住用户主动选择的模式；手机端不写，避免污染桌面偏好。
  if (window.innerWidth >= 960) localStorage.setItem('fn_reader_mode', readerState.mode);
  if (readerState.mode === 'double') readerState.currentPage = alignSpreadStart(readerState.currentPage);

  cancelTurnAnimation();
  if (readerState.scrollObserver) readerState.scrollObserver.disconnect();
  readerState.renderedPages.clear();

// Reuse the loaded pdfDoc and redraw; resetting it re-downloads the entire PDF.

  updateModeBtn();
  buildReaderUI();
  loadPage();
}

function toggleDirection() {
  readerState.direction = readerState.direction === 'ltr' ? 'rtl' : 'ltr';
  updateDirectionBtn();

  const viewport = document.getElementById('readerViewport');
  if (readerState.direction === 'rtl') {
    viewport.classList.add('rtl');
  } else {
    viewport.classList.remove('rtl');
  }
  const stage = document.getElementById('readerBookStage');
  if (stage) stage.classList.toggle('rtl', readerState.direction === 'rtl');

  // 双页并排时页序随方向变化，需要重排。
  if (isDoubleNow()) {
    loadPage();
  }
}

function changeZoom(zoom) {
  readerState.zoom = zoom;
  showZoomIndicator(zoom);
  loadPage();
}

function showZoomIndicator(zoom) {
  const el = document.getElementById('zoomIndicator');
  const labels = {
    'fit-width': '适应宽度',
    'fit-height': '适应高度',
    '100': '100%',
    '150': '150%',
    '200': '200%'
  };
  el.textContent = labels[zoom] || zoom;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 1200);
}

// Destroy the document on close: dropping the reference keeps worker and chunks in memory.
function releasePdfDoc() {
// Drop pre-rendered canvases on close, or VRAM grows with every book read.
  try { pageCanvasCache.clear(); } catch (e) {}
  try { _imgPreload.clear(); } catch (e) {}
  try { _prefetching.clear(); } catch (e) {}
  if (!pdfDoc) return;
  try { pdfDoc.destroy(); } catch (e) {}
  pdfDoc = null;
}

function _coreCloseReader() {
  const closingId = readerState ? readerState.comic.id : null;
  const wasOnline = !!(readerState && readerState.comic.online);
  if (!wasOnline) saveProgress(true);
  if (readerState && readerState.scrollObserver) readerState.scrollObserver.disconnect();
  if (typeof removeFloatingBackButton === 'function') removeFloatingBackButton();
  cancelTurnAnimation();
  clearTimeout(_stageResizeTimer);
  releasePdfDoc();
  pdfState = null;
  readerState = null;

  const container = document.getElementById('reader');
  container.style.display = 'none';
  container.innerHTML = '';
  delete container.dataset.theme;
  document.body.classList.remove('reader-mode');

  if (wasOnline) {
    window._libraryNeedsRefresh = false;
    switchPage('detail');
    return;
  }

  window._libraryNeedsRefresh = true;

// No history juggling here: switchPage() replaces the #reader entry itself when closing,
// so the entry count stays the same and one back press leaves the book.
  if (closingId && typeof showDetailForComic === 'function') showDetailForComic(closingId);
  else {
    try { history.replaceState(null, '', '#comic'); } catch (e) {}
    loadLibraryData();
  }
}

window.__coreCloseReader = _coreCloseReader;
if (typeof window.closeReaderFast === 'function') window.closeReader = window.closeReaderFast;
else window.closeReader = _coreCloseReader;

/* ---------- 翻页动效引擎：离屏 canvas 快照（不走 toDataURL）+ 5 档动画 ---------- */
let _turnTimer = null;

// 取消当前动画并作废所有挂起的定时器；seq 递增让旧的 animationend/timeout 回调自动失效。
function cancelTurnAnimation() {
  readerState && readerState.turnSeq++;
  if (_turnTimer) { clearTimeout(_turnTimer); _turnTimer = null; }
  document.querySelectorAll('.reader-turn-overlay').forEach(el => el.remove());
  const st = document.getElementById('readerBookStage');
  if (st) { st.classList.remove('turn-enter'); delete st.dataset.enter; }
}

function setBox(el, r) {
  el.style.left = r.left + 'px';
  el.style.top = r.top + 'px';
  el.style.width = r.width + 'px';
  el.style.height = r.height + 'px';
}

// 在清空舞台前，把当前可见的 <canvas>/<img> 直接 drawImage 到离屏画布。
// 返回页面几何信息 + 按需栅格化函数；没有任何可见页时返回 null。
function captureStageSnapshot() {
  const stage = document.getElementById('readerBookStage');
  const viewport = document.getElementById('readerViewport');
  if (!stage || !viewport || !stage.isConnected) return null;
  // 上一轮新页推入动画先归位，否则量到的是中途位置。
  stage.classList.remove('turn-enter');
  const vr = viewport.getBoundingClientRect();
  const els = Array.from(stage.querySelectorAll('canvas, img.page-image')).filter(el => {
    if (el.tagName === 'IMG' && !(el.complete && el.naturalWidth > 0)) return false;
    return el.offsetWidth > 4 && el.offsetHeight > 4;
  });
  if (!els.length) return null;
  const pages = els.map(el => {
    const r = el.getBoundingClientRect();
    return { el, rect: { left: r.left - vr.left, top: r.top - vr.top, width: r.width, height: r.height } };
  });
  let l = Infinity, t = Infinity, rt = -Infinity, b = -Infinity;
  for (const p of pages) {
    l = Math.min(l, p.rect.left); t = Math.min(t, p.rect.top);
    rt = Math.max(rt, p.rect.left + p.rect.width); b = Math.max(b, p.rect.top + p.rect.height);
  }
  const full = { left: l, top: t, width: rt - l, height: b - t };
  if (full.width < 4 || full.height < 4) return null;

  const rasterize = (rect) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    try {
      for (const p of pages) {
        const x = p.rect.left - rect.left, y = p.rect.top - rect.top;
        if (x + p.rect.width <= 0 || y + p.rect.height <= 0 || x >= rect.width || y >= rect.height) continue;
        ctx.drawImage(p.el, x, y, p.rect.width, p.rect.height);
      }
    } catch (e) { return null; }
    return canvas;
  };
  return { pages, full, rasterize };
}

function playTurnAnimation(snap, dir) {
  const viewport = document.getElementById('readerViewport');
  const stage = document.getElementById('readerBookStage');
  if (!viewport || !stage || !snap) return;
  const anim = getTurnAnim();
  if (anim === 'none' || prefersReducedMotion()) return;
  cancelTurnAnimation();
  void stage.offsetWidth; // 强制回流，让同帧内重新添加的 turn-enter 能重新播放

  const forward = dir === 'next';
  const rtl = readerState.direction === 'rtl';
  // 书缝轴：向前翻（ltr）绕左边缘，向后翻绕右边缘；镜像阅读方向时对调。
  const hingeLeft = forward !== rtl;
  const hinge = hingeLeft ? 'left' : 'right';
  const double = snap.pages.length === 2;
  // curl / spine 在对页下只翻"靠书缝那一页"，其余整跨一起动。
  const halfLeaf = double && (anim === 'curl' || anim === 'spine');
  const sorted = snap.pages.slice().sort((a, b) => a.rect.left - b.rect.left);
  const leftPage = sorted[0], rightPage = sorted[sorted.length - 1];
  const turned = halfLeaf ? (hingeLeft ? rightPage : leftPage) : null;
  const other = halfLeaf ? (hingeLeft ? leftPage : rightPage) : null;
  const leafRect = halfLeaf ? turned.rect : snap.full;

  const overlay = document.createElement('div');
  overlay.className = 'reader-turn-overlay';
  overlay.id = 'readerTurnOverlay';
  overlay.dataset.anim = anim;
  overlay.dataset.dir = dir;
  overlay.dataset.hinge = hinge;
  overlay.setAttribute('aria-hidden', 'true');

  const mk = (cls) => { const d = document.createElement('div'); d.className = cls; return d; };

  // 底层新页上的投射阴影：书缝侧最深的 .turn-cast-shadow；翻页落下的另一页用 .far 反向。
  const shadows = [];
  for (const [r, far] of [[leafRect, false], [other && other.rect, true]]) {
    if (!r) continue;
    const s = mk('turn-cast-shadow' + (far ? ' far' : ''));
    setBox(s, r);
    shadows.push(s);
  }
  const spine = mk('turn-spine-shadow');
  setBox(spine, { left: hingeLeft ? leafRect.left : leafRect.left + leafRect.width - 18, top: leafRect.top, width: 18, height: leafRect.height });

  const leaf = mk('turn-leaf');
  setBox(leaf, leafRect);
  const canvas = snap.rasterize(leafRect);
  if (!canvas) return;
  canvas.className = 'turn-snapshot';
  leaf.appendChild(mk('turn-paper-back'));
  leaf.appendChild(canvas);
  leaf.appendChild(mk('turn-curl-highlight'));
  overlay.appendChild(spine);
  shadows.forEach(s => overlay.appendChild(s));
  overlay.appendChild(leaf);
  viewport.appendChild(overlay);

  const ms = TURN_ANIM_MS[anim] || 500;
  overlay.style.setProperty('--turn-ms', ms + 'ms');
  const seq = ++readerState.turnSeq;
  const done = () => { if (readerState && seq === readerState.turnSeq) cancelTurnAnimation(); };
  leaf.addEventListener('animationend', (e) => { if (e.target === leaf) done(); });
  _turnTimer = setTimeout(done, ms + 120);

  // 新页推入（平移 / 向前覆盖）由真实舞台承担：translate3d 硬件加速，边缘带 .reader-stage-shadow。
  const stageEnter = anim === 'slide' || (anim === 'cover' && forward);
  if (stageEnter) {
    stage.dataset.enter = hingeLeft ? 'right' : 'left';
    stage.style.setProperty('--enter-ms', ms + 'ms');
    const sh = stage.querySelector('.reader-stage-shadow');
    if (sh) { sh.dataset.side = 'left'; layoutStageChrome(stage); }
    stage.classList.add('turn-enter');
  }
}

/* ---------- 跟手拖拽翻页（single / double） ---------- */
const DRAG_THRESHOLD = 48;

function applyStageDrag(dx) {
  const stage = document.getElementById('readerBookStage');
  if (!stage) return;
  stage.classList.add('is-dragging');
  const tilt = Math.max(-2, Math.min(2, dx * 0.012));
  stage.style.transition = 'none';
  stage.style.transform = `translate3d(${dx * 0.3}px, 0, 0) rotate(${tilt}deg)`;
  stage.style.setProperty('--drag', Math.min(Math.abs(dx), 160));
  // 折角阴影留在拖动的"拖尾"侧。
  const side = dx < 0 ? 'right' : 'left';
  const sh = stage.querySelector('.reader-stage-shadow');
  if (sh && sh.dataset.side !== side) { sh.dataset.side = side; layoutStageChrome(stage); }
}

function resetStageDrag(animated) {
  const stage = document.getElementById('readerBookStage');
  if (!stage) return;
  stage.classList.remove('is-dragging');
  stage.style.transition = animated ? 'transform 0.34s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
  stage.style.transform = '';
  stage.style.setProperty('--drag', 0);
}

// 绑定在 .reader-viewport 上：该元素随 buildReaderUI 重建，天然不会重复绑定或泄漏。
function bindStageGestures(vp) {
  if (!vp || vp.__dragBound) return;
  vp.__dragBound = true;
  let g = null;

  vp.addEventListener('pointerdown', (e) => {
    if (!readerState || !isPagedMode()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, input, .reader-topbar, .reader-bottombar, .wk-reader-sheet, .wk-reader-pill, .wk-reader-scrubber')) return;
    g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dragging: false };
  });

  vp.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.dragging) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      // 纵向意图（滚动/系统手势）不接管。
      if (Math.abs(dy) > Math.abs(dx) * 1.2) { g = null; return; }
      g.dragging = true;
      cancelTurnAnimation();
      try { vp.setPointerCapture(e.pointerId); } catch (err) {}
    }
    g.dx = dx;
    applyStageDrag(dx);
  });

  const finish = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = g.dx, wasDragging = g.dragging;
    g = null;
    if (!wasDragging || !readerState) return;
    // 吞掉随后的 click（tap-zone 翻页 / 工具栏显隐）。
    readerState._suppressClickUntil = Date.now() + 400;
    resetStageDrag(Math.abs(dx) <= DRAG_THRESHOLD);
    if (Math.abs(dx) > DRAG_THRESHOLD) {
      const forward = dx < 0;
      if (forward !== (readerState.direction === 'rtl')) nextPage(); else prevPage();
    }
  };
  vp.addEventListener('pointerup', finish);
  vp.addEventListener('pointercancel', finish);

  vp.addEventListener('click', (e) => {
    if (readerState && readerState._suppressClickUntil > Date.now()) {
      readerState._suppressClickUntil = 0;
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}

let touchState = {
  active: false, startDist: 0, startZoom: '',
  tapX: 0, tapY: 0, lastTapTime: 0
};

document.addEventListener('touchstart', (e) => {
  if (!readerState) return;

  if (e.touches.length === 1) {
    touchState.tapX = e.touches[0].clientX;
    touchState.tapY = e.touches[0].clientY;
  }

  if (e.touches.length === 2) {
    touchState.active = true;
    touchState.startDist = getTouchDist(e.touches);
    touchState.startZoom = readerState.zoom;
  }
}, { passive: true });

document.addEventListener('touchmove', (e) => {
  if (!readerState || !touchState.active || e.touches.length !== 2) return;

  const newDist = getTouchDist(e.touches);
  const ratio = newDist / touchState.startDist;
  const currentScale = zoomToScale(readerState.zoom);
  const newScale = Math.max(0.3, Math.min(5, currentScale * ratio));
  showZoomIndicator(Math.round(newScale * 100) + '%');
}, { passive: true });

document.addEventListener('touchend', (e) => {
  if (!readerState) return;

  if (!touchState.active && e.changedTouches.length === 1) {
    const t = e.changedTouches[0];
    const dx = Math.abs(t.clientX - touchState.tapX);
    const dy = Math.abs(t.clientY - touchState.tapY);
    const moved = dx > 20 || dy > 20;

    if (!moved) {
      const now = Date.now();
      if (now - touchState.lastTapTime < 350 && touchState.lastTapTime > 0) {
        e.preventDefault();
        handleDoubleTap(t);
        touchState.lastTapTime = 0;
        return;
      }
      touchState.lastTapTime = now;
    }
  }

  if (!touchState.active) return;
  touchState.active = false;

  if (e.touches.length < 2) {
    const currentScale = zoomToScale(readerState.zoom);
    const ratio = touchState.startDist > 0
      ? getLastTouchDist() / touchState.startDist
      : 1;
    const newScale = Math.max(0.3, Math.min(5, currentScale * ratio));

    const levels = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
    let closest = levels[0];
    let minDiff = Math.abs(newScale - levels[0]);
    for (const l of levels) {
      const d = Math.abs(newScale - l);
      if (d < minDiff) { minDiff = d; closest = l; }
    }

    readerState.zoom = Math.round(closest * 100).toString();
    showZoomIndicator(zoomLabel(readerState.zoom));
    reloadContent();
  }
});

let lastTouchDist = 0;
function getLastTouchDist() { return lastTouchDist; }

function getTouchDist(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  const dist = Math.sqrt(dx * dx + dy * dy);
  lastTouchDist = dist;
  return dist;
}

function handleDoubleTap(touch) {
  if (readerState.zoom === 'fit-width') {
    readerState.zoom = '200';
  } else {
    readerState.zoom = 'fit-width';
  }
  showZoomIndicator(zoomLabel(readerState.zoom));
  reloadContent();
}

function reloadContent() {
  if (readerState.mode === 'scroll') {
    readerState.renderedPages.clear();
    const vp = document.getElementById('readerViewport');
    vp.querySelectorAll('.scroll-page').forEach(el => { el.innerHTML = el.dataset.page <= 3 ? '<div class="scroll-page-placeholder" style="aspect-ratio:3/4;background:rgba(255,255,255,0.02)"></div>' : ''; });
    if (readerState.scrollObserver) readerState.scrollObserver.disconnect();
    loadScrollMode();
  } else {
    loadPage();
  }
}

function zoomToScale(z) {
  if (z === 'fit-width') return 1;
  if (z === 'fit-height') return 0.8;
  return parseInt(z) / 100;
}

function zoomLabel(z) {
  if (z === 'fit-width') return '适应宽度';
  if (z === 'fit-height') return '适应高度';
  return z + '%';
}

document.addEventListener('keydown', (e) => {
  if (!readerState) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
  // wenku 浮动设置卡 / 拖条获得焦点时，方向键交给控件本身（apple 模式下无此 DOM，行为不变）。
  if (t && t.closest && t.closest('.wk-reader-sheet, .wk-reader-scrubber')) return;

  switch (e.key) {
    case 'ArrowRight':
      e.preventDefault();
      readerState.direction === 'rtl' ? prevPage() : nextPage();
      break;
    case 'ArrowLeft':
      e.preventDefault();
      readerState.direction === 'rtl' ? nextPage() : prevPage();
      break;
    case 'ArrowDown':
    case ' ':
      e.preventDefault();
      nextPage();
      break;
    case 'ArrowUp':
      e.preventDefault();
      prevPage();
      break;
    case 'f':
    case 'F':
      toggleFullscreen();
      break;
    case 'd':
    case 'D':
      toggleMode();
      break;
    case 'Escape':
      // wenku：先收起浮动设置卡 / 拖条，再退出阅读器。
      if (wkSheetOpen() || wkScrubOpen()) { wkSheetToggle(false); wkScrubToggle(false); break; }
      closeReader();
      break;
    case '+':
    case '=':
      e.preventDefault();
      zoomIn();
      break;
    case '-':
      e.preventDefault();
      zoomOut();
      break;
    case '0':
      e.preventDefault();
      changeZoom('fit-width');
      break;
  }
});

function zoomIn() {
  const levels = ['fit-width', 'fit-height', '100', '150', '200'];
  const idx = levels.indexOf(readerState.zoom);
  if (idx < levels.length - 1) changeZoom(levels[idx + 1]);
}

function zoomOut() {
  const levels = ['fit-width', 'fit-height', '100', '150', '200'];
  const idx = levels.indexOf(readerState.zoom);
  if (idx > 0) changeZoom(levels[idx - 1]);
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen();
  }
}

document.addEventListener('click', (e) => {
  if (!readerState) return;
  if (e.target.closest('button, input, .wk-reader-sheet, .wk-reader-pill, .wk-reader-scrubber')) return;

  readerState.controlsVisible = !readerState.controlsVisible;
  const topbar = document.getElementById('readerTopbar');
  const bottombar = document.getElementById('readerBottombar');
  // wenku 模式下的底部胶囊随其它 chrome 一起显隐。
  const pill = document.getElementById('wkReaderPill');
  if (readerState.controlsVisible) {
    topbar?.classList.remove('hidden');
    bottombar?.classList.remove('hidden');
    if (pill) pill.classList.remove('hidden');
    if (typeof setFloatingBackVisible === 'function') setFloatingBackVisible(false);
  } else {
    topbar?.classList.add('hidden');
    bottombar?.classList.add('hidden');
    if (pill) pill.classList.add('hidden');
    // chrome 隐藏时同步收起浮动设置卡与拖条。
    wkSheetToggle(false);
    wkScrubToggle(false);
    if (typeof setFloatingBackVisible === 'function') setFloatingBackVisible(true);
  }
});

// Load pdf.js on demand: shelf users never need the 352KB module.
let _pdfJsLoading = null;

function ensurePdfJs() {
  if (pdfjsLib) return Promise.resolve(pdfjsLib);
  if (_pdfJsLoading) return _pdfJsLoading;

  var LOCAL = '/vendor/pdfjs';
  var CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38';

  function tryLoad(base) {
    return import(base + '/pdf.min.mjs').then(function (mod) {
      var lib = (mod && mod.getDocument) ? mod : (mod && mod.default) || mod;
      if (!lib || !lib.getDocument) throw new Error('模块结构异常');
      lib.GlobalWorkerOptions.workerSrc = base + '/pdf.worker.min.mjs';
      pdfjsLib = lib;
      console.log('[pdf.js] 已从', base, '加载');
      return lib;
    });
  }

  _pdfJsLoading = tryLoad(LOCAL)
    .catch(function (e) {
      console.warn('[pdf.js] 本地副本加载失败，回退 CDN：', e && e.message);
      return tryLoad(CDN);
    })
    .catch(function (e) {
      console.error('[pdf.js] 加载彻底失败，PDF 将无法阅读：', e);
      _pdfJsLoading = null;
      return null;
    });
  return _pdfJsLoading;
}

let epubState = null;

async function openEpubReader(comic) {
  if (typeof window.__cancelReaderTeardown === 'function') window.__cancelReaderTeardown();
  window._epubCloseToken = (window._epubCloseToken || 0) + 1;
  const _re = document.getElementById('reader');
  if (_re) { _re.classList.remove('exiting'); _re.style.transform = ''; }
  cancelTurnAnimation();
  let toc = [];
  try {
    const res = await api(`/api/comic/${comic.id}/epub/toc`);
    const data = await res.json();
    toc = data.toc || [];
  } catch (err) {
    console.error('EPUB TOC load failed:', err);
  }

  const outerTheme = (document.body.dataset.theme || document.documentElement.getAttribute('data-theme') || 'dark');
  const isWenku = document.body.dataset.design === 'wenku';
  epubState = {
    comic,
    toc,
    currentChapter: 0,
    fontSize: parseInt(localStorage.getItem('fn_epub_font_size'), 10) || 18,
    lineHeight: parseFloat(localStorage.getItem('fn_epub_line_height')) || 1.8,
    // 文库风（reader.png）正文为现代无衬线；apple 保持宋体默认。
    fontFamily: isWenku ? 'sans' : 'serif',
    // 主题：有手选用手选；wenku 奶白/深墨档案风下按外层明暗自动选 milk / archive-dark。
    theme: epubPickInitialTheme(isWenku, outerTheme),
    writingMode: localStorage.getItem('fn_epub_writing_mode') === 'vertical-rl' ? 'vertical-rl' : 'horizontal-tb',
    margin: ['compact', 'normal', 'wide'].includes(localStorage.getItem('fn_epub_margin')) ? localStorage.getItem('fn_epub_margin') : 'normal',
    sidebarOpen: false,
    controlsVisible: true,
    annotations: [],
    annotTab: 'toc',
    selColor: 'yellow',
  };

  sumCache = {};

  try {
    const info = await ComicAPI.getComicInfo(comic.id);
    if (info.progress && info.progress.page > 0) {
      epubState.currentChapter = info.progress.page - 1;
      if (epubState.currentChapter >= toc.length) epubState.currentChapter = 0;
    }
  } catch {}

  buildEpubUI();
  loadEpubChapter();
}

// EPUB 设置卡：原顶栏 / 底栏的全部快捷功能都在这里（按钮与标签 ID 与 apple 模式一致）。
function wkEpubSheetHtml() {
  const s = epubState;
  const row = wkSheetRow;
  return `
    <div class="wk-sheet-sec">
      <div class="wk-sheet-title">Typography · 排版</div>
      ${row('字号', `<div class="wk-sheet-group"><button class="tool-btn" onclick="epubFontSize(-2)" title="减小字号">A−</button><span class="wk-sheet-val" id="epubFontLabel">${s.fontSize}px</span><button class="tool-btn" onclick="epubFontSize(2)" title="增大字号">A+</button></div>`)}
      ${row('行距', `<div class="wk-sheet-group"><button class="tool-btn" onclick="epubLineHeight(-0.2)" title="减小行距">−</button><span class="wk-sheet-val" id="epubLineLabel">${s.lineHeight.toFixed(1)}</span><button class="tool-btn" onclick="epubLineHeight(0.2)" title="增大行距">+</button></div>`)}
      ${row('字体', `<button class="tool-btn" id="epubFontBtn" onclick="epubCycleFont()" title="字体">${EPUB_FONT_LABELS[EPUB_FONTS.indexOf(s.fontFamily)] || EPUB_FONT_LABELS[0]}</button>`)}
      ${row('主题', `<button class="tool-btn" id="epubThemeBtn" onclick="epubCycleTheme()" title="主题">${epubThemeIcon(s.theme)}</button>`)}
      ${row('排版', `<button class="tool-btn" id="epubDirBtn" onclick="epubToggleWritingMode()" title="横排 / 竖排">${s.writingMode === 'vertical-rl' ? '竖排' : '横排'}</button>`)}
      ${row('页边距', `<button class="tool-btn" id="epubMarginBtn" onclick="epubCycleMargin()" title="页边距">${(EPUB_MARGINS[s.margin] || EPUB_MARGINS.normal).label}</button>`)}
    </div>
    <div class="wk-sheet-sec">
      <div class="wk-sheet-title">Book · 书籍</div>
      ${row('收藏', `<button class="tool-btn" id="epubBtnBookmark" onclick="epubToggleBookmark()" title="收藏">${ico('star-o')}</button>`)}
      ${row('目录', `<button class="tool-btn" onclick="epubToggleSidebar()" title="目录">${ico('menu')}<span class="tool-label">目录</span></button>`)}
      ${row('AI 总结', `<button class="tool-btn" id="epubBtnSum" onclick="epubShowSummary()" title="AI 章节总结">AI</button>`)}
      ${row('批注', `<button class="tool-btn" id="epubBtnAnnot" onclick="epubShowAnnotations()" title="批注">${ico('pen')}<span class="annot-badge" id="epubAnnotBadge"></span><span class="tool-label">批注</span></button>`)}
    </div>`;
}

// EPUB 阅读器：悬浮顶栏（‹ / 书名 / AA）+ 正文 + 设置卡 + 章节拖条 + 底部胶囊
function wkEpubReaderHtml() {
  const s = epubState;
  const chapters = Math.max(1, s.toc.length);
  return `
    <div class="epub-reader" id="epubReader">
      <div class="epub-topbar" id="epubTopbar">
        <button class="back-btn" onclick="closeEpubReader()" title="返回" aria-label="返回">‹</button>
        <div class="wk-reader-center wk-reader-only">
          <span class="wk-reader-title">${escHtml(s.comic.name)}</span>
          <span class="wk-reader-sub">${wkReaderCode(s.comic)}</span>
        </div>
        <button class="wk-reader-aa wk-reader-only" id="epubBtnAA" onclick="wkSheetToggle()" title="阅读设置" aria-label="阅读设置" aria-expanded="false" aria-controls="wkReaderSheet">AA</button>
      </div>
      <div class="epub-body">
        <div class="epub-sidebar" id="epubSidebar">
          <div class="epub-sidebar-header">
            <span class="epub-tabs">
              <a class="epub-tab active" id="epubTabToc" onclick="epubSwitchTab('toc')">目录</a>
              <a class="epub-tab" id="epubTabSum" onclick="epubSwitchTab('sum')">总结</a>
              <a class="epub-tab" id="epubTabNote" onclick="epubSwitchTab('note')">批注</a>
            </span>
            <button class="tool-btn" onclick="epubToggleSidebar()">${ico('x')}</button>
          </div>
          <div class="epub-toc" id="epubToc"></div>
          <div class="epub-summary" id="epubSummary" style="display:none"></div>
          <div class="epub-notes" id="epubNotes" style="display:none"></div>
        </div>
        <div class="epub-content-wrapper" id="epubContentWrapper">
          <div class="epub-tap-zone prev" onclick="epubPrevChapter()"></div>
          <div class="epub-content"><iframe id="epubFrame" sandbox="allow-same-origin" style="width:100%;height:100%;border:none;"></iframe></div>
          <div class="epub-tap-zone next" onclick="epubNextChapter()"></div>
        </div>
      </div>
      <div class="annot-toolbar" id="annotToolbar" style="display:none"></div>
      <div class="annot-editor" id="annotEditor" style="display:none">
        <div class="annot-editor-quote" id="annotQuote"></div>
        <textarea id="annotInput" placeholder="写点什么…（可留空，仅高亮）"></textarea>
        <div class="annot-editor-actions">
          <button class="annot-btn danger" id="annotDelBtn" onclick="annotDeleteCurrent()" style="display:none">删除高亮</button>
          <span style="flex:1"></span>
          <button class="annot-btn" onclick="annotCancel()">取消</button>
          <button class="annot-btn primary" onclick="annotSave()">保存</button>
        </div>
      </div>
      <div class="wk-reader-sheet wk-reader-only" id="wkReaderSheet" role="dialog" aria-label="阅读设置">
        ${wkEpubSheetHtml()}
      </div>
      <div class="wk-reader-scrubber wk-reader-only" id="wkReaderScrubber" role="group" aria-label="章节跳转">
        <div class="wk-scrub-head"><span>CHAPTERS</span><span class="wk-scrub-label" id="wkScrubberLabel"></span><button class="wk-scrub-jump" onclick="wkEpubGoChapter(${s.toc.length - 1})" title="跳至末章">末章 ↧</button></div>
        <input type="range" class="wk-scrub-range" id="wkScrubberRange" min="1" max="${chapters}" value="${s.currentChapter + 1}" oninput="wkScrubPreview(this.value)" onchange="wkEpubScrubCommit(this.value)" aria-label="章节">
      </div>
      <div class="wk-reader-pill wk-reader-only" id="wkReaderPill">
        <button class="wk-pill-btn" onclick="epubPrevChapter()" title="上一章" aria-label="上一章">←</button>
        <button class="wk-pill-page" id="wkPillPage" onclick="wkScrubToggle()" aria-expanded="false" aria-controls="wkReaderScrubber" title="章节跳转">${ico('book', 'wk-pill-ico')}<span class="wk-pill-label" id="epubProgress"></span><i class="wk-pill-line"></i></button>
        <button class="wk-pill-btn" onclick="epubNextChapter()" title="下一章" aria-label="下一章">→</button>
      </div>
    </div>
  `;
}

function buildEpubUI() {
  const container = document.getElementById('reader');
  // wenku 模式渲染极简悬浮三件套；apple 模式沿用原工具栏模板（一字不改）。
  container.innerHTML = wkReaderOn() ? wkEpubReaderHtml() : `
    <div class="epub-reader" id="epubReader">
      <div class="epub-topbar" id="epubTopbar">
        <button class="back-btn" onclick="closeEpubReader()" title="返回">←</button>
        <span class="comic-title">${escHtml(epubState.comic.name)}</span>
        <span class="chapter-info" id="epubChapterInfo"></span>
        <button class="tool-btn" id="epubBtnBookmark" onclick="epubToggleBookmark()" title="收藏">${ico('star-o')}</button>
        <button class="tool-btn" id="epubBtnSum" onclick="epubShowSummary()" title="AI 章节总结">AI</button>
        <button class="tool-btn" id="epubBtnAnnot" onclick="epubShowAnnotations()" title="批注">${ico('pen')}<span class="annot-badge" id="epubAnnotBadge"></span></button>
        <button class="tool-btn" onclick="epubToggleSidebar()" title="目录">${ico('menu')}</button>
      </div>
      <div class="epub-body">
        <div class="epub-sidebar" id="epubSidebar">
          <div class="epub-sidebar-header">
            <span class="epub-tabs">
              <a class="epub-tab active" id="epubTabToc" onclick="epubSwitchTab('toc')">目录</a>
              <a class="epub-tab" id="epubTabSum" onclick="epubSwitchTab('sum')">总结</a>
              <a class="epub-tab" id="epubTabNote" onclick="epubSwitchTab('note')">批注</a>
            </span>
            <button class="tool-btn" onclick="epubToggleSidebar()">${ico('x')}</button>
          </div>
          <div class="epub-toc" id="epubToc"></div>
          <div class="epub-summary" id="epubSummary" style="display:none"></div>
          <div class="epub-notes" id="epubNotes" style="display:none"></div>
        </div>
        <div class="epub-content-wrapper" id="epubContentWrapper">
          <div class="epub-tap-zone prev" onclick="epubPrevChapter()"></div>
          <div class="epub-content"><iframe id="epubFrame" sandbox="allow-same-origin" style="width:100%;height:100%;border:none;"></iframe></div>
          <div class="epub-tap-zone next" onclick="epubNextChapter()"></div>
        </div>
      </div>
      <div class="annot-toolbar" id="annotToolbar" style="display:none"></div>
      <div class="annot-editor" id="annotEditor" style="display:none">
        <div class="annot-editor-quote" id="annotQuote"></div>
        <textarea id="annotInput" placeholder="写点什么…（可留空，仅高亮）"></textarea>
        <div class="annot-editor-actions">
          <button class="annot-btn danger" id="annotDelBtn" onclick="annotDeleteCurrent()" style="display:none">删除高亮</button>
          <span style="flex:1"></span>
          <button class="annot-btn" onclick="annotCancel()">取消</button>
          <button class="annot-btn primary" onclick="annotSave()">保存</button>
        </div>
      </div>
      <div class="epub-bottombar" id="epubBottombar">
        <button class="bottombar-btn" onclick="epubFontSize(-2)">A-</button>
        <span class="epub-font-label" id="epubFontLabel">${epubState.fontSize}px</span>
        <button class="bottombar-btn" onclick="epubFontSize(2)">A+</button>
        <span class="epub-sep">|</span>
        <button class="bottombar-btn" onclick="epubLineHeight(-0.2)">${ico('v-arrows')}-</button>
        <span class="epub-font-label" id="epubLineLabel">${epubState.lineHeight.toFixed(1)}</span>
        <button class="bottombar-btn" onclick="epubLineHeight(0.2)">${ico('v-arrows')}+</button>
        <span class="epub-sep">|</span>
        <button class="bottombar-btn" onclick="epubCycleFont()" id="epubFontBtn" title="字体">宋体</button>
        <button class="bottombar-btn" onclick="epubCycleTheme()" id="epubThemeBtn" title="主题">${ico('contrast')}</button>
        <span class="epub-sep">|</span>
        <button class="bottombar-btn" onclick="epubToggleWritingMode()" id="epubDirBtn" title="横排 / 竖排">横排</button>
        <button class="bottombar-btn" onclick="epubCycleMargin()" id="epubMarginBtn" title="页边距">标距</button>
        <span style="flex:1"></span>
        <div class="epub-progress" id="epubProgress"></div>
        <button class="bottombar-btn" onclick="epubPrevChapter()">${ico('chevron-left')}</button>
        <button class="bottombar-btn" onclick="epubNextChapter()">${ico('chevron-right')}</button>
      </div>
    </div>
  `;
  const _enteringEpub = container.style.display !== 'flex';
  container.style.display = 'flex';
  if (_enteringEpub && !(matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    container.classList.remove('exiting');
    container.classList.add('entering');
    setTimeout(() => container.classList.remove('entering'), 240);
  }
  document.body.classList.add('reader-mode');
  container.dataset.theme = epubState.theme;
  updateEpubThemeBtn();
  updateEpubDirBtn();
  updateEpubMarginBtn();
  renderEpubToc();
}

function renderEpubToc() {
  const tocEl = document.getElementById('epubToc');
  if (!tocEl) return;
  let html = '';
  epubState.toc.forEach((ch, i) => {
    html += `<div class="epub-toc-item${i === epubState.currentChapter ? ' active' : ''}" onclick="epubJumpToChapter(${i})">
      <span class="epub-toc-index">${i + 1}</span>
      <span class="epub-toc-title">${escHtml(ch.title)}</span>
    </div>`;
  });
  tocEl.innerHTML = html;
}

async function loadEpubChapter() {
  const chapter = epubState.toc[epubState.currentChapter];
  if (!chapter) return;

  const chapterInfo = document.getElementById('epubChapterInfo');
  if (chapterInfo) chapterInfo.textContent = `${epubState.currentChapter + 1} / ${epubState.toc.length}`;
  const progress = document.getElementById('epubProgress');
  if (progress) progress.textContent = `${epubState.currentChapter + 1} / ${epubState.toc.length}`;
  // wenku 章节拖条同步
  wkSyncScrubber(epubState.currentChapter + 1, epubState.toc.length);

  const frame = document.getElementById('epubFrame');
  // 每次章节文档换新都要把字号/行距/字体/主题/横竖排/边距重新同步进去。
  frame.onload = () => { epubSyncFrameStyles(); annotAttachFrame(); annotApplyHighlights(); };
  try {
    const res = await api(`/api/comic/${epubState.comic.id}/epub/chapter/${epubState.currentChapter}`);
    const html = await res.text();
    frame.srcdoc = html;
  } catch {
    frame.srcdoc = '<body style="background:#1a1a22;color:#e8e8ec;display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif"><p>章节加载失败</p></body>';
  }

  renderEpubToc();
  updateEpubBookmarkBtn();
  annotLoad();
  if (epubState.annotTab === 'sum') loadChapterSummary();
  ComicAPI.saveProgress(epubState.comic.id, epubState.currentChapter + 1, epubState.toc.length).catch(() => {});
}

function epubNextChapter() { if (epubState.currentChapter < epubState.toc.length - 1) { epubState.currentChapter++; loadEpubChapter(); } }
function epubPrevChapter() { if (epubState.currentChapter > 0) { epubState.currentChapter--; loadEpubChapter(); } }
function epubJumpToChapter(index) { epubState.currentChapter = index; loadEpubChapter(); epubToggleSidebar(); }

function epubToggleSidebar() { epubState.sidebarOpen = !epubState.sidebarOpen; document.getElementById('epubSidebar').classList.toggle('open', epubState.sidebarOpen); }

function epubFontSize(delta) {
  epubState.fontSize = Math.max(10, Math.min(36, epubState.fontSize + delta));
  document.getElementById('epubFontLabel').textContent = epubState.fontSize + 'px';
  localStorage.setItem('fn_epub_font_size', String(epubState.fontSize));
  postEpubMsg({ type: 'fontSize', value: epubState.fontSize });
  epubSyncFrameStyles();
}

function epubLineHeight(delta) {
  epubState.lineHeight = Math.max(1.0, Math.min(3.0, +(epubState.lineHeight + delta).toFixed(1)));
  document.getElementById('epubLineLabel').textContent = epubState.lineHeight.toFixed(1);
  localStorage.setItem('fn_epub_line_height', String(epubState.lineHeight));
  postEpubMsg({ type: 'lineHeight', value: epubState.lineHeight });
  epubSyncFrameStyles();
}

const EPUB_FONTS = ['serif', 'sans'];
const EPUB_FONT_NAMES = ['"Iowan Old Style","Noto Serif SC","Source Han Serif SC",Georgia,serif', '-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif'];
const EPUB_FONT_LABELS = ['宋体', '黑体'];

function epubCycleFont() {
  const idx = EPUB_FONTS.indexOf(epubState.fontFamily);
  const next = (idx + 1) % EPUB_FONTS.length;
  epubState.fontFamily = EPUB_FONTS[next];
  document.getElementById('epubFontBtn').textContent = EPUB_FONT_LABELS[next];
  postEpubMsg({ type: 'fontFamily', value: EPUB_FONT_NAMES[next] });
  epubSyncFrameStyles();
}

// 5 档主题：dark / sepia / light / milk（奶白档案）/ archive-dark（深墨）。
const EPUB_THEMES = ['dark', 'sepia', 'light', 'milk', 'archive-dark'];
const EPUB_THEME_PALETTE = {
  'dark':         { bg: '#1a1a22', fg: '#e8e8ec', head: '#f0f0f5', link: '#7b7ae6', quote: '#b0b0ba', rule: 'rgba(255,255,255,0.08)' },
  'sepia':        { bg: '#f4ecd8', fg: '#3a3226', head: '#2d2519', link: '#8a5a2b', quote: '#6b5d48', rule: 'rgba(58,50,38,0.12)' },
  'light':        { bg: '#ffffff', fg: '#1c1c1e', head: '#111111', link: '#0a84ff', quote: '#5c5c60', rule: 'rgba(0,0,0,0.08)' },
  'milk':         { bg: '#F4F3EF', fg: '#1C1B18', head: '#141310', link: '#2D5A5E', quote: '#6E6B63', rule: 'rgba(28,27,24,0.12)' },
  'archive-dark': { bg: '#191919', fg: '#F2F2F2', head: '#FFFFFF', link: '#8AB4B8', quote: '#B7B7B7', rule: 'rgba(242,242,242,0.12)' },
};

function epubPickInitialTheme(isWenku, outerTheme) {
  const saved = localStorage.getItem('fn_epub_theme');
  if (EPUB_THEMES.includes(saved)) return saved;
  if (isWenku) return outerTheme === 'light' ? 'milk' : 'archive-dark';
  return 'dark';
}

function epubThemeIcon(theme) {
  return { dark: ico('moon'), sepia: ico('contrast'), light: ico('sun'), milk: ico('book'), 'archive-dark': ico('moon') }[theme] || ico('contrast');
}

function updateEpubThemeBtn() {
  const btn = document.getElementById('epubThemeBtn');
  if (btn) btn.innerHTML = epubThemeIcon(epubState.theme);
  const c = document.getElementById('reader');
  if (c) c.dataset.theme = epubState.theme;
}

function epubCycleTheme() {
  const idx = EPUB_THEMES.indexOf(epubState.theme);
  epubState.theme = EPUB_THEMES[(idx + 1) % EPUB_THEMES.length];
  localStorage.setItem('fn_epub_theme', epubState.theme);
  updateEpubThemeBtn();
  postEpubMsg({ type: 'theme', value: epubState.theme });
  epubSyncFrameStyles();
}

const EPUB_MARGINS = {
  compact: { h: 14, v: 10, label: '窄距' },
  normal:  { h: 24, v: 16, label: '标距' },
  wide:    { h: 56, v: 32, label: '宽距' },
};
const EPUB_MARGIN_ORDER = ['compact', 'normal', 'wide'];

function updateEpubMarginBtn() {
  const btn = document.getElementById('epubMarginBtn');
  if (btn) btn.textContent = (EPUB_MARGINS[epubState.margin] || EPUB_MARGINS.normal).label;
}

function epubCycleMargin() {
  if (!epubState) return;
  const idx = EPUB_MARGIN_ORDER.indexOf(epubState.margin);
  epubState.margin = EPUB_MARGIN_ORDER[(idx + 1) % EPUB_MARGIN_ORDER.length];
  localStorage.setItem('fn_epub_margin', epubState.margin);
  updateEpubMarginBtn();
  postEpubMsg({ type: 'margin', value: epubState.margin });
  epubSyncFrameStyles();
}

function updateEpubDirBtn() {
  const btn = document.getElementById('epubDirBtn');
  if (btn) btn.textContent = epubState.writingMode === 'vertical-rl' ? '竖排' : '横排';
}

function epubToggleWritingMode() {
  if (!epubState) return;
  epubState.writingMode = epubState.writingMode === 'vertical-rl' ? 'horizontal-tb' : 'vertical-rl';
  localStorage.setItem('fn_epub_writing_mode', epubState.writingMode);
  updateEpubDirBtn();
  postEpubMsg({ type: 'writingMode', value: epubState.writingMode });
  epubSyncFrameStyles();
}

// 把全部阅读偏好写进章节 iframe。iframe 是同源沙箱（sandbox="allow-same-origin"），
// 内嵌脚本可能不执行，所以这里既 postMessage 兼容原有监听，也直接注入 <style> 保证生效。
function epubSyncFrameStyles() {
  if (!epubState) return;
  const s = epubState;
  postEpubMsg({ type: 'fontSize', value: s.fontSize });
  postEpubMsg({ type: 'lineHeight', value: s.lineHeight });
  postEpubMsg({ type: 'fontFamily', value: EPUB_FONT_NAMES[EPUB_FONTS.indexOf(s.fontFamily)] || EPUB_FONT_NAMES[0] });
  postEpubMsg({ type: 'theme', value: s.theme });
  postEpubMsg({ type: 'writingMode', value: s.writingMode });
  postEpubMsg({ type: 'margin', value: s.margin });

  const p0 = EPUB_THEME_PALETTE[s.theme] || EPUB_THEME_PALETTE.dark;
  // 文库风下奶白 / 深墨档案主题的链接色跟随当前莫奈主色（html[data-wk-palette]）。
  let p = p0;
  if (wkReaderOn() && (s.theme === 'milk' || s.theme === 'archive-dark')) {
    let accent = '';
    try { accent = getComputedStyle(document.documentElement).getPropertyValue('--wk-accent').trim(); } catch (e) {}
    if (accent) p = Object.assign({}, p0, { link: accent });
  }
  ['epubReader', 'epubContentWrapper', 'epubFrame'].forEach(id => { const el = document.getElementById(id); if (el) el.style.background = p.bg; });
  const frame = document.getElementById('epubFrame');
  if (!frame) return;
  let doc = null;
  try { doc = frame.contentDocument; } catch (e) { doc = null; }
  if (!doc || !doc.head) return;
  const m = EPUB_MARGINS[s.margin] || EPUB_MARGINS.normal;
  const vertical = s.writingMode === 'vertical-rl';
  const font = EPUB_FONT_NAMES[EPUB_FONTS.indexOf(s.fontFamily)] || EPUB_FONT_NAMES[0];
  const css = `
    html { background: ${p.bg} !important; ${vertical ? 'overflow-x: auto; overflow-y: hidden;' : ''} }
    body {
      font-family: ${font} !important;
      font-size: ${s.fontSize}px !important;
      line-height: ${s.lineHeight} !important;
      background: ${p.bg} !important;
      color: ${p.fg} !important;
      writing-mode: ${s.writingMode} !important;
      padding: ${m.v}px ${m.h}px ${vertical ? m.v : m.v + 76}px !important;
      box-sizing: border-box;
      ${vertical
        ? 'max-width: none !important; min-width: 100% !important; width: auto !important; height: 100vh !important; max-height: 100vh !important; margin: 0 !important;'
        : 'max-width: 720px !important; width: auto !important; height: auto !important; margin: 0 auto !important;'}
    }
    h1, h2, h3, h4, h5, h6 { color: ${p.head} !important; }
    a { color: ${p.link} !important; }
    blockquote { color: ${p.quote} !important; border-left-color: ${p.link}55 !important; }
    hr { border-top-color: ${p.rule} !important; }
    img { max-width: 100%; max-height: ${vertical ? 'none' : '80vh'}; height: auto; }
  `;
  let style = doc.getElementById('reader-user-style');
  if (!style) {
    style = doc.createElement('style');
    style.id = 'reader-user-style';
    doc.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

function postEpubMsg(msg) {
  const frame = document.getElementById('epubFrame');
  if (frame && frame.contentWindow) {
    try { frame.contentWindow.postMessage(msg, '*'); } catch (e) {}
  }
}

function epubToggleBookmark() { epubState.comic.bookmarked = !epubState.comic.bookmarked; updateEpubBookmarkBtn(); ComicAPI.toggleBookmark(epubState.comic.id).catch(() => {}); }
function updateEpubBookmarkBtn() { const btn = document.getElementById('epubBtnBookmark'); if (btn) btn.innerHTML = epubState.comic.bookmarked ? ico('star', 'fill') : ico('star-o'); }

function annotColorHex(c) {
  return { yellow: '#ffe066', green: '#8ce99a', blue: '#74c0fc', pink: '#f783ac' }[c] || '#ffe066';
}

async function annotLoad() {
  try {
    const list = await ComicAPI.getAnnotations(epubState.comic.id);
    epubState.annotations = Array.isArray(list) ? list : [];
  } catch { epubState.annotations = []; }
  updateAnnotBadge();
  renderAnnotList();
  annotApplyHighlights();
}

function updateAnnotBadge() {
  const b = document.getElementById('epubAnnotBadge');
  if (!b) return;
  const n = (epubState.annotations || []).length;
  b.textContent = n ? String(n) : '';
  b.style.display = n ? 'inline-block' : 'none';
}

function annotApplyHighlights() {
  const frame = document.getElementById('epubFrame');
  if (!frame || !frame.contentDocument || !epubState) return;
  const doc = frame.contentDocument;
  const body = doc.body;
  if (!body) return;
  doc.querySelectorAll('mark[data-annot]').forEach(m => {
    const parent = m.parentNode;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
  });
  (epubState.annotations || []).filter(a => a.chapter === epubState.currentChapter)
    .forEach(a => annotWrapText(body, a.text, a.occur || 0, a.id, a.color, a.note));
}

// Locate the Nth occurrence in the flattened text flow so anchors survive markup changes.
function annotFindRange(root, text, occur) {
  if (!text) return null;
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const segs = [];
  let full = '', n = null;
  while ((n = walker.nextNode())) {
    if (n.parentNode && n.parentNode.nodeName === 'MARK') continue;
    segs.push([n, full.length]);
    full += n.nodeValue;
  }
  const chars = [], map = [];
  for (let i = 0; i < full.length; i++) {
    if (!/\s/.test(full[i])) { chars.push(full[i]); map.push(i); }
  }
  const hay = chars.join('');
  const needle = String(text).replace(/\s+/g, '');
  if (!needle) return null;
  let cnt = -1, at = -1, p = hay.indexOf(needle);
  while (p >= 0) {
    cnt++;
    if (cnt === occur) { at = p; break; }
    p = hay.indexOf(needle, p + 1);
  }
  if (at < 0) return null;
  const startOff = map[at], endOff = map[at + needle.length - 1] + 1;
  const posToNode = (off) => {
    for (let i = 0; i < segs.length; i++) {
      const node = segs[i][0], s = segs[i][1];
      if (off >= s && off <= s + node.nodeValue.length) return [node, off - s];
    }
    return null;
  };
  const a = posToNode(startOff), b = posToNode(endOff);
  if (!a || !b) return null;
  const r = doc.createRange();
  r.setStart(a[0], a[1]);
  r.setEnd(b[0], b[1]);
  return r;
}

function annotCountBefore(root, text, node, offset) {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  let before = '', n = null;
  while ((n = walker.nextNode())) {
    if (n === node) { before += n.nodeValue.slice(0, offset); break; }
    if (n.parentNode && n.parentNode.nodeName === 'MARK') continue;
    before += n.nodeValue;
  }
  const hay = before.replace(/\s+/g, '');
  const needle = String(text).replace(/\s+/g, '');
  if (!needle) return 0;
  let c = 0, q = hay.indexOf(needle);
  while (q >= 0) { c++; q = hay.indexOf(needle, q + 1); }
  return c;
}

function annotWrapText(root, text, occur, id, color, note) {
  const range = annotFindRange(root, text, occur);
  if (!range) return false;
  try {
    const mark = root.ownerDocument.createElement('mark');
    mark.setAttribute('data-annot', id);
    mark.style.background = annotColorHex(color);
    mark.style.color = 'inherit';
    mark.style.borderRadius = '2px';
    mark.style.cursor = 'pointer';
    if (note) mark.title = note;
    mark.appendChild(range.extractContents());
    range.insertNode(mark);
    mark.addEventListener('click', (e) => { e.stopPropagation(); annotShowEditorFor(id); });
    return true;
  } catch (e) { return false; }
}

function annotAttachFrame() {
  const frame = document.getElementById('epubFrame');
  if (!frame || !frame.contentDocument) return;
  const doc = frame.contentDocument;
  if (doc.__annotBound) return;
  doc.__annotBound = true;
  doc.addEventListener('mouseup', () => setTimeout(annotOnSelect, 10));
  doc.addEventListener('touchend', () => setTimeout(annotOnSelect, 250));
}

let annotPending = null;

function annotOnSelect() {
  const frame = document.getElementById('epubFrame');
  const tb = document.getElementById('annotToolbar');
  if (!frame || !tb || !frame.contentDocument || !epubState) return;
  const sel = frame.contentWindow.getSelection();
  const text = sel ? String(sel.toString()).trim() : '';
  if (!text || text.length > 500) { tb.style.display = 'none'; return; }

  const body = frame.contentDocument.body;
  let occur = 0;
  try {
    const r0 = sel.getRangeAt(0);
    occur = annotCountBefore(body, text, r0.startContainer, r0.startOffset);
  } catch (e) {}

  let rect = null;
  try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (e) {}
  const frect = frame.getBoundingClientRect();
  const x = frect.left + (rect ? rect.left + rect.width / 2 : frect.width / 2);
  const y = frect.top + (rect ? rect.top : 40);

  annotPending = { text, occur };
  window._annotEditingId = null;
  let insideId = null;
  try { insideId = annotFindAt(sel.getRangeAt(0).startContainer); } catch (e) {}
  tb.innerHTML = ['yellow', 'green', 'blue', 'pink'].map(c =>
    `<button class="annot-dot" style="background:${annotColorHex(c)}" onclick="annotQuick('${c}')" title="高亮"></button>`
  ).join('')
    + (insideId ? `<button class="annot-act ghost" onclick="annotUnhighlight('${insideId}')">取消高亮</button>` : '')
    + `<button class="annot-act" onclick="annotOpenEditor()">写批注</button>`;
  tb.style.display = 'flex';
  tb.style.left = Math.max(8, Math.min(x - 100, window.innerWidth - 230)) + 'px';
  tb.style.top = Math.max(8, y - 54) + 'px';
}

async function annotQuick(color) { if (annotPending) await annotCommit(color, ''); }

function annotOpenEditor() {
  if (!annotPending) return;
  const ed = document.getElementById('annotEditor');
  const q = document.getElementById('annotQuote');
  const inp = document.getElementById('annotInput');
  const btn = ed.querySelector('.annot-btn.primary');
  if (btn) { btn.textContent = '保存'; btn.onclick = annotSave; }
  const del = document.getElementById('annotDelBtn');
  if (del) del.style.display = 'none';
  q.textContent = annotPending.text.length > 80 ? annotPending.text.slice(0, 80) + '…' : annotPending.text;
  inp.value = '';
  ed.style.display = 'flex';
  inp.focus();
  document.getElementById('annotToolbar').style.display = 'none';
}

function annotCancel() {
  document.getElementById('annotEditor').style.display = 'none';
  annotPending = null;
}

async function annotSave() {
  const inp = document.getElementById('annotInput');
  await annotCommit('yellow', inp ? inp.value : '');
}

async function annotCommit(color, note) {
  const p = annotPending;
  if (!p) return;
  annotPending = null;
  document.getElementById('annotEditor').style.display = 'none';
  document.getElementById('annotToolbar').style.display = 'none';
  try {
    const r = await ComicAPI.addAnnotation(epubState.comic.id, {
      chapter: epubState.currentChapter, text: p.text, note, color, occur: p.occur
    });
    if (r && r.annotation) epubState.annotations.push(r.annotation);
    else await annotLoad();
  } catch (e) { alert('保存失败：' + e.message); }
  updateAnnotBadge(); renderAnnotList(); annotApplyHighlights();
  try { document.getElementById('epubFrame').contentWindow.getSelection().removeAllRanges(); } catch (e) {}
}

function epubSwitchTab(tab) {
  if (!epubState) return;
  epubState.annotTab = tab;
  const set = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
  const act = (id, on) => { const el = document.getElementById(id); if (el) el.classList.toggle('active', on); };
  set('epubToc', tab === 'toc');
  set('epubSummary', tab === 'sum');
  set('epubNotes', tab === 'note');
  act('epubTabToc', tab === 'toc');
  act('epubTabSum', tab === 'sum');
  act('epubTabNote', tab === 'note');
  if (tab === 'note') renderAnnotList();
  if (tab === 'sum') loadChapterSummary();
}

let sumCache = {};

async function loadChapterSummary() {
  const el = document.getElementById('epubSummary');
  if (!el || !epubState) return;
  const ch = epubState.currentChapter;
  if (!(ch in sumCache)) {
    el.innerHTML = '<div class="sum-loading">正在加载本章总结…</div>';
    let s = null;
    try { s = await ComicAPI.getSummary(epubState.comic.id, ch); } catch (e) { s = null; }
    sumCache[ch] = s;
  }
  renderChapterSummary(sumCache[ch]);
}

function epubShowSummary() {
  epubState.sidebarOpen = true;
  const sb = document.getElementById('epubSidebar'); if (sb) sb.classList.add('open');
  epubSwitchTab('sum');
}

function renderChapterSummary(s) {
  const el = document.getElementById('epubSummary');
  if (!el || !epubState) return;
  const chTitle = (epubState.toc[epubState.currentChapter] || {}).title || ('第 ' + (epubState.currentChapter + 1) + ' 章');
  if (!s) {
    el.innerHTML = `<div class="sum-head">${escHtml(String(chTitle))}</div>
      <div class="epub-note-empty">本章暂无 AI 总结。<br>（总结按章生成，已完成的章会出现在这里）</div>`;
    return;
  }
  const H = [];
  H.push(`<div class="sum-head">${escHtml(s.title || String(chTitle))}</div>`);
  if (s.framework && s.framework.length) {
    H.push('<div class="sum-sec"><div class="sum-sec-t">' + ico('layout') + ' 知识框架</div>');
    s.framework.forEach(f => {
      H.push(`<div class="sum-fw"><div class="sum-fw-t">${escHtml(f.t || '')}</div>`);
      if (f.items && f.items.length) H.push('<ul>' + f.items.map(i => `<li>${escHtml(i)}</li>`).join('') + '</ul>');
      H.push('</div>');
    });
    H.push('</div>');
  }
  if (s.concepts && s.concepts.length) {
    H.push('<div class="sum-sec"><div class="sum-sec-t">' + ico('key') + ' 核心概念</div>');
    s.concepts.forEach(c => H.push(`<div class="sum-cpt"><b>${escHtml(c.term || '')}</b>${escHtml(c.desc || '')}</div>`));
    H.push('</div>');
  }
  if (s.statutes && s.statutes.length) {
    H.push('<div class="sum-sec"><div class="sum-sec-t">' + ico('scale') + ' 重点法条</div>');
    s.statutes.forEach(c => H.push(`<div class="sum-law"><span class="sum-law-n">${escHtml(c.law || '')}</span>${c.article ? `<span class="sum-law-a">${escHtml(c.article)}</span>` : ''}<div class="sum-law-d">${escHtml(c.note || '')}</div></div>`));
    H.push('</div>');
  }
  if (s.qa && s.qa.length) {
    H.push('<div class="sum-sec"><div class="sum-sec-t">' + ico('bulb') + ' 思考题思路</div>');
    s.qa.forEach(q => H.push(`<div class="sum-qa"><div class="sum-q">Q：${escHtml(q.q || '')}</div><div class="sum-a">${escHtml(q.a || '')}</div></div>`));
    H.push('</div>');
  }
  if (s.tips && s.tips.length) {
    H.push('<div class="sum-sec"><div class="sum-sec-t">' + ico('alert') + ' 易错提醒</div><ul class="sum-tips">' + s.tips.map(t => `<li>${escHtml(t)}</li>`).join('') + '</ul></div>');
  }
  H.push('<div class="sum-foot">内容由 AI 依据教材整理，仅供复习参考，一切以教材原文为准</div>');
  el.innerHTML = H.join('');
}

function epubShowAnnotations() {
  epubState.sidebarOpen = true;
  document.getElementById('epubSidebar').classList.add('open');
  epubSwitchTab('note');
}

function renderAnnotList() {
  const el = document.getElementById('epubNotes');
  if (!el || !epubState) return;
  const list = (epubState.annotations || []).slice()
    .sort((a, b) => (a.chapter - b.chapter) || String(a.ts).localeCompare(String(b.ts)));
  if (!list.length) { el.innerHTML = '<div class="epub-note-empty">还没有批注。选中正文里的文字即可高亮 / 写批注。</div>'; return; }
  el.innerHTML = list.map(a => {
    const chTitle = (epubState.toc[a.chapter] && epubState.toc[a.chapter].title) || ('第 ' + (a.chapter + 1) + ' 章');
    return `<div class="epub-note-item" data-id="${a.id}">
      <div class="epub-note-head">
        <span class="epub-note-dot" style="background:${annotColorHex(a.color)}"></span>
        <span class="epub-note-ch">${escHtml(String(chTitle).slice(0, 20))}</span>
        <button class="epub-note-del" onclick="annotDelete('${a.id}')" title="删除">${ico('x')}</button>
      </div>
      <div class="epub-note-quote" onclick="annotGoto('${a.id}')">${escHtml(a.text.slice(0, 120))}</div>
      ${a.note ? `<div class="epub-note-text">${escHtml(a.note)}</div>` : ''}
    </div>`;
  }).join('');
}

function annotGoto(id) {
  const a = (epubState.annotations || []).find(x => x.id === id);
  if (!a) return;
  if (a.chapter !== epubState.currentChapter) {
    epubState.currentChapter = a.chapter;
    loadEpubChapter();
  } else {
    annotApplyHighlights();
    const frame = document.getElementById('epubFrame');
    const mk = frame && frame.contentDocument && frame.contentDocument.querySelector('mark[data-annot="' + id + '"]');
    if (mk && mk.scrollIntoView) mk.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  epubState.sidebarOpen = false;
  const sb = document.getElementById('epubSidebar'); if (sb) sb.classList.remove('open');
}

function annotShowEditorFor(id) {
  const a = (epubState.annotations || []).find(x => x.id === id);
  if (!a) return;
  const ed = document.getElementById('annotEditor');
  if (!ed) return;
  window._annotEditingId = id;
  const q = document.getElementById('annotQuote'), inp = document.getElementById('annotInput');
  q.textContent = a.text.length > 80 ? a.text.slice(0, 80) + '…' : a.text;
  inp.value = a.note || '';
  const btn = ed.querySelector('.annot-btn.primary');
  if (btn) { btn.textContent = '更新'; btn.onclick = annotUpdateExisting; }
  const del = document.getElementById('annotDelBtn');
  if (del) del.style.display = '';
  ed.style.display = 'flex';
}

async function annotDeleteCurrent() {
  const id = window._annotEditingId;
  document.getElementById('annotEditor').style.display = 'none';
  annotPending = null;
  if (id) await annotDelete(id);
  window._annotEditingId = null;
}

function annotFindAt(node) {
  let el = node && node.nodeType === 1 ? node : (node ? node.parentNode : null);
  while (el) {
    if (el.getAttribute && el.getAttribute('data-annot')) return el.getAttribute('data-annot');
    el = el.parentNode;
  }
  return null;
}

async function annotUpdateExisting() {
  const id = window._annotEditingId;
  if (!id) return;
  const inp = document.getElementById('annotInput');
  await ComicAPI.updateAnnotation(epubState.comic.id, id, { note: inp ? inp.value : '' }).catch(() => {});
  document.getElementById('annotEditor').style.display = 'none';
  const btn = document.querySelector('#annotEditor .annot-btn.primary');
  if (btn) { btn.textContent = '保存'; btn.onclick = annotSave; }
  window._annotEditingId = null;
  await annotLoad();
}

async function annotDelete(id) {
  const a = (epubState.annotations || []).find(x => x.id === id);
  const msg = (a && a.note) ? '该高亮带有批注，确认删除？' : '确认取消这处高亮？';
  if (!confirm(msg)) return;
  await ComicAPI.deleteAnnotation(epubState.comic.id, id).catch(() => {});
  epubState.annotations = (epubState.annotations || []).filter(x => x.id !== id);
  updateAnnotBadge(); renderAnnotList(); annotApplyHighlights();
}

async function annotUnhighlight(id) {
  const tb = document.getElementById('annotToolbar');
  if (tb) tb.style.display = 'none';
  annotPending = null;
  await annotDelete(id);
  try { document.getElementById('epubFrame').contentWindow.getSelection().removeAllRanges(); } catch (e) {}
}

function closeEpubReader() {
  const closingId = epubState ? epubState.comic.id : null;
  cancelTurnAnimation();
  clearTimeout(_stageResizeTimer);
  epubState = null;
  const el = document.getElementById('reader');
  const token = (window._epubCloseToken = (window._epubCloseToken || 0) + 1);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.body.classList.remove('reader-mode');
  window._libraryNeedsRefresh = true;
  try {
    const backHash = closingId && typeof showDetailForComic === 'function'
      ? '#detail/' + encodeURIComponent(closingId)
      : '#comic';
    history.replaceState(null, '', backHash);
  } catch (e) {}
  if (closingId && typeof showDetailForComic === 'function') {
    window._replaceNextDetailHistory = true;
    showDetailForComic(closingId);
  } else {
    loadLibraryData();
  }

  if (el) {
    el.classList.remove('entering');
    if (reduced || el.style.display === 'none') {
      el.classList.remove('exiting');
      el.style.transform = '';
      el.style.display = 'none';
      el.innerHTML = '';
      delete el.dataset.theme;
    } else {
      el.classList.add('exiting');
      setTimeout(() => {
        if (window._epubCloseToken !== token) return;
        el.classList.remove('exiting');
        el.style.transform = '';
        el.style.display = 'none';
        el.innerHTML = '';
        delete el.dataset.theme;
      }, 210);
    }
  }
}

document.addEventListener('keydown', (e) => {
  if (!epubState) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) {
    if (e.key !== 'Escape') return;
  }
  switch (e.key) {
    case 'ArrowRight': case 'ArrowDown': case ' ': e.preventDefault(); epubNextChapter(); break;
    case 'ArrowLeft': case 'ArrowUp': e.preventDefault(); epubPrevChapter(); break;
    case 'Escape': {
      const ed = document.getElementById('annotEditor');
      if (ed && ed.style.display !== 'none' && ed.getClientRects().length > 0) {
        if (typeof annotCancel === 'function') annotCancel();
        break;
      }
      // wenku：先收起浮动设置卡 / 章节拖条，再退出阅读器（apple 模式下无此 DOM，行为不变）。
      if (wkSheetOpen() || wkScrubOpen()) { wkSheetToggle(false); wkScrubToggle(false); break; }
      closeEpubReader();
      break;
    }
  }
});

async function loadPdfOutline() {
  if (!pdfDoc || !pdfState || pdfState.tocLoaded) return;
  pdfState.tocLoaded = true;
  try {
    const outline = await pdfDoc.getOutline();
    if (!outline || outline.length === 0) return;
    const toc = [];
    await flattenPdfOutline(outline, 1, toc);
    pdfState.toc = toc;
    pdfState.hasToc = toc.length > 0;
    if (pdfState.hasToc) {
      const btn = document.getElementById('pdfBtnToc');
      if (btn) { btn.style.display = ''; wkSyncSheetRow(btn); }
      renderPdfToc();
    }
  } catch (e) {  }
}

async function flattenPdfOutline(items, level, acc) {
  for (const it of items) {
    const page = await resolvePdfDest(it.dest);
    acc.push({ level, title: it.title || '', page });
    if (it.items && it.items.length) await flattenPdfOutline(it.items, level + 1, acc);
  }
}

async function resolvePdfDest(dest) {
  if (!dest) return 0;
  try {
    let resolved = dest;
    if (typeof dest === 'string') resolved = await pdfDoc.getDestination(dest);
    if (Array.isArray(resolved) && resolved[0]) {
      return (await pdfDoc.getPageIndex(resolved[0])) + 1;
    }
    return 0;
  } catch { return 0; }
}

function renderPdfToc() {
  const tocEl = document.getElementById('pdfToc');
  if (!tocEl || !pdfState) return;
  const cur = readerState ? readerState.currentPage : 0;
  let activeIdx = -1;
  pdfState.toc.forEach((ch, i) => { if (ch.page && ch.page <= cur) activeIdx = i; });
  let html = '';
  pdfState.toc.forEach((ch, i) => {
    const indent = ' style="padding-left:' + (16 + (ch.level - 1) * 14) + 'px"';
    html += `<div class="pdf-toc-item${i === activeIdx ? ' active' : ''}"${indent} onclick="pdfJumpToChapter(${i})">
      <span class="pdf-toc-index">${ch.page || ''}</span>
      <span class="pdf-toc-title">${escHtml(ch.title)}</span>
    </div>`;
  });
  tocEl.innerHTML = html;
}

function pdfJumpToChapter(index) {
  const ch = pdfState && pdfState.toc[index];
  if (!ch || !ch.page || !readerState) return;
  const page = Math.max(1, Math.min(ch.page, readerState.totalPages || 99999));
  if (readerState.mode === 'scroll') {
    readerState.currentPage = page;
    if (pdfDoc) readerState.lastGoodPage = page;
    updateUI();
    saveProgress();
    const t = document.getElementById('scroll-page-' + page);
    if (t) t.scrollIntoView({ behavior: 'auto' });
    else loadScrollMode();
  } else {
    jumpToPage(page);
  }
  pdfToggleSidebar(false);
}

function pdfToggleSidebar(force) {
  if (!pdfState) return;
  pdfState.sidebarOpen = typeof force === 'boolean' ? force : !pdfState.sidebarOpen;
  const sb = document.getElementById('pdfSidebar');
  if (sb) sb.classList.toggle('open', pdfState.sidebarOpen);
}

let likeState = { likes: 0, liked: false };

function toggleLikeComic() {
  if (!readerState && !epubState) return;
  const comic = readerState ? readerState.comic : epubState.comic;
  const btn = document.getElementById('btnLike');
  fetch(`/api/comic/${comic.id}/like`, { method: 'POST', headers: { 'X-Requested-With': 'comic-reader' } })
    .then(r => r.json()).then(d => {
      likeState = d;
      btn.innerHTML = d.liked ? ico('heart', 'fill') : ico('heart-o');
      if (d.totalLikes > 0) btn.title = `${d.totalLikes}人喜欢`;
    }).catch(() => {});
}
