/**
 * 工作模式：让模型直接操作承载本站的服务器，并能派出子智能体。
 *
 * 只在请求体 work_mode=true 时启用；默认关闭。
 * 两条工具：
 *   server_exec  在服务器上执行 bash 命令，返回退出码与合并输出（有超时与输出上限）
 *   spawn_agent  派一个子智能体独立完成任务，返回它的结论（默认不能执行命令）
 *
 * 所有执行记录追加到 data/work-audit.jsonl，便于事后核对。
 */
import { execFile } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

import { config } from '../config.js';
import { streamChat } from './deepseek.js';

const APP_DIR = '/opt/deepseek-studio';
const DEFAULT_TIMEOUT = 30_000;
const MAX_TIMEOUT = 120_000;
const MAX_OUTPUT = 14_000;
const AGENT_TIMEOUT = Number(process.env.DSH_AGENT_TIMEOUT_MS) > 0
  ? Math.min(600_000, Math.max(10_000, Number(process.env.DSH_AGENT_TIMEOUT_MS)))
  : 180_000;
const BATCH_AGENT_TIMEOUT = Math.max(AGENT_TIMEOUT, 300_000);
const MAX_AGENTS = 999;

// 进度评判：主智能体每跑 N 轮工具调用，路由层自动派一个子智能体评判它的进度。
// DSH_CRITIQUE_EVERY=0 关闭；DSH_CRITIQUE_TIMEOUT_MS 控制评判子智能体的超时。
const CRITIQUE_EVERY = (() => {
  const raw = Number(process.env.DSH_CRITIQUE_EVERY);
  if (!Number.isFinite(raw)) return 3;
  return Math.min(20, Math.max(0, Math.floor(raw)));
})();
const CRITIQUE_TIMEOUT = (() => {
  const raw = Number(process.env.DSH_CRITIQUE_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 90_000;
  return Math.min(180_000, Math.max(10_000, Math.floor(raw)));
})();
const CRITIQUE_MAX_STEPS = 6;

// 真正同时跑的子智能体数量；超过上限的排队，而不是直接拒绝
let activeAgents = 0;
const slotWaiters = [];

function acquireSlot() {
  if (activeAgents < MAX_AGENTS) {
    activeAgents += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => slotWaiters.push(resolve));
}

function releaseSlot() {
  activeAgents = Math.max(0, activeAgents - 1);
  const next = slotWaiters.shift();
  if (next) {
    activeAgents += 1;
    next();
  }
}

/** 不可逆、会把服务器弄没的命令，直接拒绝，不交给 bash */
const DANGEROUS = [
  { re: /(^|[;&|\n])\s*rm\s+(-[^\s]+\s+)*\/(\s|$)/, why: '删除根目录' },
  { re: /--no-preserve-root/, why: '删除根目录' },
  { re: /\bmkfs(\.[a-z0-9]+)?\b/, why: '格式化文件系统' },
  { re: /\bdd\b[^\n]*\bof=\/dev\/(sd|nvme|hd|vd|mmcblk)/, why: '写入块设备' },
  { re: /(^|[;&|\n])\s*(?:(?:sudo\s+)(?:-[A-Za-z]+\s+)*|systemctl\s+)*(shutdown|reboot|poweroff|halt)(?![\w-])/, why: '关机或重启整机' },
  { re: /(^|[;&|\n])\s*(?:sudo\s+)?(init|telinit)\s+[06](?![\w-])/, why: '关机或重启整机' },
  { re: /:\s*\(\s*\)\s*\{[^}]*\}\s*;\s*:/, why: 'fork 炸弹' },
];

function execSchema() {
  return {
    type: 'function',
    function: {
      name: 'server_exec',
      description:
        '在运行本网站的 Linux 服务器（Debian 12）上执行一条 bash 命令，返回退出码与 stdout/stderr。'
        + '默认工作目录 /opt/deepseek-studio，默认超时 30 秒，输出会截断到约 14000 字符。'
        + '适合查看文件、查日志、查看服务状态、运行脚本、改配置。命令必须非交互。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的 bash 命令，支持管道与重定向' },
          timeout_ms: { type: 'integer', minimum: 1000, maximum: MAX_TIMEOUT, description: '超时毫秒，默认 30000' },
          cwd: { type: 'string', description: '工作目录，默认 /opt/deepseek-studio' },
        },
        required: ['command'],
      },
    },
  };
}

