// Cover thumbnails: path derivation, lookup, generation and background prewarming.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { getImageList, extractImage, assertSafeZip } = require('./cbz');
const { extractPdfCover, extractPdfCandidates } = require('./pdfcover');
const { isEncryptedPdf, decryptPdfBuffer } = require('./decrypt');
const { getSettings } = require('./settings');
const sharp = require('sharp');
const MAX_PIXELS = 64e6;
const safeSharp = (buf, extra = {}) => sharp(buf, { failOn: 'none', limitInputPixels: MAX_PIXELS, sequentialRead: true, ...extra });
const ForceEnableDecrypt = (() => { try { return process.env.FORCE_DECRYPT_COVERS === '1'; } catch { return false; } })();

const COVER_W = 360;
const COVER_H = 480;                 // 3:4 — matches .manga-card aspect-ratio
const WANT = COVER_W / COVER_H;

// Vertical-scroll comics are built from page-sized strips (typically 1:4.4), so cropping the
// busiest band is the only way to get a readable cover. Prefer the *first* band that is busy
// enough rather than the global maximum: the densest band is usually the scanlation credit
// page at the bottom, which reads as a wall of white text.
async function bestBandTop(buffer, width, height, bandH) {
  const SMALL_W = 80;
  const { data, info } = await safeSharp(buffer).greyscale()
    .resize(SMALL_W, Math.max(1, Math.round(height * (SMALL_W / width))), { fit: 'fill' })
    .raw().toBuffer({ resolveWithObject: true });
  const H = info.height;
  const variance = new Float64Array(H);
  for (let y = 0; y < H; y++) {
    let sum = 0, sum2 = 0;
    for (let x = 0; x < SMALL_W; x++) {
      const v = data[y * SMALL_W + x];
      sum += v; sum2 += v * v;
    }
    const mean = sum / SMALL_W;
    variance[y] = sum2 / SMALL_W - mean * mean;
  }
  const band = Math.max(1, Math.min(H, Math.round(bandH * (SMALL_W / width))));
  let run = 0;
  for (let i = 0; i < band; i++) run += variance[i];
  let best = 0, bestSum = run;
  for (let i = band; i < H; i++) {
    run += variance[i] - variance[i - band];
    if (run > bestSum) { bestSum = run; best = i - band + 1; }
  }
  return Math.round(best * (height / H));
}

async function shrinkCover(buffer) {
  if (!buffer || buffer.length < 1024) return buffer;
  try {
    const meta = await safeSharp(buffer).metadata();
    if (!meta.width || !meta.height) return buffer;
    const r = meta.height / meta.width;

// Tall strip: keep a 3:4 band around the densest content instead of squashing the whole page.
    if (r > 1.8) {
      const bandH = Math.max(1, Math.min(meta.height, Math.round(meta.width / WANT)));
      const cropAt = top => safeSharp(buffer)
        .extract({ left: 0, top: Math.max(0, Math.min(meta.height - bandH, top)), width: meta.width, height: bandH })
        .resize(COVER_W, COVER_H).jpeg({ quality: 72 }).toBuffer();
      let out = await cropAt(await bestBandTop(buffer, meta.width, meta.height, bandH));
// Some chapters open with a run of near-empty panels; fall back to the middle of the page
// when the chosen band is mostly blank.
      const outBlank = await blankRatio(out);
      if (outBlank > 0.6) {
        const centred = await cropAt(Math.round((meta.height - bandH) / 2));
        if (await blankRatio(centred) < outBlank) out = centred;
      }
      return out;
    }

// Thin slice (a tiled scan whose first stream is one horizontal band): take the middle column.
    if (r < 0.55) {
      const bandW = Math.max(1, Math.min(meta.width, Math.round(meta.height / WANT)));
      const left = Math.max(0, Math.round((meta.width - bandW) / 2));
      return await safeSharp(buffer)
        .extract({ left, top: 0, width: bandW, height: meta.height })
        .resize(COVER_W, COVER_H).jpeg({ quality: 72 }).toBuffer();
    }

// Normal cover: keep the historical behaviour (fit width, height follows the source).
    return await safeSharp(buffer).resize(COVER_W).jpeg({ quality: 72 }).toBuffer();
  } catch (e) {
    console.error('[thumbnail] 缩图失败，回退原图:', e.message);
    return buffer;
  }
}

