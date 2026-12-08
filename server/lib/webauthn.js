import { createHmac, createPublicKey, createHash, verify as cryptoVerify, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { decodeCborWithLength, CborError } from './cbor.js';

/**
 * WebAuthn 服务端核心：authData 解析、COSE 公钥转换、断言验签、bundle 签发与校验。
 *
 * 前端契约（逆向自打包产物）：
 *  - 所有二进制字段均为 base64url（无 padding）
 *  - enroll/finish 返回的 bundle，前端只解析 bundle.split(".")[0]，
 *    要求其 base64url 解码后是含 credId 的 JSON；其余段由本模块定义
 *  - auth/start 需要返回 {challenge, rpId, timeout}
 */

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------

export function b64urlToBuf(input) {
  if (typeof input !== 'string') throw new TypeError('base64url 输入必须是字符串');
  const s = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s + pad, 'base64');
}

export function bufToB64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------------------------------------------------------------------------
// COSE
// ---------------------------------------------------------------------------

/** COSE key 的整数标签 */
const COSE = {
  KTY: 1,
  ALG: 3,
  CRV: -1,
  X: -2,
  Y: -3,
  N: -1, // RSA 的 n 与 EC 的 crv 同号，按 kty 区分语义
  E: -2, // RSA 的 e 与 EC 的 x 同号，按 kty 区分语义
};

const KTY = { OKP: 1, EC2: 2, RSA: 3 };
const ALG_NAME = {
  '-7': { name: 'ES256', hash: 'sha256', dsaEncoding: 'ieee-p1363' },
  '-8': { name: 'EdDSA', hash: null },
  '-35': { name: 'ES384', hash: 'sha384', dsaEncoding: 'ieee-p1363' },
  '-36': { name: 'ES512', hash: 'sha512', dsaEncoding: 'ieee-p1363' },
  '-37': { name: 'PS256', hash: 'sha256', padding: 6 /* RSA_PKCS1_PSS_PADDING */ },
  '-257': { name: 'RS256', hash: 'sha256' },
  '-258': { name: 'RS384', hash: 'sha384' },
  '-259': { name: 'RS512', hash: 'sha512' },
};

/** 注册时向浏览器声明支持的算法，顺序即偏好 */
export const PUB_KEY_CRED_PARAMS = [
  { type: 'public-key', alg: -7 }, // ES256，安卓/苹果平台认证器最常见
  { type: 'public-key', alg: -257 }, // RS256
  { type: 'public-key', alg: -8 }, // EdDSA
];

/**
 * COSE key（CBOR Map）-> JWK。
 * @param {Map} cose
 */
export function coseToJwk(cose) {
  if (!(cose instanceof Map)) throw new CborError('COSE key 不是 CBOR 映射');
  const kty = cose.get(COSE.KTY);
  const alg = cose.get(COSE.ALG);
  if (!ALG_NAME[String(alg)]) {
    throw new WebAuthnError(`不支持的签名算法 alg=${alg}`);
  }

  if (kty === KTY.EC2) {
    const crv = cose.get(COSE.CRV);
    if (crv !== 1) throw new WebAuthnError(`仅支持 P-256 曲线，收到 crv=${crv}`);
    const x = cose.get(COSE.X);
    const y = cose.get(COSE.Y);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y)) throw new WebAuthnError('EC2 公钥缺少 x/y 坐标');
    return { kty: 'EC', crv: 'P-256', x: bufToB64url(x), y: bufToB64url(y), alg: ALG_NAME[String(alg)].name, ext: true };
  }

  if (kty === KTY.RSA) {
    const n = cose.get(COSE.N);
    const e = cose.get(COSE.E);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) throw new WebAuthnError('RSA 公钥缺少 n/e');
    // 必须校验模长与指数：不校验时 e=1 的密钥可自行伪造任意签名，
    // 相当于注册完就拥有一个永久免密后门。
    if (n.length < 256) throw new WebAuthnError(`RSA 模长过短（${n.length} 字节，至少 2048 位）`);
    if (n.length > 1024) throw new WebAuthnError('RSA 模长过长');
    const eNum = e.length <= 4 ? e.readUIntBE(0, e.length) : -1;
    if (eNum !== 65537 && eNum !== 3) throw new WebAuthnError(`不接受的 RSA 公钥指数：${eNum}`);
    return { kty: 'RSA', n: bufToB64url(n), e: bufToB64url(e), alg: ALG_NAME[String(alg)].name, ext: true };
  }

  if (kty === KTY.OKP) {
    const crv = cose.get(COSE.CRV);
    if (crv !== 6) throw new WebAuthnError(`仅支持 Ed25519，收到 crv=${crv}`);
    const x = cose.get(COSE.X);
    if (!Buffer.isBuffer(x)) throw new WebAuthnError('OKP 公钥缺少 x');
    return { kty: 'OKP', crv: 'Ed25519', x: bufToB64url(x), alg: ALG_NAME[String(alg)].name, ext: true };
  }

  throw new WebAuthnError(`不支持的密钥类型 kty=${kty}`);
}

