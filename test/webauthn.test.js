import './setup-env.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPublicKey, createHash, createHmac, verify as cryptoVerify } from 'node:crypto';
import {
  b64urlToBuf,
  bufToB64url,
  parseAuthData,
  coseToJwk,
  verifyClientData,
  verifyAssertionSignature,
  signBundle,
  verifyBundle,
  rpIdHash,
  allowedOrigins,
} from '../server/lib/webauthn.js';
import { decodeCbor } from '../server/lib/cbor.js';
import {
  makeAuthenticator,
  buildAuthData,
  buildAttestationObject,
  buildClientData,
  signAssertion,
} from './helpers/webauthn-mock.js';

const ORIGIN = allowedOrigins()[0];

describe('base64url 编解码', () => {
  test('往返无损', () => {
    const buf = Buffer.from([0, 1, 250, 255, 128, 63]);
    assert.deepEqual(b64urlToBuf(bufToB64url(buf)), buf);
  });

  test('输出不含 + / = （前端直接塞进 URL 与 JSON）', () => {
    const s = bufToB64url(Buffer.from([0xfb, 0xff, 0xfe]));
    assert.ok(!/[+/=]/.test(s), `含非法字符: ${s}`);
  });

  test('解码时补齐缺失的 padding', () => {
    assert.deepEqual(b64urlToBuf('AA'), Buffer.from([0]));
  });
});

describe('authData 解析', () => {
  test('注册态（AT 置位）能解出 credentialId 与 COSE 公钥', () => {
    const auth = makeAuthenticator();
    const credId = Buffer.from('test-credential-id');
    const authData = buildAuthData({
      rpId: 'localhost', up: true, uv: true, at: true, signCount: 7,
      credentialId: credId, coseBytes: auth.coseBytes,
    });

    const parsed = parseAuthData(authData);
    assert.equal(parsed.flags.up, true);
    assert.equal(parsed.flags.uv, true);
    assert.equal(parsed.flags.at, true);
    assert.equal(parsed.signCount, 7);
    assert.deepEqual(parsed.rpIdHash, rpIdHash('localhost'));
    assert.deepEqual(parsed.attested.credentialId, credId);

    const reDecoded = decodeCbor(parsed.attested.credentialPublicKeyCbor);
    assert.equal(reDecoded.get(1), 2, 'kty 应为 EC2');
    assert.equal(reDecoded.get(3), -7, 'alg 应为 ES256');
  });

  test('公钥后紧跟 extensions 时仍能切出正确边界', () => {
    const auth = makeAuthenticator();
    const base = buildAuthData({
      rpId: 'localhost', at: true, signCount: 0,
      credentialId: Buffer.from('cred-x'), coseBytes: auth.coseBytes,
    });
    // 追加一段 extensions：CBOR {"loc":1}
    const withExt = Buffer.concat([base, Buffer.from('a1636c6f6301', 'hex')]);

    const parsed = parseAuthData(withExt);
    assert.deepEqual(parsed.attested.credentialPublicKeyCbor, auth.coseBytes, '应恰好切出公钥，不含 extensions');
  });

  test('认证态（AT 未置位）无 attested 字段', () => {
    const authData = buildAuthData({ rpId: 'localhost', up: true, uv: true, at: false, signCount: 3 });
    const parsed = parseAuthData(authData);
    assert.equal(parsed.attested, null);
    assert.equal(parsed.signCount, 3);
  });

  test('UV 未置位时必须解析为 false（否则等于放过未做生物校验的断言）', () => {
    const authData = buildAuthData({ rpId: 'localhost', up: true, uv: false, at: false });
    const parsed = parseAuthData(authData);
    assert.equal(parsed.flags.up, true);
    assert.equal(parsed.flags.uv, false);
  });

  test('长度不足 37 字节直接拒绝', () => {
    assert.throws(() => parseAuthData(Buffer.alloc(10)), /长度不足/);
  });

  test('credentialId 长度字段被篡改时拒绝', () => {
    const auth = makeAuthenticator();
    const authData = buildAuthData({
      rpId: 'localhost', at: true,
      credentialId: Buffer.from('short'), coseBytes: auth.coseBytes,
    });
    authData.writeUInt16BE(5000, 37 + 16); // 把 credIdLen 改成远大于实际
    assert.throws(() => parseAuthData(authData), /credentialId 长度非法或被截断/);
  });
});

