// Atomic JSON store: memory cache, debounced writes, tmp+rename on flush.

const fs = require('fs');
const path = require('path');

const stores = new Map();
const evictableStores = new Map();
const EVICTABLE_MAX = 256;

class JsonStore {
  constructor(file, defaultValue = {}) {
    this.file = file;
    this.defaultValue = defaultValue;
    this.data = null;
    this.dirty = false;
    this.timer = null;
    this.flushDelay = 400;
  }

  _ensureDir() {
    const dir = path.dirname(this.file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  read() {
    if (this.data !== null) return this.data;
    try {
      const raw = fs.readFileSync(this.file, 'utf-8');
      this.data = JSON.parse(raw);
    } catch (err) {
      if (err.code !== 'ENOENT') {
// A corrupt file is backed up and reset, not silently discarded.
        try {
          const bak = `${this.file}.corrupt-${Date.now()}`;
          fs.copyFileSync(this.file, bak);
          console.error(`[jsonstore] ${this.file} 解析失败，已备份到 ${bak}`);
        } catch {}
      }
      this.data = JSON.parse(JSON.stringify(this.defaultValue));
    }
    return this.data;
  }

  markDirty() {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.flushDelay);
    if (this.timer.unref) this.timer.unref();
  }

  flush() {
    if (!this.dirty || this.data === null) return;
    try {
      this._ensureDir();
      const tmp = `${this.file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmp, this.file);
      this.dirty = false;
      this._failCount = 0;
    } catch (err) {
      this._failCount = (this._failCount || 0) + 1;
      const delay = Math.min(30000, 400 * Math.pow(2, this._failCount));
      if (this._failCount <= 5 || this._failCount % 100 === 0) {
        console.error(`[jsonstore] 写入失败 ${this.file}（第 ${this._failCount} 次）:`, err.message);
      }
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
      this.timer = setTimeout(() => { this.timer = null; this.flush(); }, delay);
      if (this.timer.unref) this.timer.unref();
    }
  }

  update(fn) {
    const data = this.read();
    const result = fn(data);
    this.markDirty();
    return result;
  }

  set(value) {
    this.data = value;
    this.dirty = true;
    this.flush();
    return this.data;
  }
}

function getStore(file, defaultValue = {}, opts = {}) {
  if (opts && opts.evictable) {
    if (evictableStores.has(file)) {
      const hit = evictableStores.get(file);
      evictableStores.delete(file);
      evictableStores.set(file, hit);
      return hit;
    }
    const store = new JsonStore(file, defaultValue);
    evictableStores.set(file, store);
    while (evictableStores.size > EVICTABLE_MAX) {
      const [oldKey, oldStore] = evictableStores.entries().next().value;
      try { oldStore.flush(); } catch {}
      evictableStores.delete(oldKey);
    }
    return store;
  }
  if (!stores.has(file)) stores.set(file, new JsonStore(file, defaultValue));
  return stores.get(file);
}

function flushAll() {
  for (const s of stores.values()) s.flush();
  for (const s of evictableStores.values()) s.flush();
}

let hooked = false;
function installExitHooks() {
  if (hooked) return;
  hooked = true;
  const bye = (code) => { flushAll(); process.exit(code); };
  process.on('exit', flushAll);
  process.on('SIGINT', () => bye(0));
  process.on('SIGTERM', () => bye(0));
}

module.exports = { getStore, flushAll, installExitHooks };
