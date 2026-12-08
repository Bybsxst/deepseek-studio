import * as ds from '../lib/deepseek.js';

/** 模型适配模块：上游对话 / 搜索 / 余额 / 单次补全，换上游只换这一个模块。 */
export default {
  name: 'deepseek',
  displayName: '模型适配',
  type: 'service',
  version: '1.0.0',
  description: '上游对话、联网搜索、余额查询、单次补全',
  core: true,
  apply(ctx) {
    ctx.provide('deepseek', ds);
  },
};
