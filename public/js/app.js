// Shelf front end: tabs, grids, detail view, comments, online sources and downloads.

let allSeries = { comic: [], novel: [], all: [] };
// allSeries' contract is "tab name -> array"; keep anything else out or flatMap throws.
let recentData = null;
// Server-side library fingerprint. Downloads finish in another process (AstrBot) or
// another request, so the only way to notice new books is to ask the cheap version probe.
let lastLibVersion = '';
// Author whose works the 作者作品 page is showing; also carried in the URL hash.
let currentAuthorName = '';
// Bump together with the ?v= values in index.html; shown on 我的 so a stale bundle is visible.
const APP_BUILD = 'v7.6.2-20261220';
const _PEER_TAB_ORDER = ['comic', 'novel', 'all', 'online', 'ranking', 'profile'];
const _presentedCovers = new Set();
// Visual language: 'wenku' (Wenku8 archive paper + cream glass) or 'apple' (fluid glass).
let currentDesign = localStorage.getItem('fn_comic_design') || 'wenku';
const DESIGNS = ['wenku', 'apple'];
if (!DESIGNS.includes(currentDesign)) currentDesign = 'wenku';
// 莫奈 6 色主题（对齐 Wenku8_Flutter ArchiveDesign 的 tonal palette）
const WK_PALETTES = ['pine', 'sea', 'iris', 'carmine', 'wheat', 'graphite'];
let currentWkPalette = localStorage.getItem('fn_wk_palette') || 'sea';
// 立体书架材质：book（精装布面书柜，默认）或 archive（经典档案盒）
let currentWkShelfMat = localStorage.getItem('fn_wk_shelf_mat') === 'archive' ? 'archive' : 'book';
// True while init() resolves the URL the page was opened with.
let _initialRoute = false;
let _libVersionBusy = false;
let _libWatchTimer = null;

let comicsByIdSnapshot = 0;
const comicsById = new Map();
const comicsBySourceId = new Map();
function resolveComic(id) {
  return comicsById.get(String(id)) || comicsBySourceId.get(String(id));
}
let currentDetailComic = null;
let currentTab = 'comic';
let detailBackPage = 'comic';
let detailBackTag = null;
let detailBackScroll = 0;
let selectedTag = null;
const LIB_PAGE_SIZE = 60;
const libPage = { comic: 1, all: 1 };
const libTotalPages = { comic: 1, all: 1 };
let comicSortMode = localStorage.getItem('comic_sort') || 'series';
let novelSortMode = localStorage.getItem('novel_sort') || 'series';
let allSortMode = localStorage.getItem('all_sort') || 'series';
const collapsedSeries = new Set();
let selectedNovelTag = null;
let jmMode = 'id';
let astrbotAddress = '';
let activeFilters = new Set();
let allTags = [];
let userShelves = [];
let canDeleteComic = false;

function $(id) { return document.getElementById(id); }

const THEMES = ['dark', 'light'];
let themeIdx = 0;

function initTheme() {
  const saved = localStorage.getItem('fn_comic_theme');
  if (saved && THEMES.includes(saved)) themeIdx = THEMES.indexOf(saved);
// First visit on the Wenku8 design opens on the cream paper look; the header button still flips to dark.
  else if (currentDesign === 'wenku') themeIdx = THEMES.indexOf('light');
  applyTheme();
}

// ── 双风格状态机 ──────────────────────────────────────────────
function initDesignStyle() {
  currentDesign = DESIGNS.includes(currentDesign) ? currentDesign : 'wenku';
  applyDesignStyle();
}

function applyDesignStyle() {
  if (document.body) document.body.classList.remove('dock-hidden');
  document.documentElement.dataset.design = currentDesign;
  if (typeof _syncNavGlider === 'function') requestAnimationFrame(_syncNavGlider);
  document.documentElement.dataset.wkShelfMat = currentWkShelfMat;
  document.body.dataset.design = currentDesign;
  const isWenku = (currentDesign === 'wenku');
  const wkLink = $('cssWenku');
  if (wkLink) wkLink.disabled = !isWenku;
  const wkWaveStyle = $('wkWaveStyle');
  if (wkWaveStyle) wkWaveStyle.disabled = !isWenku;
  const aura = $('ambientAura');
  if (aura && isWenku) aura.style.backgroundImage = 'none';
  const useEl = $('designToggleUse');
  if (useEl) useEl.setAttribute('href', isWenku ? '#i-style-wenku' : '#i-style-apple');
  const btn = $('designToggleBtn');
  if (btn) {
    const tip = isWenku ? '当前：Wenku8 档案风，点击切换为 Apple 玻璃风' : '当前：Apple 玻璃风，点击切换为 Wenku8 档案风';
    btn.title = tip;
    btn.setAttribute('aria-label', tip);
  }
  document.querySelectorAll('.wk-seg-btn[data-design-opt], .wk-appearance-chip[data-design-opt]').forEach(b => {
    b.classList.toggle('active', b.dataset.designOpt === currentDesign);
  });
  document.querySelectorAll('.wk-seg-btn[data-shelf-mat]').forEach(b => {
    b.classList.toggle('active', b.dataset.shelfMat === currentWkShelfMat);
  });
  if (typeof syncMetaThemeColor === 'function') syncMetaThemeColor();
}

function syncMetaThemeColor() {
  const mc = document.getElementById('metaThemeColor');
  if (!mc) return;
  const isW = currentDesign === 'wenku';
  const isD = (THEMES[themeIdx] === 'dark');
  mc.setAttribute('content', isW ? (isD ? '#121211' : '#F6F4EE') : (isD ? '#08090F' : '#EDF2FB'));
}

function setWkShelfMat(mat) {
  if (mat !== 'book' && mat !== 'archive') return;
  const changed = mat !== currentWkShelfMat;
  currentWkShelfMat = mat;
  try { localStorage.setItem('fn_wk_shelf_mat', mat); } catch (e) {}
  document.documentElement.dataset.wkShelfMat = mat;
  document.querySelectorAll('.wk-seg-btn[data-shelf-mat]').forEach(b => {
    b.classList.toggle('active', b.dataset.shelfMat === mat);
  });
  if (currentDesign === 'wenku' && _HEAVY_TABS.has(currentTab)) renderArchiveShelf(currentTab);
  if (changed) toast(mat === 'book' ? '书架材质：精装书柜' : '书架材质：原味纸盒');
}

function toggleDesignStyle() {
  setDesignStyle(currentDesign === 'wenku' ? 'apple' : 'wenku');
}

function setDesignStyle(design) {
  if (!DESIGNS.includes(design)) return;
  const changed = design !== currentDesign;
  currentDesign = design;
  try { localStorage.setItem('fn_comic_design', design); } catch (e) {}
  applyDesignStyle();
  requestAnimationFrame(_syncNavGlider);
// Archive design opens with the tag drawer folded away; Apple keeps the legacy expanded bar.
  _applyTagDrawerDefault();
  if (changed && !_HEAVY_TABS.has(currentTab)) {
    _hydratedHeavyTab = null;
    _lastRenderedHeavy = null;
    window._libraryNeedsRefresh = true;
  }
  if (_HEAVY_TABS.has(currentTab)) {
    renderArchiveShelf(currentTab);
    renderPage(currentTab);
  } else if (currentTab === 'detail' && currentDetailComic) {
    renderDetail(currentDetailComic);
  } else if (currentTab === 'ranking' || currentTab === 'profile') {
    renderPage(currentTab);
  }
  if (changed) toast(currentDesign === 'wenku' ? '已切换：Wenku8 档案风' : '已切换：Apple 流体玻璃风');
}

// ── 莫奈 6 色主题调度 ────────────────────────────────────────────
// 每套色：浅色 / 深色下的 --wk-accent，以及色卡上的 3 色条（主色 / 浅调 / 纸色）。
const WK_PALETTE_DEF = {
  pine:     { name: '雾松', light: '#1F6F54', dark: '#5CB896', onDark: '#12201A', bars: ['#1F6F54', '#A2E8C8', '#C6EBFA'] },
  sea:      { name: '浅海', light: '#2B6CB0', dark: '#63B3ED', onDark: '#111C28', bars: ['#2B6CB0', '#BCE4FA', '#DDD6F7'] },
  iris:     { name: '鸢尾', light: '#67588C', dark: '#9F90C9', onDark: '#1A1626', bars: ['#67588C', '#E2D8FA', '#FAD7DF'] },
  carmine:  { name: '胭脂', light: '#944A54', dark: '#D17D88', onDark: '#261417', bars: ['#944A54', '#FAD8DE', '#FDE0C6'] },
  wheat:    { name: '麦穗', light: '#85621E', dark: '#C7A352', onDark: '#241B0B', bars: ['#85621E', '#F8DF8E', '#CBEBC4'] },
  graphite: { name: '石墨', light: '#3B5978', dark: '#7DA3C7', onDark: '#141C24', bars: ['#3B5978', '#CBE2FA', '#EBD5FA'] },
};
let _wkChromeStyleEl = null;

// 文库风主体样式全部由 wenku-theme.css 负责；这里仅保留双风格显隐护栏、
// 筛选开关激活态，以及 Apple 模式下也能正常使用「外观与主色」色卡的兜底规则。
function _wkChromeCss() {
  return `
html:not([data-design="wenku"]) .wk-sec-head,
html:not([data-design="wenku"]) .wk-masthead-brand,
html:not([data-design="wenku"]) .wk-masthead-code,
html:not([data-design="wenku"]) .desktop-nav .wk-nav-ico,
html:not([data-design="wenku"]) .wk-nav-bar { display: none !important; }
html[data-design="wenku"] .wk-dyn-title { display: none; }
html[data-design="wenku"] .rec-head .wk-sec-head { flex: 1 1 auto; min-width: 0; margin: 16px 0 0; }
html[data-design="wenku"] #filterToggleBtn[aria-expanded="true"] { background: var(--wk-ink); color: var(--wk-bg); }

/* Apple 模式下的外观色卡兜底样式（文库风由 wenku-theme.css 精确接管） */
html:not([data-design="wenku"]) .wk-palette-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 8px 0 14px; }
html:not([data-design="wenku"]) .wk-palette-tile { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; font-family: inherit; }
html:not([data-design="wenku"]) .wk-palette-swatch-box { width: 100%; padding: 3px; border-radius: 7px; border: 1.5px solid var(--border, rgba(128,128,128,.28)); background: var(--bg-card, transparent); }
html:not([data-design="wenku"]) .wk-palette-tile.active .wk-palette-swatch-box { border-color: var(--accent); }
html:not([data-design="wenku"]) .wk-palette-bars { display: flex; height: 38px; border-radius: 4px; overflow: hidden; }
html:not([data-design="wenku"]) .wk-palette-bars i { flex: 1 1 0; display: block; height: 100%; }
html:not([data-design="wenku"]) .wk-palette-name { font-size: 12px; font-weight: 600; }
html:not([data-design="wenku"]) .wk-appearance-group { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; }
html:not([data-design="wenku"]) .wk-appearance-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
html:not([data-design="wenku"]) .wk-appearance-label { font-size: 13px; color: var(--text-sub); font-weight: 500; }
html:not([data-design="wenku"]) .wk-seg { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border-radius: 999px; background: var(--bg-input, rgba(128,128,128,.12)); border: 0.5px solid var(--border, rgba(128,128,128,.2)); }
html:not([data-design="wenku"]) .wk-seg-btn { height: 30px; padding: 0 13px; border-radius: 999px; border: 0; background: transparent; color: var(--text-sub); font-family: inherit; font-size: 13px; font-weight: 500; cursor: pointer; transition: background-color 0.16s ease, color 0.16s ease; }
html:not([data-design="wenku"]) .wk-seg-btn.active { background: var(--accent); color: #fff; font-weight: 600; }
`;
}

function _ensureWkChromeStyle() {
  const css = _wkChromeCss();
  if (_wkChromeStyleEl && _wkChromeStyleEl.textContent === css) return;
  if (!_wkChromeStyleEl) {
    _wkChromeStyleEl = document.createElement('style');
    _wkChromeStyleEl.id = 'wkChromeStyle';
    document.head.appendChild(_wkChromeStyleEl);
  }
  _wkChromeStyleEl.textContent = css;
}

function initWkPalette() {
  _ensureWkChromeStyle();
  setWkPalette(WK_PALETTES.includes(currentWkPalette) ? currentWkPalette : 'sea', true);
}

function setWkPalette(name, silent) {
  if (!WK_PALETTES.includes(name)) return;
  const changed = name !== currentWkPalette;
  currentWkPalette = name;
  try { localStorage.setItem('fn_wk_palette', name); } catch (e) {}
  document.documentElement.dataset.wkPalette = name;
  if (document.body) document.body.dataset.wkPalette = name;
  document.querySelectorAll('.wk-palette-tile[data-wk-palette]').forEach(b => {
    b.classList.toggle('active', b.dataset.wkPalette === name);
    b.setAttribute('aria-checked', b.dataset.wkPalette === name ? 'true' : 'false');
  });
  if (!silent && changed) toast(`主色：${WK_PALETTE_DEF[name].name}`);
}

function setThemeMode(mode) {
  if (!THEMES.includes(mode)) return;
  themeIdx = THEMES.indexOf(mode);
  try { localStorage.setItem('fn_comic_theme', mode); } catch (e) {}
  applyTheme();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', THEMES[themeIdx]);
  if (document.body) document.body.setAttribute('data-theme', THEMES[themeIdx]);
  const ICON_MOON = '<svg class="ico ico-hd" aria-hidden="true"><use href="#i-moon"></use></svg>';
  const ICON_SUN = '<svg class="ico ico-hd" aria-hidden="true"><use href="#i-sun"></use></svg>';
  const icons = { dark: ICON_MOON, light: ICON_SUN };
  document.querySelectorAll('[onclick*="cycleTheme"]').forEach(b => b.innerHTML = icons[THEMES[themeIdx]]);
  document.querySelectorAll('.wk-seg-btn[data-theme-mode], .wk-appearance-chip[data-theme-mode]').forEach(b => b.classList.toggle('active', b.dataset.themeMode === THEMES[themeIdx]));
  syncMetaThemeColor();
}

function cycleTheme() {
  themeIdx = (themeIdx + 1) % THEMES.length;
  localStorage.setItem('fn_comic_theme', THEMES[themeIdx]);
  applyTheme();
}

async function initApp() {
  // The session is an HttpOnly cookie, so the client cannot inspect it. Ask the
  // server once; trusting a local flag here caused a redirect loop.
  let signedIn = false;
  const probeMe = () => fetch('/api/me', { credentials: 'same-origin', headers: { 'X-Requested-With': 'comic-reader' }, cache: 'no-store' });
  try {
    let r = await probeMe();
    if (!r.ok) r = await probeMe();          // one retry: a blip must not look like a logout
    signedIn = r.ok;
  } catch (e) {
// Network failure is not a verdict on the session; showing the app beats kicking the user out.
    signedIn = true;
  }
  if (!signedIn) { window.location.href = '/'; return; }
  initDesignStyle();
  initWkPalette();
  initTheme();
// 文库风首页默认收起标签条（官方 discovery.png 的干净留白）；顶栏 #filterToggleBtn 再展开。
  _applyTagDrawerDefault();
  if (typeof currentLayout !== 'undefined') {
    document.body.setAttribute('data-layout', currentLayout);
    const layoutBtn = $('layoutToggleBtn');
    if (layoutBtn && typeof iconList !== 'undefined' && typeof iconGrid !== 'undefined') {
      layoutBtn.innerHTML = (currentLayout === 'spatial') ? iconList : iconGrid;
      layoutBtn.title = (currentLayout === 'spatial') ? '切换为目录平铺' : '切换为封面画廊';
    }
  }
  let user = {};
  try {
    user = JSON.parse(localStorage.getItem('fn_comic_user') || '{}');
    if (user.username) {
      document.querySelectorAll('.user-avatar').forEach(av => {
        av.textContent = user.username.charAt(0).toUpperCase();
        if (user.role !== 'admin') av.style.display = 'none';
      });
    }
  } catch {}
  const adminSettingsTask = (user && user.role === 'admin')
    ? api('/api/admin/settings')
        .then(r => (r.ok ? r.json() : null))
        .then(s => { if (s) canDeleteComic = !!s.allowDeleteComic; })
        .catch(() => {})
    : Promise.resolve();
  const [loaded] = await Promise.all([
    loadAllData(false, routeTab(location.hash)),
    adminSettingsTask
  ]);
  startLibWatch();
  if (!loaded) return;
// Resolve #detail/... , #reader/... and #author/... only now: rendering the library above
// used to run after this and overwrite the page with 漫画 no matter what the URL said.
  if (typeof _initSwipeBackGesture === 'function') _initSwipeBackGesture();
  if (typeof _initGlassDockPhysics === 'function') _initGlassDockPhysics();
  _initialRoute = true;
  try { applyRoute(location.hash); } finally { _initialRoute = false; }
}

async function loadAllData(force = false, targetTab, silent = false) {
// A silent reload is a background resync: flashing skeletons over a grid the user is
// already reading looks like a glitch, so only paint placeholders on a visible load.
  const seq = nextSeq('library');
  const startedOn = currentTab;
  if (!silent) {
    showSkeleton('comicGrid', 6);
    showSkeleton('novelGrid', 6);
    showSkeleton('allGrid', 8);
  }

  try {
// Two small requests in parallel beat one fat one: the library skeleton (slim = no per-user
// fields) and the user's progress/bookmark map are fetched together and stitched locally.
    const [resAll, progressRes] = await Promise.all([
      ComicAPI.getLibrary(null, force, { slim: true }),
      _fetchProgressSummary().catch(() => ({}))
    ]);
    if (isStale('library', seq)) return false;
    const seriesAll = resAll.series;
    if (!Array.isArray(seriesAll)) throw new Error('书库数据加载失败');
    const progressMap = _normalizeProgressMap(progressRes);
    comicsByIdSnapshot++;
    comicsById.clear();
    comicsBySourceId.clear();
    for (const series of seriesAll) {
      for (const book of series.items) {
        _mergeProgressInto(book, progressMap);
        comicsById.set(book.id, book);
        if (book.sourceId && !comicsBySourceId.has(String(book.sourceId))) {
          comicsBySourceId.set(String(book.sourceId), book);
        }
      }
    }
    allSeries.all = seriesAll;
    allSeries.comic = splitSeriesByType(seriesAll, 'comic');
    allSeries.novel = splitSeriesByType(seriesAll, 'novel');
    recentData = { items: resAll.recent || [], label: resAll.recentLabel || '' };
    for (const item of recentData.items) _mergeProgressInto(item, progressMap);
    if (resAll.version) lastLibVersion = resAll.version;
    _hydratedHeavyTab = null;
    const tab = currentTab === startedOn ? (targetTab || currentTab) : currentTab;
    await renderPage(tab);
    return true;
  } catch (err) {
    if (isStale('library', seq) || err.message === '登录已过期') return false;
    if (silent) {
      toast('书库更新失败，请稍后重试');
    } else {
      for (const grid of ['comicGrid', 'novelGrid', 'allGrid']) {
        $(grid).innerHTML = '<div class="empty-state"><p>书库加载失败</p><button class="action-btn" onclick="loadAllData(false, currentTab)">重试</button></div>';
      }
    }
    return false;
  }
}

// The summary endpoint is a cheap per-user map { id: { page, totalPages, bookmarked, updatedAt } }.
// Works with ComicAPI.getProgressSummary() when api.js ships it, else hits the route directly.
function _fetchProgressSummary() {
  if (typeof ComicAPI.getProgressSummary === 'function') return ComicAPI.getProgressSummary();
  return api('/api/progress-summary').then(r => (r.ok ? r.json() : {}));
}

// Accepts { progress: {...} }, a bare map, or a list of entries carrying their own id.
function _normalizeProgressMap(res) {
  if (!res || typeof res !== 'object') return {};
  let src = res;
  if (res.progress && typeof res.progress === 'object' && !Array.isArray(res.progress)) src = res.progress;
  else if (Array.isArray(res)) {
    src = {};
    for (const p of res) if (p && (p.id || p.comicId)) src[p.id || p.comicId] = p;
  }
  return src;
}

// Stitch one progress entry onto a book. A slim library carries no user fields at all, and an
// older server that still inlines them is left untouched when the map has nothing for the book.
function _mergeProgressInto(book, progressMap) {
  if (!book) return book;
  const p = progressMap[book.id];
  if (!p || typeof p !== 'object') return book;
  book.progress = { ...(book.progress || {}), ...p };
  book.bookmarked = !!p.bookmarked;
  return book;
}

// Background-only resync after a bookmark tap: fold the fresh map into memory, never re-render.
function _resyncProgressIntoMemory() {
  return _fetchProgressSummary().then(res => {
    const progressMap = _normalizeProgressMap(res);
    for (const book of comicsById.values()) {
      const was = !!book.bookmarked;
      _mergeProgressInto(book, progressMap);
      if (was !== !!book.bookmarked) _refreshBookmarkBadge(book.id, !!book.bookmarked);
    }
    return progressMap;
  }).catch(() => ({}));
}

// Returns true when the library changed since the last full load.
async function libraryChanged() {
  if (_libVersionBusy) return false;
  _libVersionBusy = true;
  try {
    const v = await ComicAPI.getLibraryVersion();
    if (!v || !v.version) return false;
    if (v.version === lastLibVersion) return false;
    return true;
  } catch (e) {
    return false;
  } finally {
    _libVersionBusy = false;
  }
}

let _pendingRestoreScroll = 0;

async function syncLibraryIfChanged(reason, opts = {}) {
  if (!(await libraryChanged())) return false;
  // 后台定时巡检时若用户正深翻列表，不强行重绘打断位置；标记后在切回页签时同步。
  if (opts.deferRender && _HEAVY_TABS.has(currentTab) && (window.scrollY || 0) > 200) {
    window._libraryNeedsRefresh = true;
    return false;
  }
  if (!await loadAllData(false, currentTab, true)) return false;
  toast(ico('check-circle') + ' 库已更新' + (reason ? '：' + reason : ''));
  return true;
}

// Watches for content that lands while the user is browsing (AstrBot download, rsync).
function startLibWatch() {
  if (_libWatchTimer) return;
  _libWatchTimer = setInterval(() => {
    if (document.hidden) return;
    syncLibraryIfChanged('', { deferRender: true }).catch(() => {});
  }, 20000);
}

function stopLibWatch() {
  if (_libWatchTimer) { clearInterval(_libWatchTimer); _libWatchTimer = null; }
}

function splitSeriesByType(seriesList, type) {
  const out = [];
  for (const s of seriesList) {
    const items = (s.items || []).filter(c => (c.type || 'comic') === type);
    if (items.length) out.push({ name: s.name, count: items.length, items });
  }
  return out;
}

// Several full-library grids alive at once gets the page killed on iOS.
const _HEAVY_TABS = new Set(['comic', 'novel', 'all']);
let _lastRenderedHeavy = null;
let _hydratedHeavyTab = null;

function _clearGrid(id) {
  const g = document.getElementById(id);
  if (!g) return;
  if (g._gridObserver) { try { g._gridObserver.disconnect(); } catch (e) {} g._gridObserver = null; }
  if (g._seriesObserver) { try { g._seriesObserver.disconnect(); } catch (e) {} g._seriesObserver = null; }
  if (g._timeObserver) { try { g._timeObserver.disconnect(); } catch (e) {} g._timeObserver = null; }
  g.querySelectorAll('img').forEach(im => { if (im.src && im.src.indexOf('blob:') === 0) { try { URL.revokeObjectURL(im.src); } catch (e) {} } });
  g.innerHTML = '';
  g._gstate = null;
// The series-card wrap sits beside the grid; its batch observer must go with it.
  const wrapId = { comicGrid: 'comicSeriesWrap', allGrid: 'allSeriesWrap' }[id];
  if (wrapId) _disposeSeriesWrap(document.getElementById(wrapId));
  const tabMap = { comicGrid: 'comic', novelGrid: 'novel', allGrid: 'all' };
  if (_hydratedHeavyTab === tabMap[id]) _hydratedHeavyTab = null;
  const pagerId = { comicGrid: 'comicPager', allGrid: 'allPager' }[id];
  if (pagerId) { const pg = document.getElementById(pagerId); if (pg) { pg.innerHTML = ''; pg.hidden = true; } }
}

function _syncNavGlider() {
  const nav = document.querySelector('.bottom-nav');
  const glider = document.getElementById('navGlider');
  const active = nav ? nav.querySelector('.nav-item.active') : null;
  if (!nav || !glider) return;
  if (!active || !active.offsetWidth) {
    glider.style.opacity = '0';
    nav.classList.remove('has-glider');
    return;
  }
  nav.classList.add('has-glider');
  glider.style.width = active.offsetWidth + 'px';
  glider.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
  glider.style.opacity = '1';
}
window.addEventListener('resize', () => { requestAnimationFrame(_syncNavGlider); }, { passive: true });
(function _initAppleDockAutoHide() {
  let lastY = window.scrollY || 0;
  let acc = 0;
  window.addEventListener('scroll', () => {
    if (!document.body) return;
    if (window.innerWidth >= 768 || document.documentElement.dataset.design === 'wenku') {
      document.body.classList.remove('dock-hidden');
      lastY = window.scrollY || 0;
      acc = 0;
      return;
    }
    const pg = document.body.dataset.page;
    if (pg === 'detail' || pg === 'author' || pg === 'search') return;
    const y = window.scrollY || 0;
    const dy = y - lastY;
    lastY = y;
    const nearBottom = (window.innerHeight + y) >= (document.documentElement.scrollHeight - 40);
    if (y <= 72 || nearBottom) {
      document.body.classList.remove('dock-hidden');
      acc = 0;
      return;
    }
    if ((dy > 0 && acc < 0) || (dy < 0 && acc > 0)) acc = 0;
    acc += dy;
    if (acc > 28) {
      document.body.classList.add('dock-hidden');
      acc = 0;
    } else if (acc < -14) {
      document.body.classList.remove('dock-hidden');
      acc = 0;
    }
  }, { passive: true });
})();

