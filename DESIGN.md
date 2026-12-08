# DeepSeek Studio 后端实现与前后端优化 — 设计文档

- 日期：2026-11-03
- 上下文：用户在千问办公上开发的 DeepSeek Studio 对话网页（React SPA + Vite 打包产物），原站点 https://etn7yhj2.qwenwork.host/ 。前端产物已抓取到本地，但后端代码缺失，需要重新实现；同时已修复 WebAuthn 平台误判问题（改用 `navigator.userAgentData.platform`）。
- 用户决策：
  1. 有 DeepSeek API Key，后端直接对接真实 API。
  2. 先在本地用 Node.js + 文件存储跑通验证，架构留适配器，之后再选平台上云。
- 设计已获用户明确认可（回复「可以」并提供 API Key）。

## 1. 目标

1. 实现与前端打包产物**逐字段对齐**的后端，使已抓取的前端无需改动即可完整运行。
2. 存储层做成适配器，本地文件实现，后续可无缝替换为 KV / Supabase 等云存储。
3. 对前后端做一轮工程化优化（缓存、压缩、取消透传、安全、资源补齐）。

## 2. 环境核实结果

- Node v24.22.1、npm 11.19.1，npm registry 可达。
- `api.deepseek.com` 可达（未鉴权返回 401，符合预期）。
- `node:vm` / `node:worker_threads` / `node:crypto` 均可用。
- 缺口：前端 CSS 引用 **59 个 KaTeX 字体文件**，本地缺失，已确认可可从原站下载，需补齐。

## 3. 方案选型

| 方案 | 说明 | 取舍 |
| --- | --- | --- |
| **A. 零依赖 Node 原生 http（采纳）** | 仅用 `node:` 内置模块 | 上云零改造、无供应链风险、冷启动快；路由/压缩/CBOR 需手写约 200 行 |
| B. Express + @simplewebauthn/server | 成熟库 | WebAuthn 开箱即用，但依赖体积大、Serverless 冷启动慢 |
| C. Fastify + 插件 | 吞吐最好 | 依赖问题同 B，Serverless 适配一般 |

采纳 A 的理由：用户明确要求「架构留适配器、之后上云」，零依赖是上云摩擦最小的路径；WebAuthn 的 CBOR/COSE 解析手写可控，验签用 `node:crypto` 足够。

## 4. 前端 API 契约（逆向自打包产物，后端须严格对齐）

### 4.1 认证

- `POST /api/auth` → `{ gateEnabled: boolean, authed: boolean }`
- `POST /api/login` ← `{ password }` → 200 或 4xx `{ error }`
- `POST /api/logout` → 200

### 4.2 模型

- `GET /api/models` → `{ models: [{ id, name, efforts[], default_effort, input_modalities[] }] }`
- 前端多模态判定：`input_modalities` 含 `"image"` 才允许上传图片，否则拦截并提示切换模型。

### 4.3 对话（SSE）

- `POST /api/chat` ← `{ model, reasoning_effort, temperature, web_search, command_mode, os, messages }`
- `messages[].content` 为字符串，或多模态数组 `[{type:"image",data:{mediaType,base64}}, {type:"text",text}]`
- 响应帧格式严格为 `data: <json>\n\n`，按 `\n\n` 分帧、`\n` 分行，只处理 `data:` 前缀行，`[DONE]` 被忽略。
- 事件类型：

| type | 字段 | 前端回调 |
| --- | --- | --- |
| `reasoning` | `text` | 累加到思考过程 |
| `content` | `text` | 累加到正文 |
| `search` | `query`, `tool_use_id` | 新增搜索条目 |
| `sources` | `tool_use_id`, `sources` | 合并来源 |
| `notice` | `text` | 展示提示 |
| `usage` | `output_tokens`, `input_tokens` | 计算 tps |
| `error` | `message` | 展示错误 |

- 非 2xx 或非流式响应时，前端读取 `{ error, detail }` 拼成错误文案。

### 4.4 沙箱

- `POST /api/exec` ← `{ code }` → `{ ok, output, result, error }`
- 前端文案承诺：无文件、无网络、无子进程，5 秒超时。

### 4.5 WebAuthn

