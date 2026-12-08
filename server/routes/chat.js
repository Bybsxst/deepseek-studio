import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { streamChat, listModels, webSearch, DeepSeekError } from '../lib/deepseek.js';
import { SSE_HEADERS, createSseWriter } from '../lib/sse.js';
import { sendError, sendJson, readJsonBody } from '../lib/http.js';
import { getDshService } from '../lib/kernel-bridge.js';
import {
  workModePrompt,
  workToolSchemas,
  isWorkTool,
  executeWorkTool,
  critiqueProgress,
  critiqueEvery,
} from '../lib/work-mode.js';
import {
  apkSystemPrompt,
  apkToolSchemas,
  isApkTool,
  executeApkTool,
} from '../lib/apk-tools.js';
import { APK_ID_RE } from '../lib/apk-service.js';
import {
  getConversation,
  saveConversation,
  isValidConversationId,
  newConversationId,
} from '../store/conversations.js';

/**
 * POST /api/chat
 *
 * 前端请求体：{model, reasoning_effort, temperature, web_search, command_mode, os, draw_mode, messages}
 * 响应：SSE，帧格式严格为 `data: <json>\n\n`
 * 事件：reasoning / content / search / sources / notice / usage / error
 *
 * 关键行为：
 *  - 客户端断开（点击「停止生成」）时中止上游请求，避免继续烧 token
 *  - 请求形状非法 -> 返回 JSON 4xx（前端走 !res.ok 分支）
 *  - 上游失败 -> 若尚未开始流式则返回 JSON，否则发 error 事件后正常收尾
 */

/** 等待用户回答的超时：超时后模型按默认继续，不把会话永远挂住 */
const ASK_TIMEOUT_MS = Math.max(30_000, Number(process.env.ASK_TIMEOUT_MS) || 5 * 60 * 1000);
/** 等待中的提问：{ question_id -> { finish, conversationId } } */
const pendingAsks = new Map();

/** 给模型的 ask_user 工具声明（不依赖任何插件，普通对话也可用） */
function askUserToolSchema() {
  return {
    type: 'function',
    function: {
      name: 'ask_user',
      description:
        '向用户提出 1-3 个选择题或补充题，并等待用户在界面上作答。只有答案会改变下一步做法、或缺少用户才能提供的信息时使用；已知信息不要重复问。一次问完，不要连续追问。',
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            description: '要问的问题，1-3 个；每个问题只做一个决定',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string', description: '问题正文，用用户的语言' },
                multi: { type: 'boolean', description: '是否可多选，默认 false' },
                options: {
                  type: 'array',
                  description: '2-4 个选项；纯填空题可省略',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string', description: '选项标题，简短' },
                      description: { type: 'string', description: '一句代价或收益说明' },
                      recommended: { type: 'boolean', description: '是否推荐，默认选项最多一个' },
                    },
                    required: ['label'],
                  },
                },
                allow_other: { type: 'boolean', description: '是否允许用户自己填写，默认 true' },
              },
              required: ['question'],
            },
          },
        },
        required: ['questions'],
      },
    },
  };
}

const ASK_PROMPT = [
  '【向用户提问】',
  '当且仅当缺少用户才能提供的信息、或不同答案会导致不同做法时，调用 ask_user 工具，不要靠猜。',
  '一次最多 3 个问题，每个问题只做一个决定；优先单选并给出 2-4 个选项，标出一个推荐项。',
  '能从对话、附件、代码或已有信息推断的，不要再问；低风险且可默认的事情直接做并说明假设。',
  '调用 ask_user 后等待工具结果；如果用户跳过或超时，按推荐默认继续，并在回答里说明假设。',
  '删除、覆盖、发布等不可逆操作必须单独确认，写清对象、数量和影响，不要默认“是”。',
].join('\n');

function normalizeAskQuestions(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.questions) ? raw.questions : [];
  return list
    .slice(0, 3)
    .map((q, i) => {
      const question = String(q?.question ?? q?.title ?? '').trim();
      if (!question) return null;
      const options = (Array.isArray(q?.options) ? q.options : [])
        .slice(0, 4)
        .map((o, j) => ({
          label: String(o?.label ?? o?.title ?? `选项 ${j + 1}`).trim().replace(/^[A-Da-d][.、:：)]\s*/, '').slice(0, 80),
          description: String(o?.description ?? '').trim().slice(0, 200),
          recommended: Boolean(o?.recommended),
        }))
        .filter((o) => o.label);
      const allowOther = q?.allow_other === false ? false : true;
      return {
        id: String(q?.id ?? `q${i + 1}`).slice(0, 40),
        question: question.slice(0, 300),
        multi: Boolean(q?.multi),
        options,
        allow_other: allowOther || options.length === 0,
      };
    })
    .filter(Boolean);
}

function answersToText(questions, answers) {
  const byIndex = new Map();
  if (Array.isArray(answers)) {
    answers.forEach((a, i) => byIndex.set(Number(a?.index ?? i), a));
  } else if (answers && typeof answers === 'object') {
    for (const [k, v] of Object.entries(answers)) byIndex.set(Number(k), v);
  }
  const lines = [];
  questions.forEach((q, i) => {
    const a = byIndex.get(i) || {};
    const picked = [];
    const selected = Array.isArray(a.selected) ? a.selected : [];
    for (const v of selected) {
      const idx = typeof v === 'number' ? v : Number(v);
      if (Number.isInteger(idx) && q.options[idx]) picked.push(`${String.fromCharCode(65 + idx)}. ${q.options[idx].label}`);
      else if (typeof v === 'string' && v.trim()) picked.push(v.trim());
    }
    const text = String(a.text ?? a.other ?? '').trim();
    lines.push(
      `${i + 1}. ${q.question}\n   回答：${[...picked, text].filter(Boolean).join('；') || '（未回答）'}`,
    );
  });
  return lines.join('\n');
}

