import { config } from '../config.js';
import { FileStore } from './file.js';
import { MemoryStore } from './memory.js';

/**
 * Store 适配器接口（所有实现必须满足）：
 *
 *   init()                       -> Promise<this>      初始化（建目录、建连接等）
 *   get(key)                     -> Promise<value|null>
 *   set(key, value, ttlSeconds?) -> Promise<void>
 *   del(key)                     -> Promise<void>
 *   list(prefix?)                -> Promise<string[]>
 *   incr(key, ttlSeconds?)       -> Promise<number>    原子自增，限流用
 *
 * key 约定使用 "namespace:identifier" 形式，namespace 只允许 [A-Za-z0-9_-]。
 *
 * 上云时新增实现（如 KVStore / SupabaseStore）并在下方 factory 注册，
 * 通过 STORE_DRIVER 环境变量切换，业务代码无需改动。
 */

const registry = {
  file: () => new FileStore(config.store.dir),
  memory: () => new MemoryStore(),
};

/** 注册额外的存储驱动（供云适配器或测试注入） */
export function registerStoreDriver(name, factory) {
  if (typeof name !== 'string' || typeof factory !== 'function') {
    throw new TypeError('registerStoreDriver(name, factory) 参数非法');
  }
  registry[name] = factory;
}

export function availableDrivers() {
  return Object.keys(registry);
}

let instance = null;

/** 取得（并惰性初始化）全局 Store 单例 */
export async function getStore() {
  if (instance) return instance;
  const driver = config.store.driver;
  const factory = registry[driver];
  if (!factory) {
    throw new Error(
      `未知的 STORE_DRIVER: ${JSON.stringify(driver)}。可用值：${availableDrivers().join(', ')}`,
    );
  }
  instance = await factory().init();
  return instance;
}

/** 仅供测试使用：重置单例 */
export function __resetStoreForTest() {
  instance = null;
}
