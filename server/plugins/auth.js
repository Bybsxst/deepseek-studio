import {
  gateEnabled,
  issueSession,
  requireAuth,
  resolveSession,
  handleAuth,
  handleLogin,
  handleLogout,
} from '../routes/auth.js';

/** 鉴权模块：密码门禁 + 会话签发，内核必需，不可热卸载。 */
export default {
  name: 'auth',
  displayName: '鉴权门禁',
  type: 'core',
  version: '1.0.0',
  description: '访问密码校验、会话 cookie 签发与校验',
  core: true,
  apply(ctx) {
    ctx.provide('auth', { gateEnabled, requireAuth, issueSession, resolveSession });
    ctx.route('POST', '/api/auth', (req, res) => handleAuth(req, res), { auth: false });
    ctx.route('POST', '/api/login', (req, res) => handleLogin(req, res), { auth: false });
    ctx.route('POST', '/api/logout', (req, res) => handleLogout(req, res), { auth: false });
  },
};