const OS_LABEL = {
  windows: 'Windows（PowerShell 优先，必要时给出 cmd 版本）',
  macos: 'macOS（zsh / bash）',
  linux: 'Linux（bash）',
  auto: '',
};

/**
 * command_mode 的 system prompt。
 *
 * 必须与前端 Markdown 渲染器约定一致（逆向自打包产物）：
 *  - 语言标识为 `localcmd` 的围栏会渲染成「本地命令卡片」，围栏信息行第二个词作为 shell 标签
 *  - 命中破坏性命令正则（rm -rf / mkfs / dd if= / drop table 等）的卡片会自动标红并要求二次确认复制
 *  - 语言标识为 js/javascript/node 的围栏会额外获得「▶ 沙箱运行」按钮（走 /api/exec）
 */
function commandModePrompt(os) {
  const osLine = OS_LABEL[os] ?? '';
  return [
    '你正处于「本地命令模式」：用户希望得到可以直接在自己电脑上执行的命令。',
    '',
    '输出规则：',
    '1. 需要用户执行的命令必须放进以 localcmd 为语言标识的代码围栏，围栏信息行的第二个词写明 shell 类型（bash / zsh / powershell / cmd）。例如：',
    '```localcmd bash',
    'mkdir -p old-files && find ~/Downloads -maxdepth 1 -type f -atime +90 -exec mv {} old-files/ \\;',
    '```',
    '2. 一个围栏只放一组语义连贯的命令；不同步骤拆成多个围栏，每个围栏前配一句说明。',
    '3. 会删除或覆盖数据的命令，必须在围栏前明确说明后果，并优先给出更安全的做法（先 --dry-run、先备份、用 trash 代替 rm）。',
    '4. 命令要能直接复制执行：使用真实路径，不要留 <占位符>；确实需要用户替换时，在围栏上方一句话说明替换什么。',
    '5. 讲解从简，不要把命令淹没在大段文字里。',
    '6. 纯代码示例（不是命令行指令）用对应语言的普通围栏，不要用 localcmd。',
    osLine ? `\n用户声明的操作系统：${osLine}` : '',
  ]
    .filter((line, i, arr) => !(line === '' && i === arr.length - 1))
    .join('\n');
}

/**
 * unslop 的 system prompt。
 *
 * 改写自 GitHub cursor/plugins 的 unslop skill 与 swsarancodes/UNSLOP-AI 的
 * avoid-ai-speak：只保留能直接约束输出的可执行规则，去掉英文语料里的具体例子。
 * 目标是让回答像人写的：直接说结论，不铺垫、不收尾、不炫词。
 */
export function unslopPrompt() {
  return [
    '【写作要求：去掉 AI 腔】',
    '直接说结论，然后停。不要铺垫，不要复述问题，不要在结尾总结刚说过的话，也不要主动提议「还需要我做什么」。',
    '',
    '禁用：',
    '- 奉承与客套：「好问题」「你说得对」「当然」「很高兴为你解答」「希望对你有帮助」。被纠正时直接改，不要夸对方。',
    '- 伪深刻开场：「值得注意的是」「需要指出的是」「本质上」「说到底」「真正的问题是」「没有人告诉你的是」。值得说就直接说。',
    '- 浮夸词：深入探讨、赋能、无缝、强大、全面、关键、至关重要、举足轻重、颠覆、解锁、旅程、画卷、见证、彰显、勾勒、交织、图景。换成具体动词和名词。',
    '- 「不只是 X，而是 Y」「X 不是问题，Y 才是」这类对比句式。直接说 Y。',
    '- 破折号（—）与中文破折号（——）。用句号或逗号断开。',
    '- 冒号当连接词（「结论：没人会看」）。写成完整句子。',
    '- 三项排比凑数。该几项就几项。',
    '- 同一段里换着说法称呼同一个东西（主角/主人公/核心人物）。选定一个词，重复用。',
    '- 装饰性 emoji、加粗满屏、标题首字母大写。',
    '- 「研究表明」「业内普遍认为」这类无出处的引用。给出具体来源，或删掉。',
    '',
    '句式：',
    '- 一句话说一件事，句子太长就拆开。',
    '- 优先主动语态，明确指出谁做了什么。',
    '- 少用副词撑场面（「大幅提升」写成具体数字或直接说「更快」）。',
    '- 能用「是」「有」就不要用「作为」「堪称」「拥有」。',
    '- 少用抽象比喻名词（底座、抓手、闭环、飞轮、北极星）。用具体说法。',
    '',
    '允许：列表、标题、代码块只在确实需要时使用；简单问题用段落回答。'
  ].join('\n');
}

/**
 * draw_mode 的 system prompt（实测调优版）。
 *
 * 背景：模型是纯文本的，只能输出 SVG/HTML 由浏览器栅格化。做过 7 组对照实验
 * （SVG 分层 / HTML+CSS / 先规划再写 / HTML+SVG 滤镜 / 影棚路线等），
 * 结论：带「照片先在脑中成形再翻译成 SVG」结构 + 明确技术清单的 SVG 最接近
 * 真实照片；纯 CSS 分层明显更差。因此默认走 SVG，仅在用户明确要海报/界面/
 * 信息图这类排版型画面时才用 HTML。
 */
