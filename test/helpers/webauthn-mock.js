/**
 * 测试专用的最小 CBOR 编码器 + WebAuthn 认证器模拟器。
 *
 * 生产代码只 decode 不 encode，所以编码器放在测试侧，
 * 目的是构造出结构真实的 attestationObject / authenticatorData，
 * 让服务端的解析与验签逻辑得到端到端验证，而不是只测「不崩」。
 */
import { generateKeyPairSync, createHash, sign as cryptoSign, createPublicKey } from 'node:crypto';
import { rpIdHash, bufToB64url } from '../../server/lib/webauthn.js';

// ---------------------------------------------------------------------------
// 最小 CBOR 编码
// ---------------------------------------------------------------------------

function head(major, value) {
  const m = major << 5;
  if (value < 24) return Buffer.from([m | value]);
  if (value < 0x100) return Buffer.from([m | 24, value]);
  if (value < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = m | 25;
    b.writeUInt16BE(value, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = m | 26;
  b.writeUInt32BE(value, 1);
  return b;
}

export function encodeCbor(value) {
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') {
    const b = Buffer.from(value, 'utf8');
    return Buffer.concat([head(3, b.length), b]);
  }
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === 'boolean') return Buffer.from([value ? 0xf5 : 0xf4]);
  if (value === null) return Buffer.from([0xf6]);
  if (Array.isArray(value)) {
    return Buffer.concat([head(4, value.length), ...value.map(encodeCbor)]);
  }
  if (value instanceof Map) {
    const parts = [head(5, value.size)];
    for (const [k, v] of value) parts.push(encodeCbor(k), encodeCbor(v));
    return Buffer.concat(parts);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    const parts = [head(5, entries.length)];
    for (const [k, v] of entries) parts.push(encodeCbor(k), encodeCbor(v));
    return Buffer.concat(parts);
  }
  throw new TypeError(`测试编码器不支持的类型: ${typeof value}`);
}

// ---------------------------------------------------------------------------
// 认证器模拟
// ---------------------------------------------------------------------------

/** 生成 P-256 密钥对，并返回其 COSE key（CBOR Map）与 JWK */
export function makeAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });

  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');

  // COSE: {1:kty=2(EC2), 3:alg=-7(ES256), -1:crv=1(P-256), -2:x, -3:y}
  const cose = new Map([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, x],
    [-3, y],
  ]);

  return { privateKey, publicKey, jwk, cose, coseBytes: encodeCbor(cose) };
}

/**
 * 构造 authenticatorData。
 * @param {object} o
 * @param {string} o.rpId
 * @param {boolean} [o.up] 用户在场
 * @param {boolean} [o.uv] 用户校验（生物识别）
 * @param {boolean} [o.at] 含 attestedCredentialData
 * @param {number} [o.signCount]
 * @param {Buffer} [o.credentialId]
 * @param {Buffer} [o.coseBytes]
 */
export function buildAuthData({
  rpId = 'localhost',
  up = true,
  uv = true,
  at = false,
  signCount = 0,
  credentialId,
  coseBytes,
}) {
  let flags = 0;
  if (up) flags |= 0x01;
  if (uv) flags |= 0x04;
  if (at) flags |= 0x40;

  const parts = [rpIdHash(rpId), Buffer.from([flags])];
  const sc = Buffer.alloc(4);
  sc.writeUInt32BE(signCount, 0);
  parts.push(sc);

  if (at) {
    if (!credentialId || !coseBytes) throw new Error('at=true 需要 credentialId 与 coseBytes');
    parts.push(Buffer.alloc(16)); // aaguid
    const len = Buffer.alloc(2);
    len.writeUInt16BE(credentialId.length, 0);
    parts.push(len, credentialId, coseBytes);
  }
  return Buffer.concat(parts);
}

export function buildAttestationObject(authData) {
  return encodeCbor(
    new Map([
      ['fmt', 'none'],
      ['attStmt', new Map()],
      ['authData', authData],
    ]),
  );
}

export function buildClientData({ type, challenge, origin, crossOrigin = false }) {
  return Buffer.from(
    JSON.stringify({ type, challenge, origin, crossOrigin }),
    'utf8',
  );
}

/** 按 WebAuthn 规范签名：authData || SHA-256(clientDataJSON) */
export function signAssertion(privateKey, authData, clientDataJSON) {
  const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
  const signed = Buffer.concat([authData, clientDataHash]);
  // WebAuthn 的 ES256 签名是 raw R||S（IEEE P1363），不是 DER
  return cryptoSign('sha256', signed, { key: privateKey, dsaEncoding: 'ieee-p1363' });
}

/** 完整模拟一次注册 ceremony，返回 finish 所需的请求体 */
export function simulateRegistration({ challenge, rpId = 'localhost', origin }) {
  const auth = makeAuthenticator();
  const credentialId = Buffer.from(`cred-${Date.now()}-${Math.random().toString(36).slice(2)}`, 'utf8');
  const authData = buildAuthData({ rpId, up: true, uv: true, at: true, signCount: 1, credentialId, coseBytes: auth.coseBytes });
  const clientDataJSON = buildClientData({ type: 'webauthn.create', challenge, origin });
  const attestationObject = buildAttestationObject(authData);

  return {
    auth,
    credentialId,
    body: {
      challenge,
      rawId: bufToB64url(credentialId),
      clientDataJSON: bufToB64url(clientDataJSON),
      attestationObject: bufToB64url(attestationObject),
    },
  };
}

/** 完整模拟一次认证 ceremony，返回 finish 所需的请求体 */
export function simulateAuthentication({ bundle, challenge, auth, credentialId, rpId = 'localhost', origin, signCount = 2, uv = true }) {
  const authData = buildAuthData({ rpId, up: true, uv, at: false, signCount });
  const clientDataJSON = buildClientData({ type: 'webauthn.get', challenge, origin });
  const signature = signAssertion(auth.privateKey, authData, clientDataJSON);

  return {
    body: {
      bundle,
      challenge,
      rawId: bufToB64url(credentialId),
      clientDataJSON: bufToB64url(clientDataJSON),
      authenticatorData: bufToB64url(authData),
      signature: bufToB64url(signature),
    },
  };
}

export { createPublicKey };
