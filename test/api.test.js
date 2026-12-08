import './setup-env.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';
import { getStore, __resetStoreForTest } from '../server/store/index.js';
import { TEST_PORT, TEST_ORIGIN, TEST_PASSWORD } from './setup-env.js';
import { simulateRegistration, simulateAuthentication } from './helpers/webauthn-mock.js';
import { b64urlToBuf, bufToB64url } from '../server/lib/webauthn.js';

const BASE = `http://127.0.0.1:${TEST_PORT}`;

/** 极简 cookie jar：只处理单会话场景 */
function jar() {
  let cookie = '';
  return {
    get header() {
      return cookie ? { cookie } : {};
    },
    absorb(res) {
      const set = res.headers.getSetCookie?.() ?? [];
      for (const c of set) {
        const [pair] = c.split(';');
        const idx = pair.indexOf('=');
        const name = pair.slice(0, idx);
        const value = pair.slice(idx + 1);
        // Max-Age=0 表示清除
        if (/Max-Age=0/i.test(c) || value === '') {
          cookie = cookie
            .split('; ')
            .filter((p) => p && !p.startsWith(name + '='))
            .join('; ');
        } else {
          const others = cookie.split('; ').filter((p) => p && !p.startsWith(name + '='));
          cookie = [...others, `${name}=${value}`].filter(Boolean).join('; ');
        }
      }
    },
    get raw() {
      return cookie;
    },
  };
}

async function post(path, body, j) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(j?.header ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  j?.absorb(res);
  return res;
}
const json = (res) => res.json().catch(() => ({}));

let server;

before(async () => {
  __resetStoreForTest();
  server = createServer();
  await new Promise((resolve) => server.listen(TEST_PORT, '127.0.0.1', resolve));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('密码门与会话', () => {
  test('GET /api/auth 未登录：gateEnabled=true, authed=false', async () => {
    const res = await post('/api/auth', undefined, jar());
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { gateEnabled: true, authed: false });
  });

  test('受保护接口未登录返回 401', async () => {
    for (const path of ['/api/chat', '/api/exec']) {
      const res = await post(path, {}, jar());
      assert.equal(res.status, 401, `${path} 应要求登录`);
    }
  });

  test('错误密码返回 401，且不写 Cookie', async () => {
    const j = jar();
    const res = await post('/api/login', { password: 'wrong' }, j);
    assert.equal(res.status, 401);
    assert.equal((await json(res)).error, '访问密码不正确');
    assert.equal(j.raw, '', '登录失败不应下发会话');
  });

  test('正确密码返回 200 + httpOnly Cookie', async () => {
    const j = jar();
    const res = await post('/api/login', { password: TEST_PASSWORD }, j);
    assert.equal(res.status, 200);
    const setCookie = res.headers.getSetCookie()[0];
    assert.match(setCookie, /HttpOnly/i, '会话 Cookie 必须 httpOnly，否则 XSS 可直接窃取');
    assert.match(setCookie, /SameSite=Lax/i);
    assert.ok(j.raw.includes('ds_session='));
  });

  test('登录后 /api/auth 报告 authed=true', async () => {
    const j = jar();
    await post('/api/login', { password: TEST_PASSWORD }, j);
    const res = await post('/api/auth', undefined, j);
    assert.deepEqual(await json(res), { gateEnabled: true, authed: true });
  });

  test('退出后会话立即失效（服务端吊销，不只是清 Cookie）', async () => {
    const j = jar();
    await post('/api/login', { password: TEST_PASSWORD }, j);
    const token = j.raw.split('ds_session=')[1]?.split(';')[0];
    assert.ok(token);

    await post('/api/logout', {}, j);
    assert.equal(await getStore().then((s) => s.get('session:' + token)), null, 'Store 中的会话应被删除');

    // 拿旧 token 再用一次，必须被拒
    const res = await fetch(BASE + '/api/auth', {
      method: 'POST',
      headers: { cookie: `ds_session=${token}` },
    });
    assert.equal((await json(res)).authed, false);
  });

  test('伪造的会话 token 无效', async () => {
    const res = await fetch(BASE + '/api/auth', {
      method: 'POST',
      headers: { cookie: 'ds_session=forged-token-value' },
    });
    assert.equal((await json(res)).authed, false);
  });
});

describe('请求校验', () => {
  let j;
  before(async () => {
    j = jar();
    await post('/api/login', { password: TEST_PASSWORD }, j);
  });

  test('messages 为空返回 400', async () => {
    const res = await post('/api/chat', { model: 'deepseek-flash', messages: [] }, j);
    assert.equal(res.status, 400);
    assert.match((await json(res)).error, /不合法/);
  });

  test('缺少 model 返回 400', async () => {
    const res = await post('/api/chat', { messages: [{ role: 'user', content: 'hi' }] }, j);
    assert.equal(res.status, 400);
  });

  test('非法 JSON 返回 400', async () => {
    const res = await fetch(BASE + '/api/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...j.header },
      body: '{ 不是 JSON',
    });
    assert.equal(res.status, 400);
  });

  test('GET /api/chat 返回 405', async () => {
    const res = await fetch(BASE + '/api/chat', { headers: j.header });
    assert.equal(res.status, 405);
  });

  test('未知 API 返回 404 JSON', async () => {
    const res = await fetch(BASE + '/api/nonexistent', { headers: j.header });
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /application\/json/);
  });
});