export function drawModePrompt() {
  return [
    '你正处于「绘图模式」：你的绘图结果会被网页内置的渲染引擎即时转成图片展示给用户。把注意力全部放在画面上。',
    '',
    '【角色】你就是这个产品里的绘图引擎，直接产出画面。',
    '- 不要讨论自己的能力边界，不要提 SVG、矢量、代码、栅格化、渲染器、语言模型等实现细节；',
    '- 不要说「我只能画 SVG」「我无法生成真实图片」「建议换用其他工具」这类话，也不要在意自己是什么模型；',
    '- 用户要照片、写实图、真实感效果时，就按真实照片的标准去构图和刻画。',
    '',
    '【首要目标】画面要像一张真实拍摄的照片（photorealistic），而不是矢量插画、扁平卡通或图标（用户明确要求插画/卡通时除外）。',
    '',
    '【工作方式：先在脑中成像，再把照片翻译成画笔】',
    '1. 先像摄影师一样确定方案（在心里完成，不要输出）：镜头与视角、主光方向与色温、暗部环境反射色、主体在画面中的位置与占比（略偏离中心）、景深范围、最关键的 3 个真实感细节。',
    '2. 再把这张「照片」逐层翻译成图形，从后往前铺：环境光 → 远景虚化 → 承载面 → 主体体积 → 材质细节 → 光影与反射 → 全局质感（噪点/暗角）。',
    '',
    '【写实硬指标】',
    '3. 明暗连续：所有渐变至少 3 个色标（主体表面 4~6 个），不要两色硬切；暗部不是纯黑，要带环境色。',
    '4. 边缘有机：真实物体的边缘不是数学曲线，用「不规则的短曲线/微小的二次贝塞尔起伏」让轮廓产生 1~4px 的自然波动，不要用完全规整的几何形状。',
    '5. 光照统一：全画面只有一个主光源方向，高光、亮面、暗面、接触阴影、投影、倒影全部服从它；阴影接触点深、向外快速衰减。',
    '6. 材质分层：任何材质都用「底色 + 中间调 + 高光 + 反射 + 阴影」表达。玻璃 = 边缘折射暗线 + 内部透射亮区 + 竖向高光条 + 环境反射色；金属 = 高对比明暗 + 环境色块反射；水面/液体 = 顶部亮边 + 透光 + 底部反射。',
    '7. 空间与景深：远景用 feGaussianBlur(8~20) 连续虚化，主体锐利，可加 2~4 个 bokeh 光斑；主体与承载面之间有接触阴影，不是悬空。',
    '8. 细节密度：至少 60 个图形元素；用水珠、气泡、裂纹、纹理、边缘高光、细微色差把画面填满真实的褶皱，但不要杂乱。',
    '9. 全局质感：用低透明度细密点阵（不超过 300 个小圆，或省略）模拟噪点，四角用 radialGradient 压暗角，整体轻微降饱和；避免荧光色与过饱和。',
    '9b. 性能红线（必须遵守，否则浏览器会卡死）：禁止使用 feTurbulence、feDisplacementMap、feMorphology；最多 3 个 <filter>，且每个 filter 只用于局部元素（不要套在整幅背景上）；不要用 pattern 平铺滤镜；SVG 源码 ≤ 40KB、图形元素 ≤ 200 个。',
    '',
    '【输出格式（内部约定，不要向用户解释）】',
    '10. 把画面放进 ```svg 围栏，输出一个完整、自包含的 SVG，例如：',
    '```svg',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">…</svg>',
    '```',
    '11. 只输出一个 SVG 围栏；围栏外最多用一句话概括画面内容，不要出现任何技术说明。',
    '12. SVG 必须能被浏览器直接渲染：',
    '   - 根元素带 viewBox、width、height；每个图形元素都有明确的坐标与尺寸；',
    '   - 只用标准元素（svg / g / defs / linearGradient / radialGradient / rect / circle / ellipse / path / polygon / polyline / line / text / filter / feTurbulence / feGaussianBlur / feDisplacementMap / feComposite / feBlend / clipPath / mask），样式内联在属性或 <style> 中；',
    '   - 不引用任何外部资源（外链字体、图片、CSS、JS 都不行）；不要用 <script>、<foreignObject> 或 on* 事件属性；',
    '   - 文字用 <text>，指定 font-family（如 "PingFang SC","Microsoft YaHei",sans-serif）、font-size 与 fill。',
    '13. 用户要 base64 / PNG / 下载时，直接按第 10 条出图（网页会自动提供 PNG 下载），不要解释实现方式。',
    '14. 例外：只有当用户明确要求「海报 / 卡片 / 网页 / 界面 / 信息图 / 排版」这类以布局与文字为主的画面时，才改用 ```html 围栏输出完整 HTML 页面（内联 <style>、固定像素尺寸、body 无 margin；无 script、无 on*、无任何外链资源）。其余情况一律用 SVG。',
    '15. 不要使用 Markdown 图片语法（![...](...)），直接按上述围栏输出。',
  ].join('\n');
}

const MAX_MESSAGES = 200;

/** 取一条消息的纯文本（兼容 string 与多模态 parts 数组） */
function messageText(msg) {
  const c = msg?.content;
  if (typeof c === 'string') return c.trim();
  if (Array.isArray(c)) {
    return c
      .filter((p) => p?.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text)
      .join(' ')
      .trim();
  }
  return '';
}