let _dockScrubActive = false;
function _initGlassDockPhysics() {
  const nav = document.querySelector('.bottom-nav');
  const glider = document.getElementById('navGlider');
  if (!nav || !glider || nav._glassDockBound) return;
  nav._glassDockBound = true;

  let st = null;
  let suppressClickUntil = 0;

  const itemsOf = () => [...nav.querySelectorAll('.nav-item')].filter(el => el.offsetWidth > 0);
  const clampV = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const renderGliderAt = (items, pos, stretchPx, pressed) => {
    if (!items.length) return;
    const maxI = items.length - 1;
    const clamped = clampV(pos, 0, maxI);
    const i0 = Math.floor(clamped);
    const i1 = Math.min(maxI, i0 + 1);
    const frac = clamped - i0;
    const a = items[i0], b = items[i1];
    const left = a.offsetLeft + (b.offsetLeft - a.offsetLeft) * frac;
    const width = a.offsetWidth + (b.offsetWidth - a.offsetWidth) * frac;
    const stretchAbs = Math.abs(stretchPx);
    const sx = (1 + stretchAbs * 0.015) * (pressed ? 1.05 : 1);
    const sy = Math.max(0.84, (1 - stretchAbs * 0.007) * (pressed ? 0.94 : 1));
    const skewX = clampV(-stretchPx * 0.28, -6, 6);
    glider.style.width = width.toFixed(1) + 'px';
    glider.style.opacity = '1';
    glider.style.transform = `translate3d(${(left + stretchPx * 0.16).toFixed(2)}px, 0, 0) skewX(${skewX.toFixed(2)}deg) scale3d(${sx.toFixed(4)}, ${sy.toFixed(4)}, 1)`;
  };

  const clearHover = () => nav.querySelectorAll('.nav-item.is-scrub-hover').forEach(el => el.classList.remove('is-scrub-hover'));

  const onStart = (clientX, clientY, id) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const items = itemsOf();
    if (items.length < 2) return;
    const rect = nav.getBoundingClientRect();
    if (!rect.width) return;
    const segW = rect.width / items.length;
    const fingerPos = clampV((clientX - rect.left) / segW - 0.5, 0, items.length - 1);
    const activeIdx = Math.max(0, items.findIndex(el => el.classList.contains('active')));
    st = {
      id, items, rect, segW,
      x0: clientX, y0: clientY, lastX: clientX, lastT: performance.now(),
      pos: activeIdx, targetPos: fingerPos, stretch: 0, vx: 0, scrubbing: false
    };
    renderGliderAt(items, activeIdx, 0, true);
  };

  const onMove = (clientX, clientY, e) => {
    if (!st) return;
    const dx = clientX - st.x0, dy = clientY - st.y0;
    if (!st.scrubbing) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.2) {
        st = null;
        _syncNavGlider();
        return;
      }
      st.scrubbing = true;
      _dockScrubActive = true;
      nav.classList.add('is-dock-scrubbing');
    }
    if (e && e.cancelable) e.preventDefault();
    const now = performance.now();
    const dt = Math.max(4, now - st.lastT);
    const speedPxPerSec = ((clientX - st.lastX) / dt) * 1000;
    st.vx = speedPxPerSec;
    st.lastX = clientX;
    st.lastT = now;

    const finger = clampV((clientX - st.rect.left) / st.segW - 0.5, 0, st.items.length - 1);
    st.pos += (finger - st.pos) * 0.82;
    const wantStretch = clampV(speedPxPerSec * 0.028, -24, 24);
    st.stretch += (wantStretch - st.stretch) * 0.55;
    renderGliderAt(st.items, st.pos, st.stretch, true);

    const hoverIdx = clampV(Math.round(st.pos), 0, st.items.length - 1);
    clearHover();
    if (st.items[hoverIdx]) st.items[hoverIdx].classList.add('is-scrub-hover');
  };

  const onEnd = (cancelled) => {
    if (!st) return;
    const cur = st;
    st = null;
    nav.classList.remove('is-dock-scrubbing');
    clearHover();
    if (cur.scrubbing) {
      _dockScrubActive = false;
      suppressClickUntil = performance.now() + 320;
      if (!cancelled) {
        const velTabs = cur.vx / Math.max(1, cur.segW);
        const proj = clampV(Math.round(cur.pos + clampV(velTabs * 0.055, -0.22, 0.22)), 0, cur.items.length - 1);
        const destBtn = cur.items[proj];
        const destTab = destBtn && destBtn.dataset.page;
        if (destTab && destTab !== currentTab) {
          switchPage(destTab);
          return;
        }
      }
    }
    requestAnimationFrame(_syncNavGlider);
  };

  nav.addEventListener('click', (e) => {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  nav.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    onStart(t.clientX, t.clientY, t.identifier);
  }, { passive: true });
  nav.addEventListener('touchmove', (e) => {
    if (!st || !e.touches) return;
    for (let i = 0; i < e.touches.length; i++) {
      if (e.touches[i].identifier === st.id) {
        onMove(e.touches[i].clientX, e.touches[i].clientY, e);
        return;
      }
    }
  }, { passive: false });
  nav.addEventListener('touchend', () => onEnd(false), { passive: true });
  nav.addEventListener('touchcancel', () => onEnd(true), { passive: true });

  nav.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    onStart(e.clientX, e.clientY, e.pointerId);
    try { nav.setPointerCapture(e.pointerId); } catch {}
  });
  nav.addEventListener('pointermove', (e) => {
    if (!st || e.pointerType === 'touch' || e.pointerId !== st.id) return;
    onMove(e.clientX, e.clientY, e);
  });
  nav.addEventListener('pointerup', (e) => {
    if (!st || e.pointerType === 'touch' || e.pointerId !== st.id) return;
    try { nav.releasePointerCapture(e.pointerId); } catch {}
    onEnd(false);
  });
  nav.addEventListener('pointercancel', (e) => {
    if (!st || e.pointerType === 'touch' || e.pointerId !== st.id) return;
    onEnd(true);
  });
}

