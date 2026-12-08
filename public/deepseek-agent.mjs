#!/usr/bin/env node
/**
 * DeepSeek 本地执行 Agent（单文件 · 零依赖 · Node 18+）
 * =====================================================
 * AI 的“大脑”来自 DeepSeek Studio 网页服务（或你自己的 API Key），
 * “双手”在你自己的电脑上：每条命令都会在你的终端里展示，
 * 必须由你亲手确认（普通命令按 y，破坏性命令输入完整 yes）才会执行。
 *
 * 用法：
 *   node deepseek-agent.mjs                       # 通过网页服务（会提示输入访问密码）
 *   node deepseek-agent.mjs --server https://xxx  # 指定网页服务地址
 *   node deepseek-agent.mjs --key sk-xxxx         # 直连 DeepSeek 官方 API（用你自己的 Key）
 *
 * 会话内指令：/help /model <id> /effort <low|high|max> /clear /exit
 */

import { spawn } from "node:child_process";
import os from "node:os";

/* ---------------- 参数与环境 ---------------- */

const args = process.argv.slice(2);
function argVal(name) {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : null;
}
const DEFAULT_SERVER = "https://deepseek.bingyan.xyz";
const SERVER = (argVal("--server") || DEFAULT_SERVER).replace(/\/+$/, "");
const DIRECT_KEY = argVal("--key") || process.env.DEEPSEEK_API_KEY || null;
const EXEC_TIMEOUT_MS = 120_000;
const OUTPUT_CAP = 100_000;
const MAX_TOOL_TURNS = 8;

const COMMAND_SYSTEM_PROMPT =
  "你运行在用户的本地终端 Agent 中，可以直接操作用户的电脑。" +
  "当需要执行任何命令时，必须把命令放进以 localcmd 为语言标记的围栏代码块，例如：\n" +
  "```localcmd\nls -la\n```\n" +
  "Agent 会把代码块里的命令展示给用户，由用户在本机确认后执行，并把输出回传给你。" +
  "规则：一个代码块只放一条（或一组紧密相关的）命令；破坏性操作（删除、覆盖、格式化、强制推送等）" +
  "必须先用文字明确说明风险并给出更安全的替代方案；根据用户系统选择正确的命令方言；" +
  "纯知识性回答不要生成命令代码块。";

/* ---------------- 终端颜色 ---------------- */

const C = {
  reset: "\x1b[0m", dim: "\x1b[2m", bold: "\x1b[1m",
  red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m",
  blue: "\x1b[34m", cyan: "\x1b[36m", gray: "\x1b[90m",
};
const paint = (c, s) => `${c}${s}${C.reset}`;

/* ---------------- 危险命令识别 ---------------- */

