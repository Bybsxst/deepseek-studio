import { handleWebAuthn } from '../routes/webauthn.js';

/** 生物识别：WebAuthn 注册与解锁（需域名 + HTTPS） */
export default {
  name: 'webauthn', displayName: '生物识别', type: 'route', version: '1.0.0',
  description: 'WebAuthn 凭证注册与断言校验',
  requires: ['auth'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/webauthn/', (req, res, url) => handleWebAuthn(req, res, url.pathname),
      { prefix: true, auth: false });
  },
};