export class WebAuthnError extends Error {
  constructor(message, { status = 400 } = {}) {
    super(message);
    this.name = 'WebAuthnError';
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// authData 解析
// ---------------------------------------------------------------------------

const FLAG = { UP: 0x01, UV: 0x04, AT: 0x40, ED: 0x80 };

/**
 * 解析 authenticatorData。
 * 结构：rpIdHash(32) | flags(1) | signCount(4) | [attestedCredentialData] | [extensions]
 *
 * @param {Buffer} buf
 * @returns {{rpIdHash:Buffer, flags:object, signCount:number, attested:null|{aaguid:Buffer, credentialId:Buffer, credentialPublicKeyCbor:Buffer, cose:Map}}}
 */
export function parseAuthData(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 37) {
    throw new WebAuthnError('authenticatorData 长度不足 37 字节');
  }
  const rpIdHash = buf.subarray(0, 32);
  const flagsByte = buf[32];
  const signCount = buf.readUInt32BE(33);
  const flags = {
    up: Boolean(flagsByte & FLAG.UP),
    uv: Boolean(flagsByte & FLAG.UV),
    at: Boolean(flagsByte & FLAG.AT),
    ed: Boolean(flagsByte & FLAG.ED),
    raw: flagsByte,
  };

  let attested = null;
  if (flags.at) {
    let p = 37;
    if (buf.length < p + 18) throw new WebAuthnError('attestedCredentialData 被截断');
    const aaguid = Buffer.from(buf.subarray(p, p + 16));
    p += 16;
    const credIdLen = buf.readUInt16BE(p);
    p += 2;
    if (credIdLen === 0 || buf.length < p + credIdLen) {
      throw new WebAuthnError('credentialId 长度非法或被截断');
    }
    const credentialId = Buffer.from(buf.subarray(p, p + credIdLen));
    p += credIdLen;
    // 剩余部分是 CBOR 编码的 COSE 公钥，其后可能紧跟 extensions，
    // 用 decodeCborWithLength 拿到确切边界，把公钥原始字节完整存档
    const rest = buf.subarray(p);
    let cose;
    let consumed;
    try {
      const decoded = decodeCborWithLength(rest);
      cose = decoded.value;
      consumed = decoded.bytesRead;
    } catch (err) {
      throw new WebAuthnError(`解析 credentialPublicKey 失败：${err.message}`);
    }
    attested = {
      aaguid,
      credentialId,
      credentialPublicKeyCbor: Buffer.from(rest.subarray(0, consumed)),
      cose,
    };
  }

  return { rpIdHash: Buffer.from(rpIdHash), flags, signCount, attested };
}

// ---------------------------------------------------------------------------
// clientDataJSON
// ---------------------------------------------------------------------------

/** 允许的 origin 集合。localhost 走 http，其余默认 https。 */
export function allowedOrigins() {
  const override = process.env.WEBAUTHN_ORIGINS;
  if (override && override.trim()) {
    return override.split(',').map((s) => s.trim()).filter(Boolean);
  }
  const rpId = config.webauthn.rpId;
  if (rpId === 'localhost' || rpId === '127.0.0.1') {
    return [`http://${rpId}:${config.port}`, `http://${rpId}`];
  }
  return [`https://${rpId}`];
}

/**
 * 校验 clientDataJSON。
 * @param {Buffer} clientDataJSON
 * @param {{type:'webauthn.create'|'webauthn.get', challengeB64:string}} opts
 */
export function verifyClientData(clientDataJSON, { type, challengeB64 }) {
  let parsed;
  try {
    parsed = JSON.parse(clientDataJSON.toString('utf8'));
  } catch {
    throw new WebAuthnError('clientDataJSON 不是合法 JSON');
  }
  if (parsed.type !== type) {
    throw new WebAuthnError(`clientData.type 不匹配：期望 ${type}，实际 ${parsed.type}`);
  }
  // challenge 以 base64url 原样回传
  if (parsed.challenge !== challengeB64) {
    throw new WebAuthnError('challenge 不匹配');
  }
  const origins = allowedOrigins();
  if (!origins.includes(parsed.origin)) {
    throw new WebAuthnError(`origin 不被允许：${parsed.origin}（期望 ${origins.join(' 或 ')}）`);
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// 验签
// ---------------------------------------------------------------------------

/**
 * 校验认证断言签名。
 * 签名基数据 = authenticatorData(原始字节) || SHA-256(clientDataJSON)
 */
export function verifyAssertionSignature({ authDataRaw, clientDataJSON, signature, jwk, alg }) {
  const spec = ALG_NAME[String(alg)];
  if (!spec) throw new WebAuthnError(`不支持的签名算法 alg=${alg}`);

  const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
  const signed = Buffer.concat([Buffer.from(authDataRaw), clientDataHash]);

  let key;
  try {
    key = createPublicKey({ key: jwk, format: 'jwk' });
  } catch (err) {
    throw new WebAuthnError(`导入公钥失败：${err.message}`);
  }

  const options = spec.hash ? { key, ...spec } : { key };
  try {
    return cryptoVerify(spec.hash ?? null, signed, options, Buffer.from(signature));
  } catch (err) {
    throw new WebAuthnError(`验签异常：${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// bundle 签发与校验
// ---------------------------------------------------------------------------

function mac(payloadB64) {
  return bufToB64url(createHmac('sha256', config.webauthn.secret).update(payloadB64).digest());
}

/**
 * 生成 bundle。前端只依赖第 0 段可解析为含 credId 的 JSON。
 * 结构：base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload))
 */
export function signBundle({ credId, rpId, alg, jwk, createdAt = Date.now() }) {
  const payload = {
    v: 1,
    credId: typeof credId === 'string' ? credId : bufToB64url(credId),
    rpId,
    alg: Number(alg),
    jwk,
    createdAt,
  };
  const payloadB64 = bufToB64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `${payloadB64}.${mac(payloadB64)}`;
}

/**
 * 校验并解出 bundle。签名不符或结构非法一律抛错。
 */
export function verifyBundle(bundle) {
  if (typeof bundle !== 'string' || !bundle.includes('.')) {
    throw new WebAuthnError('bundle 格式非法');
  }
  const [payloadB64, sigB64] = bundle.split('.');
  if (!payloadB64 || !sigB64) throw new WebAuthnError('bundle 格式非法');

  const expected = Buffer.from(mac(payloadB64), 'utf8');
  const got = Buffer.from(sigB64, 'utf8');
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
    throw new WebAuthnError('bundle 签名校验失败', { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(b64urlToBuf(payloadB64).toString('utf8'));
  } catch {
    throw new WebAuthnError('bundle 载荷解析失败');
  }
  if (!payload?.credId) throw new WebAuthnError('bundle 缺少 credId');
  return payload;
}

/** rpId 的 SHA-256，用于校验 authData 头部 */
export function rpIdHash(rpId = config.webauthn.rpId) {
  return createHash('sha256').update(rpId, 'utf8').digest();
}

export { ALG_NAME };
