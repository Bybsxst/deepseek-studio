import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { namespaceOf, NAMESPACE_RE } from './keys.js';

/**
 * 本地 JSON 文件存储实现。
 *
 * 布局：按 key 的命名空间（首个 ':' 之前的部分）分文件存放，
 *       例如 session:abc -> data/session.json。
 *       这样文件数量可控，且单次写入只影响一个命名空间。
 *
 * 一致性：写入采用「临时文件 + rename」，rename 在同一文件系统上是原子的，
 *         因此不会出现半截 JSON。同一命名空间的写入通过 promise 链串行化。
 *
 * TTL：过期项在读取和枚举时惰性清理，不依赖后台定时器（便于 Serverless 环境）。
 */

export class FileStore {
  #dir;
  #cache = new Map(); // namespace -> Map<key, {v, e}>
  #chains = new Map(); // namespace -> Promise（串行化写入）

  constructor(dir) {
    if (!dir) throw new TypeError('FileStore 需要 dir 参数');
    this.#dir = dir;
    this.driver = 'file';
  }

  async init() {
    await mkdir(this.#dir, { recursive: true });
    return this;
  }

  get dir() {
    return this.#dir;
  }

  #file(ns) {
    return join(this.#dir, `${ns}.json`);
  }

  /** 惰性加载某命名空间到内存 */
  async #load(ns) {
    const cached = this.#cache.get(ns);
    if (cached) return cached;

    const map = new Map();
    const file = this.#file(ns);
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(await readFile(file, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          for (const [k, entry] of Object.entries(parsed)) {
            if (entry && typeof entry === 'object' && 'v' in entry) map.set(k, entry);
          }
        }
      } catch (err) {
        // 文件损坏时不静默吞掉：备份后从空开始，避免服务起不来
        const backup = `${file}.corrupt-${Date.now()}`;
        try {
          await rename(file, backup);
        } catch {
          /* 备份失败则忽略，仍从空开始 */
        }
        const e = new Error(`存储文件 ${file} 解析失败，已备份为 ${backup}`);
        e.cause = err;
        console.error(JSON.stringify({ level: 'error', msg: e.message }));
      }
    }
    this.#cache.set(ns, map);
    return map;
  }

  #expired(entry) {
    return entry?.e != null && entry.e <= Date.now();
  }

  /** 把某命名空间串行化写盘。返回的 promise 在落盘完成后 resolve。 */
  #persist(ns, map) {
    const prev = this.#chains.get(ns) ?? Promise.resolve();
    const next = prev.then(async () => {
      const plain = {};
      let dirty = false;
      for (const [k, entry] of map) {
        if (this.#expired(entry)) {
          dirty = true; // 过期项不落盘
          continue;
        }
        plain[k] = entry;
      }
      const file = this.#file(ns);
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
      const body = JSON.stringify(plain);
      if (body === '{}' && !existsSync(file)) {
        return; // 空命名空间且本无文件，不必创建
      }
      await writeFile(tmp, body, 'utf8');
      try {
        await rename(tmp, file);
      } catch (err) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
      void dirty;
    });
    // 链上任何一次失败都不应阻断后续写入
    this.#chains.set(
      ns,
      next.catch(() => {}),
    );
    return next;
  }

  async #mutate(key, fn) {
    const ns = namespaceOf(key);
    const map = await this.#load(ns);
    const result = fn(map, key);
    await this.#persist(ns, map);
    return result;
  }

  async get(key) {
    const ns = namespaceOf(key);
    const map = await this.#load(ns);
    const entry = map.get(key);
    if (!entry) return null;
    if (this.#expired(entry)) {
      map.delete(key);
      // 惰性清理，不阻塞读取路径
      this.#persist(ns, map).catch(() => {});
      return null;
    }
    return entry.v;
  }

  async set(key, value, ttlSeconds) {
    const e = ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null;
    await this.#mutate(key, (map) => map.set(key, { v: value, e }));
  }

  async del(key) {
    await this.#mutate(key, (map) => map.delete(key));
  }

  async list(prefix = '') {
    // prefix 允许为空（列出全部）或形如 "ns" / "ns:"；非法前缀直接报错，
    // 与 MemoryStore 保持一致，避免换驱动后行为不同
    let namespaces;
    if (prefix === '') {
      namespaces = await this.#namespacesOnDisk();
    } else {
      const nsPart = prefix.split(':')[0];
      if (!NAMESPACE_RE.test(nsPart)) {
        throw new TypeError(`非法的 list 前缀: ${JSON.stringify(prefix)}`);
      }
      namespaces = [nsPart];
    }

    const out = [];
    for (const ns of namespaces) {
      const map = await this.#load(ns);
      for (const [key, entry] of map) {
        if (this.#expired(entry)) {
          map.delete(key);
          continue;
        }
        if (prefix === '' || key.startsWith(prefix)) out.push(key);
      }
    }
    return out;
  }

  async #namespacesOnDisk() {
    const { readdir } = await import('node:fs/promises');
    try {
      const files = await readdir(this.#dir);
      return files
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
        .filter((ns) => NAMESPACE_RE.test(ns));
    } catch {
      return [];
    }
  }

  /** 原子自增，用于限流计数。返回自增后的值。 */
  async incr(key, ttlSeconds) {
    return this.#mutate(key, (map) => {
      const existing = map.get(key);
      const alive = existing && !this.#expired(existing) ? existing : null;
      const next = (alive?.v ?? 0) + 1;
      // 保留原有过期时间；首次创建才按 ttlSeconds 计算窗口
      const e = alive?.e ?? (ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null);
      map.set(key, { v: next, e });
      return next;
    });
  }

  async clear() {
    for (const ns of [...this.#cache.keys()]) {
      this.#cache.set(ns, new Map());
      await unlink(this.#file(ns)).catch(() => {});
    }
  }
}
