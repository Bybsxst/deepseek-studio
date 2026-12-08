/**
 * 内核桥：让路由模块能拿到 DSH 宿主（工具表、提示词贡献、llm 瀑布）。
 *
 * 直接 import dsh-plugins.js 会形成循环依赖（它又依赖 chat 需要的模块），
 * 所以这里只放一个句柄：dsh 模块 apply 时登记，对话路由按需读取。
 */
let dshService = null;

export function setDshService(service) {
  dshService = service;
}

export function getDshService() {
  return dshService;
}