function _triggerNavIconPop(tab) {
  if (matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll(`.nav-item[data-page="${tab}"] .wk-nav-ico`).forEach(icoEl => {
    icoEl.classList.remove('is-icon-pop');
    void icoEl.offsetWidth;
    icoEl.classList.add('is-icon-pop');
    clearTimeout(icoEl._popTimer);
    icoEl._popTimer = setTimeout(() => icoEl.classList.remove('is-icon-pop'), 460);
  });
}

function _updateNav(tab) {
  const prevPage = document.body ? document.body.dataset.page : '';
  if (document.body) {
    document.body.dataset.page = tab;
    document.body.classList.remove('dock-hidden');
  }
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll(`.nav-item[data-page="${tab}"]`).forEach(n => n.classList.add('active'));
  if (!_dockScrubActive) requestAnimationFrame(_syncNavGlider);
  if (prevPage && prevPage !== tab) _triggerNavIconPop(tab);
  const TITLES = { comic: '漫画', novel: '小说', all: '全库', online: '在线', profile: '我的', ranking: '排行榜', search: '搜索', detail: '详情', author: '作者作品' };
  const pt = document.getElementById('pageTitle');
  if (pt) {
    pt.textContent = TITLES[tab] || '';
// Detail and author pages carry their own header; the floating back button sits on top of
// this title, so showing it just overlaps.
    pt.style.visibility = (tab === 'detail' || tab === 'author') ? 'hidden' : '';
  }
// 刊号随页切换；筛选按钮只在带标签条的书库页出现。
  const CODES = { comic: 'WENKU8 / COMIC ARCHIVE', novel: 'WENKU8 / NOVEL ARCHIVE', all: 'WENKU8 / READING ARCHIVE',
    online: 'WENKU8 / ONLINE SOURCE', ranking: 'WENKU8 / RANKING', profile: 'WENKU8 / READER CARD', search: 'WENKU8 / SEARCH' };
  const mc = $('mastheadCode');
  if (mc && CODES[tab]) mc.textContent = CODES[tab];
  _syncFilterToggleState();
  if (typeof updateSelBar === 'function') updateSelBar();
  if (tab !== 'profile' && typeof _stopProfileDlPoll === 'function') _stopProfileDlPoll();
}

async function switchTab(tab, opts) {
  const prevTab = currentTab;
  if (!(opts && opts.transition) && !_initialRoute && prevTab !== tab && _PEER_TAB_ORDER.includes(prevTab) && _PEER_TAB_ORDER.includes(tab)) {
    opts = { ...(opts || {}), transition: _PEER_TAB_ORDER.indexOf(tab) > _PEER_TAB_ORDER.indexOf(prevTab) ? 'peer-next' : 'peer-prev' };
  }
  currentTab = tab;
  _updateNav(tab);
  if (_HEAVY_TABS.has(tab)) {
    // Keep-Alive back return: reuse already-hydrated DOM immediately at frame 0, sync in background.
    if (opts && opts.isBack && _hydratedHeavyTab === tab && !window._libraryNeedsRefresh) {
      syncLibraryIfChanged('').catch(() => {});
      await renderPage(tab, { ...opts, keepDom: true });
      return;
    }
    if (await syncLibraryIfChanged('') || currentTab !== tab) return;
    if (_lastRenderedHeavy === tab && $('page-' + tab).classList.contains('active') && !window._libraryNeedsRefresh) return;
  }
  await renderPage(tab, opts);
}

function switchPage(tab, opts) {
  switchTab(tab, opts);
  try {
// Returning from the reader must overwrite its history entry, otherwise every close leaves an
// extra #detail entry behind and the browser back button needs two taps.
    const fromReader = /^#reader\//.test(location.hash) || !!window._replaceNextDetailHistory;
    if (window._replaceNextDetailHistory) window._replaceNextDetailHistory = false;
    const replace = fromReader || _initialRoute || !!(opts && opts.replace);
// A deep-linked sub-page is the entry point, not something the user navigated into.
    const sub = _initialRoute ? null
      : ((tab === 'detail' || tab === 'author') ? { sub: 1 } : null);
    const put = want => {
      if (location.hash === want) {
// Same URL (e.g. coming back from the reader): only the state marker may need refreshing.
        try { history.replaceState(sub, '', want); } catch (e) {}
        return;
      }
      if (replace) history.replaceState(sub || history.state, '', want);
      else history.pushState(sub, '', want);
    };
    if (tab === 'detail' && currentDetailComic) {
      const jm = String(currentDetailComic.sourceId || currentDetailComic.id);
      put('#detail/' + encodeURIComponent(jm));
    } else if (tab === 'author' && currentAuthorName) {
      put('#author/' + encodeURIComponent(currentAuthorName));
    } else {
      put('#' + tab);
    }
  } catch (e) {}
}

let _activePageAnimCleanup = null;

function _cancelActivePageTransition() {
  if (_activePageAnimCleanup) {
    try { _activePageAnimCleanup(); } catch (e) {}
    _activePageAnimCleanup = null;
  }
  document.querySelectorAll('.page').forEach(p => {
    p.classList.remove(
      'page-anim-layer', 'page-anim-front', 'page-anim-opaque', 'page-anim-transparent',
      'page-flow-front', 'page-restoring', 'page-swipe-under', 'page-settled-back',
      'page-peer-settled', 'page-no-anim', 'detail-entering'
    );
    p.style.transform = '';
    p.style.opacity = '';
    p.style.clipPath = '';
    p.style.top = '';
    if (p.getAnimations) {
      p.getAnimations().forEach(a => { try { a.cancel(); } catch (e) {} });
    }
  });
}

function _untranslatedRect(el, pageEl) {
  const r = el.getBoundingClientRect();
  if (!pageEl) return r;
  const m = getComputedStyle(pageEl).transform;
  if (!m || m === 'none') return r;
  try {
    const dm = new DOMMatrixReadOnly(m);
    return new DOMRect(r.left - dm.m41, r.top - dm.m42, r.width, r.height);
  } catch (e) {
    return r;
  }
}

function _runPageTransition(prevEl, nextEl, direction, opts = {}) {
  if (!prevEl || !nextEl || prevEl === nextEl || !direction || direction === 'none') {
    if (nextEl) nextEl.classList.remove('page-restoring', 'page-no-anim');
    return;
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof prevEl.animate !== 'function' || typeof nextEl.animate !== 'function') {
    prevEl.classList.remove('active', 'page-anim-layer', 'page-anim-front', 'page-anim-opaque', 'page-anim-transparent', 'page-no-anim');
    prevEl.style.top = '';
    nextEl.classList.remove('page-restoring', 'page-no-anim');
    return;
  }

  const prevTop = typeof opts.prevTop === 'number' ? opts.prevTop : 0;
  const startDx = opts.startDx || 0;
  const hasFlight = !!opts.hasCoverFlight;
  const vw = Math.max(320, window.innerWidth || 393);

  const isPeer = direction === 'peer-next' || direction === 'peer-prev';
  const isWenku = document.documentElement.getAttribute('data-design') === 'wenku';
  let dur = direction === 'pop' ? 380 : (isPeer ? (isWenku ? 400 : 280) : 460);
  if (direction === 'pop' && startDx > 0) {
    dur = Math.max(150, Math.round(320 * (1 - Math.min(0.82, startDx / vw))));
  }

  let animOut = null;
  let animIn = null;
  let settled = false;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (_activePageAnimCleanup === cleanup) _activePageAnimCleanup = null;
    if (animOut) { try { animOut.cancel(); } catch (e) {} }
    if (animIn) { try { animIn.cancel(); } catch (e) {} }
    prevEl.classList.remove(
      'active', 'page-anim-layer', 'page-anim-front', 'page-anim-opaque',
      'page-anim-transparent', 'page-flow-front', 'page-no-anim', 'detail-entering'
    );
    prevEl.style.transform = '';
    prevEl.style.opacity = '';
    prevEl.style.clipPath = '';
    prevEl.style.background = '';
    prevEl.style.top = '';
    nextEl.classList.remove(
      'page-anim-front', 'page-flow-front', 'page-restoring',
      'page-swipe-under', 'page-no-anim'
    );
    nextEl.style.transform = '';
    nextEl.style.opacity = '';
    nextEl.style.clipPath = '';
    nextEl.style.background = '';
    if (typeof opts.onSettled === 'function') {
      try { opts.onSettled(); } catch (e) {}
    }
  };
  _activePageAnimCleanup = cleanup;
  const timer = setTimeout(cleanup, dur + 40);

  if (direction === 'push') {
    prevEl.style.top = prevTop + 'px';
    prevEl.classList.add('page-anim-layer', 'page-anim-transparent', 'page-no-anim');
    // page-settled-back stays after cleanup() so #page-detail.page.active never replays subpageEnter at opacity:0
    nextEl.classList.add('page-flow-front', 'page-no-anim', 'page-settled-back');
    if (hasFlight) {
      animOut = prevEl.animate([
        { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
        { transform: 'translate3d(0, 0, 0) scale(0.98)', opacity: 0 }
      ], { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
      animIn = nextEl.animate([
        { transform: 'translate3d(16px, 0, 0)', opacity: 0.56 },
        { transform: 'translate3d(2px, 0, 0)', opacity: 0.96, offset: 0.45 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 }
      ], { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
    } else {
      animOut = prevEl.animate([
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        { transform: 'translate3d(-10%, 0, 0)', opacity: 0 }
      ], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
      animIn = nextEl.animate([
        { transform: 'translate3d(44px, 0, 0)', opacity: 0.25 },
        { transform: 'translate3d(8px, 0, 0)', opacity: 0.92, offset: 0.55 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 }
      ], { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
    }
    animIn.finished.then(cleanup, cleanup);
  } else if (direction === 'pop') {
    prevEl.style.top = prevTop + 'px';
    prevEl.classList.add('page-anim-layer', 'page-anim-front', 'page-no-anim');
    nextEl.classList.add('page-settled-back', 'page-no-anim');
    if (startDx > 0) {
      // Mobile swipe completion: opaque foreground continues sliding smoothly to 100%
      prevEl.classList.add('page-anim-opaque');
      const ratio = Math.min(0.95, startDx / vw);
      const underStartPct = (-10 * (1 - ratio)).toFixed(2);
      animOut = prevEl.animate([
        { transform: `translate3d(${startDx}px, 0, 0)`, opacity: 1 },
        { transform: 'translate3d(100%, 0, 0)', opacity: 0.96 }
      ], { duration: dur, easing: 'cubic-bezier(0.28, 0.84, 0.42, 1)', fill: 'forwards' });
      animIn = nextEl.animate([
        { transform: `translate3d(${underStartPct}%, 0, 0)`, opacity: +(0.88 + 0.12 * ratio).toFixed(3) },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 }
      ], { duration: dur, easing: 'cubic-bezier(0.28, 0.84, 0.42, 1)', fill: 'forwards' });
    } else {
      // Click / back button return: transparent glide-out + steady under-page so cover lands with +-0px accuracy
      prevEl.classList.add('page-anim-transparent');
      animOut = prevEl.animate([
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        { transform: 'translate3d(44px, 0, 0)', opacity: 0 }
      ], { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' });
      animIn = nextEl.animate(
        hasFlight
          ? [{ opacity: 0.90 }, { opacity: 1 }]
          : [{ transform: 'translate3d(-16px, 0, 0)', opacity: 0.88 }, { transform: 'translate3d(0, 0, 0)', opacity: 1 }],
        { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      );
    }
    (animIn && dur >= 220 ? animIn.finished : animOut.finished).then(cleanup, cleanup);
  } else if (isPeer) {
    const dir = direction === 'peer-next' ? 1 : -1;
    prevEl.style.top = prevTop + 'px';
    prevEl.classList.add('page-anim-layer', 'page-anim-transparent', 'page-no-anim');
    // Keep page-peer-settled on nextEl so pageCrossfade never replays while leaving child card animations intact.
    nextEl.classList.add('page-flow-front', 'page-peer-settled');
    if (isWenku) {
      // 1:1 Wenku8 ArchivePlaneTransition: 46%(<=180px) 斜角刀锋全屏扫掠 0%->100%，全程不发灰
      const slantPct = Math.min(46, Math.max(14, Math.round((180 / vw) * 100)));
      const startPoly = dir > 0
        ? `polygon(0% 0%, 0% 0%, ${-slantPct}% 100%, 0% 100%)`
        : `polygon(100% 0%, 100% 0%, ${100 + slantPct}% 100%, 100% 100%)`;
      const endPoly = dir > 0
        ? `polygon(0% 0%, ${100 + slantPct}% 0%, 100% 100%, 0% 100%)`
        : `polygon(100% 0%, ${-slantPct}% 0%, 0% 100%, 100% 100%)`;
      nextEl.style.background = 'var(--wk-bg, #F4F3EF)';
      animOut = prevEl.animate([
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        { transform: `translate3d(${10 * dir}px, -4px, 0)`, opacity: 1 }
      ], { duration: dur, easing: 'cubic-bezier(0.18, 0.72, 0.18, 1)', fill: 'forwards' });
      animIn = nextEl.animate([
        { transform: `translate3d(${-24 * dir}px, 12px, 0)`, clipPath: startPoly },
        { transform: 'translate3d(0, 0, 0)', clipPath: endPoly }
      ], { duration: dur, easing: 'cubic-bezier(0.18, 0.72, 0.18, 1)', fill: 'forwards' });
    } else {
      animOut = prevEl.animate([
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        { transform: `translate3d(${-24 * dir}px, 0, 0)`, opacity: 0 }
      ], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
      animIn = nextEl.animate([
        { transform: `translate3d(${34 * dir}px, 0, 0)`, opacity: 0.24 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 }
      ], { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
    }
    animIn.finished.then(cleanup, cleanup);
  }
}

async function renderPage(tab, opts = {}) {
  const seq = nextSeq('renderPage');
  if (window._libraryNeedsRefresh) {
    window._libraryNeedsRefresh = false;
    _hydratedHeavyTab = null;
    await loadAllData(false, tab);
    if (isStale('renderPage', seq)) return;
    return;
  }

  const prevEl = document.querySelector('.page.active:not(.page-anim-layer)') || document.querySelector('.page.active');
  const capturedPrevTop = (opts && typeof opts.startTop === 'number')
    ? opts.startTop
    : (prevEl ? Math.round(prevEl.getBoundingClientRect().top) : 0);
  _cancelActivePageTransition();

  const pageEl = document.getElementById('page-' + tab);
  const requestedPeer = !!(opts && (opts.transition === 'peer-next' || opts.transition === 'peer-prev'));
  const deepScrolledPeer = requestedPeer && (window.scrollY || 0) > 200;
  const willAnimate = !!(prevEl && pageEl && prevEl !== pageEl && opts && opts.transition && opts.transition !== 'none'
    && !deepScrolledPeer
    && !matchMedia('(prefers-reduced-motion: reduce)').matches && typeof prevEl.animate === 'function');

  document.querySelectorAll('.page').forEach(p => {
    if (p === pageEl) return;
    if (willAnimate && p === prevEl) return; // keep .active continuously so CSS keyframes never restart
    p.classList.remove('active', 'page-peer-settled', 'detail-entering');
  });

  const isPeerAnim = !!(willAnimate && (opts.transition === 'peer-next' || opts.transition === 'peer-prev'));
  if (willAnimate && prevEl) {
    prevEl.style.top = capturedPrevTop + 'px';
    prevEl.classList.add('page-anim-layer', 'page-no-anim');
  }
  if (pageEl) {
    if (opts && opts.isBack) pageEl.classList.add('page-settled-back');
    if (willAnimate && opts && opts.isBack) pageEl.classList.add('page-restoring');
    if (willAnimate && !isPeerAnim) pageEl.classList.add('page-no-anim');
    if (isPeerAnim || deepScrolledPeer) pageEl.classList.add('page-peer-settled');
    else pageEl.classList.remove('page-peer-settled');
    if (tab === 'detail' && opts && opts.transition === 'push') {
      clearTimeout(pageEl._detailEnterTimer);
      pageEl.classList.add('detail-entering');
      pageEl._detailEnterTimer = setTimeout(() => pageEl.classList.remove('detail-entering'), 720);
    }
    pageEl.classList.add('active');
  }

  const keepAliveHit = !!(opts && opts.keepDom && _HEAVY_TABS.has(tab) && _hydratedHeavyTab === tab && !window._libraryNeedsRefresh);

  let deferredClearGrids = null;
  if (!keepAliveHit) {
    _lastRenderedHeavy = _HEAVY_TABS.has(tab) ? tab : null;
    if (_HEAVY_TABS.has(tab)) {
      const gridFor = { comic: 'comicGrid', novel: 'novelGrid', all: 'allGrid' }[tab];
      const clearOtherGrids = () => {
        ['comicGrid', 'novelGrid', 'allGrid'].forEach(id => { if (id !== gridFor) _clearGrid(id); });
      };
      if (isPeerAnim) {
        deferredClearGrids = clearOtherGrids;
      } else {
        clearOtherGrids();
      }
    }

    if (tab === 'comic') { ensureCatalogHead(tab); renderTagCloud(); renderComicGridByTag(); renderRecommend(tab); }
    else if (tab === 'novel') { ensureCatalogHead(tab); renderNovelTagCloud(); renderNovelGridByTag(); renderRecommend(tab); }
    else if (tab === 'all') {
      ensureCatalogHead(tab);
      renderRecommend(tab);
      buildFilterBar(allSeries.all.flatMap(s => s.items));
      renderAllGrid();
      if (recentData) showRecentSection(recentData.items, recentData.label);
    }
    else if (tab === 'search') { renderRecentSearches(); }
    else if (tab === 'ranking') { await loadRanking(rankMode || 'weekly'); }
    else if (tab === 'profile') { await renderProfile(); }
    else if (tab === 'online') { checkOnlineStatus(); loadQueueFromServer(); }
    if (_HEAVY_TABS.has(tab)) {
      renderArchiveShelf(tab);
      _hydratedHeavyTab = tab;
    }
  } else {
    _lastRenderedHeavy = tab;
  }

  if (opts && typeof opts.restoreScrollY === 'number' && opts.restoreScrollY >= 0) {
    window.scrollTo(0, opts.restoreScrollY);
  } else if (tab === 'detail' || tab === 'author' || requestedPeer) {
    window.scrollTo(0, 0);
  }

  if (willAnimate) {
    _runPageTransition(prevEl, pageEl, opts.transition, {
      prevTop: capturedPrevTop,
      restoreScrollY: opts && opts.restoreScrollY,
      startDx: opts && opts.startDx,
      hasCoverFlight: opts && opts.hasCoverFlight,
      onSettled: deferredClearGrids
    });
  } else if (deferredClearGrids) {
    deferredClearGrids();
  }
}

let onlineEnabled = true;

async function checkOnlineStatus() {
  try {
    const res = await api('/api/online/status');
    const data = await res.json();
    onlineEnabled = !!data.enabled;
    const initial = document.getElementById('onlineInitial');
    if (!onlineEnabled && initial) {
      initial.innerHTML = `<p style="color:var(--muted,#888);text-align:center;padding:34px 14px;font-size:13px;line-height:1.9;">
        在线漫画模块未启用<br>
        在服务端设置环境变量 <code style="background:rgba(127,127,127,.15);padding:1px 6px;border-radius:4px;">ONLINE_SOURCE=jm</code> 并重启服务后即可开启<br>
        <span style="opacity:.7;font-size:12px;">详见 README「在线源（可插拔）」</span>
      </p>`;
    }
    populateOnlineSources();
  } catch {  }
}

function renderContinueCard(comic) {
  const pct = comic.progress && comic.progress.totalPages > 0
    ? Math.round((comic.progress.page / comic.progress.totalPages) * 100) : 0;
  const authorStr = (comic.authors || []).slice(0, 2).join('、');
  const coverUrl = ComicAPI.getCoverUrl(comic.id, comic.coverV);
  const typeLabel = comic.type === 'novel' ? '第' + comic.progress.page + '章' : comic.progress.page + '/' + (comic.progress.totalPages || '?') + '页';

  return wkHeadPair('02 / CONTINUE', '继续阅读') + `
    <div class="continue-card" onclick="openReaderById('${comic.id}')">
      <div class="continue-cover">
        <img src="${coverUrl}" alt="" loading="lazy" decoding="async" 
          onerror="this.parentElement.innerHTML='<span class=placeholder>' + ico('book') + '</span>'"
          onload="this.setAttribute('data-loaded','1')">
      </div>
      <div class="continue-info">
        <div class="title">${escHtml(displayTitle(comic.name))}</div>
        ${authorStr ? `<div class="author">${escHtml(authorStr)}</div>` : ''}
        <div class="meta">${pct}% · ${typeLabel}</div>
        <div class="continue-progress-bar"><div class="fill" style="width:${pct}%"></div></div>
      </div>
    </div>`;
}

// Archive corner code (ARC·PDF): shown only on list-style grids (search / author / profile),
// never on the home grids, which stay pure 30:41 cover + title + author like discovery.png.
function wkCardCode(prefix, ext) {
  const e = String(ext || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `<span class="wk-card-code">${prefix}${e ? '·' + e : ''}</span>`;
}

// ArchiveSection 索引眉题：文库风显示「编号 + 方点 + 标题 + 细线」，Apple 风回退为 .section-title。
function wkSectionInner(code, title, meta) {
  const countText = meta ? String(meta).replace(/\s*VOLS$/i, ' 册') : '';
  return `<div class="wk-sec-row">` +
    `<div class="wk-sec-title-wrap"><h2 class="wk-sec-title">${title}</h2>` +
    (countText ? `<span class="wk-sec-count">${countText}</span>` : '') +
    `</div></div>`;
}
function wkSectionHead(code, title, meta) {
  return `<div class="wk-sec-head">${wkSectionInner(code, title, meta)}</div>`;
}
function wkHeadPair(code, title, meta) {
  return `<h2 class="section-title wk-dyn-title">${title}</h2>` + wkSectionHead(code, title, meta);
}
function renderWkResumeStrip(comic) {
  if (!comic) return '';
  const pct = comic.progress && comic.progress.totalPages > 0
    ? Math.round((comic.progress.page / comic.progress.totalPages) * 100) : 0;
  const coverUrl = ComicAPI.getCoverUrl(comic.id, comic.coverV);
  const meta = parseMangaMeta(comic.name);
  const title = displayTitle(meta.title || comic.name);
  const label = comic.type === 'novel'
    ? `第 ${comic.progress.page} 章 · ${pct}%`
    : `${comic.progress.page}/${comic.progress.totalPages || '?'} 页 · ${pct}%`;
  return `<div class="wk-resume-strip" onclick="openReaderById('${comic.id}')">
    <div class="wk-resume-cover"><img src="${coverUrl}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'"></div>
    <div class="wk-resume-body">
      <div class="wk-resume-top"><span class="wk-resume-title">${escHtml(title)}</span></div>
      <div class="wk-resume-meta"><span>继续阅读 · ${label}</span><span class="wk-resume-bar"><i style="width:${pct}%"></i></span></div>
    </div>
    <span class="wk-resume-go">继续 ${ico('chevron-right')}</span>
  </div>`;
}

// 「全部藏书」区头（含连通式排序分段控件 .wk-seg），幂等。
function ensureCatalogHead(scope) {
  const page = $('page-' + scope);
  if (!page) return;
  const sortFn = scope === 'comic' ? 'setComicSort' : (scope === 'novel' ? 'setNovelSort' : 'setAllSort');
  const activeSort = scope === 'comic' ? comicSortMode : (scope === 'novel' ? novelSortMode : allSortMode);
  const totalVols = _shelfSeries(scope).reduce((n, s) => n + (s.items || []).filter(c => !c.missing).length, 0);
  let head = page.querySelector('.wk-sec-head[data-wk-head="archive"]');
  if (!head) {
    head = document.createElement('div');
    head.className = 'wk-sec-head';
    head.dataset.wkHead = 'archive';
  }
  const tabsHtml = `<div class="wk-seg" role="tablist" aria-label="排序方式">
    <button type="button" class="wk-seg-btn${activeSort === 'time' ? ' active' : ''}" data-sort="time" onclick="${sortFn}('time')">按最新</button>
    <button type="button" class="wk-seg-btn${activeSort === 'series' ? ' active' : ''}" data-sort="series" onclick="${sortFn}('series')">按系列</button>
    <button type="button" class="wk-seg-btn${activeSort === 'name' ? ' active' : ''}" data-sort="name" onclick="${sortFn}('name')">按书名</button>
  </div>`;
  head.innerHTML = `<div class="wk-sec-row"><div class="wk-sec-title-wrap"><h2 class="wk-sec-title">全部藏书</h2><span class="wk-sec-count">${totalVols} 册</span></div>${tabsHtml}</div>`;
  const sortBar = page.querySelector('.page-content > .sort-bar');
  if (sortBar && sortBar.previousElementSibling !== head) sortBar.parentNode.insertBefore(head, sortBar);
}

function renderComicCard(comic, delay = 0, isStatic = false, withCode = false) {
  const authorStr = (comic.authors || []).slice(0, 2).join('、');
  const coverUrl = comic.missing ? '' : ComicAPI.getCoverUrl(comic.id, comic.coverV);
  const progressPct = comic.progress && comic.progress.totalPages > 0
    ? Math.round((comic.progress.page / comic.progress.totalPages) * 100) : 0;

  const meta = parseMangaMeta(comic.name);
  const title = displayTitle(meta.title || comic.name);
  const titleAuthor = (comic.authors && comic.authors.length > 0) ? comic.authors.slice(0,2).join('、') : meta.author;
  const flatTags = (comic.tags || []).slice(0, 3).map(escHtml).join(' · ');
  const extUpper = comic.ext ? comic.ext.toUpperCase() : '';
  const flatSub = comic.missing ? '记录已失效，点击查看' : [titleAuthor ? escHtml(titleAuthor) : '', extUpper].filter(Boolean).join(' · ');
  return `<div class="manga-card${comic.missing ? ' manga-card--missing' : ''}${isStatic ? ' wk-static' : ''}" style="animation-delay:${delay}s"
    onclick="${comic.missing ? `showMissingComicTip('${comic.id}')` : `openComicById('${comic.id}')`}"
    oncontextmenu="${comic.missing ? 'event.preventDefault()' : `event.preventDefault();showComicMenu(event,'${comic.id}')`}">
    <div class="manga-cover-wrap">
      ${coverUrl ? `<img src="${coverUrl}" class="manga-cover" alt="" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<div class=placeholder-cover>' + ico('book') + '</div>'">`
        : `<div class="placeholder-cover">${comic.missing ? ico('alert') : escHtml(comic.name.slice(0, 2))}</div>`}
      ${progressPct > 0 ? `<div class="progress-indicator"><div class="fill" style="width:${progressPct}%"></div></div>` : ''}
      ${comic.bookmarked ? '<div class="badge-bookmark">' + ico('star', 'fill') + '</div>' : ''}
      ${comic.missing ? '<div class="badge-missing">文件已不存在</div>' : ''}
    </div>
    <div class="manga-meta-wrapper">
      <div class="title">${escHtml(title)}</div>
      ${comic.missing ? '<div class="author">记录已失效，点击查看</div>'
        : (flatSub ? `<div class="author">${titleAuthor ? ico('pen') + ' ' : ''}${flatSub}</div>` : '')}
      ${flatTags ? `<div class="wk-flat-tags">${flatTags}</div>` : ''}
      ${progressPct > 0 ? `<div class="wk-flat-prog"><span class="wk-flat-prog-track"><i style="width:${progressPct}%"></i></span><span>读至 ${progressPct}%</span></div>` : ''}
    </div>
    <span class="wk-flat-chevron" aria-hidden="true">${ico('chevron-right')}</span>
  </div>`;
}

// The comic left the scan (deleted or renamed outside the app) but the record is kept,
function showMissingComicTip(id) {
  const stored = (window._missingNames || {})[id];
  confirm('《' + (stored || id) + '》对应的文件已不在书库中。\n\n可能被删除、移动或改名。记录仍为你保留，可在「个人」页或管理后台清理。');
}

function showComicMenu(event, comicId) {
  event.preventDefault();
  const comic = comicsById.get(comicId);
  if (!comic) return;

  const shelves = userShelves.filter(s => !s.items.includes(comicId));
  let shelfOpts = shelves.map(s => `<div onclick="addToShelf('${s.id}','${comicId}')">+ ${escHtml(s.name)}</div>`).join('');

  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.innerHTML = `
    <div class="context-menu-content">
      <div class="menu-title">${escHtml(comic.name.slice(0, 20))}</div>
      <div onclick="toggleBookmarkComic('${comicId}')">${comic.bookmarked ? ico('star', 'fill') + ' 取消收藏' : ico('star-o') + ' 加入收藏'}</div>
      <div onclick="openReaderById('${comicId}')">${ico('book')} 开始阅读</div>
      ${shelfOpts ? '<hr>' + shelfOpts : ''}
      <div onclick="showCreateShelf('${comicId}')">+ 新建书架并加入</div>
      ${canDeleteComic ? '<hr><div style="color:#ff453a;font-weight:500" onclick="deleteComic(\'' + comicId + '\')">' + ico('trash') + ' 删除漫画（不可恢复）</div>' : ''}
      <hr><div onclick="this.parentElement.parentElement.remove()">取消</div>
    </div>
  `;
  const prevMenu = document.querySelector('.context-menu');
  if (prevMenu) prevMenu.remove();
  document.body.appendChild(menu);
  const mw = menu.offsetWidth || 210;
  const mh = menu.offsetHeight || 220;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const flipX = event.clientX + mw + 12 > vw;
  const flipY = event.clientY + mh + 12 > vh;
  const left = Math.max(10, Math.min(vw - mw - 10, flipX ? event.clientX - mw : event.clientX));
  const top = Math.max(10, Math.min(vh - mh - 10, flipY ? event.clientY - mh : event.clientY));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  menu.style.setProperty('--menu-origin', `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`);
  requestAnimationFrame(() => menu.classList.add('show'));
  document.addEventListener('click', () => menu.remove(), { once: true });
}

async function deleteComic(id) {
  const comic = comicsById.get(id);
  const name = comic ? comic.name : id;

// Ask the server what this delete touches, so the confirm prompt can name the affected users.
  let impact = null;
  try {
    const r = await api('/api/comic/' + encodeURIComponent(id) + '/impact');
    if (r.ok) impact = await r.json();
  } catch (e) { }

  let msg = '确定删除《' + name + '》？\n\n将永久删除：漫画文件本体 + 封面 + 全部元数据（进度/收藏/浏览/点赞/评论/书架），不可恢复！';
  if (impact && impact.users && impact.users.length > 0) {
    const others = impact.users.filter(u => u.user !== (JSON.parse(localStorage.getItem('fn_comic_user') || '{}').username));
    if (others.length > 0) {
      msg += '\n\n注意：以下用户的记录会一并删除\n' +
        others.slice(0, 8).map(u => '· ' + u.user + (u.bookmarked ? '（已收藏）' : '') + (u.page > 0 ? ' 读到 ' + u.page : '')).join('\n') +
        (others.length > 8 ? '\n· 等共 ' + others.length + ' 人' : '');
    }
  }
  if (impact && impact.likes > 0) msg += '\n\n点赞：' + impact.likes + ' 条';
  if (impact && impact.comments > 0) msg += '\n评论：' + impact.comments + ' 条';
  if (impact && impact.shelfCount > 0) msg += '\n书架引用：' + impact.shelfCount + ' 处';

  if (!confirm(msg)) return;
  try {
    const r = await api('/api/comic/' + encodeURIComponent(id), { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (r.ok) {
      toast('已删除：' + name);
      const openMenu = document.querySelector('.context-menu');
      if (openMenu) openMenu.remove();
      await loadAllData(true, currentTab);
    } else {
      alert(d.error || '删除失败');
    }
  } catch (e) {
    alert('删除失败：' + (e && e.message || e));
  }
}

function toggleFilterPanel() {
  const panel = document.getElementById('filterPanel');
  if (!panel) return;
  panel.classList.toggle('open');
}

function buildFilterBar(comics) {
  const tagCount = Object.create(null);
  for (const c of comics) {
    for (const t of c.tags || []) tagCount[t] = (tagCount[t] || 0) + 1;
  }
  allTags = [
    ...Object.entries(tagCount).map(([n, c]) => ({ name: n, count: c, type: 'tag' })),
  ].sort((a, b) => b.count - a.count);

  const chips = document.getElementById('filterChipsAll');
  if (!chips) return;
  const section = document.getElementById('tagSectionBodyAll')?.closest('.tag-section');
  if (section) section.classList.toggle('collapsed', _isTagSectionCollapsed('all'));
  _syncFilterToggleState();
  const countEl = document.getElementById('tagSectionCountAll');
  if (countEl) countEl.textContent = allTags.length;
  let html = '<button class="filter-chip active" onclick="clearFilters()">全部</button>';
  allTags.forEach((t) => {
    html += `<button class="filter-chip" data-tag="${escAttr(t.name)}" onclick="toggleFilter(this.dataset.tag)">${t.type === 'author' ? ico('pen') + ' ' : ''}${escHtml(t.name)}<span class="count">${t.count}</span></button>`;
  });
  chips.innerHTML = html;
}

function toggleFilter(name) {
  libPage.all = 1;
  activeFilters.has(name) ? activeFilters.delete(name) : activeFilters.add(name);
  document.querySelectorAll('.filter-chip[data-tag]').forEach(c => c.classList.toggle('active', activeFilters.has(c.dataset.tag)));
  document.querySelector('.filter-chip:not([data-tag])')?.classList.toggle('active', activeFilters.size === 0);
  document.getElementById('filterClear').style.display = activeFilters.size > 0 ? 'block' : 'none';
  applyFilters();
}

function clearFilters() {
  libPage.all = 1;
  activeFilters.clear();
  document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
  document.querySelector('.filter-chip:not([data-tag])')?.classList.add('active');
  document.getElementById('filterClear').style.display = 'none';
  applyFilters();
}

function applyFilters() {
  if (currentDesign === 'wenku') renderArchiveShelf('all');
  renderAllGrid();
}

// 章节名自然序：'第2话' 要排在 '第10话' 前面，字符串比较会排反。
function naturalCompare(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
}

// 同一部漫画的章节命名常常混着来：'29'、'36.5'、'39-47'、'第10話'、'差分2'。
// 纯字符串比较会把数字排在汉字前面（29 跑到第1話前面），所以先抽章号再比。
function chapterOrderKey(name, seriesName) {
  let s = String(name || '').trim();
  if (seriesName) s = s.split(seriesName).join(' ').trim();
  const cn = s.match(/第\s*(\d+(?:\.\d+)?)/);
  const m = cn || s.match(/^\s*(?:#|ch(?:apter)?\.?\s*|vol\.?\s*)?(\d+(?:\.\d+)?)\s*(?:[-~～–]\s*(\d+(?:\.\d+)?))?/i);
  if (!m) return [1, 0, 0, s];
  const a = parseFloat(m[1]);
  const b = m[2] ? parseFloat(m[2]) : a;
  return [0, a, b, s];
}

function compareChapterNames(a, b, seriesName) {
  const ka = chapterOrderKey(a, seriesName);
  const kb = chapterOrderKey(b, seriesName);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  if (ka[2] !== kb[2]) return ka[2] - kb[2];
  return naturalCompare(ka[3], kb[3]);
}

// ── 长篇系列卡 ──────────────────────────────────────────────
// 多章节系列在全库页只占一张卡，点进去走详情页的「本系列共 N 卷」选集。
// 单本、以及「按时间」排序，仍然交给 renderGrid 平铺（保留它的窗口化渲染）。
function renderSeriesCard(seriesObj, index = 0, isStatic = false) {
  const first = seriesObj.items[0];
  const coverUrl = ComicAPI.getCoverUrl(first.id, first.coverV);
  const authorComic = seriesObj.items.find(c => (c.authors || []).length > 0);
  const authorStr = authorComic ? authorComic.authors.slice(0, 2).join('、') : '';
  const reading = seriesObj.items.filter(c => c.progress && c.progress.page > 0)
    .sort((a, b) => new Date(b.progress.updatedAt || 0) - new Date(a.progress.updatedAt || 0))[0];
  const pct = reading && reading.progress.totalPages > 0
    ? Math.round(reading.progress.page / reading.progress.totalPages * 100) : 0;
  // 点卡片进详情页时落在「正在读的那一章」，没有再退回第 1 话，省得在选集里翻。
  const entryId = reading ? reading.id : first.id;
  // 纯净网格卡：封面 + 书名 + 一行灰字（作者 · 卷数 / 读至），封面无装饰徽章贴片。
  const metaLine = (pct > 0 ? `读至 ${pct}% · ` : '') + (authorStr ? escHtml(authorStr) : '系列选集') + ` · 共 ${seriesObj.count} 卷`;
  const flatTags = (first.tags || []).slice(0, 3).map(escHtml).join(' · ');
  return `
  <div class="manga-card${isStatic ? ' wk-static' : ''}" style="animation-delay:${isStatic ? 0 : index * 0.03}s"
       onclick="openComicById('${entryId}')"
       oncontextmenu="event.preventDefault();showComicMenu(event,'${entryId}')">
    <div class="manga-cover-wrap">
      <img src="${coverUrl}" class="manga-cover" alt="" loading="lazy" decoding="async"
           onerror="this.parentElement.innerHTML='<div class=placeholder-cover>📖</div>'">
      ${pct > 0 ? `<div class="wk-card-prog"><i style="width:${pct}%"></i></div>` : ''}
    </div>
    <div class="manga-meta-wrapper">
      <div class="title">${escHtml(seriesObj.name)}</div>
      <div class="author">${metaLine}</div>
      ${flatTags ? `<div class="wk-flat-tags">${flatTags}</div>` : ''}
      ${pct > 0 ? `<div class="wk-flat-prog"><span class="wk-flat-prog-track"><i style="width:${pct}%"></i></span><span>读至 ${pct}%</span></div>` : ''}
    </div>
    <span class="wk-flat-chevron" aria-hidden="true">${ico('chevron-right')}</span>
  </div>`;
}

// ── 系列卡分批渲染 ───────────────────────────────────────────
// Hundreds of series cards in one innerHTML used to drop frames on the first paint, so the
// wrap fills 48 at a time and a sentinel pulls the next batch in while the user scrolls.
const SERIES_CARDS_BATCH = 48;

function _disposeSeriesWrap(wrap) {
  if (!wrap) return;
  if (wrap._scObserver) { try { wrap._scObserver.disconnect(); } catch (e) {} wrap._scObserver = null; }
  if (wrap._scSentinel && wrap._scSentinel.parentNode === wrap) wrap._scSentinel.remove();
  wrap._scSentinel = null;
  wrap._scState = null;
}

function _appendSeriesCardsBatch(wrap) {
  const st = wrap._scState;
  if (!st) return;
  const slice = st.list.slice(st.pos, st.pos + SERIES_CARDS_BATCH);
  if (!slice.length) return;
  const isStatic = st.pos > 0;   // later batches scroll in: no entrance replay
  const html = slice.map((s, i) => renderSeriesCard(s, st.pos + i, isStatic)).join('');
  st.pos += slice.length;
  if (wrap._scSentinel && wrap._scSentinel.parentNode === wrap) wrap._scSentinel.insertAdjacentHTML('beforebegin', html);
  else wrap.insertAdjacentHTML('beforeend', html);
  _wireCoverArrival(wrap);
  if (st.pos >= st.list.length && wrap._scObserver) {
    try { wrap._scObserver.disconnect(); } catch (e) {} wrap._scObserver = null;
    if (wrap._scSentinel && wrap._scSentinel.parentNode === wrap) wrap._scSentinel.remove();
  }
}

function renderSeriesCards(multi, wrapId, gridId) {
  const grid = document.getElementById(gridId);
  if (!grid) return;
  let wrap = document.getElementById(wrapId);
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = wrapId;
    wrap.className = 'series-cards-grid';
    grid.parentNode.insertBefore(wrap, grid);
  }
  _disposeSeriesWrap(wrap);
  if (!multi || !multi.length) { wrap.innerHTML = ''; wrap.style.display = 'none'; return; }
  wrap.style.display = 'grid';
  wrap.innerHTML = '';
  const list = multi.slice();
  wrap._scState = { list, pos: 0 };
  wrap._scSentinel = document.createElement('div');
  wrap._scSentinel.className = 'grid-sentinel wk-static';
  wrap._scSentinel.style.height = '1px';
  wrap._scSentinel.style.gridColumn = '1 / -1';
  wrap.appendChild(wrap._scSentinel);
  _appendSeriesCardsBatch(wrap);
  if (wrap._scState && wrap._scState.pos < list.length && 'IntersectionObserver' in window) {
    wrap._scObserver = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) _appendSeriesCardsBatch(wrap);
    }, { rootMargin: '600px' });
    wrap._scObserver.observe(wrap._scSentinel);
  }
}

// 把系列数组拆成「多章（要折叠）」与「单本（照旧平铺）」两组。
// 章名按自然序排，保证第 1 话在最前。
function splitSeriesForCollapse(seriesList, passSet) {
  const multi = [], single = [], seen = new Set();
  for (const s of (seriesList || [])) {
    const items = (s.items || []).filter(c => !passSet || passSet.has(c.id));
    if (!items.length) continue;
    items.sort((a, b) => compareChapterNames(a.name, b.name, s.name));
    if (items.length > 1) {
      multi.push({ name: s.name, count: items.length, items });
      items.forEach(c => seen.add(c.id));
    } else {
      single.push(items[0]);
      seen.add(items[0].id);
    }
  }
  return { multi, single, seen };
}


const seriesNewest = s => Math.max(0, ...s.items.map(c => new Date(c.mtime || 0).getTime()));


// ── 按时间视图：系列卡与单本卡放进同一个网格，按时间倒序交错排列 ──
// 之前是把「系列卡」和「单本」分成两块各自排序，合起来并不是全局时间顺序。
function buildTimeUnits(multi, single, mode = 'time') {
  const units = [];
  for (const s of (multi || [])) units.push({ kind: 'series', name: s.name, count: s.count, items: s.items, sortTitle: s.name || '', t: seriesNewest(s) });
  for (const c of (single || [])) units.push({ kind: 'comic', comic: c, sortTitle: displayTitle(parseMangaMeta(c.name).title || c.name), t: new Date(c.mtime || 0).getTime() });
  if (mode === 'name') units.sort((a, b) => naturalCompare(a.sortTitle, b.sortTitle));
  else units.sort((a, b) => b.t - a.t);
  return units;
}

function buildSeriesUnits(multi, single) {
  const units = [];
  for (const s of (multi || [])) units.push({ kind: 'series', name: s.name, count: s.count, items: s.items });
  for (const c of (single || [])) units.push({ kind: 'comic', comic: c });
  return units;
}

function renderPaginatedCatalog(scope, gridId, continueId, units, continueSource, wrapId) {
  const grid = document.getElementById(gridId);
  if (!grid) return;
  if (wrapId) renderSeriesCards([], wrapId, gridId);
  renderGrid(gridId, continueId, [], continueSource || []);
  ['_gridObserver', '_seriesObserver', '_timeObserver'].forEach(k => {
    if (grid[k]) { try { grid[k].disconnect(); } catch (e) {} grid[k] = null; }
  });
  if (grid._sentinel && grid._sentinel.parentNode === grid) grid._sentinel.remove();
  grid._sentinel = null;
  grid._gstate = null;
  grid._sstate = null;
  grid._ustate = null;

  const list = units || [];
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / LIB_PAGE_SIZE));
  const page = Math.max(1, Math.min(parseInt(libPage[scope], 10) || 1, totalPages));
  libPage[scope] = page;
  libTotalPages[scope] = totalPages;

  if (total === 0) {
    grid.innerHTML = '<div class="empty-state"><p>暂无匹配作品</p></div>';
    renderLibPager(scope, 1, 1, 0);
    return;
  }

  const startIdx = (page - 1) * LIB_PAGE_SIZE;
  const pageUnits = list.slice(startIdx, startIdx + LIB_PAGE_SIZE);
  grid.classList.add('series-container');
  grid.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'series-cards-grid';
  box.innerHTML = pageUnits.map((u, i) => u.kind === 'series'
    ? renderSeriesCard(u, i, false)
    : renderSingleMangaCard(u.comic, i, false)).join('');
  grid.appendChild(box);
  _wireCoverArrival(box);

  if (_pendingRestoreScroll > 0) {
    const targetY = _pendingRestoreScroll;
    _pendingRestoreScroll = 0;
    requestAnimationFrame(() => window.scrollTo(0, targetY));
  }
  renderLibPager(scope, page, totalPages, total);
}

function _buildPageTokens(page, totalPages) {
  if (totalPages <= 7) {
    const out = [];
    for (let i = 1; i <= totalPages; i++) out.push(i);
    return out;
  }
  const set = new Set([1, totalPages, page]);
  if (page - 1 >= 1) set.add(page - 1);
  if (page + 1 <= totalPages) set.add(page + 1);
  if (page <= 3) { set.add(2); set.add(3); set.add(4); }
  if (page >= totalPages - 2) { set.add(totalPages - 3); set.add(totalPages - 2); set.add(totalPages - 1); }
  const sorted = Array.from(set).filter(n => n >= 1 && n <= totalPages).sort((a, b) => a - b);
  const tokens = [];
  let prev = 0;
  for (const n of sorted) {
    if (prev && n - prev > 1) tokens.push('...');
    tokens.push(n);
    prev = n;
  }
  return tokens;
}

function renderLibPager(scope, page, totalPages, totalItems) {
  const pagerId = scope === 'comic' ? 'comicPager' : 'allPager';
  const pager = document.getElementById(pagerId);
  const pageEl = document.getElementById('page-' + scope);

  if (pager) {
    if (totalPages <= 1) {
      pager.innerHTML = '';
      pager.hidden = true;
    } else {
      const start = (page - 1) * LIB_PAGE_SIZE + 1;
      const end = Math.min(page * LIB_PAGE_SIZE, totalItems);
      const tokens = _buildPageTokens(page, totalPages);
      const btns = tokens.map(t => t === '...'
        ? '<span class="lib-pager-ellipsis" aria-hidden="true">…</span>'
        : `<button type="button" class="lib-pager-btn${t === page ? ' active' : ''}" onclick="setLibPage('${scope}',${t})" ${t === page ? 'aria-current="page"' : ''}>${t}</button>`
      ).join('');
      pager.hidden = false;
      pager.innerHTML = `
        <div class="lib-pager-row">
          <button type="button" class="lib-pager-btn lib-pager-nav" ${page <= 1 ? 'disabled' : `onclick="setLibPage('${scope}',${page - 1})"`} aria-label="上一页">‹<span class="lib-pager-label"> 上一页</span></button>
          <div class="lib-pager-nums">${btns}</div>
          <button type="button" class="lib-pager-btn lib-pager-nav" ${page >= totalPages ? 'disabled' : `onclick="setLibPage('${scope}',${page + 1})"`} aria-label="下一页"><span class="lib-pager-label">下一页 </span>›</button>
        </div>
        <div class="lib-pager-meta">
          <span class="lib-pager-summary">第 ${start}–${end} 项 · 共 ${totalItems} 项 · ${page}/${totalPages} 页</span>
          <label class="lib-pager-jump">
            <span>跳至</span>
            <input type="number" inputmode="numeric" min="1" max="${totalPages}" class="lib-pager-input" placeholder="${page}" aria-label="跳转到指定页"
              onkeydown="if(event.key==='Enter'){event.preventDefault();submitLibPageJump('${scope}',this);}">
            <button type="button" class="lib-pager-go" onclick="submitLibPageJump('${scope}',this.previousElementSibling)">跳转</button>
          </label>
        </div>`;
    }
  }

  // Sync top compact pager pill inside both Apple (.sort-bar) and Wenku (.wk-sec-head .wk-sec-row)
  if (!pageEl) return;
  const targets = [
    pageEl.querySelector('.page-content > .sort-bar'),
    pageEl.querySelector('.wk-sec-head[data-wk-head="archive"] .wk-sec-row')
  ].filter(Boolean);
  for (const host of targets) {
    let pill = host.querySelector('.lib-top-pager');
    if (totalPages <= 1) {
      if (pill) pill.remove();
      continue;
    }
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'lib-top-pager';
      host.appendChild(pill);
    }
    pill.innerHTML = `
      <button type="button" class="lib-top-btn" ${page <= 1 ? 'disabled' : `onclick="setLibPage('${scope}',${page - 1})"`} aria-label="上一页">‹</button>
      <button type="button" class="lib-top-ind" onclick="openLibTopJump('${scope}',this)" title="点击输入页码快速跳转">${page} / ${totalPages}</button>
      <button type="button" class="lib-top-btn" ${page >= totalPages ? 'disabled' : `onclick="setLibPage('${scope}',${page + 1})"`} aria-label="下一页">›</button>`;
  }
}

function openLibTopJump(scope, btn) {
  if (!btn || btn.dataset.editing === '1') return;
  const max = libTotalPages[scope] || 1;
  const cur = libPage[scope] || 1;
  btn.dataset.editing = '1';
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.inputMode = 'numeric';
  inp.min = '1';
  inp.max = String(max);
  inp.value = String(cur);
  inp.className = 'lib-top-input';
  inp.setAttribute('aria-label', '输入页码');
  let closed = false;
  const finish = (commit) => {
    if (closed) return;
    closed = true;
    if (commit) {
      const n = parseInt(inp.value, 10);
      if (n >= 1 && n <= max && n !== cur) {
        setLibPage(scope, n);
        return;
      }
    }
    if (scope === 'comic') renderComicGridByTag();
    else renderAllGrid();
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  btn.replaceWith(inp);
  inp.focus();
  inp.select();
}

function submitLibPageJump(scope, inputEl) {
  if (!inputEl) return;
  const raw = parseInt(inputEl.value, 10);
  if (!(raw >= 1)) {
    inputEl.focus();
    return;
  }
  setLibPage(scope, raw);
}

function setLibPage(scope, targetPage, scrollToCatalog = true) {
  const max = libTotalPages[scope] || 1;
  const p = Math.max(1, Math.min(parseInt(targetPage, 10) || 1, max));
  libPage[scope] = p;
  if (scope === 'comic') renderComicGridByTag();
  else renderAllGrid();
  const grid = document.getElementById(scope === 'comic' ? 'comicGrid' : 'allGrid');
  if (grid && !(matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    grid.classList.remove('lib-grid-turn-in');
    void grid.offsetWidth;
    grid.classList.add('lib-grid-turn-in');
    setTimeout(() => grid.classList.remove('lib-grid-turn-in'), 220);
  }
  if (scrollToCatalog) {
    const pageEl = document.getElementById('page-' + scope);
    const anchor = pageEl && (currentDesign === 'wenku'
      ? pageEl.querySelector('.wk-sec-head[data-wk-head="archive"]')
      : pageEl.querySelector('.page-content > .sort-bar'));
    const grid = document.getElementById(scope === 'comic' ? 'comicGrid' : 'allGrid');
    const el = anchor || grid;
    if (el) {
      const y = Math.max(0, window.scrollY + el.getBoundingClientRect().top - 72);
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
  }
}

function appendTimeBatch(grid) {
  const BATCH = 60;
  const st = grid._ustate;
  if (!st || !st.box) return;
  const slice = st.units.slice(st.pos, st.pos + BATCH);
  if (!slice.length) return;
  const isStatic = st.pos > 0;   // only the first batch plays the entrance animation
  const html = slice.map((u, i) => u.kind === 'series'
    ? renderSeriesCard(u, st.pos + i, isStatic)
    : renderSingleMangaCard(u.comic, st.pos + i, isStatic)).join('');
  st.pos += slice.length;
  st.box.insertAdjacentHTML('beforeend', html);
  _wireCoverArrival(st.box);
}

function renderTimeUnits(gridId, continueId, units, continueSource) {
  const grid = document.getElementById(gridId);
  if (!grid) return;
  // 先让 renderGrid 画「继续阅读」英雄卡（传空 series，它只渲染头顶那块，标记不变）
  renderGrid(gridId, continueId, [], continueSource || []);
  ['_gridObserver', '_timeObserver'].forEach(k => { if (grid[k]) { try { grid[k].disconnect(); } catch (e) {} grid[k] = null; } });
  if (grid._sentinel && grid._sentinel.parentNode === grid) grid._sentinel.remove();
  grid.innerHTML = '';
  if (!units.length) return;
  grid.classList.add('series-container');
  const box = document.createElement('div');
  box.className = 'series-cards-grid';
  grid.appendChild(box);
  grid._ustate = { units, pos: 0, box };
  grid._sentinel = document.createElement('div');
  grid._sentinel.className = 'grid-sentinel';
  grid._sentinel.style.height = '1px';
  grid.appendChild(grid._sentinel);
  appendTimeBatch(grid);
  if (!grid._timeObserver && 'IntersectionObserver' in window) {
    grid._timeObserver = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) appendTimeBatch(grid);
    }, { rootMargin: '600px' });
  }
  if (grid._timeObserver) grid._timeObserver.observe(grid._sentinel);
}

function renderAllGrid() {
  const grid = document.getElementById('allGrid');
  if (!grid) return;
  document.querySelectorAll('#page-all .sort-chip, #page-all .wk-seg-btn[data-sort], #page-all .wk-inline-tab[data-sort]').forEach(b => b.classList.toggle('active', b.dataset.sort === allSortMode));

  let filtered = (allSeries.all || []).flatMap(s => s.items || []);
  if (activeFilters.size > 0) {
    filtered = filtered.filter(c => {
      const items = [...(c.tags || []), ...(c.authors || [])];
      return Array.from(activeFilters).every(f => items.includes(f));
    });
  }

  const pass = new Set(filtered.map(c => c.id));
  const { multi, single, seen } = splitSeriesForCollapse(allSeries.all, pass);

  if (allSortMode !== 'time' && allSortMode !== 'name') {
    for (const c of filtered) if (!seen.has(c.id)) single.push(c);
  }
  const units = (allSortMode === 'time' || allSortMode === 'name')
    ? buildTimeUnits(multi, single, allSortMode)
    : buildSeriesUnits(multi, single);
  renderPaginatedCatalog('all', 'allGrid', 'continueAll', units, filtered, 'allSeriesWrap');
}

// 「今日添加」「最近添加」这类按时间铺开的列表，也要按系列折叠。
// 不然刚下完一部 79 话的漫画，这一栏就被同一部作品的章节占满一屏。
function collapseItemsBySeries(items) {
  const groups = [];
  const idx = new Map();
  for (const c of items) {
    const named = c.series && c.series !== '未分类';
    const key = named ? 'S:' + c.series : 'I:' + c.id;
    let g = idx.get(key);
    if (!g) {
      g = { name: named ? c.series : (c.name || ''), count: 0, items: [] };
      groups.push(g);
      idx.set(key, g);
    }
    g.items.push(c);
  }
  for (const g of groups) {
    // 角标用系列在全库的卷数；这里只拿到最近 100 条，用局部条数会少算。
    g.count = g.items[0].seriesCount || g.items.length;
    g.items.sort((a, b) => compareChapterNames(a.name, b.name, g.name));
  }
  return groups;
}

function showRecentSection(items, label) {
  const pageAll = document.getElementById('page-all');
  if (!pageAll) return;
  if (!items.length) { $('recentSection')?.remove(); return; }
  let sec = document.getElementById('recentSection');
  if (!sec) {
    sec = document.createElement('section');
    sec.id = 'recentSection';
    sec.style.marginBottom = '24px';
    const pc = pageAll.querySelector('.page-content');
    if (pc) pc.querySelector('.recommend-strip').after(sec);
  }
  const title = label || '最近添加';
  const groups = collapseItemsBySeries(items);
  const html = '<h2 class="section-title">' + title + '</h2><div class="library-grid">' +
    groups.map((g, i) => (g.items.length > 1
      ? renderSeriesCard(g, i)
      : renderComicCard(g.items[0], i * 0.03))).join('') + '</div>';
  sec.innerHTML = html;
  setTimeout(loadPdfCovers, 300);
}

// ── 立体书架 · ArchiveFileCarousel（Wenku8 档案风）─────────────────────
// 渲染与几何都在 wenku-wave.js（移植自 Wenku8_Flutter archive_wave.dart）；
// 这里只负责：挑书 → 整理成档案盒视图模型 → 调 WenkuWave.render。
const SHELF_MAX_BOOKS = 60;
const SHELF_RANDOM_BOOKS = 40;
const shelfSourceByScope = { comic: 'latest', novel: 'latest', all: 'latest' };
const shelfRecCache = Object.create(null);
const shelfRecLoading = Object.create(null);
const shelfRecError = Object.create(null);

function _shelfSeries(scope) {
  return scope === 'all' ? (allSeries.all || []) : (allSeries[scope] || []);
}

function _activeShelfFilterLabel(scope) {
  if (scope === 'comic') return selectedTag || '';
  if (scope === 'novel') return selectedNovelTag || '';
  if (scope === 'all' && activeFilters.size > 0) return Array.from(activeFilters).join(' · ');
  return '';
}

function _filteredShelfGroups(scope) {
  return _shelfSeries(scope).map(s => {
    let items = (s.items || []).filter(c => !c.missing);
    if (scope === 'comic' && selectedTag) items = items.filter(c => (c.tags || []).includes(selectedTag));
    else if (scope === 'novel' && selectedNovelTag) items = items.filter(c => (c.tags || []).includes(selectedNovelTag));
    else if (scope === 'all' && activeFilters.size > 0) {
      items = items.filter(c => {
        const allF = [...(c.tags || []), ...(c.authors || [])];
        return Array.from(activeFilters).every(f => allF.includes(f));
      });
    }
    return { s, items };
  }).filter(g => g.items.length > 0);
}

// 多源虚拟化选书：latest（最新入库 60）/ reading（在读 60）/ random（随机漫游 40）/ bookmarked（收藏 60）
function _shelfPickBooks(scope, mode) {
  const m = mode || shelfSourceByScope[scope] || 'latest';
  const groups = _filteredShelfGroups(scope);
  const flat = groups.flatMap(g => g.items);
  const groupOf = new Map();
  for (const g of groups) for (const c of g.items) groupOf.set(c.id, g);
  const wrap = c => {
    const g = groupOf.get(c.id);
    return { book: c, seriesName: g ? g.s.name : '', seriesCount: g ? (g.s.count ?? g.items.length) : 1 };
  };
  const mtimeMs = c => new Date(c.mtime || 0).getTime() || 0;

  if (m === 'reading') {
    return flat.filter(c => c.progress && c.progress.page > 0)
      .sort((a, b) => new Date(b.progress.updatedAt || 0) - new Date(a.progress.updatedAt || 0))
      .slice(0, SHELF_MAX_BOOKS)
      .map(wrap);
  }

  if (m === 'bookmarked') {
    return flat.filter(c => c.bookmarked)
      .sort((a, b) => mtimeMs(b) - mtimeMs(a))
      .slice(0, SHELF_MAX_BOOKS)
      .map(wrap);
  }

  if (m === 'recommend') {
    const cached = shelfRecCache[scope];
    if (!cached || !Array.isArray(cached.ids) || !cached.ids.length) return [];
    const filterSet = _activeShelfFilterLabel(scope) ? new Set(flat.map(x => x.id)) : null;
    const out = [];
    for (const id of cached.ids) {
      const item = comicsById.get(id);
      if (!item || item.missing) continue;
      if (filterSet && !filterSet.has(item.id)) continue;
      out.push(wrap(item));
    }
    return out;
  }

  // 默认 latest：每系列取最新一卷按 mtime 倒序保证多样性；若不足 60 册再按 mtime 补足其余卷
  const reps = groups.map(g => {
    let best = g.items[0], bestT = mtimeMs(best);
    for (let i = 1; i < g.items.length; i++) {
      const t = mtimeMs(g.items[i]);
      if (t > bestT) { best = g.items[i]; bestT = t; }
    }
    return { book: best, seriesName: g.s.name, seriesCount: g.s.count ?? g.items.length, t: bestT };
  }).sort((a, b) => b.t - a.t);
  const out = reps.slice(0, SHELF_MAX_BOOKS).map(({ book, seriesName, seriesCount }) => ({ book, seriesName, seriesCount }));
  if (out.length < SHELF_MAX_BOOKS && flat.length > out.length) {
    const used = new Set(out.map(e => e.book.id));
    const rest = flat.filter(c => !used.has(c.id)).sort((a, b) => mtimeMs(b) - mtimeMs(a));
    for (const c of rest) {
      if (out.length >= SHELF_MAX_BOOKS) break;
      out.push(wrap(c));
    }
  }
  return out;
}

async function loadShelfRecommendations(scope, shuffle = false) {
  const prev = shelfRecCache[scope];
  if (!shuffle && prev && prev.version === lastLibVersion && Array.isArray(prev.ids) && prev.ids.length) {
    renderArchiveShelf(scope);
    return;
  }
  const seq = nextSeq('shelfRec_' + scope);
  shelfRecLoading[scope] = true;
  shelfRecError[scope] = '';
  if (shelfSourceByScope[scope] === 'recommend') renderArchiveShelf(scope);
  try {
    const token = (shuffle && prev && prev.token) ? prev.token : null;
    const batch = await ComicAPI.getRecommendations(scope, token);
    if (isStale('shelfRec_' + scope, seq)) return;
    shelfRecCache[scope] = {
      ids: Array.isArray(batch.ids) ? batch.ids : [],
      token: batch.token || '',
      canShuffle: !!batch.canShuffle,
      version: batch.version || lastLibVersion || '',
      counts: batch.counts || {},
    };
  } catch (err) {
    if (isStale('shelfRec_' + scope, seq)) return;
    shelfRecError[scope] = '推荐加载失败，请重试';
  } finally {
    if (!isStale('shelfRec_' + scope, seq)) {
      shelfRecLoading[scope] = false;
      if (shelfSourceByScope[scope] === 'recommend' && currentDesign === 'wenku') {
        renderArchiveShelf(scope);
      }
    }
  }
}

function setShelfSource(scope, mode) {
  if (mode === 'random') mode = 'recommend';
  if (!['latest', 'recommend', 'reading', 'bookmarked'].includes(mode)) return;
  shelfSourceByScope[scope] = mode;
  if (mode === 'recommend') {
    const cached = shelfRecCache[scope];
    if (!cached || cached.version !== lastLibVersion || !cached.ids || !cached.ids.length) {
      loadShelfRecommendations(scope, false);
      return;
    }
  }
  renderArchiveShelf(scope);
}

function shuffleShelf(scope) {
  shelfSourceByScope[scope] = 'recommend';
  loadShelfRecommendations(scope, true);
}

function _shelfBookFacts(entry, scope) {
  const b = entry.book;
  const meta = parseMangaMeta(b.name || '');
  const isNovel = (b.type || (scope === 'novel' ? 'novel' : 'comic')) === 'novel';
  const p = b.progress || null;
  const pct = (p && p.totalPages > 0) ? Math.round((p.page / p.totalPages) * 100) : 0;
  let progressText = '';
  const hasTotal = !!(p && p.totalPages > 0);
  if (entry.seriesCount > 1) {
    progressText = `系列共 ${entry.seriesCount} 卷` + (pct > 0 ? ` · 读至 ${pct}%` : '');
  } else if (pct > 0 && hasTotal) {
    progressText = isNovel ? `第 ${p.page} / ${p.totalPages} 章` : `第 ${p.page} / ${p.totalPages} 页`;
  } else if (hasTotal) {
    progressText = isNovel ? `共 ${p.totalPages} 章` : `共 ${p.totalPages} 页`;
  }
  return {
    title: displayTitle(meta.title || b.name || ''),
    author: (b.authors || []).slice(0, 2).join('、') || meta.author || '',
    isNovel, pct, progressText
  };
}

function _shelfHost(scope) {
  return $('archiveShelf' + scope.charAt(0).toUpperCase() + scope.slice(1));
}

// 每册档案盒的视图模型：标题 / 作者 / 封面 / 副标 / 标签 / 阅读进度。
function _waveEntries(scope) {
  return _shelfPickBooks(scope).map(entry => {
    const b = entry.book;
    const f = _shelfBookFacts(entry, scope);
    const status = entry.seriesCount > 1 ? `全 ${entry.seriesCount} 卷` : (f.isNovel ? '小说' : '单卷');
    const progressText = (f.pct > 0 ? `阅读进度 ${f.pct}% · ` : '') + f.progressText;
    return {
      id: b.id,
      title: f.title,
      author: f.author,
      cover: b.missing ? '' : ComicAPI.getCoverUrl(b.id, b.coverV),
      status,
      tags: (b.tags || []).slice(0, 6),
      progressText,
      pct: f.pct,
      readLabel: f.pct > 0 ? '继续阅读' : '开始阅读',
    };
  });
}

function renderArchiveShelf(scope) {
  const host = _shelfHost(scope);
  if (!host) return;
  if (currentDesign !== 'wenku' || !window.WenkuWave) {
    if (window.WenkuWave) window.WenkuWave.destroy(scope);
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  let mode = shelfSourceByScope[scope] || 'latest';
  if (mode === 'random') mode = 'recommend';
  const entries = _waveEntries(scope);
  const groups = _filteredShelfGroups(scope);
  const poolTotal = groups.reduce((n, g) => n + g.items.length, 0);
  const filterLabel = _activeShelfFilterLabel(scope);
  const clearFn = scope === 'comic' ? 'clearTagFilter()' : (scope === 'novel' ? 'clearNovelTagFilter()' : 'clearFilters()');
  const recBusy = !!shelfRecLoading[scope];
  const recErr = shelfRecError[scope] || '';
  const recBatch = shelfRecCache[scope];
  const canShuffle = mode === 'recommend' && ((recBatch && recBatch.canShuffle) || recErr);
  const emptyMap = {
    latest: filterLabel ? `标签「${filterLabel}」下暂无书籍` : '书架暂无藏书',
    recommend: recBusy ? '正在根据阅读偏好挑选推荐书目…' : (recErr || (filterLabel ? `标签「${filterLabel}」下暂无推荐书目` : '暂无可推荐的未读书目')),
    reading: '还没有正在阅读的书籍，翻开一本试试',
    bookmarked: '还没有收藏书籍，详情页点收藏即可加入',
  };
  host._shelfEntries = entries;
  host._shelfTotal = poolTotal;
  host._shelfMode = mode;
  host.hidden = false;

  const tabsHtml = `<div class="wk-inline-controls" style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:100%;">
    <div class="wk-seg" role="tablist" aria-label="立体书架数据源">
      <button type="button" class="wk-seg-btn${mode === 'latest' ? ' active' : ''}" data-shelf-src="latest" onclick="setShelfSource('${scope}','latest')">最新入库</button>
      <button type="button" class="wk-seg-btn${mode === 'recommend' ? ' active' : ''}" data-shelf-src="recommend" onclick="setShelfSource('${scope}','recommend')">为你推荐</button>
      <button type="button" class="wk-seg-btn${mode === 'reading' ? ' active' : ''}" data-shelf-src="reading" onclick="setShelfSource('${scope}','reading')">正在阅读</button>
      <button type="button" class="wk-seg-btn${mode === 'bookmarked' ? ' active' : ''}" data-shelf-src="bookmarked" onclick="setShelfSource('${scope}','bookmarked')">收藏</button>
    </div>
    ${canShuffle ? `<button type="button" class="wk-inline-action" data-act="shuffle-rec" ${recBusy ? 'disabled' : ''} onclick="shuffleShelf('${scope}')">${recBusy ? '换批中…' : (recErr ? '重试' : '↻ 换一批')}</button>` : ''}
    ${filterLabel ? `<button type="button" class="wk-inline-action" onclick="${clearFn}" title="清除标签筛选">${escHtml(filterLabel)} ×</button>` : ''}
  </div>`;

  host.innerHTML = `<div class="wk-sec-head"><div class="wk-sec-row"><div class="wk-sec-title-wrap"><h2 class="wk-sec-title">立体书架</h2><span class="wk-sec-count">${entries.length} / ${poolTotal} 册</span></div>${tabsHtml}</div></div>`;
  window.WenkuWave.render(host, entries, scope, {
    maxBooks: SHELF_MAX_BOOKS,
    sourceMode: mode,
    emptyText: emptyMap[mode],
    onOpen: entry => openComicById(entry.id),
    onRead: entry => openReaderById(entry.id),
  });
}

let rankData = null;
let rankMode = 'weekly';

async function loadRanking(mode) {
  rankMode = mode || 'weekly';
  const tw = document.getElementById('rankTabWeek');
  const ta = document.getElementById('rankTabAll');
  if (tw) tw.classList.toggle('active', rankMode === 'weekly');
  if (ta) ta.classList.toggle('active', rankMode === 'allTime');
  try {
    const res = await fetch('/api/ranking', { headers: { 'X-Requested-With': 'comic-reader' } });
    rankData = await res.json();
  } catch { rankData = { weekly: [], allTime: [] }; }
  renderRanking();
}

function switchRankTab(mode) {
  rankMode = mode;
  document.getElementById('rankTabWeek').classList.toggle('active', mode === 'weekly');
  document.getElementById('rankTabAll').classList.toggle('active', mode === 'allTime');
  loadRanking(mode);
}

function renderRanking() {
  const list = rankData?.[rankMode] || [];
  const el = document.getElementById('rankingList');
  if (!list.length) { el.innerHTML = '<div class="empty-state"><p>暂无数据</p><p class="hint">阅读后即可上榜</p></div>'; return; }
  el.innerHTML = list.map((item, i) => `
    <div class="rank-item" onclick="openComicById('${item.id}')">
      <div class="rank-num ${i < 3 ? 'top' + (i + 1) : ''}">${currentDesign === 'wenku' ? String(i + 1).padStart(2, '0') : i + 1}</div>
      <div class="rank-cover"><img src="${ComicAPI.getCoverUrl(item.id, item.coverV)}" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 48 48%22><rect fill=%22%23333%22 width=%2248%22 height=%2248%22/><path fill=%22none%22 stroke=%22%23888%22 stroke-width=%221.8%22 stroke-linejoin=%22round%22 d=%22M24 19c-2-1.5-4-2-6-2h-2v14h2c2 0 4 .5 6 2 2-1.5 4-2 6-2h2V17h-2c-2 0-4 .5-6 2zM24 19v14%22/></svg>'"></div>
      <div class="rank-info">
        <div class="rank-title">${escHtml(item.name.slice(0, 35))}</div>
        <div class="rank-meta">${ico('heart', 'fill')} ${item.likes || 0} · ${ico('eye')} ${item.views || 0}</div>
      </div>
    </div>`).join('');
}

async function toggleLikeFromReader(comicId) {
  try {
    await fetch(`/api/comic/${comicId}/like`, { method: 'POST', headers: { 'X-Requested-With': 'comic-reader' } });
  } catch {}
}

let searchTimer = null;
let recentSearches = JSON.parse(localStorage.getItem('fn_recent_searches') || '[]');

function renderRecentSearches() {
  const el = document.getElementById('recentSearches');
  if (!el) return;
  el.innerHTML = recentSearches.length > 0
    ? recentSearches.slice(0, 10).map(q => `<span class="recent-search-item" onclick="performSearch('${escHtml(q).replace(/'/g, "\\'")}')">${escHtml(q)}</span>`).join('')
    : '<span style="color:var(--text-tertiary);font-size:13px">搜索漫画、小说、作者或标签</span>';
}

function clearSearch() {
  const inp = document.getElementById('searchInput');
  if (inp) inp.value = '';
  document.getElementById('searchClear').style.display = 'none';
  document.getElementById('searchResults').style.display = 'none';
  document.getElementById('searchInitial').style.display = 'block';
  document.getElementById('searchEmpty').style.display = 'none';
}

function onSearch() {
  clearTimeout(searchTimer);
  const q = document.getElementById('searchInput').value.trim();
  document.getElementById('searchClear').style.display = q ? 'flex' : 'none';
  if (!q) {
    document.getElementById('searchResults').style.display = 'none';
    document.getElementById('searchInitial').style.display = 'block';
    document.getElementById('searchEmpty').style.display = 'none';
    return;
  }
  searchTimer = setTimeout(() => performSearch(q), 300);
}

async function performSearch(q) {
  document.getElementById('searchInput').value = q;
  document.getElementById('searchClear').style.display = 'flex';
  document.getElementById('searchInitial').style.display = 'none';
  document.getElementById('searchEmpty').style.display = 'none';
  document.getElementById('searchResults').style.display = 'block';
  document.getElementById('searchGrid').innerHTML = renderSkeletonHtml(4);

  const seq = nextSeq('search');
  try {
    const results = await ComicAPI.search(q);
    // A newer keystroke already started another search; drop this response.
    if (isStale('search', seq)) return;
    if (results.length === 0) {
      document.getElementById('searchResults').style.display = 'none';
      document.getElementById('searchEmpty').style.display = 'flex';
    } else {
      document.getElementById('searchGrid').innerHTML = results.map((c, i) => renderComicCard(c, i * 0.04, false, true)).join('');
      setTimeout(loadPdfCovers, 500);
    }
    recentSearches = [q, ...recentSearches.filter(s => s !== q)].slice(0, 10);
    localStorage.setItem('fn_recent_searches', JSON.stringify(recentSearches));
  } catch (err) {
    if (err.message === '登录已过期') return;
    document.getElementById('searchGrid').innerHTML = '<div class="empty-state"><p>搜索失败</p></div>';
  }
}

async function loadShelves() {
  try {
    userShelves = await ComicAPI.getShelves();
    renderShelvesPanel();
  } catch {}
}

function renderShelvesPanel() {
  const el = document.getElementById('shelvesList');
  if (!el) return;
  if (userShelves.length === 0) {
    el.innerHTML = '<div class="empty-state"><p>还没有自定义书架</p><p class="hint">长按漫画封面 → 新建书架</p></div>';
    return;
  }
  el.innerHTML = userShelves.map(s => `
    <div class="shelf-item" onclick="openShelf('${s.id}')">
      <div class="shelf-previews">${(s.previews || []).map(p => `<div class="shelf-preview-cover">${p.hasCover ? `<img src="${ComicAPI.getCoverUrl(p.id, p.coverV)}" alt="">` : ico('book')}</div>`).join('')}</div>
      <div class="shelf-name">${escHtml(s.name)}</div>
      <div class="shelf-count">${s.itemCount} 本</div>
    </div>
  `).join('');
}

async function addToShelf(shelfId, comicId) {
  await ComicAPI.updateShelf(shelfId, { addItem: comicId });
  document.querySelector('.context-menu')?.remove();
  await loadShelves();
}

function showCreateShelf(comicId) {
  const name = prompt('书架名称：');
  if (!name) return;
  (async () => {
    const res = await ComicAPI.createShelf(name);
    if (res.id && comicId) await ComicAPI.updateShelf(res.id, { addItem: comicId });
    document.querySelector('.context-menu')?.remove();
    await loadShelves();
  })();
}

async function openShelf(id) {
  try {
    const shelf = await ComicAPI.getShelf(id);
    const items = shelf.items || [];
    document.getElementById('shelvesList').innerHTML = '';
    const section = document.getElementById('shelvesContent');
    if (section) {
      section.innerHTML = `<h2>${escHtml(shelf.name)}</h2><div class="library-grid">${items.map((c, i) => renderComicCard(c, i * 0.03)).join('')}</div>`;
    }
  } catch {}
}

// Flip the star on every card showing this book, in place.
function _refreshBookmarkBadge(id, on) {
  const cards = document.querySelectorAll(`.manga-card[onclick*="'${id}'"]`);
  cards.forEach(card => {
    const wrap = card.querySelector('.manga-cover-wrap');
    if (!wrap) return;
    let badge = wrap.querySelector('.badge-bookmark');
    if (on && !badge) {
      wrap.insertAdjacentHTML('beforeend', '<div class="badge-bookmark">' + ico('star', 'fill') + '</div>');
    } else if (!on && badge) {
      badge.remove();
    }
  });
  return cards.length;
}

// 收藏只改这一本书：就地翻转内存状态和角标，进度表后台刷新，绝不重拉整库。
async function toggleBookmarkComic(id) {
  const comic = comicsById.get(id);
  const prev = !!(comic && comic.bookmarked);
  if (comic) comic.bookmarked = !prev;
  _refreshBookmarkBadge(id, !prev);
  document.querySelector('.context-menu')?.remove();

  let ok = false;
  try {
    const r = await ComicAPI.toggleBookmark(id);
    ok = !(r && r.error);
// The server's entry is the truth when it states one.
    if (ok && r && typeof r.bookmarked === 'boolean' && comic) comic.bookmarked = r.bookmarked;
  } catch (e) { ok = false; }

  if (!ok) {
    if (comic) comic.bookmarked = prev;
    _refreshBookmarkBadge(id, prev);
    toast('收藏操作失败，请重试');
    return;
  }
  const now = !!(comic && comic.bookmarked);
  _refreshBookmarkBadge(id, now);
  toast(now ? '已加入收藏' : '已取消收藏');
// 我的 → 收藏 列表：取消后那张卡直接退场，不必重新拉三份接口。
  if (!now && currentTab === 'profile') {
    const card = document.querySelector(`#profileContent .manga-card[onclick*="'${id}'"]`);
    if (card) card.remove();
  }
// Background resync keeps progress / bookmark flags consistent without touching the grid.
  _resyncProgressIntoMemory().catch(() => {});
}

let flipSourceMeta = null;

function _findLiveSourceCover(meta, targetTab) {
  if (!meta || !meta.id) return null;
  const page = document.getElementById('page-' + (targetTab || meta.tab || 'comic'));
  if (!page) return null;
  if (meta.fromWaveShelf) {
    const escaped = (window.CSS && CSS.escape) ? CSS.escape(meta.id) : meta.id;
    const wc = page.querySelector(`.wk-wave-vol[data-book-id="${escaped}"] .wk-vol-cover`);
    if (wc) return wc;
  }
  const card = page.querySelector(`.manga-card[onclick*="'${meta.id}'"]`);
  if (card) return card.querySelector('.manga-cover-wrap') || card.querySelector('.manga-cover') || card;
  return null;
}

function openComicById(id, triggerEl) {
  const comic = comicsById.get(id);
  if (!comic) return;

  const activeScope = currentTab || 'comic';
  const scopePage = document.getElementById('page-' + activeScope);
  let srcCard = triggerEl ? triggerEl.closest('.manga-card') : null;
  let fromWaveShelf = !!(triggerEl && triggerEl.closest && triggerEl.closest('.wk-wave'));
  let srcCoverEl = srcCard ? (srcCard.querySelector('.manga-cover-wrap') || srcCard.querySelector('.manga-cover') || srcCard) : null;

  if (!srcCoverEl && scopePage) {
    const waveFocus = scopePage.querySelector(`.wk-wave-vol.is-focus[data-book-id="${id}"] .wk-vol-cover, .wk-wave-vol[data-book-id="${id}"] .wk-vol-cover`);
    if (waveFocus && waveFocus.getBoundingClientRect().width > 0) {
      srcCoverEl = waveFocus;
      fromWaveShelf = true;
    } else {
      srcCard = scopePage.querySelector(`.manga-card[onclick*="'${id}'"]`);
      if (srcCard) srcCoverEl = srcCard.querySelector('.manga-cover-wrap') || srcCard.querySelector('.manga-cover') || srcCard;
    }
  }

  flipSourceMeta = { id, fromWaveShelf, tab: activeScope };
  const firstRect = (srcCoverEl && srcCoverEl.getBoundingClientRect().width > 0)
    ? srcCoverEl.getBoundingClientRect()
    : null;
  const hasCoverFlight = !!(firstRect && firstRect.width > 0);

  fetch(`/api/comic/${id}/view`, { method: 'POST', headers: { 'X-Requested-With': 'comic-reader' } }).catch(() => {});
  detailBackPage = activeScope;
  detailBackTag = selectedTag;
  detailBackScroll = window.scrollY || document.documentElement.scrollTop || 0;
  currentDetailComic = comic;

  renderDetail(comic);
  switchPage('detail', { transition: 'push', hasCoverFlight });

  if (hasCoverFlight) {
    const destCover = document.querySelector('#page-detail .detail-cover');
    const detailPage = document.getElementById('page-detail');
    if (destCover) {
      const lastRect = _untranslatedRect(destCover, detailPage);
      runFlipAnimation(firstRect, lastRect, ComicAPI.getCoverUrl(comic.id, comic.coverV), destCover, { fromOblique: fromWaveShelf });
    }
  }
}

let _activeFlipCleanup = null;

function _animateCoverFlip(firstRect, lastRect, coverUrl, targetEl, fromRadius, toRadius, onDone, opts = {}) {
  if (_activeFlipCleanup) _activeFlipCleanup();
  if (!firstRect || !lastRect || !firstRect.width || !lastRect.width || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    if (onDone) onDone();
    return;
  }

  const returning = !!opts.returning;
  const fromOblique = !!opts.fromOblique;
  const toOblique = !!opts.toOblique;
  const duration = opts.duration || (returning ? 420 : 520);
  const isWenku = document.documentElement.getAttribute('data-design') === 'wenku';
  const r0 = isWenku ? 4 : fromRadius;
  const r1 = isWenku ? 4 : toRadius;

  targetEl.style.opacity = '0';
  const baseW = Math.max(1, Math.max(firstRect.width, lastRect.width));
  const baseH = Math.max(1, Math.max(firstRect.height, lastRect.height));
  const fixedRadius = `${Math.round((r0 + r1) * 0.5)}px`;

  const shadowEl = document.createElement('div');
  shadowEl.className = 'flip-shadow-proxy';
  shadowEl.style.width = `${baseW.toFixed(2)}px`;
  shadowEl.style.height = `${baseH.toFixed(2)}px`;
  shadowEl.style.borderRadius = fixedRadius;

  const ghost = document.createElement('div');
  ghost.className = 'flip-ghost-proxy';
  ghost.style.backgroundImage = `url("${coverUrl}")`;
  ghost.style.left = '0px';
  ghost.style.top = '0px';
  ghost.style.width = `${baseW.toFixed(2)}px`;
  ghost.style.height = `${baseH.toFixed(2)}px`;
  ghost.style.borderRadius = fixedRadius;
  ghost.style.transformOrigin = 'center center';
  ghost.style.willChange = 'transform';

  const sheenEl = document.createElement('div');
  sheenEl.className = 'flip-paper-sheen';
  ghost.appendChild(sheenEl);

  const cx0 = firstRect.left + firstRect.width * 0.5;
  const cy0 = firstRect.top + firstRect.height * 0.5;
  const cx1 = lastRect.left + lastRect.width * 0.5;
  const cy1 = lastRect.top + lastRect.height * 0.5;
  const dist = Math.hypot(cx1 - cx0, cy1 - cy0);
  const maxLift = 26 + Math.min(28, dist * 0.055);
  const rollSign = cx1 >= cx0 ? 1 : -1;

  let rafId = 0;
  let settled = false;
  const tStart = performance.now();

  const smooth = (v) => { const x = Math.max(0, Math.min(1, v)); return x * x * (3 - 2 * x); };
  const easeInOutCubic = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);

  // Wenku8 PaperFlightPose 三段纸页编排（纯 GPU transform，每帧零 width/height 重排）：
  // 1) 原地揭起离面 + 投影分离  2) 弧线腾空 + 3D 纸面旋正/高光扫过  3) 对角压实落地
  const applyFrame = (raw) => {
    const peel = smooth((raw - 0.02) / 0.16);
    const land = smooth((raw - 0.66) / 0.34);
    const floatF = peel * (1 - land);
    const travel = returning
      ? easeOutCubic(Math.max(0, Math.min(1, raw / 0.84)))
      : easeInOutCubic(Math.max(0, Math.min(1, (raw - 0.08) / 0.70)));

    const w = firstRect.width + (lastRect.width - firstRect.width) * travel;
    const h = firstRect.height + (lastRect.height - firstRect.height) * travel;
    const liftScale = 1 + 0.095 * floatF;
    const sx = (w / baseW) * liftScale;
    const sy = (h / baseH) * liftScale;
    const cx = cx0 + (cx1 - cx0) * travel;
    const cy = cy0 + (cy1 - cy0) * travel - maxLift * floatF;

    const tx = cx - baseW * 0.5;
    const ty = cy - baseH * 0.5;

    // 从 3D 书架斜轴测封面平滑旋正为正面封面（返回时平滑旋回书架斜角）
    let obF = 0;
    if (fromOblique && !returning) obF = 1 - easeOutCubic(Math.min(1, raw / 0.62));
    else if (toOblique && returning) obF = easeInOutCubic(Math.max(0, (raw - 0.36) / 0.64));
    const obSkewY = -14 * obF;
    const obRotY = -26 * obF;

    const rotX = (returning ? -10.5 : 12.5) * floatF;
    const rotY = obRotY + rollSign * (returning ? -8 : 10) * floatF;
    const rotZ = rollSign * (returning ? -3.0 : 3.4) * floatF;

    ghost.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) perspective(880px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(${rotZ.toFixed(2)}deg) skewY(${obSkewY.toFixed(2)}deg) scale3d(${sx.toFixed(4)}, ${sy.toFixed(4)}, 1)`;

    const shX = tx + rollSign * 7 * floatF;
    const shY = ty + 20 * floatF + 4;
    shadowEl.style.transform = `translate3d(${shX.toFixed(2)}px, ${shY.toFixed(2)}px, 0) scale3d(${(sx * 0.96).toFixed(4)}, ${(sy * 0.96).toFixed(4)}, 1)`;
    shadowEl.style.opacity = (0.52 * floatF).toFixed(3);

    const sheenPct = -115 + raw * 245;
    sheenEl.style.transform = `translate3d(${sheenPct.toFixed(1)}%, 0, 0)`;
    sheenEl.style.opacity = (0.42 * floatF).toFixed(3);
  };

  // Paint frame 0 synchronously BEFORE mounting so ghost never flashes at (0, 0)
  applyFrame(0);
  document.body.appendChild(shadowEl);
  document.body.appendChild(ghost);

  const finish = () => {
    if (settled) return;
    settled = true;
    clearTimeout(safetyTimer);
    cancelAnimationFrame(rafId);
    if (_activeFlipCleanup === finish) _activeFlipCleanup = null;
    targetEl.style.opacity = '';
    shadowEl.remove();
    ghost.remove();
    if (onDone) onDone();
  };
  const safetyTimer = setTimeout(finish, duration + 90);
  _activeFlipCleanup = finish;

  const tick = (now) => {
    if (settled) return;
    const raw = Math.min(1, Math.max(0, (now - tStart) / duration));
    applyFrame(raw);
    if (raw >= 1) {
      finish();
    } else {
      rafId = requestAnimationFrame(tick);
    }
  };
  rafId = requestAnimationFrame(tick);
}

function runFlipAnimation(firstRect, lastRect, coverUrl, destElement, extra = {}) {
  _animateCoverFlip(firstRect, lastRect, coverUrl, destElement, 12, 14, null, { returning: false, duration: 520, ...extra });
}

// One back behaviour for every in-page back button, and it never touches history.back().
function navigateBack(fallbackTab, after, navOpts = {}) {
  switchPage(fallbackTab || 'comic', { replace: true, isBack: true, transition: 'pop', ...navOpts });
  if (after) after();
}

function showDetailBack(extraOpts = {}) {
  const detailPage = document.getElementById('page-detail');
  const currentDetailCover = document.querySelector('#page-detail .detail-cover');
  const meta = flipSourceMeta;
  flipSourceMeta = null;

  const firstRect = (currentDetailCover && currentDetailComic)
    ? _untranslatedRect(currentDetailCover, detailPage)
    : null;
  const coverUrl = currentDetailComic ? ComicAPI.getCoverUrl(currentDetailComic.id, currentDetailComic.coverV) : '';

  const targetPreview = detailBackPage || 'comic';
  const canKeepPreview = _HEAVY_TABS.has(targetPreview) && _hydratedHeavyTab === targetPreview && !window._libraryNeedsRefresh;
  const hasCoverFlight = !!(firstRect && firstRect.width && meta && coverUrl && canKeepPreview && !(extraOpts && extraOpts.startDx > 0));

  executeNormalBack((targetTab) => {
    if (!firstRect || !firstRect.width || !meta || !coverUrl) return;
    const launch = () => {
      const targetPage = document.getElementById('page-' + targetTab);
      const coverWrap = _findLiveSourceCover(meta, targetTab);
      if (!coverWrap) return;
      const lastRect = _untranslatedRect(coverWrap, targetPage);
      if (!lastRect.width || lastRect.bottom < 0 || lastRect.top > window.innerHeight) return;
      _animateCoverFlip(firstRect, lastRect, coverUrl, coverWrap, 14, 12, null, { returning: true, duration: 420, toOblique: !!(meta && meta.fromWaveShelf) });
    };
    if (canKeepPreview) launch();
    else requestAnimationFrame(launch);
  }, { ...extraOpts, hasCoverFlight });
}

function executeNormalBack(callback, navOpts = {}) {
  if (detailBackPage === 'comic' && detailBackTag != null) {
    selectedTag = detailBackTag;
  }
  const target = detailBackPage || 'comic';
  const sc = detailBackScroll;
  detailBackScroll = 0;
  const canKeep = _HEAVY_TABS.has(target) && _hydratedHeavyTab === target && !window._libraryNeedsRefresh;
  if (!canKeep && sc > 0) _pendingRestoreScroll = sc;

  navigateBack(target, null, {
    isBack: true,
    transition: navOpts.transition || 'pop',
    restoreScrollY: sc,
    startDx: navOpts.startDx || 0,
    startTop: navOpts.startTop,
    hasCoverFlight: !!navOpts.hasCoverFlight
  });

  if (canKeep) {
    if (callback) callback(target);
  } else if (sc > 0) {
    const applyScroll = () => {
      window.scrollTo(0, sc);
      const grid = document.getElementById(target === 'all' ? 'allGrid' : (target === 'novel' ? 'novelGrid' : 'comicGrid'));
      if (grid && grid.scrollTop !== undefined) grid.scrollTop = sc;
    };
    requestAnimationFrame(() => {
      applyScroll();
      if (callback) callback(target);
      setTimeout(() => {
        if (Math.abs((window.scrollY || 0) - sc) > 120) applyScroll();
      }, 60);
    });
  } else if (callback) {
    callback(target);
  }
}

function openReaderById(id) {
  const comic = resolveComic(id);
  if (!comic) return;
  if (currentTab !== 'detail') {
    detailBackPage = currentTab || 'comic';
    detailBackTag = selectedTag;
    detailBackScroll = window.scrollY || document.documentElement.scrollTop || 0;
  }
  openReader(comic);
}

function findSeriesOf(comic) {
  for (const key of Object.keys(allSeries)) {
    for (const s of allSeries[key]) {
      if (s.items && s.items.some(c => c.id === comic.id)) return s;
    }
  }
  return null;
}

function renderDetail(comic) {
  const series = findSeriesOf(comic);
  // 用 label 排序：卷式系列的 label 是「原名 N」，比按完整 name 排更贴近显示顺序。
  const siblings = (series && series.items)
    ? series.items.slice().sort((a, b) =>
        compareChapterNames(a.label || a.name, b.label || b.name, null))
    : [comic];
  const coverUrl = ComicAPI.getCoverUrl(comic.id, comic.coverV);
  const ext = comic.ext ? comic.ext.toUpperCase() : '';
  const pct = comic.progress && comic.progress.totalPages > 0
    ? Math.round((comic.progress.page / comic.progress.totalPages) * 100) : 0;
  const startLabel = comic.progress && comic.progress.page > 0
    ? `继续阅读 <span class="sub">${comic.progress.page}/${comic.progress.totalPages || '?'} 页 · ${pct}%</span>`
    : '开始阅读';

  const tags = (comic.tags || []).map(t => `<span class="detail-tag">${escHtml(t)}</span>`).join('');
// 作者名做成可点，直接看同一作者的全部作品；用索引绑定，作者名里的引号不会破坏 HTML。
  const authorNames = Array.from(new Set([...(comic.authors || []), ...(comic.artists || [])]))
    .map(a => String(a || '').trim()).filter(Boolean);
  const authorRow = authorNames.length
    ? `<div class="detail-authors">${authorNames
        .map((a, i) => `<button type="button" class="author-chip" data-author-idx="${i}" title="查看该作者的全部作品">${escHtml(a)}</button>`)
        .join('')}</div>`
    : '';

  const _metaRows = [
    series && series.name ? `<div class="wk-meta-row"><span class="wk-meta-k">系列</span><span class="wk-meta-v">${escHtml(series.name)} · 共 ${siblings.length} 卷</span></div>` : `<div class="wk-meta-row"><span class="wk-meta-k">卷数</span><span class="wk-meta-v">共 ${siblings.length} 卷</span></div>`,
    ext ? `<div class="wk-meta-row"><span class="wk-meta-k">格式</span><span class="wk-meta-v">${ext}</span></div>` : '',
    pct > 0 ? `<div class="wk-meta-row"><span class="wk-meta-k">进度</span><span class="wk-meta-v">${pct}%</span></div>` : '',
  ].filter(Boolean).join('');

  let html = `
    <div class="wk-detail-head">
      <button class="detail-back" onclick="showDetailBack()" aria-label="返回">${ico('arrow-left')}</button>
    </div>
    <div class="detail-hero">
      <div class="detail-cover">
        <img src="${coverUrl}" alt="" loading="lazy" decoding="async"
          onerror="this.parentElement.innerHTML='<div class=placeholder-cover>' + ico('book') + '</div>'">
      </div>
      <div class="detail-meta-col">
        <div class="detail-title" onclick="toggleDetailTitle(this)">${escHtml(displayTitle(comic.name))}</div>
        ${series && series.name !== comic.name ? `<div class="detail-sub">系列：${escHtml(series.name)}</div>` : ''}
        ${authorRow}
        ${ext ? `<div class="detail-sub">格式：${ext}</div>` : ''}
        <div class="wk-meta-table">${_metaRows}</div>
        ${tags ? `<div class="detail-tags">${tags}</div>` : ''}
        <button class="detail-start" onclick="openReaderById('${comic.id}')">${startLabel}</button>
        ${canDeleteComic ? `<button class="detail-start" style="background:rgba(255,69,58,0.12);color:#ff453a;margin-top:10px" onclick="deleteComic('${comic.id}')">${ico('trash')} 删除漫画（不可恢复）</button>` : ''}
      </div>
    </div>`;

  if (siblings.length > 0) {
    html += `<div class="detail-section-title wk-dyn-title">本系列共 ${siblings.length} 卷<span class="count">点击任意一卷开始阅读</span></div>`;
    html += wkSectionHead('02 / VOLUMES', `目次 · 共 ${siblings.length} 卷`);
    html += '<div class="volume-list">';
    siblings.forEach((vol, vIdx) => {
      const vpct = vol.progress && vol.progress.totalPages > 0
        ? Math.round((vol.progress.page / vol.progress.totalPages) * 100) : 0;
      const isActive = vol.id === comic.id;
      let stateCls = '', badge = '';
      if (vol.progress && vol.progress.page > 0) {
        if (vpct >= 100) { stateCls = 'read'; badge = '<span class="volume-badge read">已读</span>'; }
        else { stateCls = 'reading'; badge = '<span class="volume-badge">在读</span>'; }
      }
      const stateText = vpct > 0 ? `读到 ${vpct}%` : '未读';
      const volNo = String(vIdx + 1).padStart(siblings.length >= 100 ? 3 : 2, '0');
      html += `
        <div class="volume-item ${isActive ? 'active' : ''}" onclick="openReaderById('${vol.id}')">
          <span class="wk-vol-no">${volNo}</span>
          <div class="volume-thumb">
            <img src="${ComicAPI.getCoverUrl(vol.id, vol.coverV)}" alt="" loading="lazy" decoding="async"
              onerror="this.parentElement.innerHTML='<div class=placeholder-cover>' + ico('book') + '</div>'">
          </div>
          <div class="volume-info">
            <div class="volume-name" title="${escAttr(vol.name)}">${escHtml(vol.label || vol.name)}</div>
            <div class="volume-state ${stateCls}">${stateText}</div>
          </div>
          ${badge}
        </div>`;
    });
    html += '</div>';
  }

  html += `
    <div class="detail-section-title wk-dyn-title">评论区<span class="count">聊聊这本</span></div>
    ${wkSectionHead('03 / NOTES', '批注与书评')}
    <div class="comment-box">
      <input type="text" id="commentNick" class="comment-nick" placeholder="昵称（可空，默认匿名）" value="${escAttr(localStorage.getItem('fn_comment_nick') || '')}">
      <textarea id="commentText" class="comment-text" placeholder="说点什么…" rows="2"></textarea>
      <button class="comment-submit" onclick="submitComment('${comic.id}')">发表评论</button>
    </div>
    <div class="comment-list" id="detailComments"><div class="comment-empty">加载中…</div></div>`;

  const el = document.getElementById('detailContent');
  if (el) el.innerHTML = html;
  el.querySelectorAll('.author-chip').forEach(btn => {
    const idx = Number(btn.dataset.authorIdx);
    btn.onclick = () => showAuthorWorks(authorNames[idx]);
  });
  const titleEl = document.getElementById('detailTitle');
  if (titleEl) titleEl.textContent = comic.name.length > 16 ? comic.name.slice(0, 16) + '…' : comic.name;
  loadComments(comic.id);
}

// 作者作品页：详情页点作者名进来，只做本地过滤（数据都在 allSeries 里），不打扰服务端。
let authorBackPage = 'detail';
let authorBackScroll = 0;
// The book the author page was opened from, so back returns to that one and not to whatever
// book the user opened from the author grid last.
let authorBackComicId = null;
// Where that book's detail page came from, restored so its own back button keeps working.
let authorBackDetailFrom = null;

function worksByAuthor(name) {
  const key = String(name || '').trim();
  if (!key) return [];
  const out = [];
  for (const book of comicsById.values()) {
    const names = [...(book.authors || []), ...(book.artists || [])];
    if (names.some(n => String(n).trim() === key)) out.push(book);
  }
  out.sort((a, b) => new Date(b.mtime || 0) - new Date(a.mtime || 0));
  return out;
}

function showAuthorWorks(name) {
  const list = worksByAuthor(name);
  currentAuthorName = String(name || '');
  authorBackPage = currentTab === 'author' ? authorBackPage : (currentTab || 'detail');
  authorBackScroll = window.scrollY || 0;
  authorBackComicId = (currentTab === 'detail' && currentDetailComic) ? currentDetailComic.id : null;
  authorBackDetailFrom = (currentTab === 'detail') ? detailBackPage : null;

  const nameEl = document.getElementById('authorHeadName');
  const countEl = document.getElementById('authorHeadCount');
  if (nameEl) nameEl.textContent = name || '';
  if (countEl) countEl.textContent = list.length ? `${list.length} 部作品 · 按添加时间` : '暂无作品';

  const grid = document.getElementById('authorGrid');
  if (grid) {
    grid.innerHTML = list.length
      ? list.map((c, i) => renderComicCard(c, i * 0.03, false, true)).join('')
      : '<div class="empty-state"><p>没有找到该作者的作品</p></div>';
    if (list.length) setTimeout(loadPdfCovers, 500);
  }
  switchPage('author', { transition: 'push' });
  window.scrollTo(0, 0);
}

function showAuthorBack(extraOpts = {}) {
  const back = (authorBackPage === 'author' ? 'comic' : authorBackPage) || 'detail';
  if (back === 'detail' && authorBackComicId) {
    const comic = comicsById.get(authorBackComicId);
    if (comic) {
      currentDetailComic = comic;
      if (authorBackDetailFrom) detailBackPage = authorBackDetailFrom;
      renderDetail(comic);
      switchPage('detail', {
        replace: true,
        isBack: true,
        transition: 'pop',
        restoreScrollY: authorBackScroll,
        startDx: extraOpts.startDx || 0,
        startTop: extraOpts.startTop
      });
      return;
    }
  }
  navigateBack(back, null, {
    isBack: true,
    transition: 'pop',
    restoreScrollY: authorBackScroll,
    startDx: extraOpts.startDx || 0,
    startTop: extraOpts.startTop
  });
}

// 标题被两行截断时，点一下展开全文；没被截断就什么都不做。
function toggleDetailTitle(el) {
  if (!el) return;
  if (el.classList.contains('expanded')) { el.classList.remove('expanded'); return; }
  if (el.scrollHeight > el.clientHeight + 2) el.classList.add('expanded');
}

function showDetailForComic(id) {
  const comic = resolveComic(id);
  if (!comic) {
    switchPage(detailBackPage || 'comic');
    return;
  }
  currentDetailComic = comic;
  renderDetail(comic);
  switchPage('detail');
}

window.fnComicBack = function () {
  const readerEl = document.getElementById('reader');
  if (readerEl && readerEl.style.display !== 'none') {
    closeReader();
    return 'reader';
  }
  const detailEl = document.getElementById('page-detail');
  if (detailEl && detailEl.classList.contains('active')) {
    showDetailBack();
    return 'detail';
  }
  return 'exit';
};

function loadLibraryData() { loadAllData(); }

// ── 标签云 / 按标签出网格：漫画、小说两套作用域共用一份实现 ─────
// 旧的 4 个全局函数名保留为薄包装，onclick 字符串里的调用 100% 不变。
const _TAG_SCOPES = {
  comic: {
    cloudId: 'filterChips', countId: 'tagSectionCountComic', bodyId: 'tagSectionBodyComic',
    collapseKey: 'tagCloud_section_collapsed_comic',
    getSelected: () => selectedTag,
    toggleFn: 'toggleTagFilter', clearFn: 'clearTagFilter',
    gridId: 'comicGrid', continueId: 'continueComic', wrapId: 'comicSeriesWrap',
    getMode: () => comicSortMode, layout: 'collapse'
  },
  novel: {
    cloudId: 'filterChipsNovel', countId: 'tagSectionCountNovel', bodyId: 'tagSectionBodyNovel',
    collapseKey: 'tagCloud_section_collapsed_novel',
    getSelected: () => selectedNovelTag,
    toggleFn: 'toggleNovelTagFilter', clearFn: 'clearNovelTagFilter',
    gridId: 'novelGrid', continueId: 'continueNovel', wrapId: null,
    getMode: () => novelSortMode, layout: 'flat'
  }
};

function _renderTagCloudFor(scope, opts) {
  const cfg = _TAG_SCOPES[scope];
  if (!cfg) return;
  const selected = (opts && 'selected' in opts) ? opts.selected : cfg.getSelected();
  const cloud = document.getElementById(cfg.cloudId);
  if (!cloud) return;
  const tagCount = Object.create(null);
  for (const s of (allSeries[scope] || [])) {
    for (const c of (s.items || [])) {
      for (const t of c.tags || []) tagCount[t] = (tagCount[t] || 0) + 1;
    }
  }
  const tags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]);
  const section = document.getElementById(cfg.bodyId)?.closest('.tag-section');
  if (tags.length === 0) {
    cloud.style.display = 'none';
    if (section) section.style.display = 'none';
    return;
  }
  cloud.style.display = 'flex';
  if (section) {
    section.style.display = '';
    section.classList.toggle('collapsed', _isTagSectionCollapsed(scope));
  }
  _syncFilterToggleState();
  const countEl = document.getElementById(cfg.countId);
  if (countEl) countEl.textContent = tags.length;
  let html = `<button class="tag-pill ${selected ? '' : 'active'}" onclick="${cfg.clearFn}()">全部</button>`;
  tags.forEach(([t, n]) => {
    html += `<button class="tag-pill ${selected === t ? 'active' : ''}" onclick="${cfg.toggleFn}('${escHtml(t).replace(/'/g, "\\'")}')">${escHtml(t)}<span class="count">${n}</span></button>`;
  });
  cloud.innerHTML = html;
}

function renderTagCloud() { _renderTagCloudFor('comic'); }
function toggleTagSection(ctx) {
  const key = 'tagCloud_section_collapsed_' + ctx;
  const collapsed = !(localStorage.getItem(key) === '1');
  localStorage.setItem(key, collapsed ? '1' : '0');
  const bodyId = 'tagSectionBody' + ctx.charAt(0).toUpperCase() + ctx.slice(1);
  const section = document.getElementById(bodyId)?.closest('.tag-section');
  if (section) section.classList.toggle('collapsed', collapsed);
  _syncFilterToggleState();
}
const _TAG_TABS = ['comic', 'novel', 'all'];
const _tagSectionOf = ctx => document.querySelector('#page-' + ctx + ' .tag-section');

// 文库风下三个书库页的标签条默认收起（除非用户明确展开过）；Apple 风维持原样。
function _isTagSectionCollapsed(ctx) {
  let key = null;
  try { key = localStorage.getItem('tagCloud_section_collapsed_' + ctx); } catch (e) {}
  return key !== '0';
}
function _applyTagDrawerDefault() {
  _TAG_TABS.forEach(ctx => {
    const section = _tagSectionOf(ctx);
    if (!section) return;
    section.classList.toggle('collapsed', _isTagSectionCollapsed(ctx));
  });
  _syncFilterToggleState();
}
function _activeTagSection() {
  const ctx = _TAG_TABS.includes(currentTab) ? currentTab : null;
  return ctx ? _tagSectionOf(ctx) : null;
}
function _syncFilterToggleState() {
  const btn = $('filterToggleBtn');
  if (!btn) return;
  const on = _TAG_TABS.includes(currentTab);
// .icon-btn sets display:flex in author CSS, which would beat the [hidden] UA rule.
  btn.style.display = on ? '' : 'none';
  const section = _activeTagSection();
  btn.setAttribute('aria-expanded', String(!!(on && section && !section.classList.contains('collapsed'))));
}
// 顶栏筛选按钮：展开 / 收起当前激活页的标签条。
function toggleActiveTagDrawer() {
  const ctx = _TAG_TABS.includes(currentTab) ? currentTab : 'comic';
  const section = _tagSectionOf(ctx);
  if (!section) return;
  const collapsed = !section.classList.contains('collapsed');
  section.classList.toggle('collapsed', collapsed);
  try { localStorage.setItem('tagCloud_section_collapsed_' + ctx, collapsed ? '1' : '0'); } catch (e) {}
  _syncFilterToggleState();
}
function toggleSeriesSection(headerEl) {
  const section = headerEl.closest('.series-section');
  if (!section) return;
  const sid = section.dataset.sid;
  if (collapsedSeries.has(sid)) {
    collapsedSeries.delete(sid);
    section.classList.remove('collapsed');
    const grid = section.closest('.series-container');
    const sg = section.querySelector('.series-grid');
    if (grid && sg && sg.children.length === 0 && grid._gstate && grid._gstate.bySid[sid]) {
      const s = grid._gstate.bySid[sid];
      sg.innerHTML = s.items.map((c, i) => renderSingleMangaCard(c, i)).join('');
      if (typeof loadPdfCovers === 'function') setTimeout(loadPdfCovers, 50);
    }
  } else {
    collapsedSeries.add(sid);
    section.classList.add('collapsed');
  }
}
function scrollRow(btn, dir) {
  const row = btn.parentElement.querySelector('.rec-scroll');
  if (!row) return;
  row.scrollBy({ left: dir * Math.max(240, Math.round(row.clientWidth * 0.8)), behavior: 'smooth' });
}
function scrollTrack(bodyId, dir) {
  const track = document.getElementById(bodyId)?.querySelector('.filter-chips-track');
  if (!track) return;
  track.scrollBy({ left: dir * 240, behavior: 'smooth' });
}
function toggleTagFilter(tag) {
  libPage.comic = 1;
  selectedTag = (selectedTag === tag) ? null : tag;
  renderTagCloud();
  if (currentDesign === 'wenku') renderArchiveShelf('comic');
  renderComicGridByTag();
}

function setComicSort(mode) {
  libPage.comic = 1;
  comicSortMode = mode;
  try { localStorage.setItem('comic_sort', mode); } catch (e) {}
  renderComicGridByTag();
}
function setNovelSort(mode) {
  novelSortMode = mode;
  try { localStorage.setItem('novel_sort', mode); } catch (e) {}
  renderNovelGridByTag();
}
function setAllSort(mode) {
  libPage.all = 1;
  allSortMode = mode;
  try { localStorage.setItem('all_sort', mode); } catch (e) {}
  renderAllGrid();
}
function clearTagFilter() {
  libPage.comic = 1;
  selectedTag = null;
  renderTagCloud();
  if (currentDesign === 'wenku') renderArchiveShelf('comic');
  renderComicGridByTag();
}
async function renderRecommend(scope, shuffle = false) {
  const section = document.querySelector('#page-' + scope + ' .recommend-strip');
  if (!section || currentDesign === 'wenku' || section.dataset.loading === '1') return;
  section.dataset.loading = '1';
  section.setAttribute('aria-busy', 'true');
  const button = section.querySelector('.rec-refresh');
  const status = section.querySelector('[role="status"]');
  const track = section.querySelector('.rec-scroll');
  button.disabled = true;
  status.textContent = shuffle ? '正在换一批…' : '';
  let changedCatalog = false;
  try {
    const replacing = shuffle && (button.textContent !== '重试' || section.dataset.retryShuffle === '1');
    section.dataset.retryShuffle = replacing ? '1' : '';
    const batch = await ComicAPI.getRecommendations(scope, replacing ? section.dataset.token : null);
    changedCatalog = batch.version !== lastLibVersion;
    if (!changedCatalog) {
      const cards = batch.ids.map(id => comicsById.get(id)).filter(Boolean);
      // Keep scroll position and focus when navigation returns to the same batch.
      if (section.dataset.token !== batch.token || section._catalog !== comicsByIdSnapshot) {
        // 前三名是钉死的最高分三本，沿用旧版的描边 + 「今日精选」角标
        const counts = batch.counts || {};
        track.innerHTML = cards.map((c, i) => {
          const today = i < 3;
          const chapters = counts[c.id];
          return '<div class="rec-cell' + (today ? ' rec-cell--today' : '') + '">' +
            (today ? '<span class="rec-badge">今日精选</span>' : '') +
            renderSingleMangaCard(c, Math.min(i, 11)) +
            (chapters ? `<span class="rec-chapters">${chapters} 章</span>` : '') + '</div>';
        }).join('');
        track.scrollLeft = 0;
        section._catalog = comicsByIdSnapshot;
        _wireCoverArrival(track);
      }
      section.dataset.token = batch.token || '';
      track.parentElement.hidden = !cards.length;
      button.hidden = !batch.canShuffle;
      button.textContent = '换一批';
      status.textContent = cards.length ? (replacing ? '已换一批 · ' : '') + cards.length + ' 本' : '暂无未读书目';
      attachHorizontalScrollPhysics(track);
    }
  } catch (err) {
    status.textContent = '推荐加载失败';
    button.hidden = false;
    button.textContent = '重试';
  } finally {
    delete section.dataset.loading;
    button.disabled = false;
    section.setAttribute('aria-busy', 'false');
  }
  if (changedCatalog && section.closest('.page').classList.contains('active')) {
    await loadAllData(false, scope, true);
  }
}

async function loadComments(comicId) {
  const el = document.getElementById('detailComments');
  if (!el) return;
  try {
    const list = await ComicAPI.getComments(comicId);
    if (!list || list.length === 0) {
      el.innerHTML = '<div class="comment-empty">还没有评论，来抢沙发～</div>';
      return;
    }
    el.innerHTML = list.slice().reverse().map(c => `
      <div class="comment-item">
        <div class="comment-head"><span class="comment-name">${escHtml(c.name || '匿名')}</span><span class="comment-time">${fmtCommentTime(c.ts)}</span></div>
        <div class="comment-body">${escHtml(c.text)}</div>
      </div>`).join('');
  } catch {
    el.innerHTML = '<div class="comment-empty">评论加载失败</div>';
  }
}
function fmtCommentTime(ts) {
  try {
    const d = new Date(ts), diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    return d.toLocaleDateString('zh-CN');
  } catch { return ''; }
}
async function submitComment(comicId) {
  const nickEl = document.getElementById('commentNick');
  const textEl = document.getElementById('commentText');
  const text = textEl.value.trim();
  if (!text) { toast('评论内容不能为空'); return; }
  const name = nickEl ? nickEl.value.trim() : '';
  if (nickEl) localStorage.setItem('fn_comment_nick', nickEl.value);
  try {
    await ComicAPI.postComment(comicId, { name, text });
    textEl.value = '';
    await loadComments(comicId);
    toast('评论已发表');
  } catch {
    toast('评论发表失败');
  }
}

function getAstrbotUrl() { return astrbotAddress; }
async function openJmDownload() {
  const modal = document.getElementById('jmModal');
  if (!modal) return;
  const r = document.getElementById('jmResult');
  if (r) r.style.display = 'none';
  try {
    const cfg = await ComicAPI.getAstrbotConfig();
    if (cfg.address) astrbotAddress = cfg.address;
    const url = document.getElementById('jmUrl');
    if (url) url.value = cfg.address || '';
    const user = document.getElementById('jmUser');
    if (user) user.value = cfg.username || '';
    const pass = document.getElementById('jmPass');
    if (pass) pass.value = '';
  } catch {}
  const inp = document.getElementById('jmInput');
  if (inp) inp.value = '';
  renderJmSeg();
  if (!JM_MODES[jmMode]) jmMode = 'id';
  setJmMode(jmMode);
  modal.style.display = 'flex';
  setTimeout(() => inp && inp.focus(), 50);
}
function closeJmModal() {
  stopJmPoll();
  const modal = document.getElementById('jmModal');
  if (modal) modal.style.display = 'none';
}
const JM_MODES = {
  id:   { cmd: 'jm',       label: '按 ID（/jm）',         hint: '本子 ID，如 123456',             ingest: true  },
  kw:   { cmd: 'jms',      label: '按关键词（/jms）',      hint: '关键词，支持 tag:全彩 / author:xxx / 第2页', ingest: true },
  upd:  { cmd: 'jmupdate', label: '增量更新（/jmupdate）', hint: '本子 ID，只下新增章节',           ingest: true  },
  info: { cmd: 'jmi',      label: '详情（/jmi）',          hint: '本子 ID，查看详情（不入库）',      ingest: false },
};
let jmPollTimer = null, jmPollSid = null, jmLastSnap = '', jmStableCount = 0, jmPollCount = 0;
function renderJmSeg() {
  const seg = document.getElementById('jmSeg');
  if (!seg || seg.dataset.built) return;
  seg.innerHTML = '';
  for (const [key, m] of Object.entries(JM_MODES)) {
    const b = document.createElement('button');
    b.className = 'seg-btn';
    b.id = 'jmMode_' + key;
    b.textContent = m.label;
    b.onclick = () => setJmMode(key);
    seg.appendChild(b);
  }
  seg.dataset.built = '1';
}
function buildJmCommand(mode, kw) {
  const q = (kw || '').trim();
  if (q.startsWith('/')) return q;
  const m = JM_MODES[mode] || JM_MODES.id;
  return '/' + m.cmd + ' ' + q;
}
function setJmMode(mode) {
  jmMode = mode;
  document.querySelectorAll('#jmSeg .seg-btn').forEach(b => {
    b.classList.toggle('active', b.id === 'jmMode_' + mode);
  });
  const inp = document.getElementById('jmInput');
  if (inp) inp.placeholder = (JM_MODES[mode] || JM_MODES.id).hint;
  updateJmPreview();
}
function updateJmPreview() {
  const inp = document.getElementById('jmInput');
  const kw = inp ? inp.value.trim() : '';
  const el = document.getElementById('jmPreview');
  if (el) el.textContent = buildJmCommand(jmMode, kw);
}
async function saveJmConfig() {
  const url = document.getElementById('jmUrl');
  const user = document.getElementById('jmUser');
  const pass = document.getElementById('jmPass');
  if (!url || !url.value.trim()) { toast('请填写 AstrBot 地址'); return; }
  let existPass = '';
  try { const c = await ComicAPI.getAstrbotConfig(); existPass = c.password || ''; } catch {}
  const newPass = (pass && pass.value) ? pass.value : existPass;
  const res = await ComicAPI.saveAstrbotConfig({ address: url.value.trim(), username: user ? user.value.trim() : '', password: newPass });
  if (res && res.status === 'ok') { astrbotAddress = url.value.trim(); toast('AstrBot 配置已保存'); }
  else toast('保存失败：' + ((res && res.message) || '未知错误'));
}
async function copyJmCommand() {
  const inp = document.getElementById('jmInput');
  const kw = inp ? inp.value.trim() : '';
  if (!kw) { toast('请先输入 JM ID 或关键词'); return; }
  const cmd = buildJmCommand(jmMode, kw);
  try {
    await navigator.clipboard.writeText(cmd);
    toast('已复制：' + cmd + '（也可直接点“发送指令”）');
  } catch {
    const el = document.getElementById('jmPreview');
    if (el) { const rg = document.createRange(); rg.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); }
    toast('请手动复制：' + cmd);
  }
}
function isJmIngestCommand(command) {
  const cmd = (command || '').trim().split(/\s+/)[0].toLowerCase();
  return ['/jm', '/jms', '/jmc', '/jmfavdl', '/jmupdate'].includes(cmd);
}
async function sendJmCommand() {
  const inp = document.getElementById('jmInput');
  const kw = inp ? inp.value.trim() : '';
  if (!kw) { toast('请先输入 JM ID 或关键词'); return; }
  const btn = document.getElementById('jmSendBtn');
  const r = document.getElementById('jmResult');
  const command = buildJmCommand(jmMode, kw);
  const ingest = isJmIngestCommand(command);
  if (btn) { btn.disabled = true; btn.textContent = '发送中…'; }
  stopJmPoll();
  try {
    const res = await ComicAPI.sendAstrbotCommand({ command });
    if (r) r.style.display = 'block';
    if (res.status !== 'ok') {
      if (r) { r.className = 'jm-result err'; r.innerHTML = ico('alert') + ' ' + escHtml(String(res.message || '发送失败')) + '（可改用“复制指令”手动发送）'; }
      toast(res.message || '发送失败');
      return;
    }
    if (!res.sessionId) {
      if (r) { r.className = 'jm-result ok'; r.innerHTML = ico('check-circle') + ' 已发送：<b>' + escHtml(res.command) + '</b>' + (res.reply ? '<br>Bot：' + escHtml(res.reply).replace(/\n/g, '<br>') : ''); }
      return;
    }
    jmPollSid = res.sessionId;
    jmLastSnap = ''; jmStableCount = 0; jmPollCount = 0;
    await pollJmSession(ingest);
    jmPollTimer = setInterval(() => pollJmSession(ingest), 1500);
  } catch (e) {
    if (r) { r.style.display = 'block'; r.className = 'jm-result err'; r.innerHTML = ico('alert') + ' 网络错误：' + escHtml(String(e)); }
    toast('网络错误');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '发送指令'; }
  }
}
function stopJmPoll() {
  if (jmPollTimer) { clearInterval(jmPollTimer); jmPollTimer = null; }
  jmPollSid = null;
}
async function pollJmSession(ingest) {
  if (!jmPollSid) return;
  const r = document.getElementById('jmResult');
  if (!r) return;
  let data;
  try {
    const res = await ComicAPI.getAstrbotSession(jmPollSid);
    if (!res || res.status !== 'ok') return;
    data = res.messages || [];
  } catch { return; }
  renderJmSession(data, ingest);
  const allText = data.filter(m => m.role === 'bot' && m.type === 'text').map(m => m.text || '').join('\n');
  const done = /(完成|入库|已下载|下载成功|成功收编|已入库|已加入)/.test(allText);
  const snap = JSON.stringify(data);
  if (snap === jmLastSnap) jmStableCount++; else jmStableCount = 0;
  jmLastSnap = snap;
  jmPollCount++;
  const stableStop = !ingest && jmStableCount >= 3;
  const timeoutStop = jmPollCount >= 80;
  if (done || stableStop || timeoutStop) stopJmPoll();
}
function renderJmSession(messages, ingest) {
  const r = document.getElementById('jmResult');
  if (!r) return;
  r.className = 'jm-result ok';
  if (ingest) {
    const botTexts = messages.filter(m => m.role === 'bot' && m.type === 'text').map(m => m.text || '').filter(Boolean);
    const allText = botTexts.join('\n');
    let pct = 0;
    const m = allText.match(/(\d{1,3})%/g);
    if (m) pct = Math.max(...m.map(x => parseInt(x)));
    const done = /(完成|入库|已下载|下载成功|成功收编|已入库|已加入)/.test(allText);
    let html = '<div class="jm-progress"><div class="jm-progress-bar" style="width:' + pct + '%"></div></div>';
    html += '<div class="jm-progress-label">' + (done ? ico('check-circle') + ' 完成' + (ingest ? '，刷新书架即可看到' : '') : (pct > 0 ? ('下载中 ' + pct + '%') : '任务已提交，等待 Bot 响应…')) + '</div>';
    html += '<div class="jm-log">';
    for (const t of botTexts) html += '<div>' + escHtml(t).replace(/\n/g, '<br>') + '</div>';
    html += '</div>';
    r.innerHTML = html;
  } else {
    const imgs = messages.filter(m => m.type === 'image');
    const botTexts = messages.filter(m => m.role === 'bot' && m.type === 'text').map(m => m.text || '').filter(Boolean);
    let html = '';
    if (imgs.length) {
      const c = imgs[0];
      html += '<div class="jm-detail-cover"><img src="/api/astrbot/attachment/' + encodeURIComponent(jmPollSid) + '/' + encodeURIComponent(c.attachmentId) + '" loading="lazy" alt="cover"></div>';
    }
    html += '<div class="jm-detail-meta">';
    for (const t of botTexts) html += '<div class="jm-detail-line">' + escHtml(t).replace(/\n/g, '<br>') + '</div>';
    html += '</div>';
    r.innerHTML = html;
  }
}
function openAstrbot() {
  const url = astrbotAddress;
  if (window.__fnAndroidBridge && window.__fnAndroidBridge.openExternal) {
    window.__fnAndroidBridge.openExternal(url);
  } else {
    window.open(url, '_blank');
  }
}
function openLocalSearch() {
  switchPage('search');
  setTimeout(() => {
    const inp = document.getElementById('searchInput');
    if (inp) { inp.focus(); toast('已在本地漫画库搜索，输入关键词试试'); }
  }, 120);
}

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('fnToast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function showSkeleton(gridId, count) {
  const el = document.getElementById(gridId);
  if (!el) return;
  el.innerHTML = renderSkeletonHtml(count);
}

function renderSkeletonHtml(count = 6) {
  return '<div class="skeleton-grid">' + Array(count).fill(0).map((_, i) =>
    `<div class="skeleton-card" style="animation-delay:${i*0.05}s"><div class="skeleton-cover" style="animation-delay:${i*0.1}s"></div><div class="skeleton-title" style="animation-delay:${i*0.12}s"></div></div>`
  ).join('') + '</div>';
}

const PROFILE_TIMEOUT_MS = 15000;

function renderProfileTimeout(el) {
  el.innerHTML = '<div class="empty-state"><p>加载超时</p>' +
    '<p class="hint">漫画盘可能暂时性 I/O 繁忙（磁盘偶发错误），点下方按钮重试</p>' +
    '<button class="action-btn" onclick="renderProfile()">重试</button></div>';
}

async function renderProfile() {
  const seq = nextSeq('profile');
  const el = $('profileContent');
  if (!el) return;

  el.innerHTML = '<div class="profile-loading">加载中...</div>';

  const timer = setTimeout(() => renderProfileTimeout(el), PROFILE_TIMEOUT_MS);
  try {
    const [bookmarks, recent, downloads, clientRelease] = await Promise.all([
      ComicAPI.getBookmarks(),
      ComicAPI.getContinue(),
      ComicAPI.getDownloads(20).catch(() => ({ items: [] })),
      fetch('/api/client/latest', { credentials: 'same-origin' })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
    ]);
    if (isStale('profile', seq)) { clearTimeout(timer); return; }
    clearTimeout(timer);
    renderProfileContent(el, bookmarks, recent, downloads, clientRelease);
    userShelves = await ComicAPI.getShelves();
    if (typeof renderShelvesPanel === 'function') renderShelvesPanel();
  } catch (e) {
    clearTimeout(timer);
    const msg = (e && e.message) ? e.message : '加载失败';
    el.innerHTML = '<div class="empty-state"><p>' + msg + '</p>' +
      '<p class="hint">请稍后重试</p>' +
      '<button class="action-btn" onclick="renderProfile()">重试</button></div>';
  }
}

function renderProfileContent(container, bookmarks, recent, downloads, clientRelease) {
  let html = '';

// 外观与主色（复刻 settings.png）：01 / TONAL PALETTE 六枚三色条色卡 + 风格 / 明暗快速切换。
  const themeNow = THEMES[themeIdx];
  const paletteNow = WK_PALETTES.includes(currentWkPalette) ? currentWkPalette : 'sea';
  const tiles = WK_PALETTES.map(key => {
    const p = WK_PALETTE_DEF[key];
    return `<button type="button" class="wk-palette-tile${key === paletteNow ? ' active' : ''}" data-wk-palette="${key}" role="radio" aria-checked="${key === paletteNow}" onclick="setWkPalette('${key}')" aria-label="${p.name}">
        <span class="wk-palette-swatch-box" aria-hidden="true"><span class="wk-palette-bars">${p.bars.map(c => `<i style="background:${c}"></i>`).join('')}</span></span>
        <span class="wk-palette-name">${p.name}</span>
      </button>`;
  }).join('');
  html += `<section class="wk-appearance-card" aria-label="外观与主色">
    ${wkSectionHead('', '外观与主色', '')}
    <h2 class="section-title wk-dyn-title">外观与主色</h2>
    <div class="wk-palette-grid" role="radiogroup" aria-label="主题色">${tiles}</div>
    <div class="wk-appearance-group">
      <div class="wk-appearance-row">
        <span class="wk-appearance-label">界面风格</span>
        <div class="wk-seg" role="group" aria-label="界面风格">
          <button type="button" class="wk-seg-btn${currentDesign === 'wenku' ? ' active' : ''}" data-design-opt="wenku" onclick="setDesignStyle('wenku')">Wenku8 档案风</button>
          <button type="button" class="wk-seg-btn${currentDesign === 'apple' ? ' active' : ''}" data-design-opt="apple" onclick="setDesignStyle('apple')">Apple 玻璃风</button>
        </div>
      </div>
      <div class="wk-appearance-row">
        <span class="wk-appearance-label">明暗模式</span>
        <div class="wk-seg" role="group" aria-label="明暗模式">
          <button type="button" class="wk-seg-btn${themeNow === 'light' ? ' active' : ''}" data-theme-mode="light" onclick="setThemeMode('light')">浅色</button>
          <button type="button" class="wk-seg-btn${themeNow === 'dark' ? ' active' : ''}" data-theme-mode="dark" onclick="setThemeMode('dark')">深色</button>
        </div>
      </div>
      <div class="wk-appearance-row">
        <span class="wk-appearance-label">书架材质</span>
        <div class="wk-seg" role="group" aria-label="立体书架材质">
          <button type="button" class="wk-seg-btn${currentWkShelfMat === 'book' ? ' active' : ''}" data-shelf-mat="book" onclick="setWkShelfMat('book')">精装书柜</button>
          <button type="button" class="wk-seg-btn${currentWkShelfMat === 'archive' ? ' active' : ''}" data-shelf-mat="archive" onclick="setWkShelfMat('archive')">原味纸盒</button>
        </div>
      </div>
      ${clientRelease && clientRelease.available && clientRelease.downloadUrl ? `<div class="wk-appearance-row">
        <span class="wk-appearance-label">Android 客户端</span>
        <div class="wk-seg" role="group" aria-label="下载 Android 客户端">
          <a class="wk-seg-btn active" href="${escAttr(clientRelease.downloadUrl)}" download="${escAttr(clientRelease.file || 'comic-reader.apk')}" style="text-decoration:none;display:inline-flex;align-items:center;gap:6px;">
            下载 v${escHtml(clientRelease.version || '')}${clientRelease.size ? ' (' + (clientRelease.size / 1048576).toFixed(1) + ' MB)' : ''}
          </a>
        </div>
      </div>` : ''}
    </div>
  </section>`;

// Names for the "file is gone" prompt. Both lists may hold records with no comic behind them.
  window._missingNames = {};
  for (const c of [...bookmarks, ...recent]) if (c.missing && c.name) window._missingNames[c.id] = c.name;

  const missingCount = [...bookmarks, ...recent].filter(c => c.missing).length;

  html += wkHeadPair('02 / BOOKMARKS', '收藏', `${bookmarks.length} VOLS`);
  if (bookmarks.length > 0) {
    html += '<div class="library-grid profile-grid">';
    html += bookmarks.map((c, i) => renderComicCard({ ...c, progress: c.progress || null, bookmarked: true }, i * 0.03, false, true)).join('');
    html += '</div>';
  } else {
    html += '<div class="empty-state"><p>还没有收藏</p><p class="hint">阅读时长按漫画或点 ' + ico('star', 'fill') + ' 即可收藏</p></div>';
  }

  if (missingCount > 0) {
    html += '<div class="missing-notice">' + ico('alert') + ' 有 ' + missingCount +
      ' 条记录对应的文件已不在书库中（被删除、移动或改名），记录仍然保留，可在管理后台清理。</div>';
  }

  const watching = recent.filter(c => c.progress && c.progress.page > 0);
  html += wkHeadPair('03 / HISTORY', '最近阅读', `${watching.length} VOLS`);
  if (watching.length > 0) {
    html += '<div class="profile-list">';
    html += watching.map(c => {
      if (c.missing) {
        return `<div class="profile-item profile-item--missing" onclick="showMissingComicTip('${c.id}')">
          <div class="profile-cover">${ico('alert')}</div>
          <div class="profile-info">
            <div class="title">${escHtml(displayTitle(c.name) || '已删除的漫画')}</div>
            <div class="meta">文件已不在书库中${c.progress.updatedAt ? ' · 记录于 ' + escHtml(fmtTimeCn(c.progress.updatedAt)) : ''}</div>
          </div>
          <span class="profile-arrow">${ico('chevron-right')}</span>
        </div>`;
      }
      const pct = c.progress && c.progress.totalPages > 0
        ? Math.round((c.progress.page / c.progress.totalPages) * 100) : 0;
      const coverUrl = ComicAPI.getCoverUrl(c.id, c.coverV);
      const authorStr = (c.authors || []).slice(0, 1).join('、');
      return `<div class="profile-item" onclick="openReaderById('${c.id}')">
        <div class="profile-cover">
          <img src="${coverUrl}" alt="" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<span class=placeholder>' + ico('book') + '</span>'">
        </div>
        <div class="profile-info">
          <div class="title">${escHtml(displayTitle(c.name))}</div>
          ${authorStr ? `<div class="author">${escHtml(authorStr)}</div>` : ''}
          <div class="meta">
            ${c.type === 'novel' ? `第${c.progress.page}章` : `${c.progress.page}/${c.progress.totalPages || '?'}页`} · ${pct}%
          </div>
          <div class="profile-progress-bar"><div class="fill" style="width:${pct}%"></div></div>
        </div>
        <span class="profile-arrow">${ico('chevron-right')}</span>
      </div>`;
    }).join('');
    html += '</div>';
  } else {
    html += '<div class="empty-state"><p>还没有观看记录</p><p class="hint">开始阅读漫画后会自动记录</p></div>';
  }

  html += '<div id="profileDownloadsWrap">' + renderProfileDownloadsInner(downloads) + '</div>';

  html += `<div style="margin-top:32px;text-align:center"><button class="action-btn" onclick="logout()">退出登录</button></div>`;
  html += `<div style="margin:10px 0 24px;text-align:center;font-size:11px;opacity:.4">界面版本 ${APP_BUILD}</div>`;

  container.innerHTML = html;
  const activeNow = (downloads && Array.isArray(downloads.active)) ? downloads.active : [];
  _syncProfileDlPoll(activeNow);
  setTimeout(loadPdfCovers, 500);
}

function renderProfileDownloadsInner(downloads) {
  const active = (downloads && Array.isArray(downloads.active)) ? downloads.active : [];
  const dlItems = (downloads && downloads.items) || [];
  let out = '';

  if (active.length > 0) {
    out += '<h2 class="section-title" style="margin-top:24px">进行中的下载 <span class="count">' + active.length + ' 项</span></h2>';
    out += '<div class="dl-active-list">';
    out += active.map(j => {
      const pct = Math.max(0, Math.min(100, Number(j.overall) || 0));
      const isRun = j.status === 'running';
      const statusLabel = j.cancelled ? '正在取消' : (isRun ? '下载中' : '排队中');
      const epTxt = j.epCount > 0 ? `第 ${j.epIndex || 0}/${j.epCount} 话` : '';
      const pgTxt = j.pageTotal > 0 ? `${j.pageDone || 0}/${j.pageTotal} 页` : '';
      const meta = [epTxt, pgTxt, j.message || ''].filter(Boolean).join(' · ');
      return `<div class="dl-active-card">
        <div class="dl-active-head">
          <div class="dl-active-title">${escHtml(j.title || j.sourceId || '在线下载')}</div>
          ${j.sourceKey ? `<span class="dl-active-src">${escHtml(j.sourceKey)}</span>` : ''}
          <span class="dl-status-pill ${isRun ? 'is-running' : 'is-queued'}">${statusLabel}</span>
          <button type="button" class="dl-cancel-btn" onclick="cancelProfileDownload('${escHtml(j.id)}')">取消</button>
        </div>
        <div class="dl-prog-track"><div class="dl-prog-fill" style="width:${pct}%"></div></div>
        <div class="dl-active-meta"><span>${escHtml(meta || '等待中…')}</span><span>${pct}%</span></div>
      </div>`;
    }).join('');
    out += '</div>';
  }

  out += '<h2 class="section-title" style="margin-top:24px">最近下载 <span class="count">' + dlItems.length + ' 条</span></h2>';
  if (dlItems.length > 0) {
    out += '<div class="download-list">';
    out += dlItems.map(d => {
      const ok = d.status === 'done';
      const files = (d.files || []).join('、');
      return `<div class="download-item">
        <div class="dl-dot${ok ? '' : ' fail'}"></div>
        <div class="dl-body">
          <div class="dl-title">${escHtml(d.title || '未命名')}<span class="dl-count">${d.epCount || 1} 话</span></div>
          <div class="dl-meta">${escHtml(fmtTimeCn(d.finishedAt))}${d.user ? ' · ' + escHtml(d.user) : ''}</div>
          ${files ? `<div class="dl-files">${escHtml(files)}</div>` : ''}
          ${d.error ? `<div class="dl-files dl-err">${escHtml(d.error)}</div>` : ''}
        </div>
      </div>`;
    }).join('');
    out += '</div>';
  } else {
    out += '<div class="empty-state"><p>还没有下载记录</p><p class="hint">在「在线」页找到漫画后，点 ' + ico('download') + ' 下载到库</p></div>';
  }
  return out;
}

let _profileDlTimer = null;
let _profileActiveIds = new Set();

function _stopProfileDlPoll() {
  if (_profileDlTimer) {
    clearInterval(_profileDlTimer);
    _profileDlTimer = null;
  }
}

function _syncProfileDlPoll(activeList) {
  const nextIds = new Set((activeList || []).map(j => j.id));
  let completedSome = false;
  for (const prevId of _profileActiveIds) {
    if (!nextIds.has(prevId)) completedSome = true;
  }
  _profileActiveIds = nextIds;
  if (completedSome) {
    window._libraryNeedsRefresh = true;
    loadAllData(false, '', true);
  }
  if (currentTab === 'profile' && nextIds.size > 0) {
    if (!_profileDlTimer) {
      _profileDlTimer = setInterval(refreshProfileDownloads, 2500);
    }
  } else {
    _stopProfileDlPoll();
  }
}

async function refreshProfileDownloads() {
  if (currentTab !== 'profile') { _stopProfileDlPoll(); return; }
  const wrap = document.getElementById('profileDownloadsWrap');
  if (!wrap) { _stopProfileDlPoll(); return; }
  try {
    const d = await ComicAPI.getDownloads(20);
    wrap.innerHTML = renderProfileDownloadsInner(d);
    const activeNow = (d && Array.isArray(d.active)) ? d.active : [];
    _syncProfileDlPoll(activeNow);
  } catch (e) {}
}

async function cancelProfileDownload(jobId) {
  try {
    const r = await ComicAPI.cancelDownload(jobId);
    if (r.ok) {
      toast('已取消下载任务');
      await refreshProfileDownloads();
    } else {
      toast((r.data && r.data.error) || '取消失败');
    }
  } catch (e) {
    toast('取消失败');
  }
}

// JM 下载的文件名以 "_369818" 这种 6-7 位数字 ID 结尾（本库 778 本如此），显示时剥掉。
// 只影响显示，comic.name / 搜索 / 排序 / meta 都不动。
function displayTitle(name) {
  return String(name == null ? '' : name).replace(/_\d{6,7}$/, '');
}

function escHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}
function escAttr(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escJs(str) {
  return JSON.stringify(String(str == null ? '' : str));
}

function fmtTimeCn(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const p = n => (n < 10 ? '0' : '') + n;
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch (e) { return iso; }
}

const DLQ_KEY = 'fn_comic_dlqueue';
let dlQueue = [];
let onlineSelMode = false;
let onlineCache = {};
let _dlPending = null;   // { resolve, reject } for the task currently in flight
let _dlStopRequested = false;

try { dlQueue = JSON.parse(localStorage.getItem(DLQ_KEY) || '[]'); } catch (e) { dlQueue = []; }
if (!Array.isArray(dlQueue)) dlQueue = [];

function queueKey(id, source) { return `${source || ''}:${id}`; }
function inQueue(id, source) { return dlQueue.some(x => x.key === queueKey(id, source)); }

function saveQueue() {
  try { localStorage.setItem(DLQ_KEY, JSON.stringify(dlQueue)); } catch (e) {}
  updateSelBar();
  const qm = document.getElementById('queueModal');
  if (qm && qm.style.display === 'flex') renderQueuePanel();
  // 同步到账号（防抖 600ms）：换设备也能看到同一份清单
  clearTimeout(_queueSyncTimer);
  _queueSyncTimer = setTimeout(() => {
    ComicAPI.putQueue(dlQueue).catch(() => {});
  }, 600);
}

let _queueSyncTimer = null;
let _queueLoadedFromServer = false;

// 进入在线页时从服务端拉一次，服务端有内容就以它为准。
async function loadQueueFromServer() {
  if (_queueLoadedFromServer) return;
  try {
    const data = await ComicAPI.getQueue();
    _queueLoadedFromServer = true;
    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length) {
      dlQueue = items;
      try { localStorage.setItem(DLQ_KEY, JSON.stringify(dlQueue)); } catch (e) {}
      updateSelBar();
    } else if (dlQueue.length) {
      // 服务端是空的但本地有：说明是新账号的旧缓存，推上去
      ComicAPI.putQueue(dlQueue).catch(() => {});
    }
  } catch (e) {}
}

function markQueued(el, on) {
  if (!el) return;
  el.classList.toggle('sel-on', on);
  el.style.outline = on ? '2px solid #0A84FF' : '';
  el.style.borderRadius = on ? '14px' : '';
  const c = el.querySelector('.vol-check');
  if (c) c.style.display = on ? 'flex' : 'none';
}

// 显式入口：移动端长按（oncontextmenu）不可靠，给一个明确的「多选」按钮。
function enterSelMode() {
  onlineSelMode = true;
  updateSelBar();
  const bar = document.getElementById('selBar');
  if (bar) bar.classList.add('sel-bar--active');
  toast('多选模式：点卡片加入/移出清单');
}

function longPressQueue(id, source, el) {
  if (!onlineSelMode) enterSelMode();
  toggleQueue(id, source, el);
}

function toggleQueue(id, source, el) {
  const key = queueKey(id, source);
  const i = dlQueue.findIndex(x => x.key === key);
  if (i >= 0) {
    dlQueue.splice(i, 1);
    markQueued(el, false);
    toast('已从清单移除');
  } else {
    const meta = onlineCache[key] || {};
    dlQueue.push({ key, id: String(id), title: meta.title || '', source: source || '', cover: meta.cover || '', addedAt: Date.now() });
    markQueued(el, true);
    toast('已加入下载清单');
  }
  saveQueue();
}

function removeFromQueue(key) {
  dlQueue = dlQueue.filter(x => x.key !== key);
  saveQueue();
  renderQueuePanel();
}

function clearQueue() {
  dlQueue = [];
  saveQueue();
  renderQueuePanel();
}

function exitSelMode() {
  onlineSelMode = false;
  document.querySelectorAll('.sel-on').forEach(el => markQueued(el, false));
  const bar = document.getElementById('selBar');
  if (bar) bar.classList.remove('sel-bar--active');
  updateSelBar();
}

function updateSelBar() {
  const bar = document.getElementById('selBar');
  if (!bar) return;
  const show = (currentTab === 'online') && (onlineSelMode || dlQueue.length > 0);
  bar.style.display = show ? 'flex' : 'none';
  bar.classList.toggle('sel-bar--active', show);
  const n = document.getElementById('selCount');
  if (n) n.textContent = dlQueue.length;
}

function openQueuePanel() {
  const m = document.getElementById('queueModal');
  if (!m) return;
  renderQueuePanel();
  m.style.display = 'flex';
}

function closeQueuePanel() {
  const m = document.getElementById('queueModal');
  if (m) m.style.display = 'none';
}

function renderQueuePanel() {
  const el = document.getElementById('queueBody');
  if (!el) return;
  if (!dlQueue.length) {
    el.innerHTML = '<div class="log-empty">清单是空的<br><span style="font-size:11.5px;opacity:.7">在线页点「多选」或长按漫画卡片即可加入</span></div>';
    return;
  }
  el.innerHTML = dlQueue.map(x => `<div class="queue-row">
    ${x.cover
      ? `<img class="queue-thumb" src="${escAttr(x.cover)}" alt="" loading="lazy" onerror="this.style.display='none'">`
      : `<div class="queue-thumb queue-thumb--empty">${ico('book')}</div>`}
    <div class="queue-info">
      <div class="queue-title">${escHtml(x.title || x.id)}</div>
      <div class="queue-meta">${escHtml(x.source || '')} · ID ${escHtml(x.id)}</div>
    </div>
    <button type="button" class="queue-rm-btn" onclick="removeFromQueue('${escHtml(x.key)}')" aria-label="移除">${ico('x')}</button>
  </div>`).join('');
}

// 批量加入服务端后台队列：不锁前端页面，进度可在「我的」或「管理后台」实时查看。
const QUEUE_ITEM_TIMEOUT = 15 * 60 * 1000;

async function downloadQueue() {
  if (!dlQueue.length) { toast('清单是空的'); return; }
  const items = dlQueue.slice();
  closeQueuePanel();
  try {
    const res = await ComicAPI.startBatchDownload(items);
    if (!res.ok) {
      toast((res.data && res.data.error) || '提交后台下载失败');
      return;
    }
    const d = res.data || {};
    const queuedCount = Number(d.queued) || 0;
    const skippedList = Array.isArray(d.skipped) ? d.skipped : [];
    const submittedIds = new Set((d.jobs || []).map(j => `${j.sourceKey}:${j.sourceId}`));
    if (queuedCount > 0) {
      dlQueue = dlQueue.filter(it => {
        const k = `${it.source || ''}:${it.id}`;
        const wasQueued = (d.jobs || []).some(j => String(j.sourceId) === String(it.id) && (!it.source || j.sourceKey === it.source));
        return !wasQueued;
      });
      saveQueue();
    }
    exitSelMode();
    updateSelBar();
    const skipTxt = skippedList.length ? `（${skippedList.length} 本已在队列或跳过）` : '';
    toast(`已提交 ${queuedCount} 本到后台队列${skipTxt}，可在「我的」或「管理后台」查看进度`);
    if (currentTab === 'profile') refreshProfileDownloads();
  } catch (e) {
    toast((e && e.message) || '提交后台下载失败');
  }
}

// 批量下载的进度面板：显示"第几本/共几本"，并提供停止。
function dlQueueEnsure() {
  let m = document.getElementById('dlQueueModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'dlQueueModal';
  m.className = 'modal-mask';
  m.innerHTML = `<div class="modal-box">
    <div class="modal-title">批量下载清单</div>
    <div class="modal-sub" id="dlqSub"></div>
    <div style="height:8px;border-radius:6px;background:rgba(255,255,255,0.08);overflow:hidden;margin:12px 0 8px">
      <div id="dlqBar" style="height:100%;width:0;background:linear-gradient(90deg,#0A84FF,#5AC8FA);transition:width .3s"></div>
    </div>
    <div style="font-size:12px;color:var(--muted,#888);min-height:18px;word-break:break-word" id="dlqInfo"></div>
    <div class="modal-actions">
      <button class="modal-btn ghost" onclick="stopDownloadQueue()">停止</button>
    </div>
  </div>`;
  document.body.appendChild(m);
  return m;
}

function dlQueueShow(index, total, text) {
  const m = dlQueueEnsure();
  m.style.display = 'flex';
  const sub = document.getElementById('dlqSub');
  if (sub) sub.textContent = total ? `第 ${index} / ${total} 本` : '';
  const bar = document.getElementById('dlqBar');
  if (bar) bar.style.width = total ? Math.round(((index - 1) / total) * 100) + '%' : '0';
  const info = document.getElementById('dlqInfo');
  if (info) info.textContent = text || '';
}

function dlQueueHide() {
  const m = document.getElementById('dlQueueModal');
  if (m) m.style.display = 'none';
}

function stopDownloadQueue() {
  _dlStopRequested = true;
  const info = document.getElementById('dlqInfo');
  if (info) info.textContent = '正在停止…当前这本完成后结束';
  toast('将在当前这本完成后停止');
}

// 超时保护：卡住的任务不能拖死整个队列。
function withTimeout(promise, ms, label) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      stopDlPoll();
      const pending = _dlPending;
      _dlPending = null;
      dlModalError('超时：' + (label || ''));
      resolve(false);
    }, ms);
    promise.then(v => { clearTimeout(timer); resolve(v); },
                 () => { clearTimeout(timer); resolve(false); });
  });
}

function handleOnlineCardTap(id, source, el) {
  if (onlineSelMode) { toggleQueue(id, source, el); return; }
  onlineOpenAlbum(id, source);
}

let _coverObserver = null;

function loadPdfCovers() {
  if (!('IntersectionObserver' in window)) return;
  if (_coverObserver) _coverObserver.disconnect();
  _coverObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      _coverObserver.unobserve(e.target);
      const el = e.target;
      const card = el.closest('.comic-card');
      if (!card) continue;
      const id = card.getAttribute('onclick')?.match(/'(.*?)'/)?.[1];
      const comic = comicsById.get(id);
      if (!comic || comic.ext !== 'pdf') continue;
      const img = el.querySelector('img');
      const fallback = () => renderPdfCover(el, comic);
      if (img) {
        if (img.complete && img.naturalWidth === 0) fallback();
        else img.addEventListener('error', fallback, { once: true });
      }
    }
  }, { rootMargin: '200px' });
  document.querySelectorAll('.comic-cover').forEach(el => {
    const card = el.closest('.comic-card');
    if (!card) return;
    const id = card.getAttribute('onclick')?.match(/'(.*?)'/)?.[1];
    const comic = comicsById.get(id);
    if (comic && comic.ext === 'pdf') _coverObserver.observe(el);
  });
}

