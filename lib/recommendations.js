// 每日推荐引擎。
//
// 打分与选书沿用 11-27 的前端版本（线性 IDF 加权 + MMR 去重）—— 那一版的推荐质量是
// 实测最好的（top12 平均分 57.9，排名 #1~#24）。Astra 后面两版把分数压缩成
// log1p + Math.min(5)，导致高分的书和冷门书抽中概率只差 6 倍，实测平均分掉到 23.1。
//
// 这里保留它值得用的部分：服务端计算、每用户批次历史、「换一批」、偏好签名缓存，
// 以及偏好建模上的两处改进（按标签数归一化、按天归一化阅读时间）。

const { createHash, randomUUID } = require('node:crypto');

const BATCH_SIZE = 12;
// How far down the ranked list a batch may reach. 200 keeps every batch inside
// "genuinely good" territory instead of degenerating into random picks.
const POOL_LIMIT = 200;
// The top of the batch is pinned: the reader always sees the three highest-scoring
// titles, and 换一批 only rotates the tail.
const HEAD_SIZE = 3;
const HISTORY_BATCHES = 30;
// 一批 12 本里同一作者最多出现几次。作者权重是 ×2.2 累积的，不加这个上限时
// 一个高频作者的几十部作品会把整批推荐占满（实测 AKI 的 12 本全是一个人）。
const MAX_PER_CREATOR = 2;
const DAY = 86_400_000;
const indexes = new WeakMap();

function terms(...fields) {
  return [...new Set(fields.flat().filter(v => typeof v === 'string')
    .map(v => v.normalize('NFKC').trim().toLowerCase()).filter(Boolean))];
}

// A work key groups volumes/chapters of the same title so one series cannot fill a batch.
const { normalizeSeries } = require('./text-normalize');

function workKey(book, tags) {
  // 系列名优先。分章下载的条漫，每章的 sourceId 都不一样（1476738/1481031/…），
  // 若拿 source+sourceId 当作品标识，同一部作品的几十章会被判成几十部不同作品，
  // 于是前三名被同一部作品的连续三章占满（封面完全相同）。
  const series = String(book.series || '').trim().toLowerCase();
  // series 可能被老数据塞成「未分类」或直接是第一个标签，这两种不算有效作品名
  if (series && series !== '未分类' && !tags.includes(series)) return normalizeSeries(series);

  const raw = String(book.name || '').toLowerCase();
  const stripped = raw
    .replace(/^\s*第\s*\d+\s*[章节話话集卷][\s_·-]*/u, '')
    .replace(/[\s_·-]*第\s*\d+\s*[章节話话集卷]\s*$/u, '')
    .replace(/[\s_-]+(?:vol\.?\s*)?\d+\s*$/i, '')
    .replace(/[\s_·-]+\d{1,4}\s*$/u, '')
    .trim();
  if (stripped && stripped !== raw) return normalizeSeries(stripped);

  // 标题没线索时才退回 source+sourceId（单行本场景，一本书一个 id）
  if (book.source && book.sourceId) return JSON.stringify([book.source, String(book.sourceId)]);
  return stripped || book.id;
}

function getIndex(books) {
  if (indexes.has(books)) return indexes.get(books);
  const byId = new Map();
  for (const book of books) {
    if (book.missing || !book.id) continue;
    const tags = terms(book.tags);
    const creators = terms(book.authors, book.artists);
    byId.set(book.id, {
      id: book.id, type: book.type, tags, creators,
      work: workKey(book, tags), mtime: Date.parse(book.mtime) || 0,
      series: String(book.series || '')
    });
  }
  // Per-scope document frequency: a tag's rarity must be judged inside the catalog
  // the reader is actually looking at, not across comics and novels at once.
  const scopes = new Map(['all', 'comic', 'novel'].map(scope => [scope, { books: [], tagDf: new Map(), creatorDf: new Map() }]));
  for (const book of byId.values()) {
    for (const scope of [scopes.get('all'), scopes.get(book.type)]) {
      if (!scope) continue;
      scope.books.push(book);
      for (const tag of book.tags) scope.tagDf.set(tag, (scope.tagDf.get(tag) || 0) + 1);
      for (const name of book.creators) scope.creatorDf.set(name, (scope.creatorDf.get(name) || 0) + 1);
    }
  }
  const index = { byId, scopes };
  indexes.set(books, index);
  return index;
}

