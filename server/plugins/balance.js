import { handleBalance } from '../routes/balance.js';

/** 余额查询：代理上游账户余额，供右下角用量面板使用 */
export default {
  name: 'balance', displayName: '余额查询', type: 'route', version: '1.0.0',
  description: 'GET /api/balance，代理上游余额接口',
  requires: ['auth', 'deepseek'], toggleable: true,
  apply(ctx) {
    ctx.route('GET', '/api/balance', (req, res) => handleBalance(req, res));
  },
};
