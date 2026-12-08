import { handleSuggestions } from '../routes/suggestions.js';

/** 推荐问题：新对话页面动态生成示例提问 */
export default {
  name: 'suggestions', displayName: '推荐问题', type: 'route', version: '1.0.0',
  description: 'POST /api/suggestions，生成 4 条不同方向的示例提问',
  requires: ['auth', 'deepseek'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/suggestions', (req, res) => handleSuggestions(req, res));
  },
};
