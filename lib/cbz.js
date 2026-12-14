// CBZ (adm-zip) and CBR (unrar) page access, with an LRU over the ZIP handles.

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { execFile } = require('child_process');

const IMG_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tiff', '.avif']);

const ZIP_CACHE_MAX = 1;
const zipCache = new Map();

const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 1536 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 20000;

function assertSafeZip(zip) {
  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) throw new Error(`压缩包条目过多（${entries.length} > ${MAX_ZIP_ENTRIES}）`);
  let total = 0;
  for (const e of entries) {
    const size = (e.header && typeof e.header.size === 'number') ? e.header.size : 0;
    if (size > MAX_ZIP_ENTRY_BYTES) throw new Error(`压缩包单条目过大：${e.entryName}`);
    total += size;
    if (total > MAX_ZIP_TOTAL_BYTES) throw new Error('压缩包解压总量超限');
  }
}

function getZip(filePath) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }

  const hit = zipCache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs) {
    zipCache.delete(filePath);
    zipCache.set(filePath, hit);
    return hit.zip;
  }

  let zip;
  try {
    zip = new AdmZip(filePath);
    assertSafeZip(zip);
  } catch (e) {
    console.error(`[cbz] 压缩包安全校验/打开失败 (${filePath}):`, e && e.message);
    return null;
  }

  zipCache.set(filePath, { zip, mtimeMs: stat.mtimeMs });
  while (zipCache.size > ZIP_CACHE_MAX) {
    zipCache.delete(zipCache.keys().next().value);
  }
  return zip;
}

const rarListCache = new Map();

function sortImages(list) {
  return list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

// Async unrar via execFile: no shell is involved.
function unrarAsync(args) {
  return new Promise((resolve, reject) => {
    execFile('unrar', args, {
      timeout: 20000,
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'buffer',
      stdio: ['ignore', 'pipe', 'ignore']
    }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

// unrar is non-free and often missing; fall back to bsdtar (libarchive), which reads RAR/RAR5.
let _rarBackend = null;

function bsdtarAsync(args) {
  return new Promise((resolve, reject) => {
    execFile('bsdtar', args, {
      timeout: 20000,
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'buffer',
      stdio: ['ignore', 'pipe', 'ignore']
    }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

async function rarListRaw(filePath) {
  if (_rarBackend !== 'bsdtar') {
    try {
      const out = await unrarAsync(['lb', '--', filePath]);
      _rarBackend = 'unrar';
      return out;
    } catch (e) {
      if (e && e.code !== 'ENOENT') throw e;
      _rarBackend = 'bsdtar';
    }
  }
  return bsdtarAsync(['-tf', filePath]);
}

async function rarExtractRaw(filePath, entryName) {
  if (_rarBackend !== 'bsdtar') {
    try {
      const out = await unrarAsync(['p', '-inul', '--', filePath, entryName]);
      _rarBackend = 'unrar';
      return out;
    } catch (e) {
      if (e && e.code !== 'ENOENT') throw e;
      _rarBackend = 'bsdtar';
    }
  }
  return bsdtarAsync(['-xOf', filePath, entryName]);
}

async function getImageList(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.cbz') {
    const zip = getZip(filePath);
    if (!zip) return [];
    try {
      return sortImages(
        zip.getEntries()
          .filter(e => !e.isDirectory)
          .map(e => e.entryName)
          .filter(n => !path.basename(n).startsWith('.') &&
                       IMG_EXTS.has(path.extname(n).toLowerCase()))
      );
    } catch { return []; }
  }

  if (ext === '.cbr') {
    let stat;
    try { stat = fs.statSync(filePath); } catch { return []; }
    const hit = rarListCache.get(filePath);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.list;

    try {
      const out = (await rarListRaw(filePath)).toString('utf-8');
      const list = sortImages(
        out.split('\n')
          .map(s => s.trim().replace(/^\.\//, ''))
          .filter(s => s && IMG_EXTS.has(path.extname(s).toLowerCase()))
      );
      rarListCache.set(filePath, { list, mtimeMs: stat.mtimeMs });
      if (rarListCache.size > 50) rarListCache.delete(rarListCache.keys().next().value);
      return list;
    } catch { return []; }
  }

  return [];
}

async function extractImage(filePath, entryName) {
  const ext = path.extname(filePath).toLowerCase();
  if (!entryName) return null;

  if (ext === '.cbz') {
    const zip = getZip(filePath);
    if (!zip) return null;
    try { return zip.readFile(entryName); } catch { return null; }
  }

  if (ext === '.cbr') {
    const list = await getImageList(filePath);
    if (!list.includes(entryName)) return null;
    try {
      return await rarExtractRaw(filePath, entryName);
    } catch { return null; }
  }

  return null;
}

function getPageCount(filePath) {
  return 0;
}

function clearCache() {
  zipCache.clear();
  rarListCache.clear();
}

module.exports = { assertSafeZip, getImageList, extractImage, getPageCount, clearCache };