function agentSchema() {
  return {
    type: 'function',
    function: {
      name: 'spawn_agent',
      description:
        '派出一个子智能体独立完成一项任务，返回它的结论。'
        + '适合互不依赖的调研、代码阅读、日志排查。子智能体看不到当前对话，task 要写完整。'
        + '默认不允许它执行命令；需要它核实服务器现状时传 allow_commands=true。',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: '交给子智能体的完整任务描述' },
          role: { type: 'string', description: '子智能体角色，例如「代码审阅者」「日志排查员」，默认通用助手' },
          allow_commands: { type: 'boolean', description: '是否允许子智能体执行服务器命令，默认 false' },
          model: { type: 'string', description: '可选模型 id，默认与当前对话一致' },
        },
        required: ['task'],
      },
    },
  };
}

function agentBatchSchema() {
  return {
    type: 'function',
    function: {
      name: 'spawn_agents',
      description:
        '一次派出多个子智能体并行执行（上限 999 个），全部跑完后按编号汇总各自结论。'
        + '适合大规模并行调研、批量排查、按清单逐项核实。'
        + '子智能体互相看不到，tasks 里每一项都要是完整、可独立执行的任务描述。',
      parameters: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            maxItems: 999,
            description: '任务列表，每项一个完整任务描述，最多 999 项；每项不超过 4000 字',
            items: { type: 'string' },
          },
          role: { type: 'string', description: '统一角色，例如「日志排查员」「代码审阅者」，默认通用助手' },
          allow_commands: { type: 'boolean', description: '是否允许子智能体执行服务器命令，默认 false' },
          model: { type: 'string', description: '可选模型 id，默认与当前对话一致' },
          concurrency: {
            type: 'integer',
            minimum: 1,
            maximum: 999,
            description: '同时跑多少个，默认用满上限（999）；受全局并发上限约束',
          },
        },
        required: ['tasks'],
      },
    },
  };
}

export function workToolNames() {
  return ['server_exec', 'spawn_agent', 'spawn_agents'];
}

export function isWorkTool(name) {
  return name === 'server_exec' || name === 'spawn_agent' || name === 'spawn_agents';
}

export function workToolSchemas() {
  return [execSchema(), agentSchema(), agentBatchSchema()];
}

export function workModePrompt() {
  return [
    '【工作模式】你可以直接操作承载本站的这台 Linux 服务器（Debian 12），并用 spawn_agent 派子智能体。',
    '',
    '环境事实：',
    '- 应用目录 /opt/deepseek-studio；服务名 deepseek-studio（systemd）；日志 /var/log/deepseek-studio.log。',
    '- 前端静态文件在 /opt/deepseek-studio/public，改静态文件不需要重启；改 server/ 下的代码需要重启服务。',
    '- 备份目录 /opt/backup。',
    '',
    '执行规则：',
    '- 先观察再动手：pwd、ls、systemctl status、tail 日志，确认现状后再改。',
    '- 可以连续多轮执行：跑一条命令 → 读输出 → 根据结果决定下一条，直到查清或改好，不要只跑一次就下结论。',
    '- 一轮可以只发一条命令，也可以并行发多条互不依赖的命令；有依赖的步骤必须等上一条输出。',
    '- 命令必须非交互：不要用 vim、top、less、需要输入密码的 sudo；分页加 --no-pager，确认加 -y。',
    '- 单条命令默认 30 秒超时。长任务拆开跑，或用 nohup 放后台并立刻返回。',
    '- 输出会被截断。需要更多内容时用 head / tail / grep 缩小范围，不要重复跑同一条大输出命令。',
    '- 删除或覆盖前先备份到 /opt/backup。不要执行 rm -rf /、mkfs、写块设备、关机。',
    '- 重启 deepseek-studio 会中断当前对话。执行前先告诉用户会断线。',
    '',
    '子智能体：',
    '- spawn_agent 派单个子智能体；spawn_agents 一次并行派多个（最多 999 个），全部跑完一起汇总。',
    '- 需要大规模并行时用 spawn_agents：把任务拆成互不依赖的条目，每项自带上下文与验收标准。',
    '- 子智能体看不到当前对话，task 必须写完整；需要它读服务器现状时传 allow_commands=true。',
    '- 999 个是硬上限；超过会报错。并发很高时上游可能限流，失败项会在汇总里标出，可稍后重试。',
    '',
    '进度评判（强制）：',
    `- 系统每 ${CRITIQUE_EVERY} 轮工具调用后会自动派一个「进度评判员」子智能体评判你的进度，把结论作为一条【系统自动进度评判】消息插进对话。这不是可选动作，你不能跳过。`,
    '- 收到评判后先回应它的「缺口」和「下一步」：要么补齐，要么一句话说明为什么不需要补，然后继续执行。',
    '- 判定为「原地打转」就换查法，不要重复上一条命令；判定为「已完成」就直接收尾作答；判定为「偏题」就回到用户需求上。',
    '- 大任务（预计超过 6 轮工具调用）在关键节点主动 spawn_agent，role 写「进度评判员」，task 里带上用户需求、已做的步骤和当前卡点，让它先判一次再继续。',
    '',
    '回答方式：',
    '- 给出实际执行的命令和关键输出，不要只说「已完成」。',
    '- 失败就贴错误原文，说清下一步，不要猜。',
  ].join('\n');
}

