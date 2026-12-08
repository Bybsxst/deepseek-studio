import { handleApk } from '../routes/apk.js';

/** APK MCP：上传 APK 后由本地静态分析服务提供逆向工具（需登录） */
export default {
  name: 'apk-mcp', displayName: 'APK MCP', type: 'route', version: '1.0.0',
  description: '/api/apk/*，上传 APK 并做包信息/Manifest/权限/组件/Dex/资源/SO/证书分析',
  requires: ['auth'], toggleable: true,
  apply(ctx) {
    const handler = (req, res, url) => handleApk(req, res, url.pathname, url);
    ctx.route('GET', '/api/apk/', handler, { prefix: true });
    ctx.route('POST', '/api/apk/', handler, { prefix: true });
  },
};