function renderPdfCover(coverEl, comic) {
  if (!coverEl) return;
  if (coverEl.querySelector('img')) return;
  coverEl.innerHTML = '<div class="placeholder-cover" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:30px;color:#555">' + ico('book') + '</div>';
}

function logout() {
  fetch('/api/logout', { method: 'POST', headers: { 'X-Requested-With': 'comic-reader' } }).catch(() => {});
  localStorage.removeItem('fn_comic_user');
  window.location.href = '/';
}

let currentLayout = 'spatial';
const iconList = `<svg class="ico ico-hd" aria-hidden="true"><use href="#i-catalog"></use></svg>`;
const iconGrid = `<svg class="ico ico-hd" aria-hidden="true"><use href="#i-grid"></use></svg>`;

function toggleLayout() {
  currentLayout = (currentLayout === 'spatial') ? 'pragmatic' : 'spatial';
  document.body.setAttribute('data-layout', currentLayout);
  const btn = $('layoutToggleBtn');
  if (btn) {
    btn.innerHTML = (currentLayout === 'spatial') ? iconList : iconGrid;
    btn.title = (currentLayout === 'spatial') ? '切换为目录平铺' : '切换为封面画廊';
  }

  if (currentTab === 'comic') {
    renderComicGridByTag();
  } else if (currentTab === 'novel') {
    renderNovelGridByTag();
  } else if (currentTab === 'all') {
    renderAllGrid();
  }
}

