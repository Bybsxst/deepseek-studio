import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { readJsonBody, sendError, sendJson } from '../lib/http.js';

/**
 * 550C 开机片头模块。
 *
 * 片头素材来自开源项目 dsh-550c-boot（MIT，作者 Ziyang Song），
 * 原样放在 public/boot/550c.html，作为首屏动画播放一次。
 *
 * 两个档位：
 * - simple：只写 logo（约 3.6 秒），写完亮一下就进应用，默认
 * - full：完整 HUD 覆写流程（约 17.5 秒）
 * 档位写在 data/boot.json（{"mode":"simple"|"full"|"off"}），改完不用重启也行。
 *
 * GET /api/boot 返回播放参数；模块被卸下后此接口消失，前端即不播放。
 */

const CONFIG_PATH = join(process.cwd(), 'data', 'boot.json');
const DURATION = { simple: 3600, full: 17500 };

async function readMode() {
  try {
    const raw = await readFile(CONFIG_PATH, 'utf8');
    const cfg = JSON.parse(raw);
    if (cfg && ['simple', 'full', 'off'].includes(cfg.mode)) return cfg.mode;
  } catch (err) {
    if (err?.code !== 'ENOENT') return 'simple';
  }
  return 'simple';
}

export default {
  name: 'boot-splash',
  displayName: '550C 开机片头',
  type: 'route',
  version: '0.2.0',
  description: '首次打开播放 550C 片头动画，默认简易档，点击或 Esc 跳过',
  requires: [],
  toggleable: true,
  apply(ctx) {
    const bootPayload = (mode) => {
      if (mode === 'off') return { enabled: false, mode };
      // 子路径部署（BASE_PATH）下，前端会把这个 source 直接塞进 iframe，
      // JSON 不走 HTML 改写，所以这里按部署前缀生成
      const bp = ctx.app.config.basePath || '';
      const source = bp + (mode === 'full' ? '/boot/550c.html?mode=full' : '/boot/550c.html?mode=simple');
      return {
        enabled: true,
        mode,
        source,
        durationMs: DURATION[mode],
        name: mode === 'full' ? '550C · UAV-BS-07 OVERRIDE' : '550C · LOGO',
        credit: {
          repo: 'https://github.com/yannicksong0106/dsh-550c-boot',
          author: 'Ziyang Song',
          license: 'MIT',
        },
        rules: { once: 'session', skip: ['click', 'esc', 'touch'], respectReducedMotion: true },
      };
    };

    ctx.route('GET', '/api/boot', async (req, res) => {
      sendJson(res, 200, bootPayload(await readMode()));
    }, { auth: false });

    // 插件设置页写档位：simple / full / off。改完下一帧刷新就按新档位播。
    ctx.route('POST', '/api/boot', async (req, res) => {
      try {
        const body = await readJsonBody(req);
        const mode = body && body.mode;
        if (!['simple', 'full', 'off'].includes(mode)) {
          return sendError(res, 400, 'mode 只能是 simple / full / off');
        }
        await mkdir(join(process.cwd(), 'data'), { recursive: true });
        await writeFile(CONFIG_PATH, JSON.stringify({ mode }, null, 2) + '\n', 'utf8');
        sendJson(res, 200, { ok: true, ...bootPayload(mode) });
      } catch (err) {
        sendError(res, 500, '写入片头配置失败：' + (err && err.message ? err.message : 'unknown'));
      }
    });
  },
};
