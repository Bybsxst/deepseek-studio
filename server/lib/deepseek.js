import { config } from '../config.js';
import { createSseParser } from './sse.js';

/**
 * DeepSeek 上游客户端（OpenAI 兼容协议）。
 *
 * 实测契约（2026-11-03）：
 *  - GET  {baseUrl}/models            -> {object:"list", data:[{id,name,input_modalities,effort:{supported_levels,default_level},...}]}
 *  - POST {baseUrl}/chat/completions  -> SSE，delta 含 reasoning_content / content，
 *                                        末帧带 finish_reason 与 usage，以 data: [DONE] 收尾
 */

export class DeepSeekError extends Error {
  constructor(message, { status, code, detail } = {}) {
    super(message);
    this.name = 'DeepSeekError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function authHeaders() {
  if (!config.deepseek.apiKey) {
    throw new DeepSeekError('服务端未配置 DEEPSEEK_API_KEY', { status: 500 });
  }
  return {
    Authorization: `Bearer ${config.deepseek.apiKey}`,
    'Content-Type': 'application/json',
  };
}

/** 把上游返回体解析成一句可读的中文错误 */
async function toError(res) {
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  const err = body?.error;
  const message =
    (typeof err === 'string' && err) ||
    err?.message ||
    body?.message ||
    `上游请求失败 (HTTP ${res.status})`;
  return new DeepSeekError(message, {
    status: res.status,
    code: err?.code ?? body?.code,
    detail: err?.detail ?? body?.detail,
  });
}

// ---------------------------------------------------------------------------
// 模型列表
// ---------------------------------------------------------------------------

const modelsCache = { at: 0, data: null, inflight: null };
const MODELS_TTL_MS = 5 * 60 * 1000;

/**
 * 把上游模型对象映射为前端契约所需形状。
 * 前端读取：id / name / efforts[] / default_effort / input_modalities[]
 */
export function mapModel(raw) {
  const effort = raw?.effort ?? {};
  const levels = Array.isArray(effort.supported_levels) ? effort.supported_levels : [];
  return {
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? raw?.id ?? ''),
    // 上游没给 effort 时退回前端已有的三档，保证下拉框不为空
    efforts: levels.length > 0 ? levels : ['low', 'high', 'max'],
    default_effort: effort.default_level ?? 'high',
    input_modalities: Array.isArray(raw?.input_modalities) ? raw.input_modalities : ['text'],
    context_window: raw?.context_window ?? null,
    max_output_tokens: raw?.max_output_tokens ?? null,
  };
}

/**
 * 拉取模型列表，带 5 分钟内存缓存与并发合并。
 * @param {{signal?: AbortSignal, force?: boolean}} [opts]
 */
export async function listModels({ signal, force = false } = {}) {
  if (!force && modelsCache.data && Date.now() - modelsCache.at < MODELS_TTL_MS) {
    return modelsCache.data;
  }
  // 并发请求合并为一次上游调用
  if (modelsCache.inflight) return modelsCache.inflight;

  const task = (async () => {
    const res = await fetch(`${config.deepseek.baseUrl}/models`, {
      headers: authHeaders(),
      signal,
    });
    if (!res.ok) throw await toError(res);
    const body = await res.json();
    const list = (body?.data ?? []).map(mapModel).filter((m) => m.id);
    if (list.length === 0) {
      throw new DeepSeekError('上游返回的模型列表为空', { status: 502 });
    }
    modelsCache.at = Date.now();
    modelsCache.data = list;
    return list;
  })();

  modelsCache.inflight = task.finally(() => {
    modelsCache.inflight = null;
  });
  return modelsCache.inflight;
}

/** 仅供测试：清空模型缓存 */
export function __resetModelsCache() {
  modelsCache.at = 0;
  modelsCache.data = null;
  modelsCache.inflight = null;
}

// ---------------------------------------------------------------------------
// 联网检索（Search 接口，独立于对话流）
// ---------------------------------------------------------------------------

/**
 * 调用 DeepSeek Search 接口检索网页。
 * 文档：POST {baseUrl}/v1/tools/search
 * @param {{query:string, oriQuestion?:string|null, count?:number, needContent?:boolean, signal?:AbortSignal}} opts
 * @returns {Promise<Array<{title:string,url:string,snippet?:string,summary?:string,content?:string,site_name?:string|null,date?:string|null}>>}
 */