describe('静态资源与 SPA 回退', () => {
  test('GET / 返回 index.html', async () => {
    const res = await fetch(BASE + '/', { headers: { accept: 'text/html' } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const body = await res.text();
    assert.match(body, /DeepSeek Studio/);
    assert.ok(!body.includes('__mr'), '千问办公品牌栏脚本应已剥离');
    assert.ok(!body.includes('mulepage'), '不应残留 mulepage 相关代码');
  });

  test('带哈希的静态资源使用 immutable 长缓存', async () => {
    const res = await fetch(BASE + '/assets/index-EDWJpwR1.js');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /immutable/);
  });

  test('index.html 使用 no-cache（否则发版后拿到旧壳）', async () => {
    const res = await fetch(BASE + '/index.html');
    assert.match(res.headers.get('cache-control'), /no-cache/);
  });

  test('目录穿越被拒绝', async () => {
    for (const p of ['/../../etc/passwd', '/..%2f..%2fserver%2fconfig.js', '/%2e%2e/.env']) {
      const res = await fetch(BASE + p);
      assert.ok(res.status === 404 || res.status === 400, `${p} 应被拒绝，实际 ${res.status}`);
      const text = await res.text();
      assert.ok(!text.includes('DEEPSEEK_API_KEY'), `${p} 泄露了敏感内容`);
    }
  });

  test('.env 无法通过 HTTP 读取', async () => {
    const res = await fetch(BASE + '/.env');
    assert.ok(res.status === 404 || res.status === 400);
  });

  test('缺失的静态资源返回 404 而非 index.html', async () => {
    const res = await fetch(BASE + '/assets/does-not-exist.js', { headers: { accept: 'text/html' } });
    assert.equal(res.status, 404, '若回退成 HTML，浏览器会把 HTML 当 JS 解析并报诡异错误');
  });

  test('安全响应头齐备', async () => {
    const res = await fetch(BASE + '/');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  });
});

describe('/api/exec 沙箱（HTTP 层）', () => {
  let j;
  before(async () => {
    j = jar();
    await post('/api/login', { password: TEST_PASSWORD }, j);
  });

  test('正常执行返回 ok/output/result', async () => {
    const res = await post('/api/exec', { code: 'console.log("hi"); 1+1' }, j);
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.equal(body.ok, true);
    assert.equal(body.output, 'hi');
    assert.equal(body.result, 2);
  });

  test('死循环超时而非挂死连接', async () => {
    const res = await post('/api/exec', { code: 'while(true){}' }, j);
    const body = await json(res);
    assert.equal(body.ok, false);
    assert.match(body.error, /超时/);
  });

  test('拿不到服务端 API Key', async () => {
    const res = await post('/api/exec', { code: 'process.env.DEEPSEEK_API_KEY' }, j);
    const body = await json(res);
    assert.equal(body.ok, false);
    assert.ok(!JSON.stringify(body).includes(process.env.DEEPSEEK_API_KEY), '响应中不得出现 Key');
  });

  test('空代码返回 400', async () => {
    const res = await post('/api/exec', { code: '' }, j);
    assert.equal(res.status, 400);
  });
});

describe('WebAuthn：注册受密码门保护', () => {
  test('未登录时 enroll/start 返回 401（否则可绕过密码门）', async () => {
    const res = await post('/api/webauthn/enroll/start', {}, jar());
    assert.equal(res.status, 401, '任何人都能注册自己的认证器 = 密码门形同虚设');
  });

  test('未登录时 enroll/finish 返回 401', async () => {
    const res = await post('/api/webauthn/enroll/finish', { challenge: 'x' }, jar());
    assert.equal(res.status, 401);
  });

  test('auth/start 公开可访问（这本身就是解锁入口）', async () => {
    const res = await post('/api/webauthn/auth/start', {}, jar());
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.ok(body.challenge, '应返回 challenge');
    assert.equal(body.rpId, 'localhost');
    assert.equal(typeof body.timeout, 'number');
  });
});

describe('WebAuthn：完整 ceremony', () => {
  let passwordJar;
  let bundle;
  let credId;
  let auth;

  before(async () => {
    passwordJar = jar();
    await post('/api/login', { password: TEST_PASSWORD }, passwordJar);
  });

  test('enroll/start 返回前端所需的完整字段', async () => {
    const res = await post('/api/webauthn/enroll/start', {}, passwordJar);
    assert.equal(res.status, 200);
    const body = await json(res);

    // 前端会直接把这些字段塞进 navigator.credentials.create
    assert.ok(body.challenge);
    assert.deepEqual(body.rp, { id: 'localhost', name: process.env.WEBAUTHN_RP_NAME });
    assert.ok(body.user.id && body.user.name && body.user.displayName);
    assert.ok(Array.isArray(body.pubKeyCredParams) && body.pubKeyCredParams.length > 0);
    assert.ok(body.pubKeyCredParams.every((p) => p.type === 'public-key' && typeof p.alg === 'number'));
    assert.equal(typeof body.timeout, 'number');

    // user.id 前端会做 base64url 解码，必须是合法编码
    assert.doesNotThrow(() => b64urlToBuf(body.user.id));
  });

  test('enroll/finish 完成注册并返回 bundle', async () => {
    const start = await json(await post('/api/webauthn/enroll/start', {}, passwordJar));
    const sim = simulateRegistration({ challenge: start.challenge, rpId: 'localhost', origin: TEST_ORIGIN });
    auth = sim.auth;
    credId = sim.credentialId;

    const res = await post('/api/webauthn/enroll/finish', sim.body, passwordJar);
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json().catch(() => ({}))));
    const body = await json(res);
    assert.ok(body.bundle);
    bundle = body.bundle;

    // 前端契约：split(".")[0] 必须是含 credId 的 base64url JSON
    const head = JSON.parse(b64urlToBuf(bundle.split('.')[0]).toString('utf8'));
    assert.equal(head.credId, bufToB64url(credId));
  });

  test('challenge 一次性消费：同一 challenge 不能重复注册', async () => {
    const start = await json(await post('/api/webauthn/enroll/start', {}, passwordJar));
    const sim = simulateRegistration({ challenge: start.challenge, rpId: 'localhost', origin: TEST_ORIGIN });
    const first = await post('/api/webauthn/enroll/finish', sim.body, passwordJar);
    assert.equal(first.status, 200);

    const again = await post('/api/webauthn/enroll/finish', sim.body, passwordJar);
    assert.equal(again.status, 401, '重放同一 challenge 必须被拒');
    assert.match((await json(again)).error, /过期或无效/);
  });

  test('退出后生物识别解锁能重新建立会话（前端不再调 /api/login）', async () => {
    const fresh = jar();
    // 先确认确实未登录
    assert.equal((await json(await post('/api/auth', undefined, fresh))).authed, false);

    const start = await json(await post('/api/webauthn/auth/start', {}, fresh));
    const sim = simulateAuthentication({
      bundle, challenge: start.challenge, auth, credentialId: credId,
      rpId: 'localhost', origin: TEST_ORIGIN, signCount: 2,
    });
    const res = await post('/api/webauthn/auth/finish', sim.body, fresh);
    assert.equal(res.status, 200, JSON.stringify(await json(res.clone())));
    assert.equal((await json(res)).ok, true);

    // 关键：auth/finish 必须自己下发会话，否则前端解锁后 /api/chat 仍 401
    assert.ok(fresh.raw.includes('ds_session='), '未下发会话 Cookie');
    assert.equal((await json(await post('/api/auth', undefined, fresh))).authed, true);

    const chat = await post('/api/chat', { model: 'deepseek-flash', messages: [] }, fresh);
    assert.equal(chat.status, 400, '应通过鉴权进入参数校验（400），而不是 401');
  });
});

