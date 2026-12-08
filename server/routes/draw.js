import { streamChat, DeepSeekError } from '../lib/deepseek.js';
import { sendError, sendJson, readJsonBody } from '../lib/http.js';
import {
  getConversation,
  saveConversation,
  isValidConversationId,
} from '../store/conversations.js';
import { drawModePrompt } from './chat.js';

/**
 * POST /api/draw/enhance
 *
 * 绘图增强：前端把画面（SVG 或 HTML）栅格化成 JPEG（白底、最长边 1280），按 DeepSeek 文档的
 * 图片输入格式（多模态 content parts -> image_url data URI）上传，让模型看图后重绘。
 *
 * 关键点：
 *  - 图片在服务端转成文档规定的 `image_url`（base64 data URI）再发上游，前端不再
 *    自己拼对话请求；
 *  - 整个请求在服务端完成，客户端中途关闭页面也会继续跑并写回会话；
 *  - 成功后把该条 assistant 消息的正文替换为增强版（保留 original_svg），
 *    重新打开页面直接看到增强后的图片。
 */

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_CHARS = 4 * 1024 * 1024;
const FALLBACK_MODEL = 'deepseek-flash';

function critiqueFor(kind) {
  const isHtml = kind === 'html';
  return [
    `这是你刚才用 ${isHtml ? 'HTML/CSS' : 'SVG'} 画的图经浏览器渲染后的真实效果（见附图）。请像修图师审片一样，逐项指出它离「真实照片」的差距。`,
    '',
    '逐项检查并给出结论：',
    '1. 光源：主光方向是否唯一且一致？高光、亮面、暗面、投影、倒影是否服从同一光源？',
    '2. 体积感：主体是否只有平色块，缺少连续的明暗过渡？渐变是否只有两三个色标？',
    '3. 材质：玻璃是否有「边缘折射暗线 + 内部透射亮区 + 竖向高光条 + 环境反射色」四者？金属/木纹/液体是否有可信的反射与透光？',
    '4. 空间：主体是否悬空、缺少接触阴影？远景是否有连续虚化与景深？',
    '5. 边缘：轮廓是否过于数学化、缺少有机波动？',
    '6. 细节：水珠、气泡、纹理、边缘高光、细微色差够不够？是否存在大面积纯色？',
    '7. 后期：是否缺少噪点、暗角、整体对比与饱和度是否真实？',
    '',
    '然后重画一版，要求：',
    isHtml
      ? '1. 只输出一个 ```html 围栏，内容是完整、自包含的 HTML 页面（内联 <style>/style 属性，固定像素尺寸、body 无 margin；无 <script>、无事件属性、无任何外链资源）；'
      : '1. 只输出一个 ```svg 围栏，内容是完整、自包含、可直接在浏览器渲染的 SVG（带 viewBox/width/height，不引用任何外部资源）；',
    '2. 保持主体、构图、视角与配色倾向不变，只针对上面发现的问题逐项修正；',
    '3. 每个渐变至少 3 个色标（主体表面 4~6 个）；玻璃/液体/金属按材质分层公式重画；',
    '4. 让主体边缘产生 1~4px 的自然起伏（用不规则曲线，不要用规整几何，也不要靠滤镜）；',
    '5. 加强接触阴影与远景虚化（feGaussianBlur 只用于局部元素），补足细节（60~180 个图形元素），暗角用 radialGradient；',
    '6. 不要靠整体加模糊、调暗或换色糊弄，必须让画面信息量真的变多；',
    '7. 性能红线：禁止 feTurbulence / feDisplacementMap / feMorphology；最多 3 个 filter；SVG ≤ 40KB、元素 ≤ 200 个；',
    '8. 围栏外不要写任何解释。',
  ].join('\n');
}

/** 从模型输出里提取增强结果（HTML 或 SVG 都接受，以实际输出为准） */
function extractImproved(text) {
  const t = String(text || '');
  const hm = /<!doctype\s+html[\s\S]*?<\/html>/i.exec(t) || /<html[\s\S]*?<\/html>/i.exec(t);
  if (hm) return { kind: 'html', source: hm[0] };
  const sm = /<svg[\s\S]*?<\/svg>/i.exec(t);
  if (sm) return { kind: 'svg', source: sm[0] };
  return null;
}

