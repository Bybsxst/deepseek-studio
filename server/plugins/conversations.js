import { handleConversations } from '../routes/conversations.js';

/** 会话模块：列表与单条会话的增删改查（需登录） */
export default {
  name: 'conversations', displayName: '会话管理', type: 'route', version: '1.0.0',
  description: 'GET /api/conversations 及其子路径，会话列表与详情',
  requires: ['auth', 'store'], toggleable: true,
  apply(ctx) {
    ctx.route('*', '/api/conversations', (req, res, url) => handleConversations(req, res, url),
      { prefix: true });
  },
};
