/**
 * Store key 校验。
 *
 * 抽出为独立模块的原因：key 会直接参与 FileStore 的文件名构造，
 * 必须严格白名单校验以防目录穿越。而这份校验如果只写在 FileStore 里，
 * MemoryStore（以及将来的 KV / Supabase 适配器）就会出现「换个驱动，
 * 安全边界跟着变」的问题。因此所有驱动共用同一套校验。
 */

/** 命名空间只允许安全字符，且长度受限（它会成为文件名） */
export const NAMESPACE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 从 key 中取出命名空间（首个 ':' 之前的部分），并校验合法性。
 * @param {string} key
 * @returns {string} namespace
 * @throws {TypeError} key 非法时抛出
 */
export function namespaceOf(key) {
  if (typeof key !== 'string' || key === '') {
    throw new TypeError('store key 必须是非空字符串');
  }
  const idx = key.indexOf(':');
  const ns = idx === -1 ? key : key.slice(0, idx);
  if (!NAMESPACE_RE.test(ns)) {
    throw new TypeError(`非法的 store key 命名空间: ${JSON.stringify(ns)}`);
  }
  return ns;
}

/** 仅校验不返回命名空间 */
export function assertValidKey(key) {
  namespaceOf(key);
}
