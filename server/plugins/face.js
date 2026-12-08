import { handleFace } from '../routes/face.js';

/** 摄像头人脸：为 Via 等不支持 WebAuthn 的浏览器提供本机人脸解锁 */
export default {
  name: 'face', displayName: '摄像头人脸', type: 'route', version: '1.0.0',
  description: '/api/face/*，摄像头人脸注册与解锁',
  requires: ['auth'], toggleable: true,
  apply(ctx) {
    const handler = (req, res, url) => handleFace(req, res, url.pathname);
    ctx.route('GET', '/api/face/', handler, { prefix: true, auth: false });
    ctx.route('POST', '/api/face/', handler, { prefix: true, auth: false });
  },
};
