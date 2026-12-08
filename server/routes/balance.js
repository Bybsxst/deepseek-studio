import { getBalance, DeepSeekError } from '../lib/deepseek.js';
import { sendJson, sendError } from '../lib/http.js';

/**
 * GET /api/balance
 * 代理上游账户余额查询（Key 只留在服务端，不下发浏览器）。
 * 契约：{ available, currency, total, granted, topped }
 *
 * 缓存：余额是慢接口（上游 RTT 约 300ms），而桌宠、用量面板、页面多次打开会
 * 在几十秒内重复请求同一个值。这里做 30 秒 TTL + 并发合并：
 * 缓存期内直接返回内存结果，并发进来的请求共用一个上游 Promise，
 * 上游失败时仍回退到上一次成功的结果并附带 stale 标记，避免把 502 灌给前端。
 */
const TTL_MS = 30 * 1000;

let cached = null;      // { at, balance }
let inflight = null;    // Promise<balance>

async function loadFresh() {
  if (inflight) return inflight;
  inflight = getBalance({})
    .then((balance) => {
      cached = { at: Date.now(), balance };
      return balance;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export async function handleBalance(req, res) {
  const force = req?.headers?.['cache-control'] === 'no-cache';
  try {
    if (!force && cached && Date.now() - cached.at < TTL_MS) {
      res.setHeader('X-Balance-Cache', 'hit');
      return sendJson(res, 200, cached.balance);
    }
    const balance = await loadFresh();
    return sendJson(res, 200, balance);
  } catch (err) {
    // 上游挂了但手里还有旧值：用旧值兜底，前端至少能显示上一次的数字
    if (cached) {
      res.setHeader('X-Balance-Cache', 'stale');
      return sendJson(res, 200, cached.balance);
    }
    const status =
      err instanceof DeepSeekError && (err.status === 401 || err.status === 403) ? 502 : err.status ?? 502;
    return sendError(res, status, '无法获取余额', err?.message ?? String(err));
  }
}
