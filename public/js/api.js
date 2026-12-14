// Thin fetch wrapper over the REST API.
//
// The session is an HttpOnly cookie set by the server, so no token is kept in
// localStorage (any injected script could read it) and none is appended to URLs
// (they end up in history, proxy logs and Referer). The Authorization header is
// only sent when a token happens to exist, for API clients.

const API_BASE = window.location.origin;

function getToken() {
  return null;
}

// Global timeout: a stalled disk must not leave the UI pending forever.
const API_TIMEOUT_MS = 20000;

async function api(path, options = {}) {
  const token = getToken();
  const headers = {
    ...(options.headers || {}),
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    // Required by the server on every state-changing request (CSRF defence).
    'X-Requested-With': 'comic-reader'
  };

  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers, signal: controller.signal });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') {
      throw new Error('请求超时（漫画盘可能暂时性 I/O 繁忙，请重试）');
    }
    throw e;
  }
  clearTimeout(timer);

  if (res.status === 401) {
    localStorage.removeItem('fn_comic_user');
    window.location.href = '/';
    throw new Error('登录已过期');
  }

  return res;
}

async function readJson(res, fallbackMsg = '请求失败') {
  const ct = (res.headers && res.headers.get('content-type')) || '';
  const isJson = ct.includes('application/json');
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const e = new Error((body && body.error) || `${fallbackMsg}（HTTP ${res.status}）`);
    e.status = res.status;
    throw e;
  }
  if (body === null) {
    throw new Error(`${fallbackMsg}（服务返回异常）`);
  }
  return body;
}

// Async race guard: render only if no newer request for the same tag started
// while this one was in flight.
const _seqCounters = new Map();
function nextSeq(tag) {
  const n = (_seqCounters.get(tag) || 0) + 1;
  _seqCounters.set(tag, n);
  return n;
}
function isStale(tag, seq) {
  return (_seqCounters.get(tag) || 0) !== seq;
}