// 11-27 的偏好加权：线性累加，不做 log 压缩，这样"读了 5 遍"和"翻开一次"能拉开差距。
function preferences(index, progress, likes, views, now) {
  const tagW = new Map(), creatorW = new Map();
  const readTagDf = new Map();          // how many of the read titles carry each tag
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  let readCount = 0, evidenceCount = likes.size;

  for (const [id, record] of Object.entries(progress)) {
    const book = index.byId.get(id);
    if (!book || !record) continue;
    if (!likes.has(id)) evidenceCount++;
    if (!(record.page > 0 || record.bookmarked)) continue;

    const lastRead = Date.parse(record.updatedAt);
    // Anchor on the start of today: re-reading the same book twice does not double its weight.
    const days = Number.isFinite(lastRead) ? Math.max(0, (dayStart - lastRead) / DAY) : 30;
    const recency = Math.exp(-days / 14);
    const ratio = record.totalPages > 0 ? Math.min(1, record.page / record.totalPages) : 0;
    let quality = 1;
    if (ratio >= 0.85) quality = 1.6;                  // finished = strong positive
    else if (ratio > 0 && ratio < 0.15) quality = 0.25; // opened and abandoned = negative
    // 重开次数：同一本被反复点开，比"翻过一次"更能说明口味。
    // 用 log 压缩，第 2 次和第 13 次不会差出十倍。
    const opens = Math.max(1, Number(views?.[id]?.count) || 1);
    const openBoost = 1 + Math.min(0.8, Math.log1p(opens - 1) * 0.45);
    // 停留时长：读了 10 分钟以上的书明显更对味；同上做 log 压缩并封顶。
    const seconds = Number(record.seconds) || 0;
    const timeBoost = 1 + Math.min(0.6, Math.log1p(seconds / 60) * 0.42);
    const w = recency * quality * openBoost * timeBoost * ((record.bookmarked || likes.has(id)) ? 2.2 : 1);

    // No per-title normalisation here. Astra divided each title's vote by sqrt(tag count),
    // which backfired: a book tagged only 「中文」 kept its full vote while every multi-tag
    // book was diluted, so generic one-tag titles climbed to the top of the ranking.
    // Multi-tag inflation is handled after scoring instead (see scoreBook).
    for (const tag of book.tags) tagW.set(tag, (tagW.get(tag) || 0) + w);
    for (const name of book.creators) creatorW.set(name, (creatorW.get(name) || 0) + w);

    readCount++;
    for (const tag of book.tags) readTagDf.set(tag, (readTagDf.get(tag) || 0) + 1);
  }

  return { tagW, creatorW, readTagDf, readCount, evidenceCount };
}

// 主作者标识。没有作者的书用 id 兜底，否则所有"无作者"的书会被算成同一个人。
function creatorKey(book) {
  const lead = book.creators && book.creators[0];
  return lead || ('__id:' + book.id);
}

function scoreBook(book, prefs, scope, now) {
  const N = scope.books.length || 1;
  const idf = n => Math.log(1 + N / (1 + n));
  let sc = 0;
  for (const tag of book.tags) {
    const w = prefs.tagW.get(tag);
    if (w) sc += w * idf(scope.tagDf.get(tag) || 1);
  }
  for (const name of book.creators) {
    const w = prefs.creatorW.get(name);
    if (w) sc += w * 2.2 * idf(scope.creatorDf.get(name) || 1);
  }
  if (sc <= 0) return 0;
  // A book carrying ten tags accumulates more evidence by accident; damp that.
  sc /= (1 + 0.25 * Math.max(0, book.tags.length - 3));
  const age = Math.max(0, (now - book.mtime) / DAY);
  sc *= 0.85 + 0.3 * Math.exp(-age / 120);
  return sc;
}

// Ranked order, then MMR: same work / series / creator penalties as 11-27 so a batch
// never reads as fifteen volumes of one series.
function pickBatch(ranked, size, history, reservedWorks, reservedCreators) {
  const shown = new Set(history.flatMap(batch => batch.ids));
  let pool = ranked.filter(x => !shown.has(x.book.id));
  // Once the good pool is exhausted, forget the oldest batches instead of drifting
  // into the long tail — the reader asked for another batch, not worse books.
  if (pool.length < size) {
    const recent = new Set(history.slice(-3).flatMap(batch => batch.ids));
    pool = ranked.filter(x => !recent.has(x.book.id));
  }
  const out = [];
  // 头部已经占用的作品/作者算作"已用"，尾巴不能再推它的其他章节或同一作者
  const usedWork = new Set(reservedWorks || []), usedSeries = new Set();
  const creatorCount = new Map();
  for (const ck of (reservedCreators || [])) creatorCount.set(ck, (creatorCount.get(ck) || 0) + 1);
  const candidates = pool.slice();
  while (out.length < size && candidates.length) {
    let best = -1, bestVal = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const { book, score } = candidates[i];
      let penalty = 0;
      if (usedWork.has(book.work)) penalty += 3.0;
      if (book.series && usedSeries.has(book.series)) penalty += 0.8;
      // 同作者：已用 1 次轻微惩罚，达到上限时重罚（相当于排除）
      const ck = creatorKey(book);
      const used = creatorCount.get(ck) || 0;
      if (used >= MAX_PER_CREATOR) penalty += 1e6;
      else if (used > 0) penalty += 6.0 * used;
      const value = score - penalty;
      if (value > bestVal) { bestVal = value; best = i; }
    }
    if (best < 0) break;
    const chosen = candidates.splice(best, 1)[0];
    out.push(chosen.book);
    usedWork.add(chosen.book.work);
    if (chosen.book.series) usedSeries.add(chosen.book.series);
    const ck = creatorKey(chosen.book);
    creatorCount.set(ck, (creatorCount.get(ck) || 0) + 1);
  }
  return out.map(book => book.id);
}

