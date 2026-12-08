import { mkdir, readFile, writeFile, rename, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';

/**
 * 会话持久化（每会话一个 JSON 文件）。
 *
 * 布局：<STORE_DIR>/conversations/<id>.json
 * 说明：
 *  - 会话数量与单文件体积都不可控（图片 base64 / 长回答），因此不复用 KV FileStore，
 *    避免每次流式增量都重写整个命名空间。
 *  - 写入采用「临时文件 + rename」，同一会话的写入用 promise 链串行化。
 *  - 内存缓存 + 启动时懒加载，列表/历史读取不触碰磁盘。
 */

const DIR = join(config.store.dir, 'conversations');
const cache = new Map();
const chains = new Map();
let loading = null;

const ID_RE = /^[A-Za-z0-9_-]{6,80}$/;

export function isValidConversationId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function newConversationId() {
  return `c${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

async function ensureLoaded() {
  if (!loading) {
    loading = (async () => {
      await mkdir(DIR, { recursive: true });
      const files = await readdir(DIR).catch(() => []);
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          const c = JSON.parse(await readFile(join(DIR, f), 'utf8'));
          if (c && isValidConversationId(c.id)) {
            // 服务刚启动时不可能还有进程内的生成任务：把上次中断遗留的 generating 清掉，
            // 否则历史里会永远显示“生成中”，前端也会一直轮询一个不会再更新的会话。
            let dirty = false;
            for (const m of c.messages || []) {
              if (m && m.generating) {
                m.generating = false;
                m.stopped = true;
                m.notice = '服务重启，生成已中断';
                dirty = true;
              }
            }
            cache.set(c.id, c);
            if (dirty) setTimeout(() => persistSnapshot(c).catch(() => {}), 0);
          }
        } catch {
          /* 单个会话损坏不影响其它会话 */
        }
      }
    })();
  }
  return loading;
}

export async function listConversations() {
  await ensureLoaded();
  return [...cache.values()].sort(
    (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0),
  );
}

export async function getConversation(id) {
  await ensureLoaded();
  return cache.get(id) ?? null;
}

function enqueueWrite(id, body) {
  const file = join(DIR, `${id}.json`);
  const prev = chains.get(id) ?? Promise.resolve();
  const next = prev.then(async () => {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, file);
  });
  chains.set(id, next.catch(() => {}));
  return next;
}

/** 按当前内存内容落盘，但不改 updatedAt（启动清理用） */
async function persistSnapshot(conv) {
  if (!isValidConversationId(conv.id)) return;
  return enqueueWrite(conv.id, JSON.stringify(conv));
}

export async function saveConversation(conv) {
  await ensureLoaded();
  conv.updatedAt = Date.now();
  cache.set(conv.id, conv);
  return enqueueWrite(conv.id, JSON.stringify(conv));
}

export async function deleteConversation(id) {
  await ensureLoaded();
  cache.delete(id);
  chains.delete(id);
  await unlink(join(DIR, `${id}.json`)).catch(() => {});
}