const ComicAPI = {
  login(username, password) {
    return fetch(`${API_BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
  },

  async getLibrary(type, force, opts = {}) {
    const q = [];
    if (type) q.push('type=' + type);
    if (force) q.push('refresh=1');
    // slim=1 drops per-user fields (progress/bookmarked) from the payload; pair it with
    // getProgressSummary() and merge on the client.
    if (opts.slim) q.push('slim=1');
    if (opts.offset !== undefined && opts.offset !== null) q.push('offset=' + encodeURIComponent(opts.offset));
    if (opts.limit !== undefined && opts.limit !== null) q.push('limit=' + encodeURIComponent(opts.limit));
    const res = await api('/api/library' + (q.length ? '?' + q.join('&') : ''));
    if (!res.ok) throw new Error('书库加载失败');
    return res.json();
  },

  async getProgressSummary() {
    const res = await api('/api/progress-summary');
    if (!res.ok) throw new Error('阅读进度加载失败');
    const data = await res.json();
    return data.progress || {};
  },

  async getQueue() {
    const res = await api('/api/queue');
    if (!res.ok) throw new Error('清单加载失败');
    return res.json();
  },

  async putQueue(items) {
    const res = await api('/api/queue', { method: 'PUT', body: { items } });
    return res.json().catch(() => ({}));
  },

  async getRecommendations(scope, after) {
    const path = '/api/recommendations' + (after ? '/shuffle' : '') + '?scope=' + encodeURIComponent(scope);
    const res = await api(path, after ? { method: 'POST', body: { after } } : {});
    if (!res.ok) throw new Error('推荐加载失败');
    return res.json();
  },

  // Deliberately bypasses api(): this runs on a 20s timer, and the shared 401 handler
  // redirects to the login page. A background poll must never be able to sign the user out.
  async getLibraryVersion() {
    try {
      const res = await fetch(`${API_BASE}/api/library/version`, {
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'comic-reader' },
        cache: 'no-store'
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      return null;
    }
  },

  async getShelves() {
    const res = await api('/api/shelves');
    return readJson(res, '书架加载失败');
  },

  async getComments(id) {
    const res = await api(`/api/comic/${id}/comments`);
    return readJson(res, '评论加载失败');
  },
  async postComment(id, payload) {
    const res = await api(`/api/comic/${id}/comments`, { method: 'POST', body: payload });
    return readJson(res, '评论发表失败');
  },

  async getAnnotations(id) {
    const res = await api(`/api/comic/${id}/annotations`);
    return readJson(res, '批注加载失败');
  },
  async addAnnotation(id, payload) {
    const res = await api(`/api/comic/${id}/annotations`, { method: 'POST', body: payload });
    return readJson(res, '批注保存失败');
  },
  async updateAnnotation(id, aid, payload) {
    const res = await api(`/api/comic/${id}/annotations/${aid}`, { method: 'PATCH', body: payload });
    return readJson(res, '批注更新失败');
  },
  async deleteAnnotation(id, aid) {
    const res = await api(`/api/comic/${id}/annotations/${aid}`, { method: 'DELETE' });
    return readJson(res, '批注删除失败');
  },

  async getSummary(id, chapter) {
    const res = await api(`/api/comic/${id}/summary/${chapter}`);
    if (res.status === 404) return null;
    return readJson(res, '摘要加载失败');
  },
  async getAllSummaries(id) {
    const res = await api(`/api/comic/${id}/summary`);
    return readJson(res, '摘要列表加载失败');
  },

  async createShelf(name) {
    const res = await api('/api/shelves', { method: 'POST', body: { name } });
    return readJson(res, '创建书架失败');
  },

  async updateShelf(id, data) {
    const res = await api(`/api/shelves/${id}`, { method: 'PUT', body: data });
    return readJson(res, '更新书架失败');
  },

  async getShelf(id) {
    const res = await api('/api/shelves/' + id);
    return readJson(res, '书架加载失败');
  },

  async deleteShelf(id) {
    const res = await api(`/api/shelves/${id}`, { method: 'DELETE' });
    return readJson(res, '删除书架失败');
  },

  async getContinue() {
    const res = await api('/api/continue');
    return readJson(res, '最近阅读加载失败');
  },

  async getBookmarks() {
    const res = await api('/api/bookmarks');
    return readJson(res, '收藏加载失败');
  },

  async search(q, limit = 120, offset = 0) {
    const res = await api(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`);
    return readJson(res, '搜索失败');
  },

  async getComicInfo(id) {
    const res = await api(`/api/comic/${id}/info`);
    return readJson(res, '书籍信息加载失败');
  },

  getFileUrl(id) {
    return `${API_BASE}/api/comic/${id}/file`;
  },

  getPageUrl(id, num) {
    return `${API_BASE}/api/comic/${id}/page/${num}`;
  },

  // v = cover file mtime; covers are served immutable for a year, so without it a rebuilt
  // cover would never reach a browser that already saw the old one.
  getCoverUrl(id, v) {
    const q = v ? '?v=' + v : '';
    return `${API_BASE}/api/comic/${id}/cover${q}`;
  },

  async saveProgress(id, page, totalPages, seconds) {
    const res = await api(`/api/comic/${id}/progress`, {
      method: 'POST',
      body: { page, totalPages, seconds: seconds || 0 }
    });
    return readJson(res, '保存阅读进度失败');
  },

  async toggleBookmark(id) {
    const res = await api(`/api/comic/${id}/bookmark`, { method: 'POST' });
    return readJson(res, '收藏操作失败');
  },
  async getAstrbotConfig() {
    const res = await api('/api/astrbot/config');
    return readJson(res, '配置加载失败');
  },
  async saveAstrbotConfig(cfg) {
    const res = await api('/api/astrbot/config', { method: 'POST', body: cfg });
    return readJson(res, '配置保存失败');
  },
  async sendAstrbotCommand(opts) {
    const res = await api('/api/astrbot/command', { method: 'POST', body: opts });
    return readJson(res, '指令发送失败');
  },
  async getAstrbotSession(sessionId) {
    const res = await api('/api/astrbot/session/' + encodeURIComponent(sessionId), { method: 'GET' });
    return readJson(res, '会话查询失败');
  },

  async getDownloads(limit, offset, opts = {}) {
    const q = [];
    if (limit) q.push('limit=' + encodeURIComponent(limit));
    if (offset) q.push('offset=' + encodeURIComponent(offset));
    if (opts && opts.scope) q.push('scope=' + encodeURIComponent(opts.scope));
    const res = await api('/api/online/downloads' + (q.length ? '?' + q.join('&') : ''));
    return readJson(res, '下载列表加载失败');
  },

  async startOnlineDownload(payload) {
    const res = await api('/api/online/download', { method: 'POST', body: payload });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  },

  async startBatchDownload(items) {
    const res = await api('/api/online/download/batch', { method: 'POST', body: { items } });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  },

  async cancelDownload(jobId) {
    const res = await api('/api/online/download/' + encodeURIComponent(jobId) + '/cancel', { method: 'POST' });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  },

  async getDownloadJob(jobId) {
    const res = await api('/api/online/download/' + encodeURIComponent(jobId));
    return readJson(res, '下载任务查询失败');
  },

  async getOnlineAlbum(id, source) {
    const qs = source ? '?source=' + encodeURIComponent(source) : '';
    const res = await api('/api/online/album/' + encodeURIComponent(id) + qs);
    return readJson(res, '在线漫画详情加载失败');
  }
};