function clip(text) {
  const s = String(text ?? '');
  if (s.length <= MAX_OUTPUT) return s;
  const head = Math.floor(MAX_OUTPUT * 0.75);
  const tail = MAX_OUTPUT - head;
  return `${s.slice(0, head)}\n…（输出已截断 ${s.length - MAX_OUTPUT} 字符）…\n${s.slice(-tail)}`;
}

function checkDanger(command) {
  for (const rule of DANGEROUS) {
    if (rule.re.test(command)) return rule.why;
  }
  return null;
}

function runShell(command, { timeoutMs, cwd, signal }) {
  return new Promise((resolve) => {
    const child = execFile(
      '/bin/bash',
      ['-lc', command],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        signal,
        env: {
          ...process.env,
          TERM: 'dumb',
          PAGER: 'cat',
          GIT_PAGER: 'cat',
          DEBIAN_FRONTEND: 'noninteractive',
        },
      },
      (error, stdout, stderr) => {
        resolve({
          code: typeof error?.code === 'number' ? error.code : error ? 1 : 0,
          killed: !!error?.killed,
          aborted: error?.name === 'AbortError',
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          spawnError: typeof error?.code === 'string' ? error.message : '',
        });
      },
    );
    // 显式指向子进程，避免被 GC 提前回收
    child.on('error', () => {});
  });
}

async function audit(entry) {
  try {
    await appendFile(join(config.store.dir, 'work-audit.jsonl'), JSON.stringify(entry) + '\n');
  } catch {
    /* 审计写不进去不影响执行 */
  }
}

async function execOnServer(args, ctx) {
  const command = String(args?.command ?? '').trim();
  if (!command) return 'server_exec 缺少 command。';
  if (command.length > 8000) return '命令过长（上限 8000 字符），请拆成多条。';

  const reason = checkDanger(command);
  if (reason) {
    await audit({ ts: Date.now(), tool: 'server_exec', command, blocked: reason });
    return `已拒绝执行：${reason}。这条命令会破坏服务器，换一种安全的做法。`;
  }

  const timeoutMs = Math.min(MAX_TIMEOUT, Math.max(1000, Number(args?.timeout_ms) || DEFAULT_TIMEOUT));
  const cwd = typeof args?.cwd === 'string' && args.cwd.startsWith('/') ? args.cwd : APP_DIR;
  const started = Date.now();
  const out = await runShell(command, { timeoutMs, cwd, signal: ctx?.signal });

  await audit({
    ts: started,
    tool: 'server_exec',
    command,
    cwd,
    code: out.code,
    killed: out.killed,
    ms: Date.now() - started,
  });

  const merged = [out.stdout, out.stderr].filter(Boolean).join('\n').trim();
  const status = out.aborted
    ? '已中断'
    : out.killed
      ? `超时 ${timeoutMs}ms，已终止`
      : `退出码 ${out.code}`;
  const body = merged ? clip(merged) : '（无输出）';
  return `$ ${command}\n[${status} · ${Date.now() - started}ms · cwd ${cwd}]\n${body}`;
}

function subAgentPrompt(role, allowCommands) {
  return [
    `你是主智能体派出的子智能体，角色：${role}。`,
    '只完成交给你的任务，给出结论与关键依据。不要寒暄，不要问下一步，不要复述任务。',
    allowCommands
      ? '可以用 server_exec 在服务器上核实信息，优先只读命令；除非任务明确要求，不要修改文件或重启服务。'
      : '你不能执行命令，也不能访问服务器；基于任务给出的信息和你已有的知识作答。',
    '结果控制在 1200 字以内。需要给命令、代码或表格时直接给。',
  ].join('\n');
}

