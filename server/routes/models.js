import { listModels, DeepSeekError } from '../lib/deepseek.js';
import { sendJson, sendError } from '../lib/http.js';

/**
 * GET /api/models
 *
 * 前端契约：{ models: [{ id, name, efforts[], default_effort, input_modalities[] }] }
 * 上游模型清单直接代理并映射，不硬编码——上游换代时前端自动跟随。
 */
export async function handleModels(req, res) {
  const force = new URL(req.url, 'http://internal').searchParams.get('refresh') === '1';
  try {
    const models = await listModels({ force });
    sendJson(res, 200, { models });
  } catch (err) {
    if (err instanceof DeepSeekError) {
      // 上游 401/403 说明 Key 有问题，5xx 说明上游故障；都归为 502 更贴合语义
      const status = err.status === 401 || err.status === 403 ? 502 : err.status >= 500 ? 502 : 400;
      return sendError(res, status, '无法加载模型列表', err.message);
    }
    sendError(res, 502, '无法加载模型列表', err?.message ?? String(err));
  }
}