describe('COSE → JWK', () => {
  test('P-256 公钥可被 node:crypto 导入', () => {
    const auth = makeAuthenticator();
    const jwk = coseToJwk(auth.cose);
    assert.equal(jwk.kty, 'EC');
    assert.equal(jwk.crv, 'P-256');
    assert.equal(jwk.alg, 'ES256');

    const imported = createPublicKey({ key: jwk, format: 'jwk' });
    assert.equal(imported.asymmetricKeyType, 'ec');
  });

  test('x / y 坐标与原始 JWK 一致', () => {
    const auth = makeAuthenticator();
    const jwk = coseToJwk(auth.cose);
    assert.equal(jwk.x, auth.jwk.x);
    assert.equal(jwk.y, auth.jwk.y);
  });

  test('非 Map 输入被拒绝', () => {
    assert.throws(() => coseToJwk({ 1: 2 }), /不是 CBOR 映射/);
  });

  test('不支持的曲线被拒绝', () => {
    const bad = new Map([[1, 2], [3, -7], [-1, 2], [-2, Buffer.alloc(32)], [-3, Buffer.alloc(32)]]);
    assert.throws(() => coseToJwk(bad), /仅支持 P-256/);
  });

  test('不支持的算法被拒绝', () => {
    const bad = new Map([[1, 2], [3, -999], [-1, 1], [-2, Buffer.alloc(32)], [-3, Buffer.alloc(32)]]);
    assert.throws(() => coseToJwk(bad), /不支持的签名算法/);
  });
});

describe('clientDataJSON 校验', () => {
  const challenge = bufToB64url(Buffer.alloc(32, 9));

  test('合法数据通过', () => {
    const cd = buildClientData({ type: 'webauthn.get', challenge, origin: ORIGIN });
    assert.doesNotThrow(() => verifyClientData(cd, { type: 'webauthn.get', challengeB64: challenge }));
  });

  test('type 不匹配被拒绝（拿注册数据冒充认证）', () => {
    const cd = buildClientData({ type: 'webauthn.create', challenge, origin: ORIGIN });
    assert.throws(
      () => verifyClientData(cd, { type: 'webauthn.get', challengeB64: challenge }),
      /clientData\.type 不匹配/,
    );
  });

  test('challenge 不匹配被拒绝（防重放）', () => {
    const cd = buildClientData({ type: 'webauthn.get', challenge, origin: ORIGIN });
    const other = bufToB64url(Buffer.alloc(32, 1));
    assert.throws(
      () => verifyClientData(cd, { type: 'webauthn.get', challengeB64: other }),
      /challenge 不匹配/,
    );
  });

  test('origin 不在白名单被拒绝（防跨站钓鱼）', () => {
    const cd = buildClientData({ type: 'webauthn.get', challenge, origin: 'https://evil.example.com' });
    assert.throws(
      () => verifyClientData(cd, { type: 'webauthn.get', challengeB64: challenge }),
      /origin 不被允许/,
    );
  });

  test('非 JSON 数据被拒绝', () => {
    assert.throws(
      () => verifyClientData(Buffer.from('not json'), { type: 'webauthn.get', challengeB64: challenge }),
      /不是合法 JSON/,
    );
  });
});

describe('bundle 签发与校验', () => {
  const auth = makeAuthenticator();
  const jwk = { kty: 'EC', crv: 'P-256', x: auth.jwk.x, y: auth.jwk.y };

  test('往返：第 0 段可解析为含 credId 的 JSON（前端硬依赖此格式）', () => {
    const bundle = signBundle({ credId: 'abc123', rpId: 'localhost', alg: -7, jwk });
    const [head] = bundle.split('.');
    const parsed = JSON.parse(b64urlToBuf(head).toString('utf8'));
    assert.equal(parsed.credId, 'abc123', '前端用 split(".")[0] 取 credId 构造 allowCredentials');
    assert.equal(verifyBundle(bundle).credId, 'abc123');
  });

  test('载荷被篡改后签名校验失败', () => {
    const bundle = signBundle({ credId: 'abc123', rpId: 'localhost', alg: -7, jwk });
    const [, sig] = bundle.split('.');
    const forgedHead = bufToB64url(
      Buffer.from(JSON.stringify({ v: 1, credId: 'attacker', rpId: 'localhost', alg: -7, jwk })),
    );
    assert.throws(() => verifyBundle(`${forgedHead}.${sig}`), /签名校验失败/);
  });

  test('签名被篡改后校验失败', () => {
    const bundle = signBundle({ credId: 'abc', rpId: 'localhost', alg: -7, jwk });
    const [head, sig] = bundle.split('.');
    const tampered = sig.slice(0, -2) + (sig.endsWith('A') ? 'BB' : 'AA');
    assert.throws(() => verifyBundle(`${head}.${tampered}`), /签名校验失败/);
  });

  test('格式非法被拒绝', () => {
    assert.throws(() => verifyBundle('nodothere'), /格式非法/);
    assert.throws(() => verifyBundle(''), /格式非法/);
    assert.throws(() => verifyBundle('a.'), /格式非法/);
  });

  test('载荷缺少 credId 被拒绝', () => {
    const head = bufToB64url(Buffer.from(JSON.stringify({ v: 1 })));
    const sig = bufToB64url(
      createHmac('sha256', process.env.WEBAUTHN_SECRET).update(head).digest(),
    );
    assert.throws(() => verifyBundle(`${head}.${sig}`), /缺少 credId/);
  });
});