function parseMangaMeta(rawTitle) {
  let title = rawTitle || '';
  const groupMatch = title.match(/^\[(.*?)\]/);
  const group = groupMatch ? groupMatch[1].trim() : '';
  title = title.replace(/^\[(.*?)\]\s*/, '');
  const authorMatch = title.match(/[（(](.*?)[）)]/);
  let author = '';
  if (authorMatch) { 
    author = authorMatch[1].trim(); 
    title = title.replace(authorMatch[0], ''); 
  }
  return { group, author, title: title.trim() || rawTitle };
}

function renderGrid(gridId, continueId, series, continueSource, asSeries) {
  const flat = series.flatMap(s => s.items);
  const grid = $(gridId);
  if (!grid) return;
  grid.classList.add('series-container');

  const contEl = $(continueId);
  if (contEl) {
    const pool = continueSource || flat;
    const withProgress = pool.filter(c => c.progress && c.progress.page > 0)
      .sort((a, b) => new Date(b.progress.updatedAt || 0) - new Date(a.progress.updatedAt || 0))
      .slice(0, 1);

    if (withProgress.length > 0) {
      const comic = withProgress[0];
      const meta = parseMangaMeta(comic.name);
      const authorStr = (comic.authors && comic.authors.length > 0) ? comic.authors.slice(0, 2).join('、') : meta.author;
      const coverUrl = ComicAPI.getCoverUrl(comic.id, comic.coverV);

      const pct = (comic.progress && comic.progress.totalPages) 
        ? Math.round((comic.progress.page / comic.progress.totalPages) * 100) : 0;

      const aura = $('ambientAura');
      if (currentDesign === 'wenku') {
        if (aura) aura.style.backgroundImage = 'none';
        contEl.innerHTML = renderWkResumeStrip(comic);
      } else {
        if (aura) aura.style.backgroundImage = `url("${coverUrl.replace(/"/g, '&quot;')}")`;
        if (currentLayout === 'spatial') {
          contEl.innerHTML = wkHeadPair('02 / CONTINUE', '继续阅读') + `
            <div class="hero-spatial" onclick="openReaderById('${comic.id}')">
              <img src="${coverUrl}" class="hero-cover-art" alt="" loading="lazy" decoding="async">
              <span class="hero-kicker">继续阅读 · ${pct}%</span>
              <div class="hero-overlay">
                <div class="hero-overlay-main">
                  <h2 class="hero-title">${escHtml(meta.title)}</h2>
                  <p class="hero-sub">${authorStr ? ico('pen') + ' ' + escHtml(authorStr) + ' · ' : ''}读至 ${pct}%</p>
                  <div class="hero-prog-row">
                    <div class="hero-prog-track"><span class="hero-prog-fill" style="width:${pct}%"></span></div>
                  </div>
                </div>
                <span class="hero-cta">继续</span>
              </div>
            </div>`;
        } else {
          contEl.innerHTML = wkHeadPair('02 / CONTINUE', '继续阅读') + `
            <div class="hero-pragmatic" onclick="openReaderById('${comic.id}')">
              <img src="${coverUrl}" class="hero-cover-art" loading="lazy">
              <div class="hero-info">
                <div class="hero-title">${escHtml(meta.title)}</div>
                <div class="hero-sub">${authorStr ? ico('pen') + ' ' + escHtml(authorStr) : ''}</div>
                <div>
                  <div class="hero-sub" style="margin-bottom:6px; font-size:12px;">读至 ${pct}%</div>
                  <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
                </div>
              </div>
            </div>`;
        }
      }
      contEl.style.display = 'block';
    } else {
      contEl.style.display = 'none';
      if ($('ambientAura')) $('ambientAura').style.backgroundImage = 'none';
    }
  }

  if (flat.length === 0) {
    grid.innerHTML = '<div class="empty-state"><p>书架空空如也</p></div>';
    return;
  }

  // 系列视图：一个系列一张卡，点进去在详情页选集；同样按 60 一拍窗口化
  if (asSeries) {
    if (grid._gridObserver) { try { grid._gridObserver.disconnect(); } catch (e) {} grid._gridObserver = null; }
    grid._sstate = { list: series, pos: 0 };
    if (grid._sentinel && grid._sentinel.parentNode === grid) grid._sentinel.remove();
    grid.innerHTML = '';
    grid._sentinel = document.createElement('div');
    grid._sentinel.className = 'grid-sentinel';
    grid._sentinel.style.height = '1px';
    grid.appendChild(grid._sentinel);
    appendSeriesBatch(grid);
    if (_pendingRestoreScroll > 0 && grid._sstate) {
      let guard = 0;
      while (grid._sstate.pos < grid._sstate.list.length && guard++ < 40 &&
             document.documentElement.scrollHeight < _pendingRestoreScroll + (window.innerHeight || 800) + 600) {
        appendSeriesBatch(grid);
      }
      const targetY = _pendingRestoreScroll;
      _pendingRestoreScroll = 0;
      requestAnimationFrame(() => window.scrollTo(0, targetY));
    }
    if (!grid._seriesObserver && 'IntersectionObserver' in window) {
      grid._seriesObserver = new IntersectionObserver(es => { if (es.some(e=>e.isIntersecting)) appendSeriesBatch(grid); }, { rootMargin: '600px' });
    }
    if (grid._seriesObserver) grid._seriesObserver.observe(grid._sentinel);
    return;
  }

// Windowed rendering: keep a constant DOM budget; rendering the whole library OOMs iOS Safari.
  if (grid._gridObserver) { try { grid._gridObserver.disconnect(); } catch (e) {} grid._gridObserver = null; }
  grid.classList.add('series-container');
  const ctx = gridId.replace('Grid', '').replace('continue', '');
  const _flat = [];
  const _bySid = {};
  series.forEach((s, si) => {
    const sid = ctx + '::' + s.name;
    _bySid[sid] = s;
    s.items.forEach((c, ii) => _flat.push({ si, ii, sid }));
  });
  grid._gstate = { series, flat: _flat, bySid: _bySid, pos: 0, openSid: null, openGridEl: null, reclaimed: 0 };
  grid._renderArgs = [gridId, continueId, series];
  armGridRestore(grid);
  grid.innerHTML = '';
  grid._sentinel = document.createElement('div');
  grid._sentinel.className = 'grid-sentinel';
  grid._sentinel.style.height = '1px';
  grid.appendChild(grid._sentinel);
  appendGridBatch(grid);
  if (_pendingRestoreScroll > 0 && grid._gstate) {
    grid._gstate._restoring = true;
    let guard = 0;
    while (grid._gstate.pos < grid._gstate.flat.length && guard++ < 40 &&
           document.documentElement.scrollHeight < _pendingRestoreScroll + (window.innerHeight || 800) + 600) {
      appendGridBatch(grid);
    }
    grid._gstate._restoring = false;
    const targetY = _pendingRestoreScroll;
    _pendingRestoreScroll = 0;
    requestAnimationFrame(() => window.scrollTo(0, targetY));
  }
}