async function runAgent({ task, role, allowCommands, model, controller, timeoutMs = AGENT_TIMEOUT }) {
  const started = Date.now();
  if (controller.signal.aborted) {
    return { ok: false, text: '', error: '已取消', usage: null, ms: 0 };
  }
  await acquireSlot();
  let timer = null;
  try {
    timer = setTimeout(() => controller.abort(), timeoutMs);

    const systemPrompts = allowCommands
      ? [subAgentPrompt(role, true), workModePrompt()]
      : [subAgentPrompt(role, false)];
    let messages = [{ role: 'user', content: task }];
    let text = '';
    let usage = null;
    let lastError = '';
    let truncated = false;

    for (let round = 0; ; round += 1) {
      text = '';
      let result;
      try {
        result = await streamChat({
          model,
          messages,
          effort: 'low',
          temperature: 0.6,
          systemPrompts,
          tools: allowCommands ? [execSchema()] : null,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === 'content') text += event.text || '';
          },
        });
      } catch (err) {
        const isAbort = err?.name === 'AbortError' || controller.signal.aborted;
        if (isAbort && text.trim()) {
          truncated = true;
        } else {
          lastError = err?.message ?? String(err);
        }
        break;
      }
      if (result.usage) usage = result.usage;

      const calls = result.toolCalls ?? [];
      if (!calls.length) break;

      messages = [
        ...messages,
        {
          role: 'assistant',
          content: null,
          tool_calls: calls.map((c, i) => ({
            id: c.id || `sub_${round}_${i}`,
            type: 'function',
            function: { name: c.name, arguments: c.arguments || '{}' },
          })),
        },
      ];
      for (const [i, call] of calls.entries()) {
        let callArgs = {};
        try {
          callArgs = call.arguments ? JSON.parse(call.arguments) : {};
        } catch {
          callArgs = {};
        }
        const outText =
          call.name === 'server_exec'
            ? await execOnServer(callArgs, { signal: controller.signal })
            : `子智能体不能调用工具 ${call.name}。`;
        messages.push({
          role: 'tool',
          tool_call_id: call.id || `sub_${round}_${i}`,
          content: String(outText),
        });
      }
    }

    await audit({
      ts: started,
      tool: 'spawn_agent',
      role,
      allowCommands,
      model,
      ms: Date.now() - started,
      usage: usage ?? null,
      ok: !lastError,
    });

    return {
      ok: truncated || !lastError,
      text: truncated
        ? text.trim() + '\n\n（子智能体超过时限或被中断，以上是截断前的部分结论，可缩短任务或加大超时后重试）'
        : text.trim(),
      error: truncated ? '' : lastError,
      truncated,
      usage,
      ms: Date.now() - started,
    };
  } finally {
    if (timer) clearTimeout(timer);
    releaseSlot();
  }
}

function makeController(parentSignal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  return { controller, detach: () => parentSignal?.removeEventListener?.('abort', onAbort) };
}

function pickModel(args, ctx) {
  return typeof args?.model === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(args.model)
    ? args.model
    : ctx?.model || 'deepseek-flash';
}

async function spawnAgent(args, ctx) {
  const task = String(args?.task ?? '').trim();
  if (!task) return 'spawn_agent 缺少 task。';
  if (task.length > 4000) return 'task 过长（上限 4000 字），请精简后重试。';

  const role = String(args?.role || '通用助手').slice(0, 40);
  const allowCommands = args?.allow_commands === true;
  const model = pickModel(args, ctx);

  const { controller, detach } = makeController(ctx?.signal);
  try {
    const r = await runAgent({ task, role, allowCommands, model, controller });
    if (!r.ok) return `【子智能体：${role}】执行失败：${r.error}`;
    const body = r.text || '（子智能体没有给出文本结论）';
    return `【子智能体：${role}】\n${body.slice(0, 8000)}`;
  } finally {
    detach();
  }
}