function recommend({ books, progress, scope = 'all', history = [], after, catalogVersion = '',
  likes = [], views = {}, now = Date.now(), random = Math.random }) {
  const index = getIndex(books);
  const catalog = index.scopes.get(scope) || index.scopes.get('all');
  const prefs = preferences(index, progress, new Set(likes), views, now);
  const readIds = new Set(Object.entries(progress)
    .filter(([, record]) => record && record.page > 0).map(([id]) => id));

  const unread = catalog.books.filter(book => !readIds.has(book.id));
  if (!unread.length) return { ids: [], token: null, canShuffle: false };

  let scored = unread
    .map(book => ({ book, score: scoreBook(book, prefs, catalog, now) }))
    .filter(x => x.score > 0);

  // 按作品聚合：一部多章作品只占一个推荐位，代表书取组内分数最高的那一章。
  // 这样「只有我的疫苗…」这类几十章的条漫不会用三章霸占前三，也不会在尾部重复出现。
  const grouped = new Map();
  for (const x of scored) {
    const key = x.book.work;
    const cur = grouped.get(key);
    if (!cur) {
      grouped.set(key, { book: x.book, score: x.score, work: key, members: 1 });
    } else {
      cur.members++;
      if (x.score > cur.score) { cur.book = x.book; cur.score = x.score; }
    }
  }
  let ranked = [...grouped.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, POOL_LIMIT);

  // Cold start (and any catalog whose tags intersect nothing the reader has seen):
  // fall back to newest-first so a new account still gets a batch instead of nothing.
  if (!ranked.length) {
    ranked = unread.slice()
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, POOL_LIMIT)
      .map(book => ({ book, score: 1, work: book.id, members: 1 }));
  }
  if (!ranked.length) return { ids: [], token: null, canShuffle: false };

  const size = Math.min(BATCH_SIZE, Math.max(1, Math.floor(ranked.length / 2)));
  const canShuffle = ranked.length > size;

  // A cached batch is only valid while the taste profile and catalog are unchanged.
  const signature = JSON.stringify([
    // 算法版本：改了打分或选书逻辑就 +1，旧的批次缓存自动失效。
    // 不加这个，切换算法后用户会继续拿到上一套算法算出来的批次。
    'algo:5',
    catalogVersion,
    // 日期进签名：换一天就重算，前三名不会永远钉死同一批。
    new Date(now).toDateString(),
    Math.round(prefs.readCount * 100),
    [...prefs.tagW].map(([t, w]) => [t, Math.round(w * 1000)]).sort((a, b) => a[0] < b[0] ? -1 : 1),
    [...prefs.creatorW].map(([t, w]) => [t, Math.round(w * 1000)]).sort((a, b) => a[0] < b[0] ? -1 : 1),
    [...likes].sort()
  ]);
  const profileKey = createHash('sha256').update(signature).digest('hex').slice(0, 24);

  let batch = history.at(-1);
  const stillValid = batch && batch.profileKey === profileKey &&
    new Date(batch.at).toDateString() === new Date(now).toDateString() &&
    batch.ids.length === size &&
    batch.ids.every(id => !readIds.has(id) && index.byId.has(id));

  // Pinned head: the three strongest DISTINCT works, identical in every batch.
  // A webtoon's chapters each count as a separate book with identical tags, so taking the
  // literal top 3 filled the head with three chapters of one title (same cover three times).
  const headCount = Math.min(HEAD_SIZE, size, ranked.length);
  const head = [];
  const headWorks = new Set();
  const headCreators = new Set();
  for (const x of ranked) {
    if (headWorks.has(x.book.work)) continue;
    // 头部也要不同作者，否则前三会是同一个人的三部作品
    const ck = creatorKey(x.book);
    if (headCreators.has(ck)) continue;
    headWorks.add(x.book.work);
    headCreators.add(ck);
    head.push(x);
    if (head.length >= headCount) break;
  }
  const headIds = new Set(head.map(x => x.book.id));

  let newHistory;
  if (!stillValid || (canShuffle && after !== undefined && after === batch.token)) {
    const recent = history.filter(entry => now - entry.at < 7 * DAY).slice(1 - HISTORY_BATCHES);
    // Only the tail rotates; the head is never excluded by history.
    const tail = size > headCount
      ? pickBatch(ranked.filter(x => !headIds.has(x.book.id)), size - headCount, recent, headWorks, headCreators)
      : [];
    const ids = [...head.map(x => x.book.id), ...tail];
    batch = { ids, token: randomUUID(), at: now, profileKey };
    newHistory = [...recent, batch];
  }

  // 章数超过 1 的，告诉前端这是一部多章作品
  const counts = {};
  for (const id of batch.ids) {
    const entry = index.byId.get(id);
    if (!entry) continue;
    const group = grouped.get(entry.work);
    if (group && group.members > 1) counts[id] = group.members;
  }

  const result = { ids: batch.ids, token: batch.token, canShuffle, counts };
  if (newHistory) result.history = newHistory;
  return result;
}

module.exports = { recommend };