// Reclaiming offscreen sections is one-way: scrolling back up left permanent
// blank gaps. Rebuild from the original arguments when the user scrolls up;
// the render is deterministic, so cards land at the same offsets.
function armGridRestore(grid) {
  if (grid._restoreArmed) return;
  grid._restoreArmed = true;
  let lastY = window.scrollY;
  let busy = false;
  window.addEventListener('scroll', () => {
    const st = grid._gstate;
    const y = window.scrollY;
    if (!st || !st.reclaimed || busy) { lastY = y; return; }
    if (y < lastY - 150) {
      busy = true;
      try { renderGrid.apply(null, grid._renderArgs); } catch (e) {}
      requestAnimationFrame(() => { window.scrollTo(0, y); busy = false; });
    }
    lastY = y;
  }, { passive: true });
}

function appendSeriesBatch(grid) {
  const SERIES_BATCH = 60;
  const st = grid._sstate;
  if (!st) return;
  const slice = st.list.slice(st.pos, st.pos + SERIES_BATCH);
  if (!slice.length) return;
  const html = slice.map((s, i) => renderSeriesCard(s, st.pos + i, st.pos > 0)).join('');
  st.pos += slice.length;
  if (grid._sentinel && grid._sentinel.parentNode === grid) grid._sentinel.insertAdjacentHTML('beforebegin', html);
  else grid.insertAdjacentHTML('beforeend', html);
}

