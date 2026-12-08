import { handleModels } from '../routes/models.js';

/** 模型列表：GET /api/models（公开，代理上游并缓存） */
export default {
  name: 'models', displayName: '模型列表', type: 'route', version: '1.0.0',
  description: 'GET /api/models，代理上游模型清单并缓存',
  requires: ['deepseek'], toggleable: true,
  apply(ctx) {
    ctx.route('GET', '/api/models', (req, res) => handleModels(req, res), { auth: false });
  },
};