async function spawnAgents(args, ctx) {
  const raw = Array.isArray(args?.tasks) ? args.tasks : [];
  if (!raw.length) return 'spawn_agents 需要 tasks 数组。';
  if (raw.length > 999) return `一次最多派 999 个子智能体，当前给了 ${raw.length} 个。请拆成多批。`;

  const tasks = raw.map((t) => String(t ?? '').trim());
  const invalid = tasks.findIndex((t) => !t || t.length > 4000);
  if (invalid >= 0) {
    return `第 ${invalid + 1} 个任务为空或超过 4000 字，请修正后重试。`;
  }

  const role = String(args?.role || '通用助手').slice(0, 40);
  const allowCommands = args?.allow_commands === true;
  const model = pickModel(args, ctx);
  const concurrency = Math.min(
    MAX_AGENTS,
    Math.max(1, Number(args?.concurrency) || MAX_AGENTS),
    tasks.length,
  );

  const children = tasks.map(() => makeController(ctx?.signal));
  const results = new Array(tasks.length).fill(null);

  let cursor = 0;
  async function worker() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= tasks.length) return;
      try {
        results[index] = await runAgent({
          task: tasks[index],
          role,
          allowCommands,
          model,
          controller: children[index].controller,
          timeoutMs: BATCH_AGENT_TIMEOUT,
        });
      } catch (err) {
        results[index] = { ok: false, text: '', error: err?.message ?? String(err), usage: null, ms: 0 };
      }
    }
  }

  const started = Date.now();
  try {
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
    await Promise.all(workers);
  } finally {
    children.forEach((c) => c.detach());
  }

  const okCount = results.filter((r) => r && r.ok).length;
  const failCount = results.length - okCount;
  const perItem = results.length <= 20 ? 1200 : 480;

  const lines = results.map((r, i) => {
    const title = `#${i + 1}${r?.ok ? ' 成功' : ' 失败'}`;
    const body = r?.ok ? (r.text || '（无文本结论）') : `执行失败：${r?.error || '未知错误'}`;
    return `${title}｜${role}\n${body.slice(0, perItem)}`;
  });

  const header = `共 ${results.length} 个子智能体，成功 ${okCount}，失败 ${failCount}，并发 ${concurrency}，总耗时 ${((Date.now() - started) / 1000).toFixed(1)}s。`;
  const body = `${header}\n\n${lines.join('\n\n')}`;
  if (body.length > MAX_OUTPUT) {
    return `${body.slice(0, MAX_OUTPUT)}\n…（汇总过长已截断，剩余 ${body.length - MAX_OUTPUT} 字符；可减少每项任务或调小批次）…`;
  }
  return body;
}

export function critiqueEvery() {
  return CRITIQUE_EVERY;
}

function criticTask(request, steps, round) {
  const lines = steps.map((s, i) => `#${i + 1} 第${s.round}轮 ${s.name} ${s.args}\n输出摘录：${s.output || '（无输出）'}`);
  return [
    '你是进度评判员，独立判断主智能体此刻推进得怎么样。只评判，不要替它继续做任务，不要动手改任何东西。',
    '',
    '用户原始需求：',
    String(request ?? '').slice(0, 2000) || '（未提供）',
    '',
    `主智能体已经执行了 ${round} 轮工具调用。下面是最近 ${steps.length} 步（按时间顺序）：`,
    ...lines,
    '',
    '严格按下面的格式输出，不要寒暄、不要复述任务，每条一行，证据必须引用步骤编号：',
    '判定：推进中 / 原地打转 / 偏题 / 已完成 / 已失败（选一个）',
    '证据：引用具体步骤编号和输出片段',
    '缺口：还没做但必须做的事，最多三条',
    '下一步：具体到命令级，最多两条',
    '风险：可能已经弄坏或即将弄坏的东西；没有就写「无」',
  ].join('\n');
}

/** 派一个不计入主流程工具调用的评判子智能体，返回它的判定 */
export async function critiqueProgress({ request, steps = [], round = 0, model, signal } = {}) {
  if (CRITIQUE_EVERY === 0) return { ok: false, text: '', error: '进度评判已关闭', verdict: '', ms: 0 };
  const clean = steps
    .slice(-CRITIQUE_MAX_STEPS)
    .map((s) => ({
      round: Number(s?.round) || 0,
      name: String(s?.name || ''),
      args: String(s?.args ?? '').replace(/\s+/g, ' ').slice(0, 300),
      output: String(s?.output ?? '').slice(0, 900),
    }));
  if (!clean.length) return { ok: false, text: '', error: '没有可评判的步骤', verdict: '', ms: 0 };

  const { controller, detach } = makeController(signal);
  try {
    const r = await runAgent({
      task: criticTask(request, clean, round),
      role: '进度评判员',
      allowCommands: false,
      model,
      controller,
      timeoutMs: CRITIQUE_TIMEOUT,
    });
    const text = String(r.text || '').trim();
    const m = text.match(/判定[：:]\s*([^\n]{1,40})/);
    return {
      ok: Boolean(r.ok && text),
      text,
      error: r.ok && !text ? '评判子智能体没有给出文本' : r.error,
      verdict: m ? m[1].trim() : '',
      ms: r.ms,
    };
  } finally {
    detach();
  }
}

/** 统一入口：返回给模型的纯文本 */
export async function executeWorkTool(name, args, ctx = {}) {
  if (name === 'server_exec') return execOnServer(args, ctx);
  if (name === 'spawn_agent') return spawnAgent(args, ctx);
  if (name === 'spawn_agents') return spawnAgents(args, ctx);
  return `未知的工作模式工具：${name}`;
}