const FALLBACK_DIR = path.join(
  process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  'thumbnails'
);

const unwritable = new Set();

const coverCache = new Map();
const coverMtimeCache = new Map();
const inFlight = new Map();
let _tmpSeq = 0;

// Bound concurrent on-demand cover generations so scrolling uncached cards cannot spike NAS CPU/RAM.
const GEN_CONCURRENCY = Math.max(1, parseInt(process.env.COVER_GEN_CONCURRENCY || '4', 10) || 4);
let _genActive = 0;
const _genWaiters = [];
function withGenSlot(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      _genActive++;
      try { resolve(await fn()); }
      catch (e) { reject(e); }
      finally {
        _genActive--;
        const next = _genWaiters.shift();
        if (next) next();
      }
    };
    if (_genActive < GEN_CONCURRENCY) run();
    else _genWaiters.push(run);
  });
}

// The fallback cover name hashes the absolute path, so two comics can never share a file.
function fallbackName(filePath) {
  const abs = path.resolve(filePath || '');
  return crypto.createHash('md5').update(abs).digest('hex').slice(0, 16) + '.jpg';
}

// cachePath() must stay side-effect free: mkdir inside hasCover() created hundreds of dirs per request.
function cachePath(comicId, filePath) {
  if (!comicId) return null;
  return path.join(FALLBACK_DIR, fallbackName(filePath));
}

// ensureDir() is called only right before an actual write.
function ensureDir(target) {
  const dir = path.dirname(target);
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return target;
  } catch {
    unwritable.add(dir);
    try {
      if (!fs.existsSync(FALLBACK_DIR)) fs.mkdirSync(FALLBACK_DIR, { recursive: true });
    } catch {}
    return path.join(FALLBACK_DIR, path.basename(target));
  }
}

async function writeCover(target, buffer) {
  if (!buffer || buffer.length === 0) return null;
  let out = buffer;
  try { out = await shrinkCover(buffer); } catch { out = buffer; }
  const real = ensureDir(target);
  try {
    const tmp = `${real}.tmp-${process.pid}-${++_tmpSeq}`;
    fs.writeFileSync(tmp, out);
    fs.renameSync(tmp, real);
    coverMtimeCache.set(real, Math.round(Date.now() / 1000));
    invalidateDirIndex();
    return real;
  } catch (err) {
    console.error('[thumbnail] 写入封面失败:', err.message);
    return null;
  }
}

// One readdir replaces two existsSync calls per comic: thousands of sync stats blocked the event loop.
let _dirIndex = null;
let _dirIndexAt = 0;
const DIR_INDEX_TTL = 60000;

function coverDirIndex() {
  const now = Date.now();
  if (_dirIndex && (now - _dirIndexAt) < DIR_INDEX_TTL) return _dirIndex;
  try { _dirIndex = new Set(fs.readdirSync(FALLBACK_DIR)); }
  catch { _dirIndex = new Set(); }
  _dirIndexAt = now;
  return _dirIndex;
}

function invalidateDirIndex() {
  _dirIndex = null;
  _dirIndexAt = 0;
}

function resolveExisting(comicId, filePath) {
  if (!comicId) return null;
  if (coverCache.has(comicId)) return coverCache.get(comicId);
  const name = fallbackName(filePath);
  if (coverDirIndex().has(name)) {
    const p = path.join(FALLBACK_DIR, name);
    coverCache.set(comicId, p);
    return p;
  }
  coverCache.set(comicId, null);
  return null;
}

