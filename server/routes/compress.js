import { completeOnce, listModels, DeepSeekError } from '../lib/deepseek.js';
import { sendJson, sendError, readJsonBody } from '../lib/http.js';

/**
 * POST /api/compress
 *
 * 把会话前段的消息压缩成一段摘要，供前端在后续请求里替代原文，
 * 避免长对话把上下文窗口撑爆。无状态：不写会话文件，摘要由前端自行保存。
 *
 * 请求体：
 *   { model, messages: [{role, content}], covered?: number, digest?: string }
 *     messages 按时间正序，是要被压缩的那部分（不含需要保留的近期消息）
 *
 * 响应：
 *   { summary, covered, charsIn, charsOut }
 */

const MAX_INPUT_CHARS = 300_000;

/** 多模态 content -> 纯文本；图片只留占位符，不把 base64 发给模型 */
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out = [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') out.push(part.text);
    else if (part?.type === 'image') out.push('[图片]');
  }
  return out.join('\n');
}

function renderTranscript(messages) {
  const lines = [];
  for (const m of messages) {
    const text = textOf(m?.content).trim();
    if (!text) continue;
    const who = m?.role === 'assistant' ? '助手' : m?.role === 'user' ? '用户' : '系统';
    lines.push(`${who}：${text}`);
  }
  return lines.join('\n\n');
}

function summaryPrompt(prevDigest) {
  const lines = [
    '你的任务是压缩一段对话历史，产出一份供后续对话继续使用的摘要。',
    '',
    '保留：',
    '1. 用户给出的事实、约束、偏好、以及明确的否定（「不要 X」这类）。',
    '2. 已经得出的结论、关键数据、代码片段中的关键标识符（文件名、函数名、命令）。',
    '3. 尚未完成的任务和下一步计划。',
    '4. 助手做出的、后续仍需要遵守的承诺或约定。',
    '',
    '丢弃：寒暄、重复表述、已经被推翻的中间猜测、思考过程的复述。',
    '',
    '输出格式：纯文本，用小标题或短横线分条，不用开场白和结尾总结，不要写「以下是摘要」。',
    '控制在 800 字以内。信息密度优先，宁可省略细节也不要编造。',
  ];
  if (prevDigest) {
    lines.push('');
    lines.push('这段历史之前已经被压缩过一次，已有摘要如下，请把它合并进新的摘要，不要重复内容：');
    lines.push('---');
    lines.push(prevDigest);
    lines.push('---');
  }
  return lines.join('\n');
}

export async function handleCompress(req, res) {
  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: 8 * 1024 * 1024 });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  const messages = Array.isArray(body.messages) ? body.messages : null;
  if (!messages || messages.length === 0) {
    return sendError(res, 400, 'messages 必须是非空数组');
  }

  const transcript = renderTranscript(messages);
  if (!transcript.trim()) {
    return sendError(res, 400, 'messages 里没有可压缩的文本');
  }
  if (transcript.length > MAX_INPUT_CHARS) {
    return sendError(res, 413, `待压缩内容过长（${transcript.length} 字符），请减少范围`);
  }

  // 模型：优先用请求指定的，不在白名单就退到列表第一个
  let model = typeof body.model === 'string' ? body.model.trim() : '';
  try {
    const models = await listModels();
    const ids = models.map((m) => m.id);
    if (!ids.includes(model)) {
      model = ids.includes('deepseek-chat') ? 'deepseek-chat' : ids[0];
    }
  } catch {
    if (!model) return sendError(res, 503, '无法获取可用模型');
  }
  if (!model) return sendError(res, 503, '没有可用模型');

  const digest = typeof body.digest === 'string' ? body.digest.slice(0, 8000) : '';
  const maxTokens = transcript.length > 40_000 ? 2400 : 1600;

  try {
    const { text } = await completeOnce({
      model,
      messages: [
        { role: 'system', content: summaryPrompt(digest) },
        { role: 'user', content: transcript },
      ],
      temperature: 0.3,
      maxTokens,
      effort: 'low',
    });
    const summary = String(text || '').trim();
    if (!summary) return sendError(res, 502, '模型返回了空摘要，请重试');
    return sendJson(res, 200, {
      summary,
      covered: Number(body.covered) || messages.length,
      model,
      charsIn: transcript.length,
      charsOut: summary.length,
    });
  } catch (err) {
    const detail = err instanceof DeepSeekError ? err.message : err?.message ?? String(err);
    console.error(JSON.stringify({ level: 'error', msg: 'compress.failed', detail }));
    return sendError(res, err?.status === 401 || err?.status === 403 ? 502 : err?.status ?? 502, '压缩失败', detail);
  }
}