- `POST /api/webauthn/enroll/start` → `{ challenge, rp:{id,name}, user:{id,name,displayName}, pubKeyCredParams, authenticatorSelection, timeout }`
- `POST /api/webauthn/enroll/finish` ← `{ challenge, rawId, clientDataJSON, attestationObject }` → `{ bundle }`
- `POST /api/webauthn/auth/start` → `{ challenge, rpId, timeout }`
- `POST /api/webauthn/auth/finish` ← `{ bundle, challenge, rawId, clientDataJSON, authenticatorData, signature }` → 200
- 前端只解析 `bundle.split(".")[0]`，且要求其为 base64url(JSON) 且含 `credId`；其余段由后端定义。
- 所有二进制字段均为 base64url（无 padding）。

## 5. 目录结构

```
deepseek-studio/
├── server/
│   ├── index.js          入口：http 服务 + 路由分发 + 静态托管
│   ├── config.js         环境变量集中读取与校验
│   ├── routes/
│   │   ├── chat.js       POST /api/chat → DeepSeek SSE 转换
│   │   ├── models.js     GET /api/models
│   │   ├── auth.js       /api/auth /api/login /api/logout
│   │   ├── exec.js       POST /api/exec 沙箱
│   │   └── webauthn.js   4 个端点
│   ├── lib/
│   │   ├── deepseek.js   DeepSeek 客户端 + 上游 SSE 解析
│   │   ├── sse.js        按前端契约编码 SSE 帧
│   │   ├── cbor.js       最小 CBOR 解码（attestationObject）
│   │   ├── webauthn.js   COSE 解析 + 验签 + bundle 签发
│   │   ├── sandbox.js    worker_threads + vm，5s 硬超时
│   │   └── static.js     静态文件 + brotli/gzip + 缓存头
│   └── store/
│       ├── index.js      Store 接口 + 工厂（按 env 选实现）
│       ├── file.js       FileStore：JSON 落盘，原子写
│       └── memory.js     MemoryStore：单测用
├── public/               前端产物（index.html + assets + 59 个字体）
├── data/                 运行时数据（sessions / credentials / challenges）
├── test/                 Node 内置 test runner 单测
├── .env / .env.example
└── package.json
```

## 6. Store 适配器接口

```
get(key) -> value | null
set(key, value, ttlSeconds?) -> void
del(key) -> void
list(prefix) -> key[]
```

- `FileStore`：`data/<namespace>.json`，写入采用 tmp 文件 + rename 保证原子性；读取时惰性清理过期项。
- `MemoryStore`：进程内 Map，供单测使用。
- 上云时新增 `KVStore` / `SupabaseStore` 实现同一接口，通过 `STORE_DRIVER` 环境变量切换，业务代码零改动。

## 7. 关键实现决策

> 以下 7.1 / 7.3 已按真实 API 实测结果修正，原假设（effort 映射 max_tokens、不支持多模态）作废。

### 7.0 上游实测契约（2026-11-03 用真实 Key 验证）

`GET /models` 实际返回（V4 代际，已无 deepseek-chat / deepseek-reasoner）：

```json
{"object":"list","data":[
  {"id":"deepseek-flash","name":"DeepSeek-V4.1-Flash","context_window":1048576,
   "max_output_tokens":393216,"input_modalities":["text","image"],
   "effort":{"supported_levels":["low","high","max"],"default_level":"high"}},
  {"id":"deepseek-v4-pro","name":"DeepSeek-V4-Pro","input_modalities":["text"],
   "effort":{"supported_levels":["low","high","max"],"default_level":"high"}}
]}
```

`POST /chat/completions`（`stream:true` + `stream_options:{include_usage:true}`）帧结构：

```
data: {"choices":[{"index":0,"delta":{"role":"assistant","content":null,"reasoning_content":""},...}],"usage":null}
data: {"choices":[{"delta":{"content":null,"reasoning_content":"我们需要"}}],...}
...
data: {"choices":[{"delta":{"content":"","reasoning_content":null},"finish_reason":"stop"}],
       "usage":{"prompt_tokens":34,"completion_tokens":36,"total_tokens":70,...}}
data: [DONE]
```

### 7.1 reasoning_effort（直传，非映射）

上游**原生接受** `reasoning_effort`（`low` / `high` / `max`），直接透传，不再映射为 max_tokens。

模型列表映射关系（上游 → 前端契约）：

| 上游字段 | 前端字段 |
| --- | --- |
| `effort.supported_levels` | `efforts[]` |
| `effort.default_level` | `default_effort` |
| `input_modalities` | `input_modalities` |
| `id` / `name` | `id` / `name` |

