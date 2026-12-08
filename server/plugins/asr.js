import { handleAsr } from '../routes/asr.js';

/** 语音识别：接收前端录音并转写 */
export default {
  name: 'asr', displayName: '语音识别', type: 'route', version: '1.0.0',
  description: 'POST /api/asr，语音转文字',
  requires: ['auth'], toggleable: true,
  apply(ctx) {
    ctx.route('POST', '/api/asr', (req, res) => handleAsr(req, res));
  },
};
