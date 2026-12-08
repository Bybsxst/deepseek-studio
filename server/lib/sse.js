/**
 * SSE 编解码。
 *
 * 前端解析逻辑（逆向自打包产物，必须严格对齐）：
 *   buffer += chunk
 *   frames = buffer.split('\n\n'); buffer = frames.pop()
 *   for (frame of frames)
 *     for (line of frame.split('\n'))
 *       if (!line.startsWith('data:')) continue
 *       const payload = line.slice(5).trim()
 *       if (!payload || payload === '[DONE]') continue
 *       JSON.parse(payload) -> switch (obj.type)
 *
 * 因此：每帧必须是 `data: <单行 JSON>\n\n`，JSON 内不得含裸换行。
 */

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  // 关闭 Nginx 等反代的缓冲，否则流式会被攒批
  'X-Accel-Buffering': 'no',
};

/** 前端支持的事件类型，超出此集合前端会静默忽略 */
export const SSE_EVENT_TYPES = new Set([
  'reasoning',
  'content',
  'search',
  'sources',
  'notice',
  'usage',
  'error',
  // 插件工具调用：先 tool（模型决定调用），执行完再 tool_result（结果回显）
  'tool',
  // 长任务执行中的进度心跳：APK 解包/重建签名等耗时较长，前端可实时刷新卡片
  'tool_progress',
  'tool_result',
  // 交互式提问：模型挂起等待用户选择
  'question',
]);

/**
 * 把一个事件对象编码为一帧 SSE 文本。
 * JSON.stringify 已保证不含裸换行（会转义为 \n），符合前端按行解析的前提。
 */
export function encodeFrame(event) {
  if (!event || typeof event !== 'object') {
    throw new TypeError('encodeFrame 需要事件对象');
  }
  // 在编码器这一层就把关：前端只认固定几种 type，发出去会被静默丢弃，
  // 排查成本远高于这里直接抛错
  if (!SSE_EVENT_TYPES.has(event.type)) {
    throw new TypeError(`未知的 SSE 事件类型: ${event.type}`);
  }
  return `data: ${JSON.stringify(event)}\n\n`;
}

/**
 * 创建绑定到 http.ServerResponse 的 SSE 写入器。
 *
 * 特性：
 *  - 客户端断开后所有写入变为 no-op，不再抛错
 *  - write 失败（背压）时等待 drain，避免大输出撑爆内存
 *  - 心跳注释帧，防止中间层因空闲超时掐断连接
 */
export function createSseWriter(res, { heartbeatMs = 15000 } = {}) {
  let closed = false;
  let heartbeat = null;

  const markClosed = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  };

  res.on('close', markClosed);
  res.on('error', markClosed);

  async function raw(text) {
    if (closed || res.writableEnded || res.destroyed) return false;
    const ok = res.write(text);
    if (!ok) {
      // 背压：等待 drain，超时则放弃（连接大概率已死）
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          res.removeListener('drain', onDrain);
          resolve();
        }, 10000);
        function onDrain() {
          clearTimeout(t);
          resolve();
        }
        res.once('drain', onDrain);
      });
    }
    return !closed;
  }

  const writer = {
    get closed() {
      return closed;
    },

    /** 发送一个业务事件（类型校验在 encodeFrame 内统一把关） */
    async send(event) {
      return raw(encodeFrame(event));
    },

    async reasoning(text) {
      return text ? writer.send({ type: 'reasoning', text }) : true;
    },
    async content(text) {
      return text ? writer.send({ type: 'content', text }) : true;
    },
    async notice(text) {
      return writer.send({ type: 'notice', text: String(text) });
    },
    async search(query, toolUseId) {
      return writer.send({ type: 'search', query: String(query), tool_use_id: toolUseId });
    },
    async sources(toolUseId, sources) {
      return writer.send({ type: 'sources', tool_use_id: toolUseId, sources });
    },
    /** 前端用 Number(output_tokens)||0 与 input_tokens??null，字段名必须精确 */
    async usage(outputTokens, inputTokens) {
      return writer.send({
        type: 'usage',
        output_tokens: Number(outputTokens) || 0,
        input_tokens: inputTokens == null ? null : Number(inputTokens),
      });
    },
    async error(message) {
      return writer.send({ type: 'error', message: String(message ?? '未知错误') });
    },

    /** 启动心跳（SSE 注释帧，前端按 'data:' 前缀过滤，会被安全忽略） */
    startHeartbeat() {
      if (heartbeat || closed) return;
      heartbeat = setInterval(() => {
        raw(': ping\n\n').catch(() => markClosed());
      }, heartbeatMs);
      if (heartbeat.unref) heartbeat.unref();
    },

    /**
     * 结束流。发送 `data: [DONE]` 兼容习惯（前端会忽略），随后关闭响应。
     */
    async done() {
      markClosed();
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.write('data: [DONE]\n\n');
          res.end();
        } catch {
          /* 连接已断，忽略 */
        }
      }
    },
  };

  return writer;
}

/**
 * 增量 SSE 行解析器，用于消费上游（DeepSeek）的流。
 *
 * 用法：
 *   const parser = createSseParser();
 *   for (const data of parser.push(chunkText)) { ... }
 *   for (const data of parser.flush()) { ... }
 *
 * 返回的是 `data:` 后的原始字符串（已 trim），由调用方决定如何解析，
 * 以便区分 `[DONE]` 与 JSON。
 */
export function createSseParser() {
  let buffer = '';

  function* drainFrames(frames) {
    for (const frame of frames) {
      for (const line of frame.split('\n')) {
        // 兼容 "data:x" 与 "data: x" 两种写法
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        yield payload;
      }
    }
  }

  return {
    *push(chunk) {
      buffer += chunk;
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      yield* drainFrames(frames);
    },
    *flush() {
      const rest = buffer;
      buffer = '';
      if (!rest) return;
      // 上游可能在最后一帧后不带 \n\n 就关闭连接，把残余缓冲当作一帧处理
      yield* drainFrames(rest.split('\n\n'));
    },
    reset() {
      buffer = '';
    },
  };
}
