// Extracts the most cover-like JPEG from a PDF without rendering it.
//
// The naive version ("first DCTDecode stream wins") is wrong for two families of PDF:
//   * vertical-scroll comics (条漫) — every page is one tall strip (e.g. 720x3200), so the
//     "cover" came out 1:4.4 and the 3:4 card squashed it into unreadable bands;
//   * tiled scans — the first stream is a single horizontal slice of page 1.
// So scan a bounded number of streams, score each by how close its aspect ratio is to 4:3,
// and let the thumbnail stage crop the winner when nothing better exists.

const fs = require('fs');

// Reading the head of the file is enough for the vast majority of scanned PDFs.
const HEAD_BYTES = 24 * 1024 * 1024;
const MIN_JPEG = 2 * 1024;
const MAX_JPEG = 12 * 1024 * 1024;
const MAX_CANDIDATES = 40;
const WANT_RATIO = 4 / 3;

function readHead(filePath, bytes) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(bytes, size);
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, 0);
    return buf;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

// Minimal SOF walk: enough to learn width/height without decoding.
function jpegSize(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  const n = b.length;
  while (i < n - 9) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xc0 || m === 0xc1 || m === 0xc2 || m === 0xc3 ||
        m === 0xc5 || m === 0xc6 || m === 0xc7 ||
        m === 0xc9 || m === 0xca || m === 0xcb ||
        m === 0xcd || m === 0xce || m === 0xcf) {
      if (i + 9 > n) return null;
      const h = b.readUInt16BE(i + 5);
      const w = b.readUInt16BE(i + 7);
      if (!w || !h) return null;
      return { w, h };
    }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

function extractBestJpegs(buf) {
  const DCT = Buffer.from('DCTDecode');
  const STREAM = Buffer.from('stream');
  const ENDSTREAM = Buffer.from('endstream');
  const SOI = Buffer.from([0xff, 0xd8, 0xff]);

  const candidates = [];
  let from = 0;
  for (let guard = 0; guard < 400 && candidates.length < MAX_CANDIDATES; guard++) {
    const dct = buf.indexOf(DCT, from);
    if (dct === -1) break;
    from = dct + DCT.length;

    const st = buf.indexOf(STREAM, dct);
    if (st === -1) break;
    if (st > 3 && buf.slice(st - 3, st + 6).toString('latin1') === 'endstream') continue;

    let p = st + STREAM.length;
    if (buf[p] === 0x0d) p++;
    if (buf[p] === 0x0a) p++;

    if (buf.slice(p, p + 3).compare(SOI) !== 0) continue;

    const end = buf.indexOf(ENDSTREAM, p);
    if (end === -1) break;

    let e = end;
    while (e > p && (buf[e - 1] === 0x0a || buf[e - 1] === 0x0d)) e--;

    const jpeg = buf.slice(p, e);
    if (jpeg.length < MIN_JPEG || jpeg.length > MAX_JPEG) continue;

    const dim = jpegSize(jpeg);
    if (!dim) continue;

    const r = dim.h / dim.w;
// Score on log-distance from 4:3; heavy penalties push extreme strips to the back so a
// normal page wins whenever the PDF happens to contain one.
    let score = Math.abs(Math.log(r / WANT_RATIO));
    if (r > 4) score += 1.5;
    if (r < 0.5) score += 1.5;
    candidates.push({ jpeg, score, r, w: dim.w, h: dim.h, idx: candidates.length });
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

// All cover-quality candidates, best aspect ratio first. The caller may refine the choice
// (e.g. skip half-blank pages), so keep the ordering but hand back the whole shortlist.
function extractPdfCandidates(filePath) {
  try {
    const buf = readHead(filePath, HEAD_BYTES);
    if (!buf) return [];
    if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return [];
    return extractBestJpegs(buf);
  } catch (err) {
    console.error('[pdfcover]', filePath, err.message);
    return [];
  }
}

function extractPdfCover(filePath) {
  const list = extractPdfCandidates(filePath);
  return list.length ? list[0].jpeg : null;
}

module.exports = { extractPdfCover, extractPdfCandidates, jpegSize };
