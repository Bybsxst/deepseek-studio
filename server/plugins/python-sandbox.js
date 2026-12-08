import { handleExecPython } from '../routes/exec_python.js';

/** Python 沙箱：调用本机 python3 执行代码片段 */
export default {
  name: 'python-sandbox', displayName: 'Python 沙箱', type: 'route', version: '1.0.0',
  description: 'POST /api/exec/python，子进程执行 python3',
  requires: ['auth'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/exec/python', (req, res) => handleExecPython(req, res));
  },
};