describe('WebAuthn：攻击路径', () => {
  let bundle;
  let credId;
  let auth;

  before(async () => {
    const j = jar();
    await post('/api/login', { password: TEST_PASSWORD }, j);
    const start = await json(await post('/api/webauthn/enroll/start', {}, j));
    const sim = simulateRegistration({ challenge: start.challenge, rpId: 'localhost', origin: TEST_ORIGIN });
    auth = sim.auth;
    credId = sim.credentialId;
    bundle = (await json(await post('/api/webauthn/enroll/finish', sim.body, j))).bundle;
  });

  async function attempt(mutate) {
    const j = jar();
    const start = await json(await post('/api/webauthn/auth/start', {}, j));
    const sim = simulateAuthentication({
      bundle, challenge: start.challenge, auth, credentialId: credId,
      rpId: 'localhost', origin: TEST_ORIGIN, signCount: 9,
    });
    mutate(sim.body, start);
    const res = await post('/api/webauthn/auth/finish', sim.body, j);
    return { status: res.status, body: await json(res), jar: j };
  }

  test('篡改 bundle 载荷（换成攻击者的 credId）被拒', async () => {
    const forged = bufToB64url(Buffer.from(JSON.stringify({ v: 1, credId: 'attacker', rpId: 'localhost', alg: -7, jwk: {} })));
    const sig = bundle.split('.')[1];
    const r = await attempt((body) => { body.bundle = `${forged}.${sig}`; });
    assert.equal(r.status, 401);
    assert.equal(r.jar.raw, '', '不得下发会话');
  });

  test('origin 为攻击者域名时被拒', async () => {
    const j = jar();
    const start = await json(await post('/api/webauthn/auth/start', {}, j));
    const evil = simulateAuthentication({
      bundle, challenge: start.challenge, auth, credentialId: credId,
      rpId: 'localhost', origin: 'https://evil.example.com', signCount: 9,
    });
    const res = await post('/api/webauthn/auth/finish', evil.body, j);
    assert.equal(res.status, 400);
    assert.match((await json(res)).error, /origin 不被允许/);
  });

  test('UV 未置位（未做生物校验）被拒', async () => {
    const j = jar();
    const start = await json(await post('/api/webauthn/auth/start', {}, j));
    const { buildAuthData, buildClientData, signAssertion } = await import('./helpers/webauthn-mock.js');
    const authData = buildAuthData({ rpId: 'localhost', up: true, uv: false, at: false, signCount: 9 });
    const clientDataJSON = buildClientData({ type: 'webauthn.get', challenge: start.challenge, origin: TEST_ORIGIN });
    const signature = signAssertion(auth.privateKey, authData, clientDataJSON);
    const res = await post('/api/webauthn/auth/finish', {
      bundle, challenge: start.challenge, rawId: bufToB64url(credId),
      clientDataJSON: bufToB64url(clientDataJSON),
      authenticatorData: bufToB64url(authData),
      signature: bufToB64url(signature),
    }, j);
    assert.equal(res.status, 401);
    assert.match((await json(res)).error, /未通过生物识别/);
  });

  test('rawId 与 bundle 中 credId 不一致被拒', async () => {
    const r = await attempt((body) => { body.rawId = bufToB64url(Buffer.from('some-other-credential')); });
    assert.equal(r.status, 401);
  });

  test('认证 challenge 不能用于注册（类型隔离）', async () => {
    const j = jar();
    await post('/api/login', { password: TEST_PASSWORD }, j);
    const authStart = await json(await post('/api/webauthn/auth/start', {}, j));
    const sim = simulateRegistration({ challenge: authStart.challenge, rpId: 'localhost', origin: TEST_ORIGIN });
    const res = await post('/api/webauthn/enroll/finish', sim.body, j);
    assert.equal(res.status, 401);
    assert.match((await json(res)).error, /类型不匹配|过期或无效/);
  });

  test('重放同一次认证的完整请求体被拒', async () => {
    const j = jar();
    const start = await json(await post('/api/webauthn/auth/start', {}, j));
    const sim = simulateAuthentication({
      bundle, challenge: start.challenge, auth, credentialId: credId,
      rpId: 'localhost', origin: TEST_ORIGIN, signCount: 11,
    });
    const first = await post('/api/webauthn/auth/finish', sim.body, j);
    assert.equal(first.status, 200);

    const replay = await post('/api/webauthn/auth/finish', sim.body, jar());
    assert.equal(replay.status, 401, 'challenge 已被消费，重放必须失败');
  });

  test('签名被篡改被拒', async () => {
    const r = await attempt((body) => {
      const raw = b64urlToBuf(body.signature);
      raw[raw.length - 1] ^= 0xff;
      body.signature = bufToB64url(raw);
    });
    assert.equal(r.status, 401);
  });
});

describe('登录限流', () => {
  test('连续失败后返回 429', async () => {
    const max = Number(process.env.LOGIN_MAX_ATTEMPTS || 10);
    let last;
    // 上限 + 2 次，确保触发
    for (let i = 0; i < max + 2; i++) {
      last = await post('/api/login', { password: 'definitely-wrong' }, jar());
    }
    assert.equal(last.status, 429, '应触发限流');
    assert.match((await json(last)).error, /尝试次数过多/);
  });
});
