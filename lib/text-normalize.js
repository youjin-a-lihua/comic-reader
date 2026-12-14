// 作品名 / 系列名归一化。
//
// 放在共享模块里，是因为扫描（lib/scanner.js）和推荐（lib/recommendations.js）
// 必须用完全相同的规则：扫描决定"界面上算不算同一个系列"，推荐决定"算不算同一部作品"。
// 两处各写一份曾经出现过差异（一边删逗号一边没删），会让同一部作品在推荐里去重、
// 在界面上却分成两个系列。
//
// 只做高置信度的替换，宁可漏合并也不要误合并：
//   全半角（NFKC）、大小写、空白与间隔符号、常见标点、日文「の」/文言之「之」→「的」
function normalizeSeries(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_·・\-—–~～]/g, '')
    .replace(/[「」『』【】\[\]（）()<>《》]/g, '')
    .replace(/[の之]/g, '的')
    .replace(/[,，.!！?？;；:：'"'"、。]/g, '');
}

// ── 噪声段剥离 ──────────────────────────────────────────────
//
// 在线源给的标题里，真正属于"作品"的部分只有书名，其余都是附着信息：
//   [Adoscc 个人翻译] [おみなえし] [差分13] こんな幼驯染がいてほしい差分 [中国翻译]
//   └─ 汉化组 ─────┘ └─ 作者 ─┘ └差分号┘ └──── 书名 ────┘ └─ 语言 ──┘
// 同一部作品的每个差分、每个汉化组版本，只有这些附加段不同，书名完全一样。
// 直接拿整串当系列名，13 个差分就是 13 个"系列"，全库页平铺一屏。
//
// 这里把方括号/圆括号里的"附着信息"段剥掉，只留书名和作者，用来分组。
// 判断一律保守：拿不准就当作品信息保留，宁可少合并也不要误合并。

// 汉化组 / 语言 / 修正状态的常见字样。
const NOISE_WORDS = /汉化|漢化|中文化|翻译|翻譯|翻訳|字幕|扫图|掃圖|嵌字|修图|修圖|校对|校對|润色|無修正|无修正|无码|無碼|中字|繁体|繁體|简体|簡體|中文|机翻|機翻|个人翻译|個人翻譯/;

// 纯编号类：卷号、源站 id、差分号、C103、(DL版)、第 5 話…
const NOISE_PATTERNS = [
  /^\d{1,7}(\.\d+)?$/,                       // 29 / 534931 / 36.5
  /^c\d{2,3}$/,                              // (C103)
  /^差分\s*\d*$/,                             // [差分13]
  /^r-?18\s*差分\s*\d*$/,                     // [R-18差分1]
  /^(dl|dl版|电子版|digital)$/,                // (DL版)
  /^(vol|chapter|ch|ep|episode)\.?\s*\d+$/,   // vol.3
  /^第\s*\d+\s*[话話章卷回集]$/,                 // 第5話
  /^上卷$|^下卷$|^上巻$|^下巻$/,
];

function isNoiseSegment(inner) {
  const t = String(inner || '').trim();
  if (!t) return true;
  const l = t.toLowerCase();
  for (const re of NOISE_PATTERNS) if (re.test(l)) return true;
  if (NOISE_WORDS.test(t)) return true;
  // 「无糖·漫画组」「绿茶汉化组」这类：以「组/組」结尾且名字很短。
  // 书名里带「组」的极少，且书名不会整个塞进一对括号里这么短。
  if (/(组|組)$/.test(t) && t.length <= 12) return true;
  return false;
}

// 剥掉噪声括号段，返回"作品本体"的写法。保留的括号统一成 []，空白归一。
function stripSeriesNoise(value) {
  const s = String(value || '');
  if (!s) return '';
  // 只按方括号类切段，圆括号允许出现在段内：`[ハチミン (えいとまん)]` 是一个整体，
  // 拆开会把「[ハチミン [えいとまん]]」这种双括号写进去。
  const out = s.replace(/[[［【（(]([^[\]［］【】]*)[\]］】）)]/g, (m, inner) =>
    (isNoiseSegment(inner) ? ' ' : '[' + String(inner).trim() + ']'));
  return out.replace(/\s+/g, ' ').trim();
}

// 分组建模用的 key：先剥噪声段，再走常规归一化。
function seriesGroupKey(value) {
  return normalizeSeries(stripSeriesNoise(value));
}

// 纯书名：去掉所有括号段，只留标题正文。
//
// 同一部作品常被不同汉化组各下一份，series 写成「[汉化组][作者] 书名」或「书名」，
// 剥掉汉化组后仍然差一个作者段，第一轮合不起来。这一层退到最粗的口径：
// 书名完全相同就认为是同一部作品的多个版本。
// 代价是同名不同作者的作品会被并到一起，全库尺度上这种情况极少。
function seriesCore(value) {
  const s = String(value || '');
  if (!s) return '';
  return s.replace(/[[［【（(]([^[\]［］【】]*)[\]］】）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function seriesCoreKey(value) {
  return normalizeSeries(seriesCore(value));
}

// ── 卷号拆分（只在展示层用，不改写库数据）─────────────────────
//
// 「爱奴陵辱2」…「爱奴陵辱6」在库里是 6 个"系列"，全库页铺成一排，其实是同一部作品的 6 卷。
// 这里把书名拆成「原名 + 卷号」，交给 /api/library 把同原名的合进一个合集。
// 只认两种写法，宁可漏合并也不要误合并：
//   ① 以卷号结尾：爱奴陵辱3 / 义父と义兄と奴隷な私 2 / 全部君のせいだ。II
//   ② 「书库里确实单独存在的书名」+ 卷号 + 副标题：ナマイキ姪を观察调教で堕とすまで3.5 震えるイチゴ编
// 章节式的名字（第10話）一律不动——那是同一部作品的章，不是卷。
const VOL_SEP = '[\\s\\-_·・:：。|｜]';
const VOL_END = new RegExp('^(.{3,}?)' + VOL_SEP + '?(?:vol\\.?\\s*|第\\s*|#\\s*)?(\\d{1,3}(?:\\.\\d+)?|[IVX]{1,4})$', 'i');
const VOL_AFTER = new RegExp('^' + VOL_SEP + '*(?:vol\\.?|第|#|no\\.?)?\\s*(\\d{1,3}(?:\\.\\d+)?|[IVX]{1,4})(?:' + VOL_SEP + '.{0,60})?$', 'i');
const CHAPTERY = /第\s*\d+\s*[話话章回集]|差分\s*\d|r-?18\s*差分/i;

function trimEnd(s) { return String(s || '').replace(/[\s。.、,，]+$/, ''); }
// 「#02」和「#2」是同一卷的不同版本，统一去掉前导零，标签才不会出现 2 和 02 并存。
function normalizeVol(v) {
  const t = String(v || '');
  return /^0\d/.test(t) ? t.replace(/^0+/, '') : t;
}
function goodStem(s) { return s.length >= 3 && /[^\d\s]/.test(s); }
function romanOk(str, numIndex) { return /[\s\-_·・:：。#|｜。]/.test(str[numIndex - 1] || ''); }

// knownStems：书库里真实存在的完整书名（seriesCore 之后的写法），用于规则 ②。
function splitSeriesVolume(name, knownStems) {
  // 文件名末尾的 _424006 是源站章节 id，不是卷号，先剥掉。
  const raw = String(name || '').replace(/_\d{5,7}\s*$/, '').trim();
  if (CHAPTERY.test(raw)) return { stem: '', vol: '' };
  const full = trimEnd(seriesCore(raw) || raw);
  if (!full) return { stem: '', vol: '' };
  // 「日文原名｜中文译名」两段都带卷号时，取前半段（原名）来判。
  // 例：全部君のせいだ。III｜全部都是你的错。III
  const cut = full.indexOf('｜');
  const core = cut > 2 ? trimEnd(full.slice(0, cut)) : full;

  // ② 先试：「已知书名」+ 卷号 + 副标题（比 ① 具体，但要求前半段确实单独存在）
  if (knownStems && knownStems.has) {
    let best = null;
    for (const stem of knownStems) {
      if (stem.length < 4 || stem === core) continue;
      if (/[[\]［］【】（）()]/.test(stem)) continue;
      // 书名可能被塞了前缀（汉化组没闭合的方括号、中文译名），所以用「包含」而不是「开头」；
      // 但同一串里可能嵌着两个书名，取位置最靠后的那个——只有紧贴卷号的那段才是书名本体。
      const at = core.indexOf(stem);
      if (at < 0) continue;
      // 候选书名本身不能以卷号结尾，否则会套娃：
      // 「全部君のせいだ。I プレミア」把「全部君のせいだ。I」当成书名，
      // 于是 I 自成一族、II/III 又自成一族。
      if (VOL_END.test(stem)) continue;
      const after = core.slice(at + stem.length);
      const m = after.match(VOL_AFTER);
      if (!m) continue;
      // 罗马数字要确认是独立 token（前面有分隔符），别把「FANBOX」的 X 当卷号。
      if (/^[IVX]+$/i.test(m[1])) {
        const numIdx = at + stem.length + after.indexOf(m[1]);
        if (!romanOk(core, numIdx)) continue;
      }
      if (!best || at > best.at || (at === best.at && stem.length > best.stem.length)) {
        best = { stem, vol: m[1], at };
      }
    }
    if (best && goodStem(best.stem)) return { stem: best.stem, vol: normalizeVol(best.vol) };
  }

  // ① 以卷号结尾
  const m = core.match(VOL_END);
  if (m) {
    const stem = trimEnd(m[1].replace(/\s*(?:vol\.?|chapter|ch\.?)$/i, ''));
    const numIdx = m[1].length + (m[0].slice(m[1].length).indexOf(m[2]));
    if (goodStem(stem) && (!/^[IVX]+$/i.test(m[2]) || romanOk(core, numIdx))) {
      return { stem, vol: normalizeVol(m[2]) };
    }
  }
  return { stem: core, vol: '' };
}

// ── 作者名归一化 ──────────────────────────────────────────────
//
// 同一作者在库里会以多种写法出现：
//   (なこ汁) / なこ汁          —— 文件名里作者被括号包住
//   Icarus31x / icarus31x     —— 大小写
//   きぃら～☆ / きぃら~☆       —— 全半角
// 归一化只用于「判断是不是同一个人」，不改变显示名。
function normalizeAuthor(value) {
  let s = String(value || '').normalize('NFKC').trim();
  if (!s) return '';
  // 整串被一对括号包住才算包裹，不动中间的括号（社团 (作者) 这种是两段）
  const wrapped = s.match(/^[(（\[【]\s*(.+?)\s*[)）\]】]$/);
  if (wrapped && !/[()（）\[\]【】]/.test(wrapped[1])) s = wrapped[1].trim();
  return s
    .toLowerCase()
    .replace(/[\s_·・\-—–~～]/g, '')
    .replace(/[,，.!！?？;；:：'"'"、。・]/g, '');
}

// 从文件名里提取作者：主流命名是 `[社团 (作者)] 书名` 或 `[作者] 书名`。
// 只在没有 meta.authors 时作为兜底，宁可返回空也不要猜错。
function authorFromFilename(name) {
  const raw = String(name || '');
  if (!raw) return '';
  // 1) [社团 (作者)] —— 取第二个括号组
  const two = raw.match(/[[［【]\s*([^[\]［］【】()（）]{1,40})\s*[(（]\s*([^()（）]{1,40})\s*[)）]\s*[\]］】]/);
  if (two) return two[2].trim();
  // 单括号（[肉棒魔罗ノ进] フケツです!）一律不猜：
  // 括号里可能是社团、可能是作者、也可能是汉化组，误判会把作者页彻底带偏。
  // 只认上面那种「[社团 (作者)]」的双括号写法。
  return '';
}

module.exports = {
  normalizeSeries, stripSeriesNoise, seriesGroupKey, seriesCore, seriesCoreKey,
  splitSeriesVolume, normalizeAuthor, authorFromFilename,
};
