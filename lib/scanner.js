// Recursive library scanner for PDF / CBZ / CBR / EPUB, with sidecar .meta.json support.

const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const COMICS_DIR = process.env.COMICS_DIR || '/comics';
const SUPPORTED_EXTS = new Set(['.pdf', '.cbz', '.cbr', '.epub']);
const MAX_FILE_SIZE = 1024 * 1024 * 1024;

async function readMetaAsync(filePath, baseDir, localMetaSet = null, jsonDirSet = null) {
  const base = path.basename(filePath);
  const noExt = base.replace(/\.(pdf|cbz|cbr|epub)$/i, '');
  const metaNames = [`${base}.meta.json`, `${noExt}.meta.json`];
  const candidates = [];
  const dir = path.dirname(filePath);
  const jsonDir = path.join(baseDir, 'json');
  for (const m of metaNames) {
    if (!localMetaSet || localMetaSet.has(m)) candidates.push(path.join(dir, m));
    if (!jsonDirSet || jsonDirSet.has(m)) candidates.push(path.join(jsonDir, m));
  }
  for (const p of candidates) {
    try {
      const raw = await fsp.readFile(p, 'utf-8');
      return JSON.parse(raw);
    } catch {}
  }
  return null;
}

// Older sidecars sometimes use a single creator or tag instead of an array.
function textList(raw) {
  const list = Array.isArray(raw) ? raw : [raw];
  return [...new Set(list.filter(v => typeof v === 'string').map(v => v.trim()).filter(Boolean))];
}

function normalizeMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return { ...raw,
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    series: typeof raw.series === 'string' ? raw.series.trim() : '',
    tags: textList(raw.tags), authors: textList(raw.authors),
    artists: textList(raw.artists), genres: textList(raw.genres)
  };
}

function fileId(relativePath) {
  return crypto.createHash('sha256').update(relativePath).digest('hex').slice(0, 12);
}

async function scanAsync(dir = COMICS_DIR) {
  const results = [];
  const baseDir = path.resolve(dir);

  try { await fsp.access(baseDir); } catch { return results; }

  // Index baseDir/json once so files without sidecars skip failed open() syscalls.
  let jsonDirSet = new Set();
  try {
    const jsonEntries = await fsp.readdir(path.join(baseDir, 'json'));
    jsonDirSet = new Set(jsonEntries);
  } catch {}

  async function walk(currentDir, depth) {
    if (depth > 10) return;
    let entries;
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true });
    } catch { return; }

    const files = [];
    const subdirs = [];
    const localMetaSet = new Set();

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('@')) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        subdirs.push(fullPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.meta.json')) {
          localMetaSet.add(entry.name);
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (SUPPORTED_EXTS.has(ext)) {
          files.push({ name: entry.name, fullPath, ext });
        }
      }
    }

    if (files.length > 0 || currentDir === baseDir) {
      const seriesName = currentDir === baseDir ? '未分类' : path.basename(currentDir);

// Stat in batches of 50 to avoid EMFILE and mechanical-disk head thrashing.
      const CHUNK = 50;
      const stats = [];
      for (let i = 0; i < files.length; i += CHUNK) {
        const batch = files.slice(i, i + CHUNK).map(f => fsp.stat(f.fullPath).catch(() => null));
        stats.push(...(await Promise.all(batch)));
      }

// Prefetch sidecar metadata in parallel; serial probing dominated full-rescan time.
      const META_CHUNK = 50;
      const metas = [];
      for (let i = 0; i < files.length; i += META_CHUNK) {
        metas.push(...(await Promise.all(
          files.slice(i, i + META_CHUNK).map(f => readMetaAsync(f.fullPath, baseDir, localMetaSet, jsonDirSet))
        )));
      }

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const stat = stats[i];
        if (!stat || stat.size > MAX_FILE_SIZE) continue;

        const relative = path.relative(baseDir, file.fullPath);
        const displayName = path.basename(file.name, file.ext);
        const ext = file.ext.slice(1);
        const meta = normalizeMeta(metas[i]);

        const result = {
          id: fileId(relative),
          name: (meta && meta.title && meta.title.trim()) || displayName,
          fullTitle: (meta && meta.fullTitle) || '',
          path: file.fullPath,
          relativePath: relative,
          ext,
          size: stat.size,
          series: (meta && meta.series && meta.series.trim()) || seriesName,
          mtime: stat.mtime.toISOString(),
          tags: (meta && meta.tags) || [],
          authors: (meta && meta.authors) || [],
          artists: (meta && meta.artists) || [],
          genres: (meta && meta.genres) || [],
          source: (meta && meta.source) || '',
          sourceId: (meta && meta.sourceId) || '',
          language: (meta && meta.language) || '',
          isTranslated: !!(meta && meta.isTranslated),
          status: (meta && meta.status) || 'unknown',
          publishedAt: (meta && meta.publishedAt) || '',
          pageCount: (meta && meta.pageCount) || 0,
          chapterCount: (meta && meta.chapterCount) || 1,
          metaType: (meta && meta.type) || ''
        };

        if (result.series === '未分类' && result.tags.length > 0) {
          result.series = result.tags[0];
        }

        results.push(result);
      }
    }

    for (const sub of subdirs) {
      await walk(sub, depth + 1);
    }
  }

  await walk(baseDir, 0);

  results.sort((a, b) => {
    if (a.series !== b.series) return a.series.localeCompare(b.series, 'zh');
    return a.name.localeCompare(b.name, 'zh');
  });

  unifyAuthorNames(results);
  return unifySeriesNames(results);
}