async function generateArchiveCover(filePath, comicId) {
  try {
    const images = await getImageList(filePath);
    if (images.length === 0) return null;
    const first = await extractImage(filePath, images[0]);
    return writeCover(cachePath(comicId, filePath), first);
  } catch (err) {
    console.error('[thumbnail] CBZ/CBR 封面失败:', err.message);
    return null;
  }
}

function parseAttrs(tag) {
  const attrs = {};
  const re = /([\w:-]+)\s*=\s*"([^"]*)"|([\w:-]+)\s*=\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(tag)) !== null) {
    if (m[1] !== undefined) attrs[m[1].toLowerCase()] = m[2];
    else attrs[m[3].toLowerCase()] = m[4];
  }
  return attrs;
}

function parseManifestItems(opfXml) {
  const items = [];
  const re = /<item\b[^>]*>/gi;
  let m;
  while ((m = re.exec(opfXml)) !== null) items.push(parseAttrs(m[0]));
  return items;
}

function generateEpubCover(filePath, comicId) {
  try {
    const zip = new AdmZip(filePath);
    assertSafeZip(zip);

    const cxmlBuf = zip.readFile('META-INF/container.xml');
    if (!cxmlBuf) return null;
    const cxml = cxmlBuf.toString('utf-8');
    const cm = cxml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (!cm) return null;
    const opfPath = cm[1];

    const opfBuf = zip.readFile(opfPath);
    if (!opfBuf) return null;
    const opfXml = opfBuf.toString('utf-8');
    const opfDir = path.dirname(opfPath);
    const items = parseManifestItems(opfXml);

    let href = null;

    const mc = opfXml.match(/<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i);
    if (mc) {
      const coverId = parseAttrs(mc[0]).content;
      if (coverId) {
        const it = items.find(x => x.id === coverId);
        if (it && it.href) href = it.href;
      }
    }
    if (!href) {
      const it = items.find(x => (x.properties || '').includes('cover-image'));
      if (it) href = it.href;
    }
    if (!href) {
      const it = items.find(x =>
        /^image\//i.test(x['media-type'] || '') &&
        /cover/i.test(`${x.id || ''} ${x.href || ''}`));
      if (it) href = it.href;
    }
    if (!href) {
      const it = items.find(x =>
        /^image\//i.test(x['media-type'] || '') && !/svg/i.test(x['media-type']));
      if (it) href = it.href;
    }
    if (!href) return null;

    const decoded = decodeURIComponent(href);
    const full = (opfDir === '.' || opfDir === '')
      ? decoded
      : path.join(opfDir, decoded).replace(/\\/g, '/');

    let buffer = zip.readFile(full);
    if (!buffer) buffer = zip.readFile(decoded);
    if (!buffer) {
      const base = path.basename(full);
      const hit = zip.getEntries().map(e => e.entryName).find(n => n.endsWith(base));
      if (hit) buffer = zip.readFile(hit);
    }

    return writeCover(cachePath(comicId, filePath), buffer);
  } catch (err) {
    console.error('[thumbnail] EPUB 封面失败:', err.message);
    return null;
  }
}

// Cheap "is there anything on this page?" probe: variance of a 60px-wide greyscale copy.
async function densityOf(jpeg) {
  try {
    const { data } = await safeSharp(jpeg).greyscale().resize(60)
      .raw().toBuffer({ resolveWithObject: true });
    const n = data.length;
    if (!n) return 0;
    let sum = 0, sum2 = 0;
    for (let i = 0; i < n; i++) { const v = data[i]; sum += v; sum2 += v * v; }
    const mean = sum / n;
    return sum2 / n - mean * mean;
  } catch {
    return 0;
  }
}

// Fraction of pixels sitting in the mid-grey range. Artwork has plenty of them; a typeset
// scanlation banner is mostly pure black and pure white, which is how we tell them apart.
async function midToneRatio(jpeg) {
  try {
    const { data } = await safeSharp(jpeg).greyscale().resize(80)
      .raw().toBuffer({ resolveWithObject: true });
    const n = data.length;
    if (!n) return 0;
    let mid = 0;
    for (let i = 0; i < n; i++) {
      const v = data[i];
      if (v > 60 && v < 200) mid++;
    }
    return mid / n;
  } catch {
    return 0;
  }
}

// Share of rows that are effectively one flat colour. A blank page passes every other test
// (ratio is fine, it is just empty), and a white card in the grid looks broken.
async function blankRatio(jpeg) {
  try {
    const { data, info } = await safeSharp(jpeg).greyscale().resize(60)
      .raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height;
    let blank = 0;
    for (let y = 0; y < h; y++) {
      let s = 0, s2 = 0;
      for (let x = 0; x < w; x++) { const v = data[y * w + x]; s += v; s2 += v * v; }
      const mean = s / w;
      if (s2 / w - mean * mean < 12) blank++;
    }
    return h ? blank / h : 1;
  } catch {
    return 1;
  }
}

// Pick the best cover among the extracted JPEGs.
//
// Two very different PDFs must be handled differently:
//   * normal page-per-image PDFs — take the page whose ratio is closest to 4:3, skipping any
//     that are mostly blank (chapter title pages are);
//   * vertical-scroll comics (条漫) — every page is a tall strip, and the few "normal ratio"
//     pages are usually a title card or a half-empty panel. There the right move is to hand the
//     tallest strip to shrinkCover(), which crops the densest 3:4 band out of it.
async function pickPdfJpeg(filePath) {
  const cands = extractPdfCandidates(filePath);
  if (cands.length === 0) return null;

  const ratios = cands.map(c => c.r).sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)];
  let ordered;

  if (median > 2.5) {
// Page 1 of every chapter of a webtoon is the scanlation banner, which carries the title but
// reads as a wall of text. Start at the second strip and take the first one that looks like
// artwork (a lot of mid-tones) rather than a typeset plaque (mostly pure black/white).
    const longs = cands.filter(c => c.r > 2.5).sort((a, b) => a.idx - b.idx);
    const rest = longs.slice(1);
    const artwork = [];
    for (const c of rest.slice(0, 3)) {
      if (await midToneRatio(c.jpeg) > 0.3) artwork.push(c);
    }
    ordered = artwork.concat(rest, longs.slice(0, 1));
  } else {
// Page 1 is the artist's own cover, so keep document order here: the blank-page guard below
// moves on only when page 1 really is empty (title pages and chapter dividers).
    ordered = cands.slice().sort((a, b) => a.idx - b.idx);
  }

