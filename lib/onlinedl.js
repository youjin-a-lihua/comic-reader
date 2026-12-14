'use strict';
// Downloads online chapters into the local library as PDFs, as background jobs.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const { getOnlineImage } = require('./online-image');
const { buildPdfFromJpegs } = require('./imgpdf');
const { getStore } = require('./jsonstore');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'downloads.json');
const historyStore = getStore(HISTORY_FILE, []);
const HISTORY_MAX = 200;

const JOBS = new Map();
const PENDING_QUEUE = [];
const JOB_TTL_MS = 60 * 60 * 1000;
const MAX_RUNNING = 3;
const MAX_QUEUE = 100;
const JPEG_QUALITY = 88;
const MAX_PAGES_PER_EP = 800;
// 单章内的页并发。源站对 3 路并发没有异常表现，再高要重新评估。
const PAGE_CONCURRENCY = 3;
const PER_IMAGE_TIMEOUT_MS = 30000;
const JPEG_CONCURRENCY = 3;

let running = 0;

function makeCancelledError() {
  return Object.assign(new Error('任务已取消'), { isCancelled: true });
}

function safeFileName(s) {
  return String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
    .slice(0, 120) || 'untitled';
}

function withTimeout(promise, ms, msg) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(msg)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

function gcJobs() {
  const now = Date.now();
  for (const [id, j] of JOBS) {
    if ((j.status === 'done' || j.status === 'error' || j.status === 'cancelled') && now - j.updatedAt > JOB_TTL_MS) {
      JOBS.delete(id);
    }
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function describeErr(e) {
  if (!e) return '未知错误';
  const parts = [];
  if (e.code) parts.push(e.code);
  if (e.message) parts.push(e.message);
  if (Array.isArray(e.errors) && e.errors.length) {
    const sub = e.errors.map(x => (x && (x.code || x.message)) || '').filter(Boolean);
    if (sub.length) parts.push(sub.join(' / '));
  }
  return parts.length ? parts.join(' ') : String(e);
}

// 章节信息是一次单独请求，源站域名随时可能抽风。重试三次再判定这一章真的拿不到。
async function fetchChapter(source, epId, job, tries = 3) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    if (job && job.cancelled) throw makeCancelledError();
    try {
      return await source.chapter(epId);
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw lastErr;
}

async function buildEpisodePdf(job, source, ep) {
  if (job.cancelled) throw makeCancelledError();
  const ch = await fetchChapter(source, ep.id, job);
  const urls = (ch && ch.images) || [];
  if (!urls.length) throw new Error(`章节「${ep.title || ep.id}」没有图片`);
  if (urls.length > MAX_PAGES_PER_EP) {
    throw new Error(`章节页数异常（${urls.length} > ${MAX_PAGES_PER_EP}）`);
  }

  job.pageTotal = urls.length;
  job.pageDone = 0;
  job.epTitle = ep.title || '';
  job.updatedAt = Date.now();

  const epIdx = job._epIdx || 0;
  const epLen = Math.max(1, job._epLen || job.epCount || 1);

  let fetched = 0;
  const rawBuffers = await mapLimit(urls, PAGE_CONCURRENCY, async (url, i) => {
    if (job.cancelled) throw makeCancelledError();
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (job.cancelled) throw makeCancelledError();
      try {
        const r = await withTimeout(
          getOnlineImage(url), PER_IMAGE_TIMEOUT_MS,
          `第 ${i + 1} 页拉取超时`
        );
        if (r && r.error) throw new Error(r.error);
        if (!r || !r.buffer) throw new Error('空响应');
        fetched++;
        job.pageDone = fetched;
        job.message = `下载中 ${fetched}/${urls.length}`;
        job.overall = Math.min(99, Math.round(((epIdx + 0.72 * (fetched / urls.length)) / epLen) * 100));
        job.updatedAt = Date.now();
        return r.buffer;
      } catch (e) {
        lastErr = e;
        if (job.cancelled) throw makeCancelledError();
        await new Promise(res => setTimeout(res, 400 * (attempt + 1)));
      }
    }
    throw new Error(`第 ${i + 1}/${urls.length} 页失败：${describeErr(lastErr)}`);
  });

  if (job.cancelled) throw makeCancelledError();
  job.message = '转码中…';
  job.updatedAt = Date.now();
  let done = 0;
  const jpegs = await mapLimit(rawBuffers, JPEG_CONCURRENCY, async (buf) => {
    if (job.cancelled) throw makeCancelledError();
    const out = await sharp(buf)
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer({ resolveWithObject: true });
    done++;
    job.message = `转码中 ${done}/${rawBuffers.length}`;
    job.overall = Math.min(99, Math.round(((epIdx + 0.72 + 0.22 * (done / rawBuffers.length)) / epLen) * 100));
    job.updatedAt = Date.now();
    return {
      data: out.data,
      width: out.info.width,
      height: out.info.height,
      channels: out.info.channels,
    };
  });

  if (job.cancelled) throw makeCancelledError();
  job.message = '生成 PDF…';
  job.updatedAt = Date.now();
  const pdf = buildPdfFromJpegs(jpegs);
  return { pdf, pageCount: jpegs.length };
}

async function fileSize(p) {
  try { const st = await fsp.stat(p); return st.isFile() ? st.size : 0; } catch { return 0; }
}

async function writeComic(job, targetDir, baseName, pdf, meta) {
  await fsp.mkdir(targetDir, { recursive: true });
  const pdfPath = path.join(targetDir, baseName + '.pdf');
  const metaPath = path.join(targetDir, baseName + '.meta.json');

  const tmpPdf = pdfPath + '.part';
  await fsp.writeFile(tmpPdf, pdf);
  await fsp.rename(tmpPdf, pdfPath);

  try {
    const tmpMeta = metaPath + '.part';
    await fsp.writeFile(tmpMeta, JSON.stringify(meta, null, 2), 'utf8');
    await fsp.rename(tmpMeta, metaPath);
  } catch (e) {
    console.error('[onlinedl] 写 meta 失败：', e.message);
  }

  return pdfPath;
}

function pushHistory(rec) {
  try {
    historyStore.update(list => {
      const arr = Array.isArray(list) ? list : [];
      arr.unshift(rec);
      if (arr.length > HISTORY_MAX) arr.length = HISTORY_MAX;
    });
  } catch (e) {
    console.error('[onlinedl] 写历史失败:', e.message);
  }
}

function listHistory({ limit = 50, offset = 0, user = '' } = {}) {
  const all = historyStore.read();
  let arr = Array.isArray(all) ? all : [];
  if (user) arr = arr.filter(x => x && x.user === user);
  const n = Math.max(1, Math.min(HISTORY_MAX, parseInt(limit, 10) || 50));
  const s = Math.max(0, parseInt(offset, 10) || 0);
  return { total: arr.length, items: arr.slice(s, s + n) };
}

function drainQueue() {
  while (running < MAX_RUNNING && PENDING_QUEUE.length > 0) {
    const next = PENDING_QUEUE.shift();
    if (!next || !next.job) continue;
    const { job, opts } = next;
    if (job.cancelled) {
      job.status = 'cancelled';
      job.message = '已取消';
      job.updatedAt = Date.now();
      continue;
    }
    running++;
    setImmediate(() => runJob(job, opts));
  }
}

async function runJob(job, opts) {
  const { source, targetDir } = opts;
  let episodes = Array.isArray(opts.episodes) ? opts.episodes : [];
  let albumTitle = opts.albumTitle || job.title || '';
  let authors = Array.isArray(opts.authors) ? opts.authors : [];
  let tags = Array.isArray(opts.tags) ? opts.tags : [];
  const sourceKey = opts.sourceKey || job.sourceKey || '';
  const sourceId = opts.sourceId || job.sourceId || '';

  const now = () => new Date().toISOString();

  try {
    if (job.cancelled) throw makeCancelledError();
    job.status = 'running';
    job.updatedAt = Date.now();

    if (typeof opts.resolveEpisodes === 'function' && !episodes.length) {
      job.message = '正在获取章节列表…';
      job.updatedAt = Date.now();
      const resolved = await opts.resolveEpisodes();
      if (job.cancelled) throw makeCancelledError();
      if (resolved && Array.isArray(resolved.episodes)) episodes = resolved.episodes;
      if (resolved && resolved.albumTitle) {
        albumTitle = resolved.albumTitle;
        job.title = albumTitle;
      }
      if (resolved && Array.isArray(resolved.authors)) authors = resolved.authors;
      if (resolved && Array.isArray(resolved.tags)) tags = resolved.tags;
      job.epCount = episodes.length;
    }

    if (!episodes.length) {
      throw new Error('未获取到可下载章节');
    }

    let index = 0;
    let skipped = 0;
    job._epLen = episodes.length;
    for (const ep of episodes) {
      if (job.cancelled) throw makeCancelledError();
      job._epIdx = index;
      job.epIndex = index + 1;
      job.epCount = episodes.length;

      const nameParts = [albumTitle];
      if (episodes.length > 1 && ep.title) nameParts.push(ep.title);
      nameParts.push(String(ep.id));
      const baseName = safeFileName(nameParts.filter(Boolean).join('_'));

      // 断点续传：这一章的 PDF 已经落盘就跳过
      if (await fileSize(path.join(targetDir, baseName + '.pdf')) > 1024) {
        skipped++;
        job.files.push(baseName + '.pdf');
        job.message = `跳过已完成 ${skipped} 个`;
        index++;
        job.pageDone = job.pageTotal;
        job.overall = Math.min(99, Math.round((index / episodes.length) * 100));
        job.updatedAt = Date.now();
        continue;
      }

      const { pdf, pageCount } = await buildEpisodePdf(job, source, ep);

      const iso = now();
      const meta = {
        title: ep.title && episodes.length > 1 ? `${albumTitle} ${ep.title}` : (albumTitle || baseName),
        fullTitle: albumTitle || baseName,
        source: sourceKey || '',
        sourceId: String(sourceId || ep.id || ''),
        authors,
        artists: [],
        tags,
        genres: [],
        series: albumTitle || '',
        status: 'unknown',
        language: '',
        isTranslated: false,
        chapterCount: episodes.length,
        pageCount,
        publishedAt: '',
        createdAt: iso,
        updatedAt: iso,
      };

      job.message = '写入库…';
      job.updatedAt = Date.now();
      const saved = await writeComic(job, targetDir, baseName, pdf, meta);
      job.files.push(path.basename(saved));

      index++;
      job.pageDone = job.pageTotal;
      job.overall = Math.min(99, Math.round((index / episodes.length) * 100));
      job.updatedAt = Date.now();
    }

    job.status = 'done';
    job.overall = 100;
    job.message = `已入库 ${job.files.length} 个文件` + (skipped ? `（跳过 ${skipped} 个已完成）` : '');
    job.updatedAt = Date.now();
    if (typeof opts.onImported === 'function') {
      try { opts.onImported(job.files.slice()); } catch (e) { console.error('[onlinedl] onImported 失败:', e.message); }
    }
    if (typeof opts.onDone === 'function') {
      try { await opts.onDone(job); } catch (e) { console.error('[onlinedl] onDone 失败:', e.message); }
    }
    pushHistory({
      id: job.id, title: job.title, status: 'done',
      epCount: job.epCount, files: job.files.slice(),
      user: opts.user || '', ip: opts.ip || '',
      finishedAt: new Date().toISOString(),
    });
  } catch (err) {
    if (err && err.isCancelled) {
      job.status = 'cancelled';
      job.message = '已取消';
      job.updatedAt = Date.now();
    } else {
      job.status = 'error';
      job.error = describeErr(err);
      job.message = '下载失败：' + job.error;
      job.updatedAt = Date.now();
      console.error('[onlinedl]', job.id, job.error);
      pushHistory({
        id: job.id, title: job.title, status: 'error', error: job.error,
        epCount: job.epCount, files: job.files.slice(),
        user: opts.user || '', ip: opts.ip || '',
        finishedAt: new Date().toISOString(),
      });
    }
  } finally {
    running = Math.max(0, running - 1);
    drainQueue();
  }
}

function startDownload(opts) {
  gcJobs();
  if (!opts || !opts.source) {
    return { error: '参数不完整：缺少 source' };
  }
  const hasEpisodes = Array.isArray(opts.episodes) && opts.episodes.length > 0;
  const hasResolver = typeof opts.resolveEpisodes === 'function';
  if (!hasEpisodes && !hasResolver) {
    return { error: '参数不完整：缺少 episodes 或章节解析器' };
  }
  if (PENDING_QUEUE.length >= MAX_QUEUE) {
    return { error: `后台队列已达上限（${MAX_QUEUE}），请稍后再试` };
  }

  const job = {
    id: crypto.randomUUID(),
    status: 'queued',
    title: opts.albumTitle || '',
    sourceKey: opts.sourceKey || '',
    sourceId: String(opts.sourceId || ''),
    cover: opts.cover || '',
    user: opts.user || '',
    epIndex: 0,
    epCount: hasEpisodes ? opts.episodes.length : 0,
    epTitle: '',
    pageTotal: 0,
    pageDone: 0,
    overall: 0,
    files: [],
    error: '',
    message: '排队等待中…',
    cancelled: false,
    _epIdx: 0,
    _epLen: hasEpisodes ? opts.episodes.length : 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  JOBS.set(job.id, job);
  PENDING_QUEUE.push({ job, opts });
  drainQueue();
  return { job };
}

function getJob(id) {
  return JOBS.get(id) || null;
}

function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    title: job.title,
    sourceKey: job.sourceKey || '',
    sourceId: job.sourceId || '',
    cover: job.cover || '',
    user: job.user || '',
    epIndex: job.epIndex,
    epCount: job.epCount,
    epTitle: job.epTitle,
    pageTotal: job.pageTotal,
    pageDone: job.pageDone,
    overall: job.overall,
    files: job.files,
    message: job.message,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function listActiveJobs({ user } = {}) {
  gcJobs();
  const active = [];
  for (const job of JOBS.values()) {
    if (job.status !== 'running' && job.status !== 'queued') continue;
    if (user && job.user !== user) continue;
    active.push(job);
  }
  active.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'running' ? -1 : 1;
    return a.createdAt - b.createdAt;
  });
  return active.map(publicJob);
}

function cancelJob(id, { user, isAdmin } = {}) {
  const job = JOBS.get(id);
  if (!job) return { error: '任务不存在', code: 404 };
  if (!isAdmin && job.user && job.user !== user) {
    return { error: '无权取消他人任务', code: 403 };
  }
  if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
    return { ok: true, job: publicJob(job) };
  }
  job.cancelled = true;
  job.updatedAt = Date.now();
  if (job.status === 'queued') {
    const idx = PENDING_QUEUE.findIndex(x => x.job && x.job.id === id);
    if (idx !== -1) PENDING_QUEUE.splice(idx, 1);
    job.status = 'cancelled';
    job.message = '已取消';
  } else {
    job.message = '正在取消…';
  }
  return { ok: true, job: publicJob(job) };
}

module.exports = { startDownload, getJob, publicJob, listHistory, listActiveJobs, cancelJob };
