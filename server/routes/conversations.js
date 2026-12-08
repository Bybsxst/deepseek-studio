import {
  listConversations,
  getConversation,
  deleteConversation,
  saveConversation,
  isValidConversationId,
} from '../store/conversations.js';
import { createHash } from 'node:crypto';
import { sendJson, sendError, readJsonBody } from '../lib/http.js';

/**
 * 会话历史接口（全部需登录）：
 *   GET    /api/conversations        列出全部会话（含消息，用于打开页面时恢复）
 *   GET    /api/conversations/:id    单个会话（生成中时可轮询）
 *   DELETE /api/conversations/:id    删除会话
 *
 * 列表体积控制：图片 base64 会让响应膨胀，超过阈值时先把 images[].data 置空，
 * 前端仍能展示文字与生成图片（SVG 在正文里），与 localStorage 配额不足时的降级一致。
 */

const MAX_BOOTSTRAP_BYTES = 12 * 1024 * 1024;

/** 轻量版本号：只算会话 id / 更新时间 / 消息条数 / 末条长度，不序列化整段正文。 */
function revisionOf(list) {
  const parts = list.map((c) => {
    const msgs = c.messages || [];
    const last = msgs[msgs.length - 1];
    const tail = String(last?.content || '').length;
    return `${c.id}:${c.updatedAt ?? c.createdAt ?? 0}:${msgs.length}:${tail}`;
  });
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

function stripImages(conv) {
  return {
    ...conv,
    messages: (conv.messages || []).map((m) =>
      Array.isArray(m.images) && m.images.length > 0
        ? { ...m, images: m.images.map((img) => ({ ...img, data: '' })) }
        : m,
    ),
  };
}

export async function handleConversations(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api','conversations',id?]
  const id = parts[2] || '';

  // 把本机已有的 APK 会话绑定到项目：老版本会话建得早，还没有 apkId
  if (id === 'bind') {
    if (req.method !== 'POST') return sendError(res, 405, '仅支持 POST');
    let body = {};
    try {
      body = await readJsonBody(req, res, { limitBytes: 64 * 1024 });
    } catch (err) {
      return sendError(res, err.status ?? 400, err.message);
    }
    const apkId = String(body.apk_id || '').trim();
    if (!/^apk-[a-z0-9-]{8,80}$/.test(apkId)) return sendError(res, 400, '非法 APK ID');
    const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string') : [];
    let bound = 0;
    for (const cid of ids.slice(0, 50)) {
      if (!isValidConversationId(cid)) continue;
      const conv = await getConversation(cid);
      if (!conv) continue;
      conv.apkId = apkId;
      await saveConversation(conv);
      bound += 1;
    }
    return sendJson(res, 200, { ok: true, bound });
  }

  // 轻量元信息：前端刷新时先拿版本号，一致就直接用本地缓存，避免每次同步拉 5MB 正文
  if (!id && req.method === 'GET' && url.searchParams.get('meta') === '1') {
    const list = await listConversations();
    return sendJson(res, 200, { revision: revisionOf(list), count: list.length });
  }

  // 最近一个“正在生成/刚生成完”的会话：浏览器进程被杀、本地标记丢失时靠它恢复
  if (id === 'active') {
    if (req.method !== 'GET') return sendError(res, 405, '仅支持 GET');
    const list = await listConversations();
    const now = Date.now();
    let generating = null;
    let recent = null;
    for (const conv of list) {
      const msgs = conv.messages || [];
      const lastTs = msgs.reduce((max, m) => Math.max(max, Number(m?.ts) || 0), 0);
      const stamp = Math.max(lastTs, Number(conv.updatedAt) || 0);
      const isGen = msgs.some((m) => m && m.generating);
      // 生成中的会话每 1.5 秒落盘一次；3 分钟没更新视为残留标记，不能拿来恢复
      if (isGen && stamp && now - stamp < 90 * 1000 && (!generating || stamp > generating.lastTs)) {
        generating = { id: conv.id, title: conv.title || '新对话', lastTs: stamp };
      }
      const hasContent = msgs.some((m) => m?.role === 'assistant' && String(m?.content || '').length > 0);
      if (hasContent && stamp && now - stamp < 30 * 60 * 1000 && (!recent || stamp > recent.lastTs)) {
        recent = { id: conv.id, title: conv.title || '新对话', lastTs: stamp, hasContent: true };
      }
    }
    if (generating) {
      return sendJson(res, 200, { kind: 'generating', conversation: { ...generating, generating: true } });
    }
    if (recent) {
      return sendJson(res, 200, { kind: 'recent', conversation: { ...recent, generating: false } });
    }
    return sendJson(res, 200, { kind: 'none', conversation: null });
  }

  if (!id) {
    if (req.method !== 'GET') return sendError(res, 405, '仅支持 GET');
    const apkId = String(url.searchParams.get('apk_id') || '').trim();
    if (apkId && !/^apk-[a-z0-9-]{8,80}$/.test(apkId)) return sendError(res, 400, '非法 APK ID');
    const all = await listConversations();
    const conversations = apkId
      ? all.filter((c) => c && (c.apkId === apkId || c.apk_id === apkId))
      : all;
    let payload = { conversations };
    if (Buffer.byteLength(JSON.stringify(payload)) > MAX_BOOTSTRAP_BYTES) {
      payload = { conversations: conversations.map(stripImages), truncated: true };
    }
    return sendJson(res, 200, payload);
  }

  if (!isValidConversationId(id)) return sendError(res, 400, '非法会话 ID');

  if (req.method === 'GET') {
    const conv = await getConversation(id);
    if (!conv) return sendError(res, 404, '会话不存在');
    return sendJson(res, 200, { conversation: conv });
  }

  if (req.method === 'DELETE') {
    await deleteConversation(id);
    return sendJson(res, 200, { ok: true });
  }

  return sendError(res, 405, '仅支持 GET / DELETE');
}