`/api/models` 代理上游并加缓存，不硬编码模型清单——上游换代时前端自动跟随。
前端本地默认值 `deepseek-chat` 不在清单中时，其既有逻辑会自动回落到 `models[0].id`。

### 7.2 web_search（诚实降级）— 已实测确认

`web_search:true` 被上游**静默接受但完全无效**：追问实时数据时模型明确回答「无法联网获取」。
且上游永不返回前端所需的 `search` / `sources` 事件（带 `tool_use_id`）。

实现：当 `web_search=true` 时下发一条 `notice` 事件说明当前部署未接入搜索能力，**不伪造搜索结果**。
接口预留 `SearchProvider`，后续可接入独立搜索服务。

### 7.3 多模态（真实支持）— 已实测确认

`deepseek-flash` 的 `input_modalities` 含 `"image"`，实测传入 1×1 PNG 能正确识别颜色（`prompt_tokens=225`，确认图片被真实处理）。

需做格式转换：

| 前端发出 | 转发上游（OpenAI 兼容） |
| --- | --- |
| `{type:"image", data:{mediaType, base64}}` | `{type:"image_url", image_url:{url:"data:<mediaType>;base64,<base64>"}}` |
| `{type:"text", text}` | `{type:"text", text}` |

`deepseek-v4-pro` 为纯文本，`/api/models` 如实返回 `input_modalities:["text"]`，
由前端既有逻辑拦截上传并提示切换模型。

### 7.4 command_mode

通过注入 system prompt 实现，要求模型输出带命令卡片的格式；纯提示词，无外部依赖。

### 7.5 /api/exec 沙箱

- `worker_threads` 独立线程 + `vm` 冻结上下文，5 秒硬超时后 terminate 线程。
- 捕获 `console.*` → `output`，脚本返回值 → `result`，异常 → `error`。
- **已知限制**：`node:vm` 不是安全边界。本地开发可接受；若要暴露公网，必须替换为 `isolated-vm` 或容器级隔离。该限制需在代码注释与 README 中显著标注。

### 7.6 WebAuthn bundle 与 challenge

- `bundle = base64url(JSON{credId,rpId,createdAt}) + "." + base64url(HMAC-SHA256(payload, secret))`，防篡改。
- challenge 存 Store，TTL 5 分钟，一次性消费（校验后立即删除）。
- 验签使用 `node:crypto`，支持 ES256 / RS256。
- 平台判定沿用已修复的 `navigator.userAgentData.platform` 优先、UA 字符串兜底逻辑。

## 8. 优化清单

### 后端

- brotli / gzip 响应压缩（按 `Accept-Encoding` 协商）。
- 缓存策略：`/assets/*` → `public, max-age=31536000, immutable`；`index.html` → `no-cache`。
- `AbortSignal` 全链路透传：前端点击停止生成时真正中断上游 DeepSeek 请求，避免继续消耗 token。
- 登录接口限流，防暴力破解。
- 会话 Cookie：`httpOnly` + `SameSite=Lax` + `Secure`。
- 结构化日志（JSON 行），便于排查。

### 前端

- 剥离千问办公注入的品牌栏脚本（原 29KB HTML 中占比很高），得到干净独立版本。
- 补齐 59 个 KaTeX 字体文件。
- 增加 `preconnect` / `preload` 提示。
- WebAuthn 平台检测修复另存为独立 patch 文件，确保重新构建时不丢失。

## 9. 验证方式

- 单测（Node 内置 `node:test`）：SSE 编码器帧格式、CBOR 解码、Store 适配器读写与 TTL、沙箱超时与隔离。
- 端到端：本地启动服务，使用真实 API Key 通过 curl 跑一轮流式对话，校验事件序列与 `[DONE]` 收尾。

## 10. 后续上云

Store 与路由均已解耦，上云时仅需：

1. 新增对应平台的 Store 实现并设置 `STORE_DRIVER`。
2. 将 `server/index.js` 的 http 监听适配为平台入口（Vercel 导出 handler / CloudBase 云函数入口）。
3. `/api/exec` 若暴露公网，替换为强隔离方案。

## 11. 安全事项

- 用户在聊天中明文提供过 DeepSeek API Key，验证完成后建议到 DeepSeek 平台轮换。
- Key 仅写入本地 `.env`，不随交付文件外发；交付包内只提供 `.env.example`。
- `.env` 与 `data/` 均需加入 `.gitignore`。

---

内容由 AI 生成