const { normalizeSeries, stripSeriesNoise, seriesGroupKey, seriesCoreKey, seriesCore,
  normalizeAuthor, authorFromFilename } = require('./text-normalize');

// 同一部作品常因汉化组不同而写成多个系列名（逆转世界的风俗学园 / 逆转世界の风俗学园）。
// 按归一化分组，组内统一使用「出现次数最多、平票取最短」的写法，
// 于是它们在界面上合并成一个系列，选集和查重都不会再分裂。
// 作者名统一。
//
// 库里同一作者会出现多种写法：(なこ汁) 与 なこ汁、Icarus31x 与 icarus31x。
// 先在归一化后分组，组内统一到「出现次数最多、平票取最短」的写法，
// 于是作者页、作者筛选、推荐里的作者权重都不会再被拆成两个不同的人。
// 另外，本地文件没有 meta.authors 时从文件名 `[社团 (作者)]` 补一次。
function unifyAuthorNames(books) {
  // 1) 补作者（只在完全为空时补，已有作者绝不被覆盖）
  for (const b of books) {
    if (Array.isArray(b.authors) && b.authors.length) continue;
    const guess = authorFromFilename(b.name || '');
    if (guess) b.authors = [guess];
  }

  // 2) 归一化分组
  const groups = new Map();
  for (const b of books) {
    if (!Array.isArray(b.authors)) continue;
    for (const a of b.authors) {
      const key = normalizeAuthor(a);
      if (!key) continue;
      let m = groups.get(key);
      if (!m) groups.set(key, m = new Map());
      m.set(a, (m.get(a) || 0) + 1);
    }
  }

  const canonical = new Map();
  for (const [key, m] of groups) {
    if (m.size < 2) continue;
    const best = [...m.entries()].sort((a, b) =>
      b[1] - a[1] || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))[0][0];
    canonical.set(key, best);
  }
  if (!canonical.size) return books;

  for (const b of books) {
    if (!Array.isArray(b.authors) || !b.authors.length) continue;
    const fixed = b.authors.map(a => canonical.get(normalizeAuthor(a)) || a);
    if (fixed.some((v, i) => v !== b.authors[i])) b.authors = [...new Set(fixed)];
  }
  return books;
}