// 每条规则带名字：命中时把规则名打给用户看，提醒不能只靠颜色判断危险
const DANGER_PATTERNS = [
  { name: "rm/rmdir 删除", re: /\brm\s+-[a-z]*[rf]/i },
  { name: "rm/rmdir 删除", re: /\brm\b/i },
  { name: "rm/rmdir 删除", re: /\brmdir\b/i },
  { name: "del/erase 删除", re: /\b(del|erase)\s/i },
  { name: "format 格式化", re: /\bformat\b/i },
  { name: "mkfs 重建文件系统", re: /\bmkfs\b/i },
  { name: "dd 读写磁盘", re: /\bdd\s+if=/i },
  { name: "dd 写入块设备", re: /\bdd\b[^\n]*\bof=\/dev\//i },
  { name: "关机/重启", re: /\b(shutdown|restart-computer|stop-computer)\b/i },
  { name: "diskpart 分区操作", re: /\bdiskpart\b/i },
  { name: "注册表删除", re: /\breg\s+delete\b/i },
  { name: "PowerShell 删除/清空", re: /remove-item\b/i },
  { name: "PowerShell 删除/清空", re: /clear-content\b/i },
  { name: "git 清理/重置/强推", re: /\bgit\s+clean\b/i },
  { name: "git 清理/重置/强推", re: /\bgit\s+reset\s+--hard\b/i },
  { name: "git 清理/重置/强推", re: /\bgit\s+push\b.*--force/i },
  { name: "chmod 放开全部权限", re: /\bchmod\s+(-r\s+)?[0-9]*777/i },
  { name: "chmod 宽权限作用于根路径", re: /\bchmod\s+[0-7]*7{2,}\s+\//i },
  { name: "重定向覆写系统目录", re: />\s*\/(etc|usr|boot|bin|sbin|lib)\b/i },
  { name: "重定向写入磁盘设备", re: />\s*\/dev\/[sh]d/i },
  { name: "curl/wget 管道直接执行", re: /\b(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i },
  { name: "fork 炸弹", re: /:\(\)\s*\{\s*:\|/ },
  { name: "SQL 删表/清表", re: /\bdrop\s+(table|database)\b/i },
  { name: "SQL 删表/清表", re: /\btruncate\s+table\b/i },
  { name: "sudo rm 删除", re: /\bsudo\s+rm\b/i },
];
// 返回命中的规则名（去重，保持顺序）；为空即不危险
function matchDanger(cmd) {
  const hits = [];
  for (const p of DANGER_PATTERNS) {
    if (p.re.test(cmd) && !hits.includes(p.name)) hits.push(p.name);
  }
  return hits;
}
const isDangerous = (cmd) => matchDanger(cmd).length > 0;

/* ---------------- 会话状态 ---------------- */

let cookie = null;
let models = [];
let model = null;
let effort = "high";
let history = [];
// 与服务端 config.js 的 SESSION_COOKIE 保持一致；改名后可通过同名环境变量覆盖
const COOKIE_NAME = process.env.SESSION_COOKIE || "ds_session";
const FETCH_TIMEOUT_MS = 30_000;      // 普通请求（登录/模型/鉴权探测）
const CHAT_TIMEOUT_MS = 10 * 60_000;  // 流式对话整体超时（长思考不会误杀）

function fetchWithTimeout(url, init = {}, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  timer.unref?.();
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

/* ---------------- 输入读取（TTY 与管道通用；EOF = 拒绝/退出，安全默认） ---------------- */

class Input {
  constructor() {
    this.queue = [];
    this.waiter = null;
    this.hiddenWaiter = null;
    this.eof = false;
    this.buf = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => {
      if (this.hiddenWaiter) {
        this.hiddenWaiter(d);
        return;
      }
      this._consume(String(d));
    });
    process.stdin.on("end", () => {
      this.eof = true;
      if (this.buf.trim()) {
        this._give(this.buf.trim());
        this.buf = "";
      }
      this._give(null);
      if (this.hiddenWaiter) {
        const w = this.hiddenWaiter;
        this.hiddenWaiter = null;
        w(null);
      }
    });
    process.stdin.resume();
  }
  _consume(text) {
    this.buf += text;
    let i;
    while ((i = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, i).replace(/\r$/, "");
      this.buf = this.buf.slice(i + 1);
      this._give(line);
    }
  }
  _give(line) {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w(line);
    } else {
      this.queue.push(line);
    }
  }
  ask(prompt) {
    return new Promise((resolve) => {
      process.stdout.write(prompt);
      if (this.queue.length > 0) {
        const line = this.queue.shift();
        if (line !== null) process.stdout.write(line + "\n");
        resolve(line);
        return;
      }
      if (this.eof) {
        resolve(null);
        return;
      }
      this.waiter = resolve;
    });
  }
  askHidden(prompt) {
    return new Promise((resolve) => {
      process.stdout.write(prompt);
      // Piped input may already be queued (e.g., data arrived while a fetch
      // was in flight). Drain a queued line first; EOF resolves to "".
      if (this.queue.length > 0) {
        const line = this.queue.shift();
        process.stdout.write("******\n");
        resolve(line === null ? "" : line);
        return;
      }
      if (this.eof) {
        process.stdout.write("\n");
        resolve("");
        return;
      }
      let buf = "";
      const isTTY = Boolean(process.stdin.isTTY);
      if (isTTY) process.stdin.setRawMode(true);
      const finish = (val) => {
        this.hiddenWaiter = null;
        if (isTTY) process.stdin.setRawMode(false);
        process.stdout.write("\n");
        resolve(val);
      };
      this.hiddenWaiter = (d) => {
        if (d === null) return finish("");
        const str = String(d);
        for (let k = 0; k < str.length; k++) {
          const ch = str[k];
          if (ch === "\n" || ch === "\r") {
            let rest = str.slice(k + 1);
            if (ch === "\r" && rest.startsWith("\n")) rest = rest.slice(1);
            finish(buf);
            if (rest) this._consume(rest);
            return;
          }
          if (ch === "\u0003") process.exit(130);
          if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
          else buf += ch;
        }
      };
    });
  }
}

const input = new Input();
async function askLine(prompt) {
  const line = await input.ask(prompt);
  return line === null ? null : line;
}

/* ---------------- HTTP：两种模式 ---------------- */

function authHeaders(extra = {}) {
  if (DIRECT_KEY) return { Authorization: `Bearer ${DIRECT_KEY}`, ...extra };
  return { Cookie: cookie || "", ...extra };
}

async function apiLogin() {
  const password = await input.askHidden(paint(C.cyan, "访问密码: "));
  const res = await fetchWithTimeout(`${SERVER}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: password.trim() }),
  }, FETCH_TIMEOUT_MS);
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || `登录失败 (${res.status})`);
  }
  const sc = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie")];
  for (const line of sc || []) {
    if (line && line.startsWith(COOKIE_NAME + "=")) {
      cookie = line.split(";")[0];
      break;
    }
  }
  if (!cookie) throw new Error(`未获得会话 cookie（${COOKIE_NAME}）`);
}

async function loadModels() {
  if (DIRECT_KEY) {
    const res = await fetchWithTimeout("https://api.deepseek.com/models", { headers: authHeaders() }, FETCH_TIMEOUT_MS);
    if (!res.ok) throw new Error(`获取模型失败 (${res.status})`);
    const j = await res.json();
    return (j.data || []).map((m) => ({
      id: m.id,
      name: m.name || m.id,
      efforts: m.effort?.supported_levels || ["low", "high", "max"],
      default_effort: m.effort?.default_level || "high",
    }));
  }
  const res = await fetchWithTimeout(`${SERVER}/api/models`, { headers: authHeaders() }, FETCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`获取模型失败 (${res.status})`);
  const j = await res.json();
  return (j.models || []).map((m) => ({
    id: m.id,
    name: m.name || m.id,
    efforts: m.efforts || ["low", "high", "max"],
    default_effort: m.default_effort || "high",
  }));
}

/* ---------------- 流式对话（两种模式统一为归一化事件） ---------------- */

async function* streamReply(messages) {
  let res;
  if (DIRECT_KEY) {
    res = await fetchWithTimeout("https://api.deepseek.com/anthropic/v1/messages", {
      method: "POST",
      headers: authHeaders({
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      }),
      body: JSON.stringify({
        model,
        stream: true,
        max_tokens: 8192,
        reasoning_effort: effort,
        system: COMMAND_SYSTEM_PROMPT,
        messages,
      }),
    }, CHAT_TIMEOUT_MS);
  } else {
    res = await fetchWithTimeout(`${SERVER}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie || "" },
      body: JSON.stringify({
        model,
        reasoning_effort: effort,
        command_mode: true,
        os: os.platform() === "win32" ? "windows" : os.platform() === "darwin" ? "macos" : "linux",
        messages: [{ role: "system", content: COMMAND_SYSTEM_PROMPT }, ...messages],
      }),
    }, CHAT_TIMEOUT_MS);
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    let msg = text.slice(0, 200);
    try { msg = JSON.parse(text)?.error || msg; } catch {}
    throw new Error(`请求失败 (${res.status}): ${msg}`);
  }

  let buf = "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const emit = async function* (evText) {
    for (const line of evText.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      if (DIRECT_KEY) {
        // Anthropic SSE → 归一化
        if (j.type === "content_block_delta") {
          if (j.delta?.type === "thinking_delta" && j.delta.thinking)
            yield { type: "reasoning", text: j.delta.thinking };
          if (j.delta?.type === "text_delta" && j.delta.text)
            yield { type: "content", text: j.delta.text };
        } else if (j.type === "error") {
          yield { type: "error", message: j.error?.message || "上游错误" };
        }
      } else {
        yield j;
      }
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const evs = buf.split("\n\n");
    buf = evs.pop() || "";
    for (const ev of evs) {
      for await (const e of emit(ev)) yield e;
    }
  }
  // 连接中断/收尾时冲洗残余缓冲：最后一帧（可能含最终 content）不再丢弃
  if (buf.trim()) {
    for await (const e of emit(buf)) yield e;
  }
}