export async function webSearch({
  query,
  oriQuestion = null,
  count = 5,
  needContent = true,
  signal,
} = {}) {
  const res = await fetch(`${config.deepseek.baseUrl}/v1/tools/search`, {
    method: 'POST',
    headers: authHeaders(),
    signal,
    body: JSON.stringify({
      query,
      count: Math.min(Math.max(1, count), 50),
      need_content: needContent,
      ori_question: oriQuestion || null,
    }),
  });
  if (!res.ok) throw await toError(res);
  const body = await res.json();
  return Array.isArray(body?.results) ? body.results : [];
}

// ---------------------------------------------------------------------------
// 账户余额
// ---------------------------------------------------------------------------

/**
 * 查询账户余额。文档：GET {baseUrl}/user/balance
 * @returns {Promise<{available:boolean,currency:string,total:number,granted:number,topped:number}>}
 */
export async function getBalance({ signal } = {}) {
  const res = await fetch(`${config.deepseek.baseUrl}/user/balance`, {
    headers: authHeaders(),
    signal,
  });
  if (!res.ok) throw await toError(res);
  const body = await res.json();
  const info = Array.isArray(body?.balance_infos) ? body.balance_infos[0] ?? {} : {};
  return {
    available: body?.is_available !== false,
    currency: info.currency || 'CNY',
    total: Number(info.total_balance ?? 0),
    granted: Number(info.granted_balance ?? 0),
    topped: Number(info.topped_up_balance ?? 0),
  };
}

// ---------------------------------------------------------------------------
// 非流式轻量补全（生成推荐问题等小用途）
// ---------------------------------------------------------------------------

/**
 * 一次性非流式补全。
 * @param {{model:string, messages:Array, temperature?:number, maxTokens?:number, signal?:AbortSignal}} opts
 * @returns {Promise<{text:string, usage:object|null}>}
 */
export async function completeOnce({ model, messages, temperature = 0.8, maxTokens = 400, effort = 'low', signal } = {}) {
  const upstreamMessages = toUpstreamMessages(messages);
  const res = await fetch(`${config.deepseek.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    signal,
    body: JSON.stringify({
      model,
      messages: upstreamMessages,
      stream: false,
      temperature,
      max_tokens: maxTokens,
      reasoning_effort: EFFORTS.has(effort) ? effort : 'low',
    }),
  });
  if (!res.ok) throw await toError(res);
  const body = await res.json();
  const text = body?.choices?.[0]?.message?.content ?? '';
  return { text: typeof text === 'string' ? text : '', usage: body?.usage ?? null };
}

// ---------------------------------------------------------------------------
// 消息格式转换
// ---------------------------------------------------------------------------

/**
 * 前端多模态消息 -> OpenAI 兼容格式。
 *
 * 前端形状（逆向自打包产物）：
 *   content: string
 *   content: [{type:"image", data:{mediaType, base64}}, {type:"text", text}]
 * 上游形状：
 *   content: [{type:"image_url", image_url:{url:"data:<mediaType>;base64,<b64>"}},
 *             {type:"text", text}]
 */
export function toUpstreamMessages(messages) {
  if (!Array.isArray(messages)) {
    throw new DeepSeekError('messages 必须是数组', { status: 400 });
  }
  return messages.map((m, i) => {
    // 工具协议的两类消息必须原样透传，否则模型看不到工具结果
    if (m?.role === 'tool') {
      return { role: 'tool', tool_call_id: m.tool_call_id ?? '', content: String(m.content ?? '') };
    }
    if (m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      return { role: 'assistant', content: m.content ?? null, tool_calls: m.tool_calls };
    }
    const role = m?.role === 'assistant' ? 'assistant' : m?.role === 'system' ? 'system' : 'user';
    const content = m?.content;

    if (typeof content === 'string') {
      return { role, content };
    }
    if (!Array.isArray(content)) {
      throw new DeepSeekError(`messages[${i}].content 格式非法`, { status: 400 });
    }

    const parts = [];
    for (const part of content) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        parts.push({ type: 'text', text: part.text });
      } else if (part?.type === 'image' && part.data?.base64) {
        const mediaType = part.data.mediaType || 'image/png';
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${mediaType};base64,${part.data.base64}` },
        });
      }
      // 未知 part 静默跳过，避免整条请求因一个字段失败
    }
    if (parts.length === 0) {
      throw new DeepSeekError(`messages[${i}] 没有可用内容`, { status: 400 });
    }
    return { role, content: parts };
  });
}