export async function handleDrawEnhance(req, res) {
  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: MAX_BODY_BYTES });
  } catch (err) {
    try {
      if (!res.writableEnded) sendError(res, err.status ?? 400, err.message);
    } catch {
      /* 请求已销毁 */
    }
    return;
  }

  const kind = body.kind === 'html' ? 'html' : 'svg';
  const source =
    typeof body.source === 'string' && body.source.trim()
      ? body.source.trim()
      : typeof body.svg === 'string'
        ? body.svg.trim()
        : '';
  const image = body.image && typeof body.image.base64 === 'string' ? body.image : null;
  if (!source) return sendError(res, 400, '缺少图源');
  if (!image) return sendError(res, 400, '缺少渲染图');
  if (image.base64.length > MAX_IMAGE_CHARS) return sendError(res, 413, '渲染图过大');

  const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : FALLBACK_MODEL;
  const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 2000) : '';
  const convId = typeof body.conversation_id === 'string' ? body.conversation_id : '';

  const messages = [
    { role: 'user', content: prompt || '按这个描述作画' },
    { role: 'assistant', content: '```' + kind + '\n' + source + '\n```' },
    {
      role: 'user',
      // 文档规定的多模态格式：text + image（服务端统一转成 image_url data URI）
      content: [
        { type: 'text', text: critiqueFor(kind) },
        {
          type: 'image',
          data: {
            mediaType: typeof image.mediaType === 'string' ? image.mediaType : 'image/jpeg',
            base64: image.base64,
          },
        },
      ],
    },
  ];

  let text = '';
  let usage = null;
  try {
    const result = await streamChat({
      model,
      messages,
      effort: 'high',
      temperature: 1,
      systemPrompts: [drawModePrompt()],
      onEvent: (event) => {
        if (event.type === 'content') text += event.text || '';
      },
    });
    usage = result.usage ?? null;
  } catch (err) {
    const message = err instanceof DeepSeekError ? err.message : (err?.message ?? String(err));
    console.error(JSON.stringify({ level: 'error', msg: 'draw.enhance.failed', model, detail: message }));
    return sendError(res, 502, '增强失败', message);
  }

  const improved = extractImproved(text);
  if (!improved) return sendError(res, 502, '模型没有返回可渲染的结果', text.slice(0, 200));

  // 写回会话：把对应 assistant 消息替换成增强版（保留原图备查）
  if (isValidConversationId(convId)) {
    try {
      const conv = await getConversation(convId);
      if (conv) {
        const msgs = Array.isArray(conv.messages) ? conv.messages : [];
        let target = null;
        const want = Number.isInteger(body.assistant_index) ? body.assistant_index : -1;
        if (want >= 0) {
          let n = 0;
          for (const m of msgs) {
            if (m && m.role === 'assistant') {
              if (n === want) { target = m; break; }
              n += 1;
            }
          }
        }
        if (!target) {
          // 兜底：只回写「本身就是绘图结果」的 assistant 消息，
          // 避免定位失败时把普通文字回答覆盖成图片。
          for (let i = msgs.length - 1; i >= 0; i -= 1) {
            const m = msgs[i];
            if (!m || m.role !== 'assistant') continue;
            if (typeof m.content === 'string' && /```(svg|html)[\s\S]*?(<\/svg>|<\/html>)/i.test(m.content)) { target = m; break; }
          }
        }
        if (target) {
          if (!target.original_svg) {
            target.original_svg = source;
            target.original_kind = kind;
          }
          target.content = '```' + improved.kind + '\n' + improved.source + '\n```';
          target.enhanced_at = Date.now();
          await saveConversation(conv);
        }
      }
    } catch (err) {
      console.error(JSON.stringify({ level: 'warn', msg: 'draw.enhance.save', detail: err?.message }));
    }
  }

  try {
    if (!res.writableEnded) {
      sendJson(res, 200, {
        kind: improved.kind,
        svg: improved.kind === 'svg' ? improved.source : undefined,
        html: improved.kind === 'html' ? improved.source : undefined,
        model,
        usage,
      });
    }
  } catch {
    /* 客户端已关闭，结果已落库 */
  }
}