function appendGridBatch(grid) {
  const GRID_BATCH = 60;
  const st = grid._gstate;
  if (!st) return;
  let n = 0;
  const isStatic = st.pos > 0;   // sections appended after the first batch skip the entrance animation
  while (st.pos < st.flat.length && n < GRID_BATCH) {
    const f = st.flat[st.pos];
    const s = st.series[f.si];
    if (f.sid !== st.openSid) {
      st.openSid = f.sid;
      if (s.name === '') {
        const flatBody = document.createElement('div');
        flatBody.className = 'series-body' + (isStatic ? ' wk-static' : '');
        flatBody.innerHTML = '<div class="series-grid"></div>';
        grid.insertBefore(flatBody, grid._sentinel);
        st.openGridEl = flatBody.querySelector('.series-grid');
      } else {
        const section = document.createElement('div');
        section.className = 'series-section' + (collapsedSeries.has(f.sid) ? ' collapsed' : '') + (isStatic ? ' wk-static' : '');
        section.dataset.sid = f.sid;
        var _count = (s.count != null) ? s.count : s.items.length;
        var _total = (s.total != null) ? s.total : _count;
        var _btn = '';
        if (selectedTag && s.tag === selectedTag) {
          _btn = '<span class="series-viewall" onclick="event.stopPropagation();clearTagFilter()">\u2190 \u8fd4\u56de\u5168\u90e8</span>';
        } else if (s.tag && _total > _count) {
          _btn = '<span class="series-viewall" onclick="event.stopPropagation();toggleTagFilter(\'' + s.tag.replace(/'/g, "\\'") + '\')">\u67e5\u770b\u5168\u90e8 ' + _total + ' \u672c \u203a</span>';
        }
        section.innerHTML =
          '<div class="series-section-header" onclick="toggleSeriesSection(this)">' +
            '<span class="series-title"><span class="series-name">' + escHtml(s.name) + '</span><span class="count">' + _count + '</span></span>' +
            _btn +
            '<svg class="series-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
          '</div>' +
          '<div class="series-body"><div class="series-grid"></div></div>';
        grid.insertBefore(section, grid._sentinel);
        st.openGridEl = section.querySelector('.series-grid');
      }
    }
    if (st.openGridEl && !collapsedSeries.has(f.sid)) {
      st.openGridEl.insertAdjacentHTML('beforeend', renderSingleMangaCard(s.items[f.ii], f.ii, isStatic));
    }
    st.pos++; n++;
  }
// Only the chunked mode reclaims offscreen sections; the flat list keeps every card.
  try {
    if (st.series.length > 1 && !st._restoring) {
      const vh = window.innerHeight || 800;
      let removed = 0;
      for (let i = 0; i < grid.children.length && removed < 1; i++) {
        const node = grid.children[i];
        if (node === grid._sentinel || !node.classList) continue;
        if (node.classList.contains('series-section') && !node.contains(st.openGridEl)) {
          const r = node.getBoundingClientRect();
          if (r.bottom < -vh * 2) { node.remove(); removed++; st.reclaimed++; }
        }
      }
    }
  } catch (e) {}
  if (st.pos >= st.flat.length) {
    if (grid._sentinel && grid._sentinel.parentNode) grid._sentinel.remove();
    if (grid._gridObserver) { try { grid._gridObserver.disconnect(); } catch (e) {} grid._gridObserver = null; }
  } else if (grid._sentinel && !grid._gridObserver) {
    grid._gridObserver = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) appendGridBatch(grid);
    }, { rootMargin: '600px' });
    grid._gridObserver.observe(grid._sentinel);
  }
  if (typeof loadPdfCovers === 'function') setTimeout(loadPdfCovers, 50);
}

function renderSingleMangaCard(comic, index = 0, isStatic = false) {
  const meta = parseMangaMeta(comic.name);
  const authorStr = (comic.authors && comic.authors.length > 0) ? comic.authors.slice(0, 2).join('、') : meta.author;
  const coverUrl = ComicAPI.getCoverUrl(comic.id, comic.coverV);
  
  const pct = (comic.progress && comic.progress.totalPages > 0 && comic.progress.page > 0)
    ? Math.round((comic.progress.page / comic.progress.totalPages) * 100) : 0;
  const flatTags = (comic.tags || []).slice(0, 3).map(escHtml).join(' · ');
  const extUpper = comic.ext ? comic.ext.toUpperCase() : '';
  const subText = [authorStr ? escHtml(authorStr) : '', extUpper].filter(Boolean).join(' · ');
  return `
  <div class="manga-card${isStatic ? ' wk-static' : ''}" style="animation-delay:${isStatic ? 0 : index * 0.03}s" 
       role="link" tabindex="0" onkeydown="if(event.key==='Enter'){event.preventDefault();this.click()}"
       onclick="openComicById('${comic.id}', this)"
       oncontextmenu="event.preventDefault();showComicMenu(event,'${comic.id}')">
    <div class="manga-cover-wrap">
      <img src="${coverUrl}" class="manga-cover" alt="" loading="lazy" decoding="async" onerror="this.hidden=true;this.nextElementSibling.hidden=false">
      <div class="placeholder-cover" hidden>${ico('book')}</div>
      ${pct > 0 ? `<div class="wk-card-prog"><i style="width:${pct}%"></i></div>` : ''}
      ${comic.bookmarked ? '<div class="badge-bookmark">' + ico('star', 'fill') + '</div>' : ''}
    </div>
    <div class="manga-meta-wrapper">
      <div class="title">${escHtml(displayTitle(meta.title))}</div>
      ${subText ? `<div class="author">${authorStr ? ico('pen') + ' ' : ''}${subText}</div>` : ''}
      ${flatTags ? `<div class="wk-flat-tags">${flatTags}</div>` : ''}
      ${pct > 0 ? `<div class="wk-flat-prog"><span class="wk-flat-prog-track"><i style="width:${pct}%"></i></span><span>读至 ${pct}%</span></div>` : ''}
    </div>
    <span class="wk-flat-chevron" aria-hidden="true">${ico('chevron-right')}</span>
  </div>`;
}

// 漫画页：按系列折叠（多卷→一张卡，单本→平铺）。函数名沿用旧名，调用点不变。
function renderComicGridByTag() { _renderGridByTagFor('comic'); }

function _renderGridByTagFor(scope, opts) {
  const cfg = _TAG_SCOPES[scope];
  if (!cfg) return;
  const mode = (opts && opts.mode) || cfg.getMode();
  const selected = (opts && 'selected' in opts) ? opts.selected : cfg.getSelected();
  document.querySelectorAll('#page-' + scope + ' .sort-chip, #page-' + scope + ' .wk-seg-btn[data-sort], #page-' + scope + ' .wk-inline-tab[data-sort]').forEach(b => b.classList.toggle('active', b.dataset.sort === mode));

  let list = (allSeries[scope] || []).map(s => selected
    ? { ...s, items: (s.items || []).filter(c => (c.tags || []).includes(selected)) }
    : s
  ).filter(s => (s.items || []).length > 0);

  const flat = list.flatMap(s => s.items || []);
  const grid = document.getElementById(cfg.gridId);

  // Apple 模式下保留小说页旧版整列时间平铺；文库模式下与漫画统一支持 按最新 / 按系列 / 按书名。
  if (currentDesign !== 'wenku' && cfg.layout === 'flat') {
    renderSeriesCards([], cfg.gridId + 'SeriesWrap', cfg.gridId);
    const sorted = flat.slice().sort((a, b) => (new Date(b.mtime || 0) - new Date(a.mtime || 0)));
    renderGrid(cfg.gridId, cfg.continueId, [{ name: '', count: sorted.length, items: sorted }]);
    return;
  }

  const { multi, single } = splitSeriesForCollapse(list, null);
  const wrapTargetId = cfg.wrapId || (cfg.gridId + 'SeriesWrap');
  if (scope === 'comic') {
    const units = (mode === 'time' || mode === 'name')
      ? buildTimeUnits(multi, single, mode)
      : buildSeriesUnits(multi, single);
    renderPaginatedCatalog('comic', cfg.gridId, cfg.continueId, units, flat, wrapTargetId);
    return;
  }
  if (mode === 'time' || mode === 'name') {
    const units = buildTimeUnits(multi, single, mode);
    renderSeriesCards([], wrapTargetId, cfg.gridId);
    renderTimeUnits(cfg.gridId, cfg.continueId, units, flat);
    return;
  }

  renderSeriesCards(multi, wrapTargetId, cfg.gridId);
  renderGrid(cfg.gridId, cfg.continueId, single.length ? [{ name: '单本作品', count: single.length, items: single }] : [], flat);
  if (!single.length && grid) grid.innerHTML = '';
}

function renderNovelTagCloud() { _renderTagCloudFor('novel'); }
function toggleNovelTagFilter(tag) {
  selectedNovelTag = (selectedNovelTag === tag) ? null : tag;
  renderNovelTagCloud();
  if (currentDesign === 'wenku') renderArchiveShelf('novel');
  renderNovelGridByTag();
}
function clearNovelTagFilter() {
  selectedNovelTag = null;
  renderNovelTagCloud();
  if (currentDesign === 'wenku') renderArchiveShelf('novel');
  renderNovelGridByTag();
}
function renderNovelGridByTag() { _renderGridByTagFor('novel'); }

let currentOnlinePage = 1;
let currentOnlineKeyword = '';
let currentOnlineMaxPage = 1;
let currentOnlineOrder = 'mr';
let currentOnlineSource = '';

function populateOnlineSources() {
  const sel = document.getElementById('onlineSourceSelect');
  if (!sel) return;
  api('/api/online/sources').then(async res => {
    const data = await res.json().catch(() => ({ sources: [] }));
    const list = (data.sources || []);
    sel.innerHTML = list.map(s => `<option value="${escAttr(s.key)}">${escHtml(s.name)}</option>`).join('');
    if (list.length > 1) {
      sel.style.display = 'inline-block';
      if (!currentOnlineSource || !list.find(s => s.key === currentOnlineSource)) {
        currentOnlineSource = list[0].key;
      }
      sel.value = currentOnlineSource;
    } else {
      sel.style.display = 'none';
      currentOnlineSource = list.length ? list[0].key : '';
    }
  }).catch(() => {  });
}

function onOnlineSourceChange() {
  const sel = document.getElementById('onlineSourceSelect');
  if (sel) currentOnlineSource = sel.value;
}

function onlineImgUrl(rawUrl) {
  const src = currentOnlineSource ? `&source=${encodeURIComponent(currentOnlineSource)}` : '';
  return `/api/online/img?url=${encodeURIComponent(rawUrl)}${src}`;
}

function onOnlineSearchInput() {
  const v = document.getElementById('onlineSearchInput');
  const c = document.getElementById('onlineSearchClear');
  if (c) c.style.display = v && v.value ? 'block' : 'none';
}

function clearOnlineSearch() {
  const v = document.getElementById('onlineSearchInput');
  if (v) v.value = '';
  onOnlineSearchInput();
  currentOnlineKeyword = '';
  currentOnlinePage = 1;
  const results = document.getElementById('onlineResults');
  const empty = document.getElementById('onlineEmpty');
  const initial = document.getElementById('onlineInitial');
  if (results) results.style.display = 'none';
  if (empty) empty.style.display = 'none';
  if (initial) initial.style.display = 'block';
}

