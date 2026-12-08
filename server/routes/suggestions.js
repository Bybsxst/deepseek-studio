import { completeOnce, DeepSeekError } from '../lib/deepseek.js';
import { sendJson, sendError, readJsonBody } from '../lib/http.js';

const SYSTEM_PROMPT = [
  '你是 DeepSeek Studio 的提问助手。为刚打开对话的新用户生成 4 个多样化、可直接发送的中文提问，',
  '分别覆盖：概念解释、编程实操、联网资讯、深度推理。',
  '只输出 4 行，每行严格格式：序号. 标题｜问题正文。标题 4-8 字，问题正文一句话。',
  '不要编号以外的解释，不要 Markdown，不要多余空行。',
].join('');

/** 把模型返回文本解析成 {title, prompt, needSearch} 列表 */
function parseSuggestions(text) {
  const clean = (s) => String(s).replace(/[*`"“”‘’]/g, '').trim();
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:\d+\s*[.、)]|[•·-])\s*(.*)$/);
    const body = m ? m[1] : line;
    const parts = body.split(/[｜|]/).map((s) => s.trim());
    let title;
    let prompt;
    if (parts.length >= 2) {
      title = clean(parts[0]);
      prompt = clean(parts.slice(1).join('｜'));
    } else {
      title = body.length > 10 ? clean(body.slice(0, 10)) : clean(body);
      prompt = clean(body);
    }
    if (!prompt || prompt.length < 4) continue;
    const needSearch = /新闻|资讯|搜索|今天|最新|天气|股价|行情/.test(title + prompt);
    out.push({ title: title || '推荐问题', prompt, needSearch });
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * POST /api/suggestions
 * 用轻量非流式补全生成 4 个新对话推荐提问；失败时前端回退到内置静态推荐。
 */
export async function handleSuggestions(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req, res);
  } catch (err) {
    return sendError(res, err.status ?? 400, '请求体非法');
  }
  const model = typeof body.model === 'string' && body.model ? body.model : 'deepseek-flash';
  try {
    const { text } = await completeOnce({
      model,
      effort: 'low',
      temperature: 0.9,
      maxTokens: 800,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: '为新用户生成 4 个推荐提问。' },
      ],
    });
    sendJson(res, 200, { suggestions: parseSuggestions(text) });
  } catch (err) {
    const status =
      err instanceof DeepSeekError && (err.status === 401 || err.status === 403) ? 502 : err.status ?? 502;
    sendError(res, status, '无法生成推荐问题', err?.message ?? String(err));
  }
}