// ---------------------------------------------------------------------------
// 流式对话
// ---------------------------------------------------------------------------

/** effort -> 上游 reasoning_effort，非法值退回 high */
const EFFORTS = new Set(['low', 'high', 'max']);

/**
 * 发起流式对话，把上游帧转换为前端契约事件后回调。
 *
 * @param {object} params
 * @param {string} params.model
 * @param {Array}  params.messages        前端原始 messages（未转换）
 * @param {string} [params.effort]        low | high | max
 * @param {number} [params.temperature]
 * @param {string[]} [params.systemPrompts] 追加到最前面的 system 消息
 * @param {AbortSignal} [params.signal]   客户端断开时透传，真正中止上游请求
 * @param {(event:object)=>Promise<void>|void} params.onEvent 收到 {type,...} 时回调
 * @returns {Promise<{finishReason:string|null, usage:object|null}>}
 */
export async function streamChat({
  model,
  messages,
  effort = 'high',
  temperature = 1,
  systemPrompts = [],
  tools = null,
  signal,
  onEvent,
}) {
  const upstreamMessages = toUpstreamMessages(messages);
  if (systemPrompts.length > 0) {
    upstreamMessages.unshift({ role: 'system', content: systemPrompts.join('\n\n') });
  }

  const payload = {
    model,
    messages: upstreamMessages,
    stream: true,
    // 不加这个上游不会在流里回传 usage，前端就算不出 tps
    stream_options: { include_usage: true },
    reasoning_effort: EFFORTS.has(effort) ? effort : 'high',
  };
  // temperature 仅在合法区间内透传，越界会让上游 400
  const t = Number(temperature);
  if (Number.isFinite(t) && t >= 0 && t <= 2) payload.temperature = t;
  // 插件注册的工具以 OpenAI function 形状透传；没有工具就不带这个字段
  if (Array.isArray(tools) && tools.length > 0) payload.tools = tools;

  const res = await fetch(`${config.deepseek.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) throw await toError(res);
  if (!res.body) throw new DeepSeekError('上游未返回响应体', { status: 502 });

  const parser = createSseParser();
  const decoder = new TextDecoder('utf-8');
  let finishReason = null;
  let usage = null;
  /** 模型请求调用的工具：按 index 累积增量参数，流完才是完整 JSON */
  const toolCalls = [];

  const handleData = async (data) => {
    if (data === '[DONE]') return;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return; // 半截帧或注释行，跳过
    }

    const choice = json?.choices?.[0];
    const delta = choice?.delta ?? {};

    // 思考流与正文流分开，前端分别渲染
    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
      await onEvent({ type: 'reasoning', text: delta.reasoning_content });
    }
    if (typeof delta.content === 'string' && delta.content) {
      await onEvent({ type: 'content', text: delta.content });
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const call of delta.tool_calls) {
        const idx = Number.isFinite(call.index) ? call.index : toolCalls.length;
        if (!toolCalls[idx]) toolCalls[idx] = { id: '', name: '', arguments: '' };
        if (call.id) toolCalls[idx].id = call.id;
        if (call.function?.name) toolCalls[idx].name += call.function.name;
        if (call.function?.arguments) toolCalls[idx].arguments += call.function.arguments;
      }
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;

    // usage 出现在末帧（依赖 stream_options.include_usage）
    if (json?.usage) {
      usage = json.usage;
      await onEvent({
        type: 'usage',
        output_tokens: Number(usage.completion_tokens) || 0,
        input_tokens: usage.prompt_tokens == null ? null : Number(usage.prompt_tokens),
      });
    }
  };

  for await (const chunk of res.body) {
    // 客户端已断开：停止读取，fetch 的 signal 会同时中止上游
    if (signal?.aborted) break;
    const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    for (const data of parser.push(text)) {
      await handleData(data);
    }
  }
  for (const data of parser.flush()) {
    await handleData(data);
  }

  const calls = toolCalls.filter((c) => c && c.name);
  return { finishReason, usage, toolCalls: calls };
}