/* ---------------- localcmd 提取 ---------------- */

function extractLocalCommands(text) {
  const cmds = [];
  const re = /```localcmd[^\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const code = m[1].trim();
    if (code) cmds.push(code);
  }
  return cmds;
}

/* ---------------- 本机执行（始终需要人工确认） ---------------- */

function shellFor(cmd) {
  if (process.platform === "win32") return { file: "cmd.exe", args: ["/d", "/s", "/c", cmd] };
  const sh = process.env.SHELL || "/bin/bash";
  return { file: sh, args: ["-c", cmd] };
}

function runCommand(cmd) {
  return new Promise((resolve) => {
    const { file, args: shArgs } = shellFor(cmd);
    let out = "";
    let killed = false;
    let child;
    try {
      child = spawn(file, shArgs, {
        cwd: os.homedir(),
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (e) {
      resolve({ code: -1, output: `启动失败: ${e.message}`, killed: false });
      return;
    }
    const timer = setTimeout(() => {
      killed = true;
      try { child.kill("SIGKILL"); } catch {}
    }, EXEC_TIMEOUT_MS);
    const cap = (chunk) => {
      if (out.length < OUTPUT_CAP) out += chunk.toString("utf8");
    };
    child.stdout.on("data", cap);
    child.stderr.on("data", cap);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, output: out + `\n启动失败: ${e.message}`, killed });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code: code ?? -1,
        output: out.slice(0, OUTPUT_CAP) + (killed ? "\n[超时已终止]" : ""),
        killed,
      });
    });
  });
}

async function confirmAndRun(cmd) {
  const dangerHits = matchDanger(cmd);
  const danger = dangerHits.length > 0;
  console.log("");
  console.log(paint(danger ? C.red : C.yellow, "┌────────── 命令确认 ──────────"));
  console.log(paint(danger ? C.red : C.yellow, "│ ") + paint(C.bold, cmd.split("\n").join("\n" + paint(danger ? C.red : C.yellow, "│ ") + "")));
  console.log(paint(danger ? C.red : C.yellow, "│ 工作目录: ") + paint(C.gray, os.homedir()));
  if (danger) {
    console.log(paint(danger ? C.red : C.yellow, "│ ") + paint(C.red, C.bold + "⚠ 破坏性命令：可能删除/覆盖数据，不可撤销"));
    console.log(paint(danger ? C.red : C.yellow, "│ ") + paint(C.red, "  命中规则: " + dangerHits.join("、")));
    console.log(paint(danger ? C.red : C.yellow, "│ ") + paint(C.red, "  请逐字核对上面的命令本身，不要只依赖颜色标注判断"));
    console.log(paint(danger ? C.red : C.yellow, "│ ") + paint(C.red, "  确认请输入完整 yes，其他任意输入 = 拒绝"));
  }
  console.log(paint(danger ? C.red : C.yellow, "└──────────────────────────────"));
  const raw = await input.ask(danger ? paint(C.red, "执行? [yes/N]: ") : paint(C.yellow, "执行? [y/N]: "));
  const answer = (raw ?? "").trim().toLowerCase();
  if (danger ? answer !== "yes" : !(answer === "y" || answer === "yes")) {
    console.log(paint(C.gray, "✗ 你拒绝了这条命令"));
    return { ran: false, result: null };
  }
  const result = await runCommand(cmd);
  const tag = result.code === 0 ? paint(C.green, `✓ 完成 (exit ${result.code})`) : paint(C.red, `✗ 失败 (exit ${result.code})`);
  console.log(tag);
  if (result.output.trim()) {
    const preview = result.output.length > 2000 ? result.output.slice(0, 2000) + "\n…(已截断)" : result.output;
    console.log(paint(C.gray, preview.split("\n").map((l) => "  " + l).join("\n")));
  }
  return { ran: true, result };
}

/* ---------------- 单轮对话（含命令执行循环） ---------------- */

/** 模型挂了 question 事件等用户回答：把问题打印出来，逐题收集答案回传。 */
async function answerQuestion(ev) {
  const qs = Array.isArray(ev.questions) ? ev.questions : [];
  if (!qs.length) return;
  if (reasoningCursorOpen) { process.stdout.write("\n"); reasoningCursorOpen = false; }
  console.log(paint(C.cyan, "\n┌─── 模型想问你（不回答会按推荐默认继续）───"));
  const answers = [];
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i];
    const opts = Array.isArray(q.options) ? q.options : [];
    const label = opts.map((o, j) => `${String.fromCharCode(65 + j)}. ${o.label}`).join("  ");
    console.log(paint(C.bold, `${i + 1}. ${q.question}`));
    if (label) console.log(paint(C.gray, `   ${label}`));
    const raw = await input.ask(paint(C.yellow, "   你的回答（字母/数字/文字，回车跳过）: "));
    const line = (raw ?? "").trim();
    if (!line) continue;
    const selected = [];
    let text = "";
    for (const tok of line.split(/[\s,，、]+/).filter(Boolean)) {
      const up = tok.toUpperCase();
      if (/^[A-Z]$/.test(up) && opts[up.charCodeAt(0) - 65]) {
        selected.push(up.charCodeAt(0) - 65);
      } else if (/^\d+$/.test(tok) && opts[Number(tok) - 1]) {
        selected.push(Number(tok) - 1);
      } else {
        text += (text ? " " : "") + tok;
      }
    }
    answers.push({ index: i, selected, text });
  }
  const payload = answers.length ? { answers } : { skip: true };
  if (ev.question_id && !DIRECT_KEY) {
    try {
      await fetchWithTimeout(`${SERVER}/api/chat/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie || "" },
        body: JSON.stringify({ question_id: ev.question_id, ...payload }),
      }, FETCH_TIMEOUT_MS);
      console.log(paint(C.gray, answers.length ? "   ✓ 已提交回答" : "   ↷ 已跳过"));
    } catch (e) {
      console.log(paint(C.red, `   ✗ 提交回答失败: ${e.message}`));
    }
  }
}