// Never hand back a blank page: fall through the ranking, and if everything is empty return
// null so the card shows the placeholder with the title's first characters instead.
  const seen = new Set();
  let checked = 0;
  for (const c of ordered) {
    if (seen.has(c.idx)) continue;
    seen.add(c.idx);
    if (++checked > 10) break;
    if (await blankRatio(c.jpeg) <= 0.8) return c.jpeg;
  }
  return null;
}

async function generatePdfCover(filePath, comicId) {
  let jpeg = await pickPdfJpeg(filePath);
  if (!jpeg) {
    try {
      const settings = getSettings();
      if (settings.autoDecrypt || ForceEnableDecrypt) {
        const buf = fs.readFileSync(filePath);
        if (settings.decryptPassword && isEncryptedPdf(buf)) {
          const res = decryptPdfBuffer(buf, { ownerPassword: settings.decryptPassword });
          if (res.ok) {
            const tmp = `${filePath}.dec.tmp-${process.pid}`;
            try {
              fs.writeFileSync(tmp, res.buf);
              jpeg = extractPdfCover(tmp);
            } finally {
              try { fs.unlinkSync(tmp); } catch {}
            }
          }
        }
      }
    } catch (e) {
      console.error('[thumbnail] PDF 解密兜底失败:', e.message);
    }
  }
  if (!jpeg) return null;
  return writeCover(cachePath(comicId, filePath), jpeg);
}

