import { handleDrawEnhance } from '../routes/draw.js';

/** 绘图模块：把用户输入扩写成绘图提示词（需登录） */
export default {
  name: 'draw', displayName: '绘图增强', type: 'route', version: '1.0.0',
  description: 'POST /api/draw/enhance，绘图提示词扩写',
  requires: ['auth', 'deepseek'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/draw/enhance', (req, res) => handleDrawEnhance(req, res));
  },
};
