import { sendError, sendJson, readJsonBody } from '../lib/http.js';
import { publicModule } from '../kernel/loader.js';

/**
 * 模块管理：把内核模块表暴露给前端，并支持运行时热插拔。
 * GET  /api/modules         模块清单与状态
 * POST /api/modules/toggle  { name, enabled }
 */
export default {
  name: 'modules-admin', displayName: '模块管理', type: 'core', version: '1.0.0',
  description: '模块清单查询与运行时热插拔接口',
  core: true,
  apply(ctx) {
    ctx.route('GET', '/api/modules', (req, res) => {
      const app = ctx.app;
      const modules = app.listModules().map(publicModule);
      sendJson(res, 200, {
        modules,
        summary: {
          total: modules.length,
          ready: modules.filter((m) => m.status === 'ready').length,
          blocked: modules.filter((m) => m.status === 'blocked').length,
          failed: modules.filter((m) => m.status === 'failed').length,
          disabled: modules.filter((m) => m.status === 'disabled').length,
          routes: app.routes.length,
          services: [...app.services.keys()],
          uptimeMs: Date.now() - app.startedAt,
        },
      });
    });

    ctx.route('POST', '/api/modules/toggle', async (req, res) => {
      const app = ctx.app;
      let body;
      try {
        body = await readJsonBody(req, res, { limitBytes: 4096 });
      } catch (err) {
        return sendError(res, err?.status ?? 400, err?.message ?? '请求体解析失败');
      }
      const name = String(body?.name ?? '');
      const enabled = Boolean(body?.enabled);
      if (!name) return sendError(res, 400, '缺少模块名');

      const record = app.record(name);
      if (!record) return sendError(res, 404, `模块 ${name} 不存在`);
      if (!record.toggleable) return sendError(res, 403, `模块 ${name} 不允许运行时启停`);
      if ((record.status === 'ready') === enabled) {
        return sendJson(res, 200, { ok: true, module: publicModule(record), unchanged: true });
      }
      try {
        if (enabled) await app.remount(name);
        else await app.unmount(name);
      } catch (err) {
        return sendError(res, err.status ?? 500, err.message);
      }
      sendJson(res, 200, { ok: true, module: publicModule(app.record(name)) });
    });
  },
};