describe('断言验签', () => {
  const auth = makeAuthenticator();
  const jwk = { kty: 'EC', crv: 'P-256', x: auth.jwk.x, y: auth.jwk.y };

  function makeAssertion({ key = auth.privateKey, uv = true } = {}) {
    const authData = buildAuthData({ rpId: 'localhost', up: true, uv, at: false, signCount: 5 });
    const clientDataJSON = buildClientData({
      type: 'webauthn.get',
      challenge: bufToB64url(Buffer.alloc(32, 3)),
      origin: ORIGIN,
    });
    return { authData, clientDataJSON, signature: signAssertion(key, authData, clientDataJSON) };
  }

  const doVerify = (a, override = {}) =>
    verifyAssertionSignature({
      authDataRaw: a.authData,
      clientDataJSON: a.clientDataJSON,
      signature: a.signature,
      jwk,
      alg: -7,
      ...override,
    });

  test('正确签名通过', () => {
    assert.equal(doVerify(makeAssertion()), true);
  });

  test('用另一把私钥签名则失败（凭证不可伪造）', () => {
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    assert.equal(doVerify(makeAssertion({ key: other.privateKey })), false);
  });

  test('authData 的 signCount 被篡改则失败', () => {
    const a = makeAssertion();
    const tampered = Buffer.from(a.authData);
    tampered.writeUInt32BE(999, 33); // signCount 位于 33..36
    assert.equal(doVerify(a, { authDataRaw: tampered }), false);
  });

  test('authData 的 rpIdHash 被篡改则失败（不可冒充其他站点）', () => {
    const a = makeAssertion();
    const tampered = Buffer.from(a.authData);
    tampered[0] ^= 0xff; // rpIdHash 首字节
    assert.equal(doVerify(a, { authDataRaw: tampered }), false);
  });

  test('authData 的标志位被篡改则验签失败（不可事后伪造 UP/UV）', async () => {
    // 注意职责边界：verifyAssertionSignature 只负责密码学真伪，
    // 「必须 UV=1」是业务规则，由 /api/webauthn/auth/finish 路由校验（见 api.test.js）。
    // 因此以 uv=false 正常签名的断言，签名本身是有效的：
    const noUv = makeAssertion({ uv: false });
    assert.equal(doVerify(noUv), true, '真实签名的 uv=false 断言应验签通过，再由业务层拒绝');

    // 但签名之后再去改标志位，必须导致验签失败
    const tampered = Buffer.from(noUv.authData);
    assert.equal(tampered[32] & 0x04, 0, '前置条件：UV 位此时应为 0');
    tampered[32] |= 0x04; // 事后强行打开 UV 位
    assert.equal(doVerify(noUv, { authDataRaw: tampered }), false, '篡改标志位必须验签失败');
  });

  test('clientDataJSON 被篡改则失败', () => {
    const a = makeAssertion();
    const tampered = Buffer.from(a.clientDataJSON);
    tampered[tampered.length - 2] ^= 0xff;
    assert.equal(doVerify(a, { clientDataJSON: tampered }), false);
  });

  test('签名基数据确为 authData || SHA256(clientDataJSON)', () => {
    const a = makeAssertion();
    const signed = Buffer.concat([a.authData, createHash('sha256').update(a.clientDataJSON).digest()]);
    const ok = cryptoVerify(
      'sha256',
      signed,
      { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      a.signature,
    );
    assert.equal(ok, true, '与 WebAuthn 规范一致，说明实现没有用错基数据顺序');
  });

  test('不支持的算法被拒绝', () => {
    assert.throws(() => doVerify(makeAssertion(), { alg: -999 }), /不支持的签名算法/);
  });
});

describe('attestationObject 解析', () => {
  test('fmt=none 的注册对象可被正确解析', () => {
    const auth = makeAuthenticator();
    const credId = Buffer.from('cred-attest');
    const authData = buildAuthData({
      rpId: 'localhost', at: true, signCount: 1,
      credentialId: credId, coseBytes: auth.coseBytes,
    });
    const decoded = decodeCbor(buildAttestationObject(authData));

    assert.ok(decoded instanceof Map);
    assert.equal(decoded.get('fmt'), 'none');
    assert.deepEqual(decoded.get('authData'), authData);
    assert.deepEqual(parseAuthData(decoded.get('authData')).attested.credentialId, credId);
  });
});