function unifySeriesNames(books) {
  // key = 剥掉汉化组 / 差分号 / 语言 / 卷号等附着信息后的"作品本体"。
  // 在线源的标题是「[汉化组] [作者] [差分13] 书名 [中国翻译]」，每一段的顺序和写法
  // 还各家不同；整串比对必然分裂成十几个"系列"，全库页平铺一屏。
  const groups = new Map();
  for (const book of books) {
    const raw = String(book.series || '').trim();
    if (!raw || raw === '未分类') continue;
    const key = seriesGroupKey(raw);
    if (!key) continue;
    let m = groups.get(key);
    if (!m) groups.set(key, m = new Map());
    m.set(raw, (m.get(raw) || 0) + 1);
  }
  const canonical = new Map();
  for (const [key, m] of groups) {
    // m 的键是「原始写法」。只有原始写法多于一种，才说明同一部作品被拆成了多个系列；
    // 单一写法（比如 79 话的正篇）保持原名不动，免得把 1800 多个正常系列名全部改写。
    if (m.size < 2) continue;
    const bodies = new Map();
    for (const [raw, c] of m) {
      const body = stripSeriesNoise(raw) || raw;
      bodies.set(body, (bodies.get(body) || 0) + c);
    }
    const best = [...bodies.entries()].sort((a, b) =>
      b[1] - a[1] || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))[0][0];
    canonical.set(key, best);
  }
  if (canonical.size) {
    for (const book of books) {
      const fixed = canonical.get(seriesGroupKey(book.series));
      if (fixed && fixed !== book.series) book.series = fixed;
    }
  }

  // 第二轮：同一部作品被不同汉化组各下一份时，series 写成「[汉化组][作者] 书名」
  // 和「书名」，第一轮剥掉汉化组后仍差一个作者段，合不起来。这里退到只看书名。
  const coreGroups = new Map();
  for (const book of books) {
    const raw = String(book.series || '').trim();
    if (!raw || raw === '未分类') continue;
    const key = seriesCoreKey(raw);
    if (!key) continue;
    let m = coreGroups.get(key);
    if (!m) coreGroups.set(key, m = new Map());
    m.set(raw, (m.get(raw) || 0) + 1);
  }
  // 「前编 / 后编」「上卷 / 下卷」是同一部作品的不同部分，但去掉括号后书名一样，
  // 合并会让两本都叫成「前编」。这类结构词出现时保持分开。
  const STRUCT_WORDS = /前编|后编|前篇|后篇|上巻|下巻|上卷|下卷|総集编|总集编|完全版|合订本/;
  const coreCanonical = new Map();
  for (const [key, m] of coreGroups) {
    if (m.size < 2) continue;
    if ([...m.keys()].some(n => STRUCT_WORDS.test(n))) continue;
    const best = [...m.entries()].sort((a, b) =>
      b[1] - a[1] || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))[0][0];
    coreCanonical.set(key, best);
  }
  if (!coreCanonical.size) return books;
  for (const book of books) {
    const fixed = coreCanonical.get(seriesCoreKey(book.series));
    if (fixed && fixed !== book.series) book.series = fixed;
  }
  return books;
}


// 章节在 UI 上的短标签。
//
// 同一部作品的卷，名字往往只差一个编号，但整串带着汉化组、作者、语言：
//   [Adoscc 个人翻译] [おみなえし] [差分13] こんな幼驯染がいてほしい差分 [中国翻译]
// 选集里 13 行几乎一样的长名字，看不出区别。这里只留"这一卷和其它卷不同的那部分"。
//   正篇：'<系列名> 第1話'          → '第1話'
//   差分：'… [差分13] …'            → '差分13'
// 拿不准时原样返回，绝不把信息藏起来。
function chapterLabel(name, series) {
  const s = String(name || '').trim();
  const ser = String(series || '').trim();
  if (!s) return s;

  // 1) 章节名里直接含系列名：剩下的一定是卷号 / 章节号。
  if (ser && ser.length > 3 && s.includes(ser)) {
    const rest = s.split(ser).join(' ').replace(/\s+/g, ' ').trim();
    if (rest && rest.length <= 40) {
      // 有正文（第1話 / 29 / 差分13）就直接用。
      if (seriesCore(rest)) return rest;
      // 只剩括号段：这是同一部作品的另一个汉化版本，标签取汉化组名，
      // 否则选集里会出现 "[禁漫汉化组][HeartBreak (爱濑郁人)]" 这种。
      const segs = [...rest.matchAll(/[[［【（(]([^[\]［］【】]*)[\]］】）)]/g)].map(m => String(m[1]).trim()).filter(Boolean);
      const pick = segs.find(t => /汉化|漢化|翻译|翻譯|字幕|组|組|个人|個人/i.test(t)) || segs[0];
      if (pick && pick.length <= 30) return pick;
    }
  }

  // 2) 系列名和章节名只有附着信息不同（汉化组顺序、差分号位置）：取编号段。
  const bodyOf = v => stripSeriesNoise(v) || String(v || '').trim();
  const body = bodyOf(s);
  if (ser && normalizeSeries(body) === normalizeSeries(bodyOf(ser))) {
    const segs = [];
    String(s).replace(/[[［【（(]([^[\]［］【】]*)[\]］】）)]/g, (m, inner) => {
      const t = String(inner).trim();
      if (/^(差分\s*\d+|r-?18\s*差分\s*\d+|\d{1,7}(\.\d+)?|第\s*\d+\s*[话話章卷回集]|(?:vol|chapter|ch)\.?\s*\d+)$/i.test(t)) {
        segs.push(t);
      }
      return m;
    });
    if (segs.length) return segs.join(' ');
  }
  return s;
}

module.exports = { scanAsync, fileId, COMICS_DIR, normalizeSeries, unifySeriesNames, unifyAuthorNames, chapterLabel };