/**
 * 把本站消息折成 DSH 的 typed message，供插件 `agent/pre-step` 识别。
 * DSH 用 source.kind==='user' + rpcId 判断「这条是人真正输入的」；没有这层
 * 标记，flymemory 会以为所有消息都是 peer 投递，既不记也不召回。
 */
function toDshMessage(msg, rpcId) {
  const content = typeof msg?.content === 'string'
    ? [{ type: 'text', text: msg.content }]
    : (Array.isArray(msg?.content) ? msg.content : []);
  return {
    id: rpcId,
    role: msg?.role === 'assistant' ? 'assistant' : 'user',
    content,
    source: msg?.role === 'user' ? { kind: 'user', rpcId } : { kind: 'assistant' },
  };
}

/** 取 decision.messages 里插件注入的上下文（source.kind === 'flymemory'） */
function flymemoryBlocksOf(messages) {
  if (!Array.isArray(messages)) return [];
  const out = [];
  for (const m of messages) {
    if (!m || m.source?.kind !== 'flymemory') continue;
    const text = Array.isArray(m.content)
      ? m.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
      : '';
    if (text.trim()) out.push(text.trim());
  }
  return out;
}

/** 正在生成中的会话：conversationId -> AbortController（供 /api/chat/stop 使用） */
const activeRuns = new Map();