/** 推理点号光标是否打开（answerQuestion 需要先把它换行收掉） */
let reasoningCursorOpen = false;

async function converse(userText) {
  history.push({ role: "user", content: userText });

  for (let turn = 0; turn <= MAX_TOOL_TURNS; turn++) {
    process.stdout.write(paint(C.blue, "\nDeepSeek ▸ "));
    let content = "";
    let reasoning = "";
    reasoningCursorOpen = false;
    let errored = false;

    for await (const ev of streamReply(history)) {
      if (ev.type === "reasoning") {
        if (!reasoningCursorOpen) {
          process.stdout.write("\n" + paint(C.gray, "  💭 ") );
          reasoningCursorOpen = true;
        }
        reasoning += ev.text;
        // 思考过程太长，只打点到终端，避免刷屏
        if (reasoning.length % 400 < ev.text.length) process.stdout.write(paint(C.gray, "."));
      } else if (ev.type === "content") {
        if (reasoningCursorOpen) { process.stdout.write("\n" + paint(C.blue, "DeepSeek ▸ ")); reasoningCursorOpen = false; }
        content += ev.text;
        process.stdout.write(ev.text);
      } else if (ev.type === "usage") {
        process.stdout.write(paint(C.gray, `\n[${ev.output_tokens} tokens]`));
      } else if (ev.type === "notice") {
        process.stdout.write(paint(C.cyan, `\n[系统] ${ev.text}`));
      } else if (ev.type === "question") {
        await answerQuestion(ev);
        process.stdout.write(paint(C.blue, "\nDeepSeek ▸ "));
      } else if (ev.type === "tool") {
        process.stdout.write(paint(C.gray, `\n[工具调用] ${ev.name}`));
      } else if (ev.type === "tool_result") {
        var pv = String(ev.preview || "").replace(/\s+/g, " ").slice(0, 160);
        process.stdout.write(paint(C.gray, `\n[工具结果] ${pv}`));
      } else if (ev.type === "error") {
        errored = true;
        console.log(paint(C.red, `\n[错误] ${ev.message}`));
      }
    }
    if (reasoningCursorOpen) process.stdout.write("\n");
    reasoningCursorOpen = false;
    console.log("");

    if (errored) return;
    history.push({ role: "assistant", content });

    const cmds = extractLocalCommands(content);
    if (cmds.length === 0) return;

    // 逐条确认执行，结果回传给模型继续
    const feedback = [];
    for (const cmd of cmds) {
      const { ran, result } = await confirmAndRun(cmd);
      if (!ran) {
        feedback.push(`命令：\n${cmd}\n结果：用户拒绝了执行。`);
      } else {
        feedback.push(
          `命令：\n${cmd}\n退出码：${result.code}\n输出：\n\`\`\`\n${(result.output || "(无输出)").slice(0, 20000)}\n\`\`\``,
        );
      }
    }
    history.push({
      role: "user",
      content: `[命令执行结果]\n${feedback.join("\n\n")}\n\n请根据以上结果继续。`,
    });
  }
  console.log(paint(C.gray, "(已达单轮最大命令次数，停止自动继续)"));
}

