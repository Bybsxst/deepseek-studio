# DeepSeek Studio

支持模型选择、思考强度调节与流式输出的 DeepSeek 在线对话应用。后端为**零依赖** Node.js 服务（仅用 `node:` 内置模块），前端为静态产物。

## 快速开始

```bash
cp .env.example .env      # 填入 DEEPSEEK_API_KEY、ACCESS_PASSWORD、SESSION_SECRET 等
node server/index.js      # → http://localhost:3000
npm test                  # 运行测试
```

要求 Node.js ≥ 20。

## 环境变量

见 `.env.example`：`DEEPSEEK_API_KEY`（必填）、`ACCESS_PASSWORD`（访问密码，留空关闭密码门）、`PORT`、`SESSION_SECRET`、`WEBAUTHN_*`、`DEEPSEEK_BASE_URL`、`STORE_DRIVER` / `STORE_DIR` 等。

## 目录

| 路径 | 说明 |
|---|---|
| `server/` | Node.js 后端（路由、SSE、沙箱、配置、WebAuthn 等） |
| `public/` | 前端静态产物与页面脚本 |
| `dsh-plugins/` | DSH 插件（桌宠、插件市场、开机片头、flymemory 等） |
| `test/` | 后端测试用例 |
| `patches/` `scripts/` | 补丁与运维脚本 |

## 说明

- 仓库包含后端/前端源码、DSH 插件源码，以及 KaTeX 字体、桌宠与预览图片、语音片段等静态资产；不含 `.env`、`node_modules`、运行时数据、`__pycache__` 缓存与内部专用插件。
- 完整可运行快照（含历史备份、模型缓存等未入库内容）见随附源码归档。
- 仅供学习与自用，对话数据与接口请以实际部署为准；不构成投资或任何使用建议。
