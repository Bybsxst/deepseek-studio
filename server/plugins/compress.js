import { handleCompress } from '../routes/compress.js';

/** 上下文压缩：把会话前段交给模型摘要，供前端替换长历史（需登录） */
export default {
  name: 'compress', displayName: '上下文压缩', type: 'route', version: '1.0.0',
  description: 'POST /api/compress，把长对话历史压缩成摘要',
  requires: ['auth', 'deepseek'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/compress', (req, res) => handleCompress(req, res));
  },
};