/* ---------------- 主流程 ---------------- */

function banner() {
  console.log(paint(C.cyan, C.bold + `
 ╔══════════════════════════════════════════╗
 ║   DeepSeek 本地执行 Agent   v1.0         ║
 ╚══════════════════════════════════════════╝`));
  console.log(paint(C.gray, ` 主机: ${os.hostname()} · ${os.platform()} ${os.release()}`));
  console.log(paint(C.gray, ` 模式: ${DIRECT_KEY ? "直连 DeepSeek API（本机 Key）" : `网页服务 ${SERVER}`}`));
  console.log(paint(C.gray, " 安全: 每条命令都需你在本终端确认；破坏性命令需输入完整 yes"));
  console.log(paint(C.gray, " 指令: /help /model /effort /clear /exit\n"));
}

async function main() {
  banner();
  try {
    if (!DIRECT_KEY) {
      const probe = await fetchWithTimeout(`${SERVER}/api/auth`, { method: "POST" }, FETCH_TIMEOUT_MS);
      let j = null;
      try { j = await probe.json(); } catch { /* 反代 502 HTML 等非 JSON 响应 */ }
      if (!j || typeof j.gateEnabled !== "boolean") {
        throw new Error(`服务器不可达或返回异常（HTTP ${probe.status}，非 JSON 响应）`);
      }
      if (j.gateEnabled && !j.authed) await apiLogin();
      console.log(paint(C.green, "✓ 已通过网页服务鉴权"));
    }
    models = await loadModels();
    if (models.length === 0) throw new Error("无可用模型");
    model = models[0].id;
    effort = models[0].default_effort || "high";
    console.log(paint(C.green, `✓ 模型: ${models[0].name} · 思考强度: ${effort}`));
  } catch (e) {
    console.error(paint(C.red, `初始化失败: ${e.message}`));
    process.exit(1);
  }

  while (true) {
    const raw = await input.ask(paint(C.green, "\n你 ▸ "));
    if (raw === null) break; // stdin EOF → 安全退出
    const line = raw.trim();
    if (!line) continue;
    if (line === "/exit" || line === "/quit") break;
    if (line === "/clear") { history = []; console.log(paint(C.gray, "(上下文已清空)")); continue; }
    if (line === "/help") {
      console.log(paint(C.gray, " /model <id>        切换模型：" + models.map((m) => m.id).join(" / ")));
      console.log(paint(C.gray, " /effort low|high|max 切换思考强度"));
      console.log(paint(C.gray, " /clear             清空上下文"));
      console.log(paint(C.gray, " /exit              退出"));
      continue;
    }
    if (line.startsWith("/model")) {
      const id = line.split(/\s+/)[1];
      if (models.some((m) => m.id === id)) {
        model = id;
        const info = models.find((m) => m.id === id);
        if (!info.efforts.includes(effort)) effort = info.default_effort || "high";
        console.log(paint(C.gray, `(模型 → ${id} · 强度 → ${effort})`));
      } else {
        console.log(paint(C.red, `未知模型。可用: ${models.map((m) => m.id).join(" / ")}`));
      }
      continue;
    }
    if (line.startsWith("/effort")) {
      const e = line.split(/\s+/)[1];
      if (["low", "high", "max"].includes(e)) { effort = e; console.log(paint(C.gray, `(思考强度 → ${e})`)); }
      else console.log(paint(C.red, "用法: /effort low|high|max"));
      continue;
    }
    try {
      await converse(line);
    } catch (e) {
      console.log(paint(C.red, `\n[错误] ${e.message}`));
    }
  }
  console.log(paint(C.gray, "再见。"));
  process.exit(0);
}

main().catch((e) => {
  console.error(paint(C.red, `致命错误: ${e.message}`));
  process.exit(1);
});
