import { handleChat, handleChatStop, handleChatAnswer } from '../routes/chat.js';

/** 对话流：SSE 对话 + 中断，联网搜索与思考过程编排（需登录） */
export default {
  name: 'chat', displayName: '对话流', type: 'route', version: '1.0.0',
  description: '流式对话、思考过程、联网搜索注入、回答中断',
  requires: ['auth', 'deepseek'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/chat', (req, res) => handleChat(req, res));
    ctx.route('POST', '/api/chat/stop', (req, res) => handleChatStop(req, res));
    ctx.route('POST', '/api/chat/answer', (req, res) => handleChatAnswer(req, res));
  },
};
