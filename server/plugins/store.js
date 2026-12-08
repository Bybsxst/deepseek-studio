import { getStore } from '../store/index.js';

/** 存储模块：为其它模块提供 ctx.service('store')，驱动 file / memory 可替换。 */
export default {
  name: 'store',
  displayName: '存储',
  type: 'core',
  version: '1.0.0',
  description: '对话与凭证持久化，驱动可替换（file / memory）',
  core: true,
  async apply(ctx) {
    const store = await getStore();
    ctx.provide('store', store);
    ctx.log('info', 'store.ready', { driver: store.driver });
  },
};