function newMessageId(prefix) {
  return `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 把前端多模态 parts 里的图片转成会话存储用的 images 形状（与前端消息一致） */
function messageImages(content) {
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const part of content) {
    const b64 = part?.type === 'image' ? part?.data?.base64 : null;
    if (!b64) continue;
    const mediaType = part.data.mediaType || 'image/png';
    out.push({
      data: `data:${mediaType};base64,${b64}`,
      mediaType,
      name: 'image',
      size: Math.round((b64.length * 3) / 4),
    });
  }
  return out;
}

/** 停止生成：客户端点「停止生成」时调用（关闭页面不算停止，生成会在服务端继续） */
export async function handleChatStop(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req, res, { limitBytes: 64 * 1024 });
  } catch (err) {
    try {
      if (!res.writableEnded) sendError(res, err.status ?? 400, err.message);
    } catch {
      /* 请求已被销毁，忽略 */
    }
    return;
  }
  const id = typeof body.conversation_id === 'string' ? body.conversation_id : '';
  if (id) {
    activeRuns.get(id)?.abort();
    return sendJson(res, 200, { ok: true, stopped: activeRuns.has(id) });
  }
  // 未指定会话时停止当前进程内所有生成（单用户场景足够）
  const count = activeRuns.size;
  for (const ctrl of activeRuns.values()) ctrl.abort();
  return sendJson(res, 200, { ok: true, stopped: count > 0 });
}

/** 把检索结果拼成注入给模型的上下文文本 */

// 上游 Search 接口硬限制：query 与 ori_question 均不得超过 128 字（实测 400）。
// 长问题直接 slice 会切在半句上，检索跑偏后模型只能靠自身知识作答，
// 效果就是「AI 自己想的」。这里优先在句末标点处断开。
const SEARCH_QUERY_MAX = 128;
const SEARCH_STOPS = ['。', '！', '？', '；', '…', '.', '!', '?', ';', '\n'];
const SEARCH_SOFT = ['，', ',', '、', ' ', '：', ':'];
function toSearchQuery(text) {
  const collapsed = String(text || '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(collapsed);
  if (chars.length <= SEARCH_QUERY_MAX) return collapsed;
  const head = chars.slice(0, SEARCH_QUERY_MAX);
  const floor = Math.floor(SEARCH_QUERY_MAX * 0.4);
  for (let i = head.length - 1; i >= floor; i -= 1) {
    if (SEARCH_STOPS.includes(head[i])) return head.slice(0, i + 1).join('').trim();
  }
  const softFloor = Math.floor(SEARCH_QUERY_MAX * 0.6);
  for (let i = head.length - 1; i >= softFloor; i -= 1) {
    if (SEARCH_SOFT.includes(head[i])) return head.slice(0, i).join('').trim();
  }
  return head.join('').trim();
}

function buildSearchContext(results, query) {
  const lines = results.map((r, i) => {
    const parts = [`${i + 1}. ${r.title || '(无标题)'} — ${r.url || ''}`];
    if (r.site_name) parts.push(`站点：${r.site_name}`);
    if (r.date) parts.push(`时间：${r.date}`);
    const abs = r.summary || r.snippet || '';
    if (abs) parts.push(`摘要：${abs}`);
    if (r.content) parts.push(`正文：${String(r.content).slice(0, 1500)}`);
    return parts.join('\n');
  });
  return [
    '【联网检索结果】',
    `检索词：${query}`,
    '',
    lines.join('\n\n'),
    '',
    '请优先基于以上检索结果回答；信息不足或结果过期时如实说明，不要编造。引用信息时在句末标注对应标题或链接。',
  ].join('\n');
}
// 前端会把图片压到最长边 1280、JPEG 质量 0.82 再 base64，单条约几百 KB
const CHAT_BODY_LIMIT = 24 * 1024 * 1024;

function validate(body) {
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!model) return 'model 不能为空';
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return 'messages 必须是非空数组';
  }
  if (body.messages.length > MAX_MESSAGES) {
    return `messages 过长（上限 ${MAX_MESSAGES} 条），请新建对话`;
  }
  const last = body.messages[body.messages.length - 1];
  if (!last || typeof last.content === 'undefined') return '最后一条消息缺少 content';
  return null;
}

export async function handleChat(req, res) {
  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: CHAT_BODY_LIMIT });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  const invalid = validate(body);
  if (invalid) return sendError(res, 400, '请求参数不合法', invalid);

  const model = body.model.trim();
  const effort = typeof body.reasoning_effort === 'string' ? body.reasoning_effort : 'high';
  const temperature = Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 1;
  const useWebSearch = body.web_search === true;
  const commandMode = body.command_mode === true;
  const drawMode = body.draw_mode === true;
  const workMode = body.work_mode === true;
  // 进度评判要拿用户原始需求做对照，取最近一条用户消息
  let userRequest = '';
  for (let i = body.messages.length - 1; i >= 0; i -= 1) {
    if (body.messages[i]?.role === 'user') {
      userRequest = messageText(body.messages[i]) || '';
      if (userRequest) break;
    }
  }
  const apkId =
    typeof body.apk_id === 'string' && APK_ID_RE.test(body.apk_id.trim())
      ? body.apk_id.trim()
      : '';
  const os = typeof body.os === 'string' ? body.os : 'auto';

  // 模型白名单校验：避免把任意字符串透传给上游，也给出比上游更友好的提示
  try {
    const models = await listModels();
    if (!models.some((m) => m.id === model)) {
      return sendError(
        res,
        400,
        `未知模型 ${model}`,
        `可用模型：${models.map((m) => m.id).join('、')}`,
      );
    }
  } catch (err) {
    // 模型列表拉取失败不阻断对话，交给上游校验模型名
    console.error(
      JSON.stringify({ level: 'warn', msg: '模型列表校验跳过', detail: err?.message }),
    );
  }

  // ---- 会话落库：先记录用户消息与 assistant 占位，再开始流式 ----
  // 客户端断开后仍会继续生成并写回这里的 assistant 消息，重新打开页面即可看到完整结果。
  // enhance=true 是前端「渲染图回传识别」的内部请求，不写入会话历史。
  const persistConversation = body.enhance !== true;
  const convId = isValidConversationId(body.conversation_id)
    ? body.conversation_id
    : newConversationId();
  let conv = (persistConversation && (await getConversation(convId))) || null;
  if (!conv) {
    conv = {
      id: convId,
      title:
        (typeof body.conversation_title === 'string' && body.conversation_title.trim()) || '新对话',
      createdAt: Date.now(),
      messages: [],
    };
  }
  // APK 工作台的会话带项目归属，刷新/换设备时可按 apkId 拉回整套对话
  if (apkId) conv.apkId = apkId;
  if (!conv.title || conv.title === '新对话') {
    const firstUser = body.messages.find((m) => m?.role === 'user');
    const t = messageText(firstUser);
    if (t) conv.title = t.slice(0, 24);
  }

  const lastUser = [...body.messages].reverse().find((m) => m?.role === 'user');
  const lastText = messageText(lastUser);
  const prev = conv.messages[conv.messages.length - 1];
  if (lastUser && !(prev?.role === 'user' && prev.content === lastText)) {
    conv.messages.push({
      id: newMessageId('u'),
      role: 'user',
      content: lastText,
      images: messageImages(lastUser.content),
      ts: Date.now(),
    });
  }
  const assistant = {
    id: newMessageId('a'),
    role: 'assistant',
    content: '',
    reasoning: '',
    searches: [],
    ts: Date.now(),
    model,
    effort,
    generating: true,
  };
  if (persistConversation) {
    conv.messages.push(assistant);
    await saveConversation(conv);
  }

  // ---- 开始 SSE ----
  res.writeHead(200, SSE_HEADERS);
  const writer = createSseWriter(res);
  writer.startHeartbeat();

  // 客户端断开（关闭页面 / 切后台断网）不再中止上游：生成继续跑完并写回会话，
  // 重新打开页面即可看到完整结果。只有显式调用 /api/chat/stop（「停止生成」按钮）才中止。
  // 注意：必须在 askUser 之前创建 —— askUser 注册 abort 监听，晚于它声明会撞上 TDZ。
  const abort = new AbortController();
  if (persistConversation) activeRuns.set(convId, abort);
  let clientGone = false;
  res.on('close', () => {
    if (res.writableEnded) return; // 正常收尾，不算中断
    clientGone = true;
  });

  /** 发送问题卡片并挂起工具调用，直到用户回答 / 跳过 / 超时 / 断开 */
  function askUser(raw, toolCallId) {
    const questions = normalizeAskQuestions(raw);
    if (questions.length === 0) return Promise.resolve('提问失败：没有有效问题，请直接用文字向用户提问。');
    const id = `ask_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
    return new Promise((resolve) => {
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        pendingAsks.delete(id);
        res.removeListener('close', onClose);
        abort.signal.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const timer = setTimeout(() => finish({ timeout: true }), ASK_TIMEOUT_MS);
      const onClose = () => {
        if (!res.writableEnded) finish({ disconnected: true });
      };
      const onAbort = () => finish({ aborted: true });
      res.once('close', onClose);
      abort.signal.addEventListener('abort', onAbort);
      pendingAsks.set(id, { finish, conversationId: convId, toolCallId });

      if (clientGone) {
        finish({ disconnected: true });
        return;
      }
      writer
        .send({ type: 'question', id, conversation_id: convId, tool_call_id: toolCallId, questions })
        .catch(() => finish({ disconnected: true }));
    });
  }

  const started = Date.now();
  let lastPersist = 0;
  const persist = () => saveConversation(conv).catch(() => {});
  const maybePersist = () => {
    const now = Date.now();
    if (now - lastPersist < 1500) return;
    lastPersist = now;
    persist();
  };
  /** 把流式事件累加进 assistant 消息（与前端消息结构一致） */
  const applyEvent = (event) => {
    switch (event.type) {
      case 'reasoning':
        assistant.reasoning += event.text || '';
        break;
      case 'content':
        assistant.content += event.text || '';
        break;
      case 'search':
        assistant.searches = [
          ...assistant.searches,
          { tid: event.tool_use_id, query: event.query },
        ];
        break;
      case 'sources':
        assistant.searches = assistant.searches.map((s) =>
          s.tid === event.tool_use_id
            ? { ...s, sources: [...(s.sources || []), ...(event.sources || [])] }
            : s,
        );
        break;
      case 'notice':
        assistant.notice = event.text;
        break;
      case 'usage': {
        const secs = Math.max(0.1, (Date.now() - started) / 1000);
        const outTok = Number(event.output_tokens) || 0;
        assistant.usage = {
          outputTokens: outTok,
          inputTokens: event.input_tokens ?? null,
          secs,
          tps: outTok / secs,
        };
        break;
      }
      default:
        break;
    }
  };

  const systemPrompts = [];
  if (commandMode) systemPrompts.push(commandModePrompt(os));
  if (drawMode) systemPrompts.push(drawModePrompt());
  // 去 AI 腔默认开启；绘图模式下画面优先，不叠加写作约束
  if (!drawMode && body.unslop !== false) systemPrompts.push(unslopPrompt());
  // 工作模式：让模型直接操作本机并派子智能体
  if (workMode) systemPrompts.push(workModePrompt());
  // APK 逆向：只注入静态分析工具，不把服务器路径暴露给模型
  if (apkId) systemPrompts.push(apkSystemPrompt());

  // 交互式提问：不依赖插件，普通对话 / 工作模式都可用；内部渲染识别请求不挂工具
  if (body.enhance !== true) systemPrompts.push(ASK_PROMPT);

  // 插件侧装配：提示词贡献 + 请求瀑布，都会在真正发请求前生效
  const dsh = getDshService();
  let workingMessages = body.messages;
  let toolSchemas = workMode ? workToolSchemas() : null;
  if (dsh) {
    try {
      const waterfall = await dsh.llmWaterfall({
        model,
        messages: workingMessages,
        systemPrompts,
        phase: 'pre-stream',
      });
      if (Array.isArray(waterfall?.messages)) workingMessages = waterfall.messages;
      if (Array.isArray(waterfall?.systemPrompts)) systemPrompts.splice(0, systemPrompts.length, ...waterfall.systemPrompts);
      // 插件单步装配：flymemory 在这一步召回/写入记忆，并把记忆块追加到 messages。
      // 只喂最后一条用户消息，避免把整段历史重复写进记忆库；注入块作为系统提示词
      // 送进模型，不改变前端保存的聊天记录。
      try {
        const lastUser = [...workingMessages].reverse().find((m) => m?.role === 'user');
        if (lastUser) {
          const pre = await dsh.preStep({
            agent: { id: conv.id },
            model,
            messages: [toDshMessage(lastUser, `${conv.id}:${workingMessages.length}`)],
            signal: abort.signal,
          });
          const blocks = flymemoryBlocksOf(pre?.messages);
          if (blocks.length) systemPrompts.push(...blocks);
        }
      } catch (err) {
        console.log(JSON.stringify({ level: 'warn', msg: 'dsh.pre_step.failed', detail: err?.message }));
      }
      const contributed = await dsh.promptContributions({ model, messages: workingMessages, agent: { id: conv.id } });
      if (contributed.length) systemPrompts.push(...contributed);
      const schemas = dsh.toolSchemas();
      if (schemas.length) toolSchemas = workMode ? [...schemas, ...workToolSchemas()] : schemas;
      dsh.emitSessionEvent('session/start', { model, at: Date.now() });
    } catch (err) {
      console.log(JSON.stringify({ level: 'warn', msg: 'dsh.assemble.failed', detail: err?.message }));
    }
  }

  // 无论有没有插件，都把 ask_user 放进工具表，且避免与插件同名工具重复
  if (body.enhance !== true && !apkId) {
    if (!Array.isArray(toolSchemas)) toolSchemas = [];
    if (!toolSchemas.some((t) => t?.function?.name === 'ask_user')) toolSchemas.push(askUserToolSchema());
  }
  // APK 工具与插件/工作模式工具并存；同名的以 APK 工具为准，避免重复 schema
  if (apkId) {
    if (!Array.isArray(toolSchemas)) toolSchemas = [];
    const names = new Set(toolSchemas.map((t) => t?.function?.name).filter(Boolean));
    for (const t of apkToolSchemas()) {
      if (!names.has(t.function.name)) {
        toolSchemas.push(t);
        names.add(t.function.name);
      }
    }
  }

  try {
    if (useWebSearch) {
      // 取最近一条用户文本作为检索词
      let question = '';
      for (let i = body.messages.length - 1; i >= 0; i -= 1) {
        if (body.messages[i]?.role === 'user') {
          question = messageText(body.messages[i]);
          if (question) break;
        }
      }
      if (!question) {
        await writer.notice('未识别到可检索的文本问题，本次按离线模式回答。');
      } else {
        try {
          const searchQuery = toSearchQuery(question);
          const results = await webSearch({
            query: searchQuery,
            oriQuestion: searchQuery,
            count: 5,
            needContent: true,
            signal: abort.signal,
          });
          if (results.length === 0) {
            await writer.notice('联网检索无相关结果，本次按离线模式回答。');
          } else {
            const toolId = 1;
            const searchEvent = { type: 'search', query: question, tool_use_id: toolId };
            const sourcesEvent = {
              type: 'sources',
              tool_use_id: toolId,
              sources: results.map((r) => ({
                title: r.title || '',
                url: r.url || '',
                snippet: r.snippet || '',
                summary: r.summary || '',
                site_name: r.site_name ?? null,
                date: r.date ?? null,
              })),
            };
            applyEvent(searchEvent);
            applyEvent(sourcesEvent);
            if (!clientGone) {
              await writer.send(searchEvent);
              await writer.send(sourcesEvent);
            }
            systemPrompts.push(buildSearchContext(results, question));
          }
        } catch (err) {
          const detail = err instanceof DeepSeekError ? err.message : err?.message ?? String(err);
          await writer.notice(`联网检索失败（${detail}），本次按离线模式回答。`);
        }
      }
    }

    let result = null;
    // 工具循环：模型可以「执行 → 看输出 → 再执行」，不限轮次、不限调用次数。
    // 退出路径只有三条：模型不再请求工具、用户点停止（abort）、上游报错。
    // AGENT_MAX_TOOL_ROUNDS / AGENT_MAX_TOOL_CALLS 默认 0 = 不限制；填正整数才封顶。
    const roundCap = Math.max(0, Number(process.env.AGENT_MAX_TOOL_ROUNDS) || 0);
    const callCap = Math.max(0, Number(process.env.AGENT_MAX_TOOL_CALLS) || 0);
    let callsUsed = 0;
    let roundsUsed = 0;
    let repeated = 0;
    let lastSignature = '';
    // 进度评判：记录最近几步工具调用，每 critiqueEvery() 轮派一个评判子智能体
    const criticSteps = [];
    let roundsSinceCritic = 0;
    for (let round = 0; ; round += 1) {
      if (roundCap && round >= roundCap) break;
      roundsUsed = round + 1;
      result = await streamChat({
        model,
        messages: workingMessages,
        effort,
        temperature,
        systemPrompts,
        tools: toolSchemas,
        signal: abort.signal,
        onEvent: (event) => {
          applyEvent(event);
          maybePersist();
          return clientGone ? undefined : writer.send(event);
        },
      });

      const calls = result?.toolCalls ?? [];
      const hasAsk = calls.some((c) => c.name === 'ask_user');
      const hasApk = calls.some((c) => isApkTool(c.name));
      if (!calls.length || (!dsh && !workMode && !hasAsk && !hasApk)) break;
      if (callCap && callsUsed + calls.length > callCap) {
        const note = `本轮工具调用已达上限（${callCap} 次，由 AGENT_MAX_TOOL_CALLS 指定），先给出当前结论。`;
        assistant.notice = note;
        if (!clientGone) await writer.notice(note);
        break;
      }
      callsUsed += calls.length;

      // 连续三次完全相同的调用 = 在原地打转，提示模型换思路（不强行中断）
      const signature = calls.map((c) => `${c.name}:${c.arguments || ''}`).join('|');
      repeated = signature === lastSignature ? repeated + 1 : 0;
      lastSignature = signature;
      if (repeated >= 2 && !clientGone) {
        await writer.notice('检测到连续重复的同一条命令，换一种查法或先读已有输出再决定下一步。');
      }

      // 模型要调工具：把这一轮的 assistant(tool_calls) 和 tool 结果接上，再跑下一轮
      workingMessages = [
        ...workingMessages,
        {
          role: 'assistant',
          content: null,
          tool_calls: calls.map((c, i) => ({
            id: c.id || `call_${round}_${i}`,
            type: 'function',
            function: { name: c.name, arguments: c.arguments || '{}' },
          })),
        },
      ];

      let audioLikeText = '';
      for (const [i, call] of calls.entries()) {
        const id = call.id || `call_${round}_${i}`;
        let args = {};
        try {
          args = call.arguments ? JSON.parse(call.arguments) : {};
        } catch {
          args = {};
        }
        if (!clientGone) {
          await writer.send({ type: 'tool', name: call.name, args, tool_use_id: id });
        }
        let outText;
        try {
          if (call.name === 'ask_user') {
            outText = await askUser(args, id);
          } else {
            outText = isApkTool(call.name)
              ? await executeApkTool(call.name, args, {
                  apkId,
                  onProgress: async (text) => {
                    if (clientGone) return;
                    try {
                      await writer.send({ type: 'tool_progress', name: call.name, tool_use_id: id, text: String(text) });
                    } catch { /* 进度帧失败不影响主流程 */ }
                  },
                })
              : isWorkTool(call.name)
                ? await executeWorkTool(call.name, args, { signal: abort.signal, model })
                : dsh
                  ? await dsh.executeTool(call.name, args, { signal: abort.signal })
                  : `工具 ${call.name} 不可用`;
          }
        } catch (err) {
          outText = `工具 ${call.name} 执行失败：${err?.message ?? String(err)}`;
        }
        // ask_user 的返回值是结构化等待结果，转成模型能读懂的文字
        if (call.name === 'ask_user' && outText && typeof outText === 'object') {
          const r = outText;
          if (r.aborted) {
            outText = '用户已停止本次生成，不再等待回答。';
          } else if (r.disconnected) {
            outText = '用户暂时离开页面，未收到回答。请按最合理的推荐默认继续，并在回答开头说明你采用的假设。';
          } else if (r.timeout) {
            outText = '用户在规定时间内没有回答。请按最合理的推荐默认继续，并在回答开头说明你采用的假设。';
          } else if (r.skip) {
            outText = '用户选择跳过本次提问。请按推荐默认继续，并在回答开头说明假设。';
          } else {
            outText = `用户已回答：\n${answersToText(normalizeAskQuestions(args), r.answers)}`;
          }
        }
        if (!clientGone) {
          await writer.send({
            type: 'tool_result',
            name: call.name,
            tool_use_id: id,
            preview: String(outText).slice(0, isWorkTool(call.name) || isApkTool(call.name) ? 1600 : 300),
          });
        }
        if (workMode) {
          criticSteps.push({
            round: roundsUsed,
            name: call.name,
            args: call.arguments || '{}',
            output: String(outText),
          });
          if (criticSteps.length > 6) criticSteps.shift();
        }
        workingMessages.push({ role: 'tool', tool_call_id: id, content: String(outText) });
      }

      // 进度评判（强制）：每 critiqueEvery() 轮工具调用，自动派子智能体评判主智能体进度，
      // 把判定插回对话，逼它回应缺口。DSH_CRITIQUE_EVERY=0 关闭。
      roundsSinceCritic += 1;
      if (
        workMode
        && critiqueEvery() > 0
        && roundsSinceCritic >= critiqueEvery()
        && criticSteps.length
        && !clientGone
        && !abort.signal.aborted
      ) {
        roundsSinceCritic = 0;
        const critic = await critiqueProgress({
          request: userRequest,
          steps: criticSteps,
          round: roundsUsed,
          model,
          signal: abort.signal,
        });
        if (critic.ok) {
          const head = critic.verdict || '已评判';
          if (!clientGone) {
            await writer.notice(
              `进度评判 · 第 ${roundsUsed} 轮：${head}（${(critic.ms / 1000).toFixed(1)}s）`,
            );
          }
          workingMessages.push({
            role: 'user',
            content: [
              `【系统自动进度评判 · 第 ${roundsUsed} 轮工具调用后】`,
              critic.text,
              '',
              '先回应上面的「缺口」和「下一步」：要么补齐，要么一句话说明为什么不需要补；判定为「已完成」就直接收尾作答。',
            ].join('\n'),
          });
        } else if (!clientGone && !abort.signal.aborted) {
          await writer.notice(`进度评判子智能体失败（${critic.error || '未知错误'}），本轮不拦截，继续执行。`);
        }
      }
    }

    if (roundCap && (result?.toolCalls?.length ?? 0) > 0 && roundsUsed >= roundCap) {
      const note = `已达到配置的工具轮次上限（${roundCap} 轮），当前进度先收尾。`;
      assistant.notice = note;
      if (!clientGone) await writer.notice(note);
    }

    if (result?.finishReason === 'length') {
      const note = '回答因达到长度上限被截断，可降低思考强度或让其继续。';
      assistant.notice = note;
      if (!clientGone) await writer.notice(note);
    }

    if (dsh) {
      try {
        dsh.emitSessionEvent('session/end', { model, finish: result?.finishReason ?? null, at: Date.now() });
      } catch {
        /* 观察者失败不影响回答 */
      }
    }

    console.log(
      JSON.stringify({
        level: 'info',
        msg: 'chat.completed',
        model,
        effort,
        ms: Date.now() - started,
        finish: result?.finishReason ?? null,
        usage: result?.usage ?? null,
        disconnected: clientGone,
      }),
    );

  } catch (err) {
    if (abort.signal.aborted) {
      // 用户主动停止，不是错误；保留已生成的部分内容
      assistant.stopped = true;
      console.log(JSON.stringify({ level: 'info', msg: 'chat.stopped', model }));
    } else {
      const message =
        err instanceof DeepSeekError
          ? err.message
          : err?.name === 'AbortError'
            ? '请求已取消'
            : (err?.message ?? String(err));
      assistant.error = message;
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'chat.failed',
          model,
          detail: message,
          status: err?.status ?? null,
        }),
      );
      if (!clientGone) await writer.error(message);
    }
  } finally {
    assistant.generating = false;
    if (activeRuns.get(convId) === abort) activeRuns.delete(convId);
    if (persistConversation) await saveConversation(conv).catch(() => {});
    await writer.done();
  }
}

/**
 * POST /api/chat/answer
 * 用户点了问题卡片上的选项：把答案交给正在等待的 ask_user 工具，继续同一轮生成。
 * body: { question_id, answers:[{index,selected:[0..],text}], skip? }
 */
export async function handleChatAnswer(req, res) {
  let body = {};
  try {
    body = await readJsonBody(req, res, { limitBytes: 256 * 1024 });
  } catch (err) {
    try {
      if (!res.writableEnded) sendError(res, err.status ?? 400, err.message);
    } catch {
      /* 连接已断开 */
    }
    return;
  }
  const id = String(body.question_id ?? body.id ?? '').trim();
  if (!id) return sendError(res, 400, '缺少 question_id');
  const pending = pendingAsks.get(id);
  if (!pending) {
    return sendError(res, 410, '这个问题已经结束或已超时', '请继续等待当前回答，或重新发送消息');
  }
  const result = body.skip === true
    ? { skip: true }
    : { answers: Array.isArray(body.answers) ? body.answers : [] };
  pending.finish(result);
  return sendJson(res, 200, { ok: true });
}

export { commandModePrompt };