async function onlineSearch(page) {
  const v = document.getElementById('onlineSearchInput');
  const kw = (v ? v.value : '').trim();
  if (!kw) { toast('请输入搜索关键词'); return; }
  currentOnlineKeyword = kw;
  currentOnlinePage = page || 1;
  currentOnlineOrder = 'mr';

  const loading = document.getElementById('onlineLoading');
  const initial = document.getElementById('onlineInitial');
  const results = document.getElementById('onlineResults');
  const empty = document.getElementById('onlineEmpty');
  if (loading) loading.style.display = 'block';
  if (initial) initial.style.display = 'none';
  if (results) results.style.display = 'none';
  if (empty) empty.style.display = 'none';

  const seq = nextSeq('onlineSearch');
  const reqPage = currentOnlinePage;
  try {
    const res = await api(`/api/online/search?q=${encodeURIComponent(kw)}&order=${currentOnlineOrder}&page=${reqPage}`);
    const data = await res.json();
    if (!res.ok) { toast(data.error || '搜索失败'); if (loading) loading.style.display = 'none'; return; }
    if (isStale('onlineSearch', seq)) return;
    currentOnlineMaxPage = data.maxPage || 1;
    const grid = document.getElementById('onlineGrid');
    if (grid) {
      const html = (data.comics || []).map(renderOnlineCard).join('');
      // Page 1 replaces; later pages append, otherwise "load more" drops the first page.
      if (reqPage > 1) grid.insertAdjacentHTML('beforeend', html);
      else grid.innerHTML = html;
    }
    if (loading) loading.style.display = 'none';
    if (data.comics && data.comics.length > 0) {
      if (results) results.style.display = 'block';
      const more = document.getElementById('onlineMore');
      if (more) more.style.display = currentOnlinePage < currentOnlineMaxPage ? 'block' : 'none';
    } else {
      if (empty) empty.style.display = 'block';
    }
  } catch (err) {
    if (loading) loading.style.display = 'none';
    if (err.message === '登录已过期') return;
    toast('在线搜索出错：' + (err.message || err));
  }
}

function renderOnlineCard(c) {
  const title = c.title || '';
  const author = c.author || '';
  const cover = c.cover ? onlineImgUrl(c.cover) : '';
  const src = c._source || currentOnlineSource || '';
  const badge = src ? `<span class="online-src-badge">${escHtml(src)}</span>` : '';
  const _k = queueKey(c.id, src);
  onlineCache[_k] = { title: c.title || '', cover: c.cover || '' };
  const _q = inQueue(c.id, src);
  return `<div class="manga-card" onclick="handleOnlineCardTap('${escHtml(c.id)}','${escHtml(src)}',this)" oncontextmenu="event.preventDefault();longPressQueue('${escHtml(c.id)}','${escHtml(src)}',this)">
    <div class="manga-cover-wrap">
      <div class="vol-check" style="display:${_q ? 'flex' : 'none'};position:absolute;top:6px;right:6px;z-index:3;width:20px;height:20px;border-radius:50%;background:#0A84FF;color:#fff;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,.4)">${ico('check')}</div>
      ${cover ? `<img src="${cover}" class="manga-cover" alt="" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<div class=placeholder-cover>' + ico('book') + '</div>'">`
        : `<div class="placeholder-cover">${escHtml(title.slice(0, 2))}</div>`}
      ${badge}
    </div>
    <div class="manga-meta-wrapper">
      <div class="title">${escHtml(title)}</div>
      ${author ? `<div class="author">${ico('pen')} ${escHtml(author)}</div>` : ''}
    </div>
  </div>`;
}

async function onlineOpenAlbum(id, source) {
  if (source) currentOnlineSource = source;
  detailBackPage = 'online';
  // 不记这一行，从详情返回在线列表就会滚回顶部（原来就是这个 bug）。
  detailBackScroll = window.scrollY || document.documentElement.scrollTop || 0;
  const el = document.getElementById('detailContent');
  if (el) el.innerHTML = '<div class="profile-loading">加载中…</div>';
  switchPage('detail');
  try {
    const qs = currentOnlineSource ? `?source=${encodeURIComponent(currentOnlineSource)}` : '';
    const res = await api(`/api/online/album/${encodeURIComponent(id)}${qs}`);
    const data = await res.json();
    if (!res.ok) { if (el) el.innerHTML = `<div class="empty-state"><p>${escHtml(data.error || '加载失败')}</p></div>`; return; }
    renderOnlineDetail(data);
  } catch (err) {
    if (err.message === '登录已过期') return;
    if (el) el.innerHTML = '<div class="empty-state"><p>详情加载失败</p></div>';
  }
}

function renderOnlineDetail(a) {
  if (a._source) currentOnlineSource = a._source;
  currentOnlineAlbum = a;
  const cover = a.cover ? onlineImgUrl(a.cover) : '';
  const tags = [].concat(a.tags && a.tags.author || [], a.tags && a.tags.tags || [], a.tags && a.tags.works || [], a.tags && a.tags.actors || []);
  const tagHtml = tags.map(t => `<span class="detail-tag">${escHtml(t)}</span>`).join('');
  const chapters = a.chapters || [];
  const chapterHtml = chapters.map(ch => `
    <div class="volume-item" style="display:flex;align-items:center;gap:8px"
      onclick="onlineOpenChapter('${escHtml(ch.id)}','${escHtml(a.title).replace(/'/g, "\\'")}','${escHtml(ch.title).replace(/'/g, "\\'")}','${escHtml(a._source || '')}')">
      <div class="volume-info" style="flex:1;min-width:0">
        <div class="volume-name">${escHtml(ch.title)}</div>
      </div>
      <button style="flex:none;background:transparent;border:1px solid var(--border,#333);color:var(--muted,#aaa);border-radius:8px;padding:5px 9px;font-size:13px;line-height:1;cursor:pointer"
        title="下载本话到本地库"
        onclick="event.stopPropagation();dlOnlineChapter('${escHtml(ch.id)}','${escHtml(ch.title).replace(/'/g, "\\'")}')">${ico('download')}</button>
    </div>`).join('');

  let html = `
    <button class="detail-back" onclick="showDetailBack()" aria-label="返回">${ico('arrow-left')}</button>
    <div class="detail-hero">
      <div class="detail-cover">
        ${cover ? `<img src="${cover}" alt="" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<div class=placeholder-cover>' + ico('book') + '</div>'">` : `<div class="placeholder-cover">${ico('book')}</div>`}
      </div>
      <div class="detail-meta-col">
        <div class="detail-title">${escHtml(a.title)}</div>
        ${a.author ? `<div class="detail-sub">作者：${escHtml(a.author)}</div>` : ''}
        ${a.likes ? `<div class="detail-sub">${ico('heart', 'fill')} ${a.likes}</div>` : ''}
        ${a.updateDate ? `<div class="detail-sub">更新：${escHtml(a.updateDate)}</div>` : ''}
        ${tagHtml ? `<div class="detail-tags">${tagHtml}</div>` : ''}
        <button class="detail-start" onclick="onlineOpenChapter('${escHtml(chapters[0] ? chapters[0].id : a.id)}','${escHtml(a.title).replace(/'/g, "\\'")}','${escHtml(chapters[0] ? chapters[0].title : '第1話').replace(/'/g, "\\'")}','${escHtml(a._source || '')}')">开始阅读</button>
        <button class="detail-start" style="background:rgba(255,255,255,0.08);color:var(--text,#eaeaea);margin-top:10px"
          onclick="dlOnlineAlbum()">${ico('download')} 下载到库（${chapters.length} 话）</button>
        <button class="detail-start" style="background:transparent;border:1px solid var(--border,#333);color:var(--muted,#aaa);margin-top:8px"
          onclick="toggleQueue('${escHtml(a.id)}','${escHtml(a._source || '')}',this)">${inQueue(a.id, a._source) ? ico('check') + ' 已在下载清单' : ico('plus') + ' 加入下载清单'}</button>
      </div>
    </div>`;
  if (a.description) {
    html += `<div class="detail-section-title">简介</div><div class="jm-detail-meta" style="padding:0 4px 12px;color:var(--muted,#aaa);line-height:1.7;font-size:13px;">${escHtml(a.description)}</div>`;
  }
  if (chapters.length > 0) {
    html += `<div class="detail-section-title">章节列表<span class="count">共 ${chapters.length} 章</span></div><div class="volume-list">${chapterHtml}</div>`;
  }
  const el = document.getElementById('detailContent');
  if (el) el.innerHTML = html;
  const titleEl = document.getElementById('detailTitle');
  if (titleEl) titleEl.textContent = (a.title || '').length > 16 ? a.title.slice(0, 16) + '…' : (a.title || '');
}

async function onlineOpenChapter(epId, title, chapterTitle, source) {
  if (source) currentOnlineSource = source;
  try {
    const qs = currentOnlineSource ? `?source=${encodeURIComponent(currentOnlineSource)}` : '';
    const res = await api(`/api/online/chapter/${encodeURIComponent(epId)}${qs}`);
    const data = await res.json();
    if (!res.ok) { toast(data.error || '章节加载失败'); return; }
    const images = data.images || [];
    if (images.length === 0) { toast('该章节无图片'); return; }
    openReader({
      id: 'jm-' + epId,
      name: chapterTitle && chapterTitle !== '第1話' ? `${title} ${chapterTitle}` : title,
      ext: 'cbz',
      online: true,
      source: currentOnlineSource,
      images,
      pageCount: images.length,
    });
  } catch (err) {
    if (err.message === '登录已过期') return;
    toast('章节加载出错：' + (err.message || err));
  }
}

let currentOnlineAlbum = null;
let _dlJobId = null;
let _dlTimer = null;

function dlOnlineAlbum() {
  const a = currentOnlineAlbum;
  if (!a) return;
  const eps = (a.chapters || []).map(ch => ({ id: ch.id, title: ch.title }));
  if (!eps.length) { toast('没有可下载的章节'); return; }
  startOnlineDownload(a.title, eps, a);
}

function dlOnlineChapter(epId, epTitle) {
  const a = currentOnlineAlbum;
  startOnlineDownload(a ? a.title : epTitle, [{ id: epId, title: epTitle || '' }], a || {});
}

function dlCurrentOnlineChapter() {
  if (typeof readerState === 'undefined' || !readerState || !readerState.comic) return;
  const c = readerState.comic;
  if (!c.online) return;
  const epId = String(c.id || '').replace(/^jm-/, '');
  if (!epId) { toast('无法识别章节 ID'); return; }
  startOnlineDownload(c.name || epId, [{ id: epId, title: '' }], { _source: c.source, title: c.name });
}

// 返回 Promise：批量下载靠它串行推进。以前这里是 fire-and-forget，
// 一旦某个任务失败，队列就永远卡在 await 上 —— 这就是"选好了却不下载"。
function startOnlineDownload(albumTitle, episodes, album) {
  return new Promise(resolve => {
    if (_dlJobId) { dlModalError('已有下载任务进行中'); resolve(false); return; }
    const body = {
      source: (album && (album._source || album.source)) || currentOnlineSource || '',
      albumTitle: albumTitle || '',
      sourceId: (album && album.id) ? String(album.id) : '',
      authors: (album && album.tags && album.tags.author) || (album && album.author ? [album.author] : []),
      tags: (album && album.tags && album.tags.tags) || [],
      episodes,
    };
    dlModalShow(albumTitle, episodes.length);
    (async () => {
      try {
        const res = await api('/api/online/download', { method: 'POST', body });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = data.error || '创建下载任务失败';
          dlModalError(msg);
          resolve(false);
          return;
        }
        _dlJobId = data.jobId;
        _dlPending = { resolve };
        pollDownload(_dlJobId);
      } catch (err) {
        if (err.message === '登录已过期') { resolve(false); return; }
        dlModalError(err.message || '网络错误');
        resolve(false);
      }
    })();
  });
}

function pollDownload(jobId) {
  clearInterval(_dlTimer);
  _dlTimer = setInterval(async () => {
    let j = null;
    try {
      const res = await api('/api/online/download/' + encodeURIComponent(jobId));
      j = await res.json();
      if (!res.ok) throw new Error(j.error || '查询失败');
    } catch (err) {
      if (err.message === '登录已过期') { finishDl(false); return; }
      dlModalError(err.message || '查询失败');
      finishDl(false);
      return;
    }
    dlModalUpdate(j);
    if (j.status === 'done') {
      toast(ico('check-circle') + ' 已入库：' + (j.files || []).join('、'));
      loadAllData(true, currentTab, true);
      setTimeout(dlModalHide, 2200);
      finishDl(true);
    } else if (j.status === 'error') {
      toast('下载失败：' + (j.error || '未知错误'));
      finishDl(false);
    }
  }, 1200);
}

function stopDlPoll() {
  clearInterval(_dlTimer);
  _dlTimer = null;
  _dlJobId = null;
}

// 结束当前任务：清轮询、放行队列。无论成功失败都必须走到这里，
// 否则批量下载会永远停在第一本。
function finishDl(ok) {
  stopDlPoll();
  const pending = _dlPending;
  _dlPending = null;
  if (pending) pending.resolve(ok);
}

function dlModalEnsure() {
  let m = document.getElementById('dlModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'dlModal';
  m.className = 'modal-mask';
  m.innerHTML = `
    <div class="modal-box">
      <div class="modal-title">下载到本地库</div>
      <div class="modal-sub" id="dlSub">准备中…</div>
      <div style="height:8px;border-radius:6px;background:rgba(255,255,255,0.08);overflow:hidden;margin:12px 0 6px">
        <div id="dlBar" style="height:100%;width:0;background:linear-gradient(90deg,#ff5b78,#ff8a5b);transition:width .4s"></div>
      </div>
      <div style="font-size:12px;color:var(--muted,#888);min-height:18px" id="dlInfo"></div>
      <div class="modal-actions">
        <button class="modal-btn ghost" onclick="dlModalBackground()">转入后台</button>
      </div>
    </div>`;
  document.body.appendChild(m);
  return m;
}
function dlModalShow(title, count) {
  const m = dlModalEnsure();
  const sub = document.getElementById('dlSub');
  if (sub) sub.textContent = `${title || ''} · 共 ${count} 话`;
  const bar = document.getElementById('dlBar');
  if (bar) bar.style.width = '0%';
  const info = document.getElementById('dlInfo');
  if (info) info.textContent = '正在创建任务…';
  m.style.display = 'flex';
}
function dlModalUpdate(j) {
  const bar = document.getElementById('dlBar');
  if (bar) bar.style.width = (j.overall || 0) + '%';
  const info = document.getElementById('dlInfo');
  if (info) {
    const ep = j.epCount > 1 ? `第 ${j.epIndex}/${j.epCount} 话 · ` : '';
    const pg = j.pageTotal ? `${j.pageDone}/${j.pageTotal} 页 · ` : '';
    info.textContent = ep + pg + (j.message || '');
  }
}
function dlModalError(msg) {
  stopDlPoll();
  const info = document.getElementById('dlInfo');
  if (info) info.innerHTML = ico('x-circle') + ' ' + escHtml(String(msg));
}
function dlModalHide() {
  const m = document.getElementById('dlModal');
  if (m) m.style.display = 'none';
}
function dlModalBackground() {
  finishDl(true);
  dlModalHide();
  toast('已转入后台下载，可在「我的」或「管理后台」查看进度');
}

function applyRoute(hash) {
  const h = (hash || '').replace(/^#/, '');
  if (!h) { switchPage('comic'); return; }
  const m = h.match(/^reader\/(.+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!readerState || readerState.comic.id !== id) {
      openReaderById(id);
    }
    return;
  }
  const dm = h.match(/^detail\/(.+)$/);
  if (dm) {
    const did = decodeURIComponent(dm[1]);
// `currentTab !== 'detail'` matters: same book, but the user is standing on the author page,
// so the page still has to be brought back.
    if (!currentDetailComic || String(currentDetailComic.sourceId || currentDetailComic.id) !== did || currentTab !== 'detail') {
      showDetailForComic(did);
    }
    return;
  }
  if (h === 'detail') {
    if (currentDetailComic) { switchPage('detail'); }
    else { switchPage('all'); }
    return;
  }
  const am = h.match(/^author\/(.+)$/);
  if (am) {
    showAuthorWorks(decodeURIComponent(am[1]));
    return;
  }
  const tabs = ['comic','novel','all','online','ranking','profile'];
  if (tabs.includes(h)) {
    if (currentTab !== h) {
      const fromSub = currentTab === 'detail' || currentTab === 'author';
      switchPage(h, fromSub ? { replace: true, isBack: true, transition: 'pop', restoreScrollY: detailBackScroll || authorBackScroll || 0 } : undefined);
      if (fromSub) detailBackScroll = 0;
    }
  } else {
    switchPage('comic');
  }
}
window.addEventListener('hashchange', () => { applyRoute(location.hash); });
// init() resolves the initial route itself, after the library is loaded — see the tail of init().

// Which tab an incoming URL sits on. Sub-pages (#detail, #author, #reader) fall back to 全库,
// because the history entry does not record what was underneath.
function routeTab(hash) {
  const h = (hash || '').replace(/^#/, '');
  if (!h) return 'comic';
  if (/^(detail|author|reader)\//.test(h)) return 'all';
  return ['comic','novel','all','online','ranking','profile'].includes(h) ? h : 'comic';
}

function attachHorizontalScrollPhysics(scroller) {
  // Native momentum scroll without parent CSS-var tilt/skew keeps horizontal strip 60fps-clean.
  if (scroller) scroller._hasPhysics = true;
}

let _closeReaderToken = 0;

function _rememberCover(src) {
  if (!src) return;
  if (_presentedCovers.has(src)) return;
  if (_presentedCovers.size >= 400) {
    const first = _presentedCovers.values().next().value;
    if (first !== undefined) _presentedCovers.delete(first);
  }
  _presentedCovers.add(src);
}

function _wireCoverArrival(root) {
  if (!root || (matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const imgs = root.querySelectorAll('.manga-cover-wrap img, .rec-cover img');
  imgs.forEach(img => {
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src) return;
    if (img.complete || _presentedCovers.has(src)) {
      _rememberCover(src);
      img.classList.remove('cover-arriving');
      return;
    }
    if (img.dataset.coverWired === '1') return;
    img.dataset.coverWired = '1';
    img.classList.add('cover-arriving');
    const done = () => {
      _rememberCover(src);
      img.classList.remove('cover-arriving');
      img.classList.add('cover-arrived');
      setTimeout(() => img.classList.remove('cover-arrived'), 260);
    };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
}

function closeReaderFast() {
  const readerEl = document.getElementById('reader');
  if (!readerEl || readerEl.style.display === 'none') return;

  window._epubCloseToken = (window._epubCloseToken || 0) + 1;
  readerEl.classList.remove('entering');
  readerEl.classList.add('exiting');
  removeFloatingBackButton();

  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  if (typeof updateLocalProgressAfterRead === 'function') {
    updateLocalProgressAfterRead();
  }

  const token = ++_closeReaderToken;

  const teardown = () => {
    if (token !== _closeReaderToken) return;

    readerEl.querySelectorAll('canvas').forEach(cv => {
      cv.width = 1;
      cv.height = 1;
      const ctx = cv.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, 1, 1);
    });

    if (typeof window.__coreCloseReader === 'function') {
      window.__coreCloseReader();
    }
    readerEl.classList.remove('exiting', 'entering');
    readerEl.style.transform = '';
    readerEl.style.display = 'none';
  };

  setTimeout(teardown, 220);
}

window.closeReader = closeReaderFast;
// Bump the token when a new book opens, or the deferred teardown hides the new reader.
window.__cancelReaderTeardown = function () { _closeReaderToken++; };
window.addEventListener('popstate', (e) => {
  if (typeof epubState !== 'undefined' && epubState && typeof closeEpubReader === 'function') {
    closeEpubReader();
    return;
  }
  const readerEl = document.getElementById('reader');
  const isReaderActive = readerEl && readerEl.style.display !== 'none' && !readerEl.classList.contains('exiting');

  if (isReaderActive) {
    if (typeof closeReaderFast === 'function') {
      closeReaderFast();
    }
    return;
  }
});
// Update progress in memory; a full reload fired three library API calls per close.
function updateLocalProgressAfterRead() {
  if (!readerState?.comic || readerState.comic.online) return;
  const cId = readerState.comic.id;
  const curPage = readerState.currentPage || 1;
  const total = readerState.totalPages || readerState.comic.pageCount || 1;

  const target = comicsById.get(cId);
  if (!target) return;
  target.progress = { ...target.progress, page: curPage, totalPages: total, updatedAt: new Date().toISOString() };

  const flatComics = (allSeries[currentTab] || allSeries.comic || []).flatMap(s => s.items || []);
  const contId = currentTab === 'novel' ? 'continueNovel' : (currentTab === 'all' ? 'continueAll' : 'continueComic');
  const contEl = $(contId);

  if (contEl && flatComics.length > 0) {
    const withProgress = flatComics
      .filter(c => c.progress && c.progress.page > 0)
      .sort((a, b) => new Date(b.progress.updatedAt || 0) - new Date(a.progress.updatedAt || 0))
      .slice(0, 1);

    if (withProgress.length > 0 && typeof renderContinueCard === 'function') {
      contEl.innerHTML = renderContinueCard(withProgress[0]);
      contEl.style.display = 'block';
    }
  }

  fetch(`/api/comic/${cId}/progress`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'comic-reader'
    },
    body: JSON.stringify({ page: curPage, totalPages: total })
  }).catch(() => {});
}
let _readerBackTimer = null;

function ensureFloatingBackButton() {
  let btn = document.getElementById('readerFloatingBack');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'readerFloatingBack';
    btn.className = 'reader-floating-back';
    btn.setAttribute('aria-label', '返回书架');
    btn.innerHTML = `
      <svg viewBox="0 0 24 24">
        <polyline points="15 18 9 12 15 6"></polyline>
      </svg>
    `;
    btn.onclick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (typeof closeReader === 'function') {
        closeReader();
      } else {
// Never history.back() here either: leaving the reader must not be able to close the tab.
        switchPage('comic', { replace: true });
      }
    };
    document.body.appendChild(btn);

  }

  return btn;
}

function setFloatingBackVisible(visible) {
  clearTimeout(_readerBackTimer);
  if (visible) {
    const btn = ensureFloatingBackButton();
    btn.style.display = 'flex';
    btn.classList.remove('ghost');
  } else {
    const btn = document.getElementById('readerFloatingBack');
    if (btn) {
      btn.style.display = 'none';
      btn.classList.add('ghost');
    }
  }
}

function removeFloatingBackButton() {
  clearTimeout(_readerBackTimer);
  const btn = document.getElementById('readerFloatingBack');
  if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
  else if (btn) btn.style.display = 'none';
}


// ── Mobile Interactive Right-Swipe Back Gesture (Detail / Author) ───────────
let _swipeBackInited = false;
function _initSwipeBackGesture() {
  if (_swipeBackInited || typeof window === 'undefined') return;
  _swipeBackInited = true;

  let st = null;
  const resetSwipeVisuals = (animateBack) => {
    if (!st) return;
    const { activeEl, underEl, activeScroll } = st;
    if (animateBack && activeEl) {
      activeEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      activeEl.style.transform = 'translate3d(0, 0, 0)';
      if (underEl) {
        underEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out';
        underEl.style.transform = 'translate3d(-10%, 0, 0)';
        underEl.style.opacity = '0.88';
      }
      const elRef = activeEl, uRef = underEl, restoreY = activeScroll;
      setTimeout(() => {
        elRef.classList.remove('page-anim-layer', 'page-anim-front', 'page-anim-opaque', 'page-no-anim');
        elRef.style.transition = '';
        elRef.style.transform = '';
        elRef.style.top = '';
        if (uRef) {
          uRef.classList.remove('page-swipe-under', 'page-restoring', 'page-no-anim');
          uRef.style.transition = '';
          uRef.style.transform = '';
          uRef.style.opacity = '';
        }
        window.scrollTo(0, restoreY);
      }, 230);
    } else {
      if (activeEl) {
        activeEl.classList.remove('page-anim-layer', 'page-anim-front', 'page-anim-opaque', 'page-no-anim');
        activeEl.style.transition = '';
        activeEl.style.transform = '';
        activeEl.style.top = '';
      }
      if (underEl) {
        underEl.classList.remove('page-swipe-under', 'page-restoring', 'page-no-anim');
        underEl.style.transition = '';
        underEl.style.transform = '';
        underEl.style.opacity = '';
      }
      window.scrollTo(0, activeScroll);
    }
    st = null;
  };

  document.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (currentTab !== 'detail' && currentTab !== 'author') return;
    const readerEl = document.getElementById('reader');
    if (readerEl && readerEl.style.display !== 'none') return;
    if (document.querySelector('.modal-backdrop.show, #dlModal[style*="flex"], #jmModal[style*="flex"], #queueModal[style*="flex"]')) return;

    const t = e.target;
    if (t && t.closest && t.closest('.rec-scroll, .filter-chips-track, .wk-wave, .volume-tabs, input, textarea, select, [contenteditable]')) return;

    const touch = e.touches[0];
    const x = touch.clientX;
    const isIosSafariBrowser = /iP(hone|ad|od)/.test(navigator.userAgent) && !window.navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
    const minX = isIosSafariBrowser ? 28 : 0;
    if (x < minX || x > 120) return;

    const activeEl = document.getElementById('page-' + currentTab);
    if (!activeEl || !activeEl.classList.contains('active')) return;
    const backTab = currentTab === 'author'
      ? ((authorBackPage === 'author' ? 'comic' : authorBackPage) || 'detail')
      : (detailBackPage || 'comic');
    const underEl = document.getElementById('page-' + backTab);
    const backScroll = currentTab === 'author' ? (authorBackScroll || 0) : (detailBackScroll || 0);

    st = {
      startX: x,
      startY: touch.clientY,
      startT: performance.now(),
      dx: 0,
      locked: false,
      aborted: false,
      activeEl,
      underEl: underEl && underEl !== activeEl ? underEl : null,
      activeScroll: window.scrollY || document.documentElement.scrollTop || 0,
      activeTop: Math.round(activeEl.getBoundingClientRect().top),
      backScroll
    };
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!st || st.aborted || !e.touches || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;
    if (!st.locked) {
      if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) { st.aborted = true; st = null; return; }
      if (dx > 14 && dx > Math.abs(dy) * 1.4) {
        st.locked = true;
        st.activeTop = Math.round(st.activeEl.getBoundingClientRect().top);
        st.activeScroll = window.scrollY || document.documentElement.scrollTop || 0;
        st.activeEl.style.top = st.activeTop + 'px';
        st.activeEl.classList.add('page-anim-layer', 'page-anim-front', 'page-anim-opaque', 'page-no-anim');
        if (st.underEl) {
          st.underEl.classList.add('page-swipe-under', 'page-restoring', 'page-no-anim');
          window.scrollTo(0, st.backScroll);
        }
      } else {
        return;
      }
    }
    e.preventDefault();
    const clamped = Math.max(0, dx);
    st.dx = clamped;
    const vw = Math.max(320, window.innerWidth || 393);
    const ratio = Math.min(1, clamped / vw);
    st.activeEl.style.transition = 'none';
    st.activeEl.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
    if (st.underEl) {
      st.underEl.style.transition = 'none';
      st.underEl.style.transform = `translate3d(${(-10 * (1 - ratio)).toFixed(2)}%, 0, 0)`;
      st.underEl.style.opacity = (0.88 + 0.12 * ratio).toFixed(3);
    }
  }, { passive: false });

  const endSwipe = () => {
    if (!st) return;
    if (!st.locked) { st = null; return; }
    const vw = Math.max(320, window.innerWidth || 393);
    const dt = Math.max(16, performance.now() - st.startT);
    const vx = st.dx / dt;
    const dx = st.dx;
    const aTop = st.activeTop;
    if (dx > vw * 0.28 || vx > 0.55) {
      const tab = currentTab;
      const aEl = st.activeEl;
      const uEl = st.underEl;
      aEl.style.transition = '';
      if (uEl) {
        uEl.classList.remove('page-swipe-under');
        uEl.style.transition = '';
        uEl.style.transform = '';
        uEl.style.opacity = '';
      }
      st = null;
      if (tab === 'author') showAuthorBack({ startDx: dx, startTop: aTop });
      else showDetailBack({ startDx: dx, startTop: aTop });
    } else {
      resetSwipeVisuals(true);
    }
  };
  document.addEventListener('touchend', endSwipe, { passive: true });
  document.addEventListener('touchcancel', () => resetSwipeVisuals(true), { passive: true });
}
