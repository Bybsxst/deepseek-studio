import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { serveStatic, sendHtml, warmStaticCache } from '../lib/static.js';
import { sendError } from '../lib/http.js';
import { rewritePaths } from '../lib/base-path.js';

/** 静态资源：public 直出 + SPA 回退，作为终端模块排在路由链末尾 */
export default {
  name: 'static', displayName: '静态资源', type: 'ui', version: '1.0.0',
  description: 'public 目录直出 + SPA 导航回退 index.html',
  core: true,
  apply(ctx) {
    const publicDir = ctx.app.config.publicDir;
    const basePath = ctx.app.config.basePath || '';

    // 启动后后台预热 brotli/gzip 缓存，首个真实请求不用现场压
    ctx.on('ready', () => {
      warmStaticCache(publicDir)
        .then((n) => ctx.log('info', 'static.cache_warmed', { files: n }))
        .catch((err) => ctx.log('warn', 'static.cache_warm_failed', { detail: err?.message }));
    });

    ctx.route('*', '/', async (req, res, url) => {
      const pathname = url.pathname;
      if (pathname.startsWith('/api/')) return sendError(res, 404, `未知接口 ${pathname}`);

      // 首页交给 DSH 插件兼容层做 index 注入（片头、样式类插件就挂在这里）
      if ((pathname === '/' || pathname === '/index.html') && ctx.app.has('dsh')
        && (req.method === 'GET' || req.method === 'HEAD')) {
        try {
          const file = join(publicDir, 'index.html');
          const st = await stat(file);
          const raw = await readFile(file, 'utf8');
          const injected = await ctx.app.service('dsh').injectIndex(raw);
          // 子路径部署时把注入后的 HTML 也加上前缀（插件注入的脚本同样在 /test 下）
          const html = basePath ? rewritePaths(injected, basePath) : injected;
          // 注入结果随文件 mtime/size 变化，同时带上压缩与 ETag：
          // 之前这里直接 res.end(html)，163KB 明文每次重下，且没有协商缓存
          await sendHtml(req, res, {
            body: html,
            cacheKey: `${st.mtimeMs.toString(36)}-${st.size.toString(36)}-${html.length.toString(36)}${basePath ? `-bp${basePath}` : ''}`,
          });
          return;
        } catch (err) {
          ctx.log('warn', 'static.index_inject_failed', { detail: err?.message });
          // 注入失败就退回原始文件，绝不因为插件把首页打挂
        }
      }

      // 根路径按 index.html 处理，不看 Accept 头：
      // 之前 curl / 爬虫不带 Accept: text/html 时直接 404
      const target = pathname === '/' ? '/index.html' : pathname;

      const served = await serveStatic(req, res, { publicDir, urlPath: target, basePath });
      if (served) return;

      if (req.method === 'GET' || req.method === 'HEAD') {
        const acceptsHtml = String(req.headers.accept ?? '').includes('text/html');
        const looksLikeAsset = /\.[A-Za-z0-9]{1,6}$/.test(pathname);
        if (acceptsHtml && !looksLikeAsset) {
          const fb = await serveStatic(req, res, { publicDir, urlPath: '/index.html', basePath });
          if (fb) return;
        }
      }
      sendError(res, 404, '未找到资源');
    }, { prefix: true, auth: false });
  },
};
