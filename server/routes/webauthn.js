import { randomBytes, createHash } from 'node:crypto';
import { config } from '../config.js';
import { getStore } from '../store/index.js';
import { sendJson, sendError, readJsonBody } from '../lib/http.js';
import { decodeCbor } from '../lib/cbor.js';
import {
  WebAuthnError,
  b64urlToBuf,
  bufToB64url,
  parseAuthData,
  coseToJwk,
  verifyClientData,
  verifyAssertionSignature,
  signBundle,
  verifyBundle,
  rpIdHash,
  PUB_KEY_CRED_PARAMS,
  ALG_NAME,
} from '../lib/webauthn.js';
import { requireAuth, issueSession } from './auth.js';

/**
 * WebAuthn 四端点。
 *
 * 安全模型：
 *  - enroll/*  **要求已通过密码门的会话**。否则任何访问者都能注册自己的认证器，
 *    等于把密码门整个绕过。
 *  - auth/*    公开（这本身就是解锁入口）。auth/finish 验签通过后签发会话 Cookie。
 *
 * challenge 一次性消费：校验后立即从 Store 删除，防重放。
 */

const CH_PREFIX = 'wa-ch:';
const CRED_PREFIX = 'wa-cred:';
const USER_KEY = 'wa-user:profile';

const BODY_LIMIT = 64 * 1024;

function newChallenge() {
  return bufToB64url(randomBytes(32));
}

async function putChallenge(challenge, kind) {
  const store = await getStore();
  await store.set(
    CH_PREFIX + challenge,
    { kind, createdAt: Date.now() },
    config.webauthn.challengeTtl,
  );
}

/** 取出并立即消费 challenge；kind 不符或已过期一律拒绝 */
async function consumeChallenge(challenge, kind) {
  if (typeof challenge !== 'string' || !challenge) {
    throw new WebAuthnError('缺少 challenge');
  }
  const store = await getStore();
  const key = CH_PREFIX + challenge;
  const rec = await store.get(key);
  await store.del(key); // 无论是否匹配都消费掉，避免留下可用票据
  if (!rec) throw new WebAuthnError('challenge 已过期或无效，请重试', { status: 401 });
  if (rec.kind !== kind) throw new WebAuthnError(`challenge 类型不匹配（期望 ${kind}）`, { status: 401 });
  return rec;
}

/** 单用户应用：用户标识固定生成一次并持久化，保证多次注册的 user.id 一致 */
async function getWebAuthnUser() {
  const store = await getStore();
  let profile = await store.get(USER_KEY);
  if (!profile?.id) {
    profile = {
      id: bufToB64url(createHash('sha256').update(`ds-studio:${config.webauthn.rpId}`).digest().subarray(0, 16)),
      name: 'owner',
      displayName: config.webauthn.rpName,
    };
    await store.set(USER_KEY, profile);
  }
  return profile;
}

function guardEnabled(res) {
  if (!config.webauthn.enabled) {
    sendError(res, 403, 'WebAuthn 未启用', '设置 WEBAUTHN_ENABLED=true 以开启生物识别解锁');
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 注册
// ---------------------------------------------------------------------------

export async function handleEnrollStart(req, res) {
  if (!guardEnabled(res)) return;
  if (!(await requireAuth(req, res))) return; // 必须先过密码门，否则可绕过

  const user = await getWebAuthnUser();
  const challenge = newChallenge();
  await putChallenge(challenge, 'enroll');

  sendJson(res, 200, {
    challenge,
    rp: { id: config.webauthn.rpId, name: config.webauthn.rpName },
    user,
    pubKeyCredParams: PUB_KEY_CRED_PARAMS,
    // 保持宽松：安卓分支会在前端强制改为 platform + residentKey/userVerification required
    authenticatorSelection: {
      userVerification: 'preferred',
      residentKey: 'preferred',
    },
    attestation: 'none',
    timeout: config.webauthn.timeoutMs,
  });
}

export async function handleEnrollFinish(req, res) {
  if (!guardEnabled(res)) return;
  if (!(await requireAuth(req, res))) return;

  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: BODY_LIMIT });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  try {
    await consumeChallenge(body.challenge, 'enroll');

    const clientDataJSON = b64urlToBuf(String(body.clientDataJSON ?? ''));
    const attestationObject = b64urlToBuf(String(body.attestationObject ?? ''));
    const rawId = b64urlToBuf(String(body.rawId ?? ''));

    verifyClientData(clientDataJSON, {
      type: 'webauthn.create',
      challengeB64: String(body.challenge),
    });

    // attestationObject = CBOR{ fmt, attStmt, authData }
    let att;
    try {
      att = decodeCbor(attestationObject);
    } catch (err) {
      throw new WebAuthnError(`attestationObject 解析失败：${err.message}`);
    }
    if (!(att instanceof Map)) throw new WebAuthnError('attestationObject 结构非法');

    const fmt = att.get('fmt');
    const authData = att.get('authData');
    if (!Buffer.isBuffer(authData)) throw new WebAuthnError('attestationObject 缺少 authData');

    // fmt=none 表示无认证器证明声明，按规范无需验证 attStmt；
    // 其余格式（packed/apple/android-key）需要完整证书链校验，本实现不支持。
    if (fmt && fmt !== 'none') {
      throw new WebAuthnError(`暂不支持的 attestation 格式：${fmt}（仅支持 none）`);
    }

    const parsed = parseAuthData(authData);

    // rpIdHash 必须等于 SHA-256(rpId)，否则说明凭证不是为本域名创建的
    const expectedHash = rpIdHash();
    if (!parsed.rpIdHash.equals(expectedHash)) {
      throw new WebAuthnError('rpIdHash 不匹配：凭证不是为本站点创建的', { status: 401 });
    }
    if (!parsed.flags.up) throw new WebAuthnError('缺少用户在场标志（UP）', { status: 401 });
    if (!parsed.attested) throw new WebAuthnError('authData 中没有 attestedCredentialData');

    const { credentialId, cose } = parsed.attested;
    if (rawId.length > 0 && !rawId.equals(credentialId)) {
      throw new WebAuthnError('rawId 与 authData 中的 credentialId 不一致');
    }

    const jwk = coseToJwk(cose);
    const alg = Number(cose.get(3));
    if (!ALG_NAME[String(alg)]) throw new WebAuthnError(`不支持的签名算法 alg=${alg}`);

    const credIdB64 = bufToB64url(credentialId);
    const store = await getStore();
    await store.set(CRED_PREFIX + credIdB64, {
      jwk,
      alg,
      rpId: config.webauthn.rpId,
      signCount: parsed.signCount,
      aaguid: bufToB64url(parsed.attested.aaguid),
      createdAt: Date.now(),
    });

    const bundle = signBundle({ credId: credIdB64, rpId: config.webauthn.rpId, alg, jwk });
    console.log(
      JSON.stringify({ level: 'info', msg: 'webauthn.enrolled', alg, credId: credIdB64.slice(0, 8) + '…' }),
    );
    sendJson(res, 200, { bundle });
  } catch (err) {
    handleError(res, err, 'webauthn.enroll.failed');
  }
}

