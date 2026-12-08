import { handleExec } from '../routes/exec.js';

/** JS 沙箱：在隔离进程里执行代码片段 */
export default {
  name: 'sandbox', displayName: 'JS 沙箱', type: 'route', version: '1.0.0',
  description: 'POST /api/exec，隔离进程执行 JS',
  requires: ['auth'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/exec', (req, res) => handleExec(req, res));
  },
};