async function generate(filePath, comicId) {
  const settings = getSettings();
  const allowRetry = settings.autoDecrypt || ForceEnableDecrypt;
  if (allowRetry) coverCache.delete(comicId);

  const existing = resolveExisting(comicId, filePath);
  if (existing) return existing;

  const inflightKey = comicId || filePath;
  if (inFlight.has(inflightKey)) return inFlight.get(inflightKey);

  const task = withGenSlot(async () => {
    const again = resolveExisting(comicId, filePath);
    if (again) return again;
    const ext = path.extname(filePath || '').toLowerCase();
    let out = null;
    if (ext === '.cbz' || ext === '.cbr') out = await generateArchiveCover(filePath, comicId);
    else if (ext === '.epub') out = await generateEpubCover(filePath, comicId);
    else if (ext === '.pdf') out = await generatePdfCover(filePath, comicId);
    if (out) coverCache.set(comicId, out);
    return out;
  }).finally(() => {
    inFlight.delete(inflightKey);
  });

  inFlight.set(inflightKey, task);
  return task;
}

function get(comicId, filePath) {
  const p = resolveExisting(comicId, filePath);
  return p ? fs.readFileSync(p) : null;
}

function hasCover(comicId, filePath) {
  return !!resolveExisting(comicId, filePath);
}

// Cover URLs are served with max-age=1y+immutable, so a regenerated cover is invisible to any
// browser that already cached it. Expose the file's mtime as a cache-busting token.
function coverVersion(comicId, filePath) {
  const p = resolveExisting(comicId, filePath);
  if (!p) return 0;
  if (coverMtimeCache.has(p)) return coverMtimeCache.get(p);
  try {
    const v = Math.round(fs.statSync(p).mtimeMs / 1000);
    coverMtimeCache.set(p, v);
    return v;
  } catch {
    return 0;
  }
}

async function saveCover(comicId, filePath, buffer) {
  if (!buffer || buffer.length < 512 || buffer.length > 4 * 1024 * 1024) return null;
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50;
  if (!isJpeg && !isPng) return null;
  try {
    const meta = await safeSharp(buffer, { failOn: 'error' }).metadata();
    if (!meta.width || !meta.height || (meta.width * meta.height) > MAX_PIXELS) return null;
  } catch {
    return null;
  }
  const p = await writeCover(cachePath(comicId, filePath), buffer);
  if (p) coverCache.set(comicId, p);
  return p;
}

const PREWARM_ENABLED = (process.env.PREWARM_COVERS || '1') !== '0';
const PREWARM_CONCURRENCY = Math.max(1, parseInt(process.env.PREWARM_CONCURRENCY || '3', 10) || 3);
let _prewarming = false;

async function prewarm(comics) {
  if (!PREWARM_ENABLED) return;
  if (!Array.isArray(comics) || comics.length === 0) return;
  if (_prewarming) return;
  _prewarming = true;

  const queue = comics.slice();
  const total = queue.length;
  let done = 0;
  console.log(`[prewarm] 启动封面预生成：共 ${total} 本，并发 ${PREWARM_CONCURRENCY}`);

  async function worker() {
    while (queue.length > 0) {
      const c = queue.shift();
      try {
        coverCache.delete(c.id);
        if (!resolveExisting(c.id, c.path)) {
          await generate(c.path, c.id);
        }
      } catch (e) {
      }
      done++;
// Yield to the event loop between covers so prewarming cannot stall live requests.
      await new Promise(r => setImmediate(r));
    }
  }

  const n = Math.max(1, Math.min(PREWARM_CONCURRENCY, total));
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(worker());
  try {
    await Promise.all(ps);
  } finally {
    _prewarming = false;
  }
  console.log(`[prewarm] 完成 ${done}/${total}`);
}

module.exports = { generate, prewarm, get, hasCover, coverVersion, saveCover, cachePath };
