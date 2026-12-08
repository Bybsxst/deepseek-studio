import { assertValidKey, namespaceOf, NAMESPACE_RE } from './keys.js';

/**
 * 进程内存储实现。
 *
 * 用途：单元测试、无持久化需求的临时部署。
 * 注意：进程重启后数据全部丢失，多实例部署时各实例数据不共享。
 *
 * key 校验与 FileStore 共用 keys.js —— 换驱动不应改变安全边界。
 */
export class MemoryStore {
  #map = new Map();

  constructor() {
    this.driver = 'memory';
  }

  async init() {
    return this;
  }

  #expired(entry) {
    return entry?.e != null && entry.e <= Date.now();
  }

  async get(key) {
    assertValidKey(key);
    const entry = this.#map.get(key);
    if (!entry) return null;
    if (this.#expired(entry)) {
      this.#map.delete(key);
      return null;
    }
    return entry.v;
  }

  async set(key, value, ttlSeconds) {
    assertValidKey(key);
    const e = ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null;
    this.#map.set(key, { v: value, e });
  }

  async del(key) {
    assertValidKey(key);
    this.#map.delete(key);
  }

  async list(prefix = '') {
    // prefix 允许为空（列出全部）或形如 "ns" / "ns:"
    let nsFilter = null;
    if (prefix !== '') {
      const nsPart = prefix.split(':')[0];
      nsFilter = NAMESPACE_RE.test(nsPart) ? nsPart : null;
      if (nsFilter === null) {
        throw new TypeError(`非法的 list 前缀: ${JSON.stringify(prefix)}`);
      }
    }

    const out = [];
    for (const [key, entry] of this.#map) {
      if (this.#expired(entry)) {
        this.#map.delete(key);
        continue;
      }
      if (nsFilter !== null && namespaceOf(key) !== nsFilter) continue;
      if (prefix === '' || key.startsWith(prefix)) out.push(key);
    }
    return out;
  }

  /** 原子自增，用于限流计数。返回自增后的值。 */
  async incr(key, ttlSeconds) {
    assertValidKey(key);
    const existing = this.#map.get(key);
    const alive = existing && !this.#expired(existing) ? existing : null;
    const next = (alive?.v ?? 0) + 1;
    // 保留原有过期时间；仅首次创建时按 ttlSeconds 计算窗口，
    // 否则每次自增都续期会导致限流窗口永不结束
    const e = alive?.e ?? (ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null);
    this.#map.set(key, { v: next, e });
    return next;
  }

  async clear() {
    this.#map.clear();
  }
}