// ---------------------------------------------------------------------------
// 认证（解锁）
// ---------------------------------------------------------------------------

export async function handleAuthStart(req, res) {
  if (!guardEnabled(res)) return;

  const challenge = newChallenge();
  await putChallenge(challenge, 'auth');

  sendJson(res, 200, {
    challenge,
    rpId: config.webauthn.rpId,
    userVerification: 'required',
    timeout: config.webauthn.timeoutMs,
  });
}

export async function handleAuthFinish(req, res) {
  if (!guardEnabled(res)) return;

  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: BODY_LIMIT });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  try {
    // bundle 由本服务端签发并 HMAC 保护，公钥从 bundle 取而非从库取，
    // 这样即使用户换设备后本地仍留有旧 bundle，也会因验签失败被拒绝
    const payload = verifyBundle(String(body.bundle ?? ''));
    await consumeChallenge(body.challenge, 'auth');

    const clientDataJSON = b64urlToBuf(String(body.clientDataJSON ?? ''));
    const authenticatorData = b64urlToBuf(String(body.authenticatorData ?? ''));
    const signature = b64urlToBuf(String(body.signature ?? ''));
    const rawId = b64urlToBuf(String(body.rawId ?? ''));

    verifyClientData(clientDataJSON, {
      type: 'webauthn.get',
      challengeB64: String(body.challenge),
    });

    const parsed = parseAuthData(authenticatorData);
    if (!parsed.rpIdHash.equals(rpIdHash(payload.rpId ?? config.webauthn.rpId))) {
      throw new WebAuthnError('rpIdHash 不匹配', { status: 401 });
    }
    if (!parsed.flags.up) throw new WebAuthnError('缺少用户在场标志（UP）', { status: 401 });
    // 生物识别解锁的意义就在于用户校验，必须强制
    if (!parsed.flags.uv) throw new WebAuthnError('缺少用户校验标志（UV）：未通过生物识别', { status: 401 });

    const credIdB64 = bufToB64url(rawId);
    if (credIdB64 !== payload.credId) {
      throw new WebAuthnError('凭证 ID 与 bundle 不一致', { status: 401 });
    }

    const ok = verifyAssertionSignature({
      authDataRaw: authenticatorData,
      clientDataJSON,
      signature,
      jwk: payload.jwk,
      alg: payload.alg,
    });
    if (!ok) throw new WebAuthnError('签名校验失败', { status: 401 });

    // 签名计数器回退检测：平台认证器通常恒为 0，此时跳过检查
    const store = await getStore();
    const rec = await store.get(CRED_PREFIX + credIdB64);
    if (rec && rec.signCount > 0 && parsed.signCount > 0 && parsed.signCount <= rec.signCount) {
      throw new WebAuthnError('签名计数器回退，凭证可能已被复制', { status: 401 });
    }
    if (rec) {
      await store.set(CRED_PREFIX + credIdB64, {
        ...rec,
        signCount: parsed.signCount,
        lastUsedAt: Date.now(),
      });
    }

    // 前端在生物识别成功后不会再调 /api/login，因此这里必须直接建立会话
    await issueSession(req, res, { via: 'webauthn', credId: credIdB64.slice(0, 8) + '…' });
    console.log(JSON.stringify({ level: 'info', msg: 'webauthn.auth.ok' }));
    sendJson(res, 200, { ok: true });
  } catch (err) {
    handleError(res, err, 'webauthn.auth.failed');
  }
}

function handleError(res, err, logMsg) {
  if (err instanceof WebAuthnError) {
    console.warn(JSON.stringify({ level: 'warn', msg: logMsg, detail: err.message }));
    return sendError(res, err.status, err.message);
  }
  console.error(JSON.stringify({ level: 'error', msg: logMsg, detail: err?.message ?? String(err) }));
  sendError(res, 500, '生物识别校验失败', err?.message ?? String(err));
}

/** 路由分发 */
export async function handleWebAuthn(req, res, pathname) {
  switch (pathname) {
    case '/api/webauthn/enroll/start':
      return handleEnrollStart(req, res);
    case '/api/webauthn/enroll/finish':
      return handleEnrollFinish(req, res);
    case '/api/webauthn/auth/start':
      return handleAuthStart(req, res);
    case '/api/webauthn/auth/finish':
      return handleAuthFinish(req, res);
    default:
      return sendError(res, 404, '未知的 WebAuthn 端点');
  }
}
