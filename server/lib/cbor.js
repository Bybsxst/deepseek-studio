/**
 * 最小 CBOR 解码器（RFC 8949 子集），仅用于解析 WebAuthn 的 attestationObject。
 *
 * 支持的类型：无符号/负整数、字节串、文本串、数组、映射、tag、
 *            false/true/null/undefined、float16/32/64。
 * 不支持： indefinite-length 字节串/文本串以外的罕见扩展（遇到会显式抛错，不静默返回脏数据）。
 *
 * 为什么手写：WebAuthn 只需要 decode，不需要 encode；引入 cbor2 这类依赖
 * 会破坏「零依赖、上云零改造」的目标，而 decode 子集不到 150 行。
 */

export class CborError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CborError';
  }
}

/**
 * @param {Buffer|Uint8Array} input
 * @returns {any} 解码结果
 */
export function decodeCbor(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const state = { buf, pos: 0 };
  const value = readValue(state);
  return value;
}

/**
 * 解码并返回实际消费的字节数。
 * WebAuthn 的 authData 中，credentialPublicKey（CBOR）后面可能紧跟 extensions，
 * 必须知道公钥的确切边界才能把它原样切出来存档。
 *
 * @param {Buffer|Uint8Array} input
 * @returns {{value:any, bytesRead:number}}
 */
export function decodeCborWithLength(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const state = { buf, pos: 0 };
  const value = readValue(state);
  return { value, bytesRead: state.pos };
}

/** 解码并要求消费完整个缓冲区（用于检测尾部脏数据） */
export function decodeCborStrict(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const state = { buf, pos: 0 };
  const value = readValue(state);
  if (state.pos !== buf.length) {
    throw new CborError(`CBOR 尾部有 ${buf.length - state.pos} 字节未解析`);
  }
  return value;
}

function need(state, n) {
  if (state.pos + n > state.buf.length) {
    throw new CborError('CBOR 数据被截断');
  }
}

function readHead(state) {
  need(state, 1);
  const initial = state.buf[state.pos++];
  const major = initial >> 5;
  const additional = initial & 0x1f;
  let value;

  // major 7 的浮点数：在这里就地解析成 Number，避免调用方再按偏移量回读
  if (major === 7 && (additional === 25 || additional === 26 || additional === 27)) {
    const width = additional === 25 ? 2 : additional === 26 ? 4 : 8;
    need(state, width);
    if (additional === 25) value = readFloat16(state.buf, state.pos);
    else if (additional === 26) value = state.buf.readFloatBE(state.pos);
    else value = state.buf.readDoubleBE(state.pos);
    state.pos += width;
    return { major, additional, value };
  }

  if (additional < 24) {
    value = additional;
  } else if (additional === 24) {
    need(state, 1);
    value = state.buf.readUInt8(state.pos);
    state.pos += 1;
  } else if (additional === 25) {
    need(state, 2);
    value = state.buf.readUInt16BE(state.pos);
    state.pos += 2;
  } else if (additional === 26) {
    need(state, 4);
    value = state.buf.readUInt32BE(state.pos);
    state.pos += 4;
  } else if (additional === 27) {
    need(state, 8);
    // 用 BigInt 读再转 Number：超过 2^53 的长度在 WebAuthn 场景不可能出现
    const big = state.buf.readBigUInt64BE(state.pos);
    state.pos += 8;
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new CborError('CBOR 长度超出安全整数范围');
    }
    value = Number(big);
  } else if (additional === 31) {
    value = null; // indefinite length
  } else {
    throw new CborError(`不支持的 CBOR additional info: ${additional}`);
  }

  return { major, additional, value };
}

function readFloat16(buf, pos) {
  const half = buf.readUInt16BE(pos);
  const exp = (half >> 10) & 0x1f;
  const mant = half & 0x3ff;
  const sign = half & 0x8000 ? -1 : 1;
  if (exp === 0) return sign * Math.pow(2, -14) * (mant / 1024);
  if (exp === 0x1f) return mant ? NaN : sign * Infinity;
  return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
}

function readValue(state) {
  const { major, additional, value } = readHead(state);
  const indefinite = additional === 31;

  switch (major) {
    case 0:
      return value;
    case 1:
      return -1 - value;
    case 2: {
      // 字节串
      if (indefinite) {
        const parts = [];
        for (;;) {
          need(state, 1);
          if (state.buf[state.pos] === 0xff) {
            state.pos++;
            break;
          }
          parts.push(readValue(state));
        }
        return Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
      }
      need(state, value);
      const out = Buffer.from(state.buf.subarray(state.pos, state.pos + value));
      state.pos += value;
      return out;
    }
    case 3: {
      // 文本串
      if (indefinite) {
        let s = '';
        for (;;) {
          need(state, 1);
          if (state.buf[state.pos] === 0xff) {
            state.pos++;
            break;
          }
          s += readValue(state);
        }
        return s;
      }
      need(state, value);
      const s = state.buf.toString('utf8', state.pos, state.pos + value);
      state.pos += value;
      return s;
    }
    case 4: {
      // 数组
      const arr = [];
      if (indefinite) {
        for (;;) {
          need(state, 1);
          if (state.buf[state.pos] === 0xff) {
            state.pos++;
            break;
          }
          arr.push(readValue(state));
        }
        return arr;
      }
      // 上限保护：畸形数据可能声明天文数字长度
      if (value > 1_000_000) throw new CborError(`CBOR 数组长度异常: ${value}`);
      for (let i = 0; i < value; i++) arr.push(readValue(state));
      return arr;
    }
    case 5: {
      // 映射。WebAuthn 的 COSE key 用整数键，因此不能直接当普通对象返回，
      // 统一返回 Map，由调用方按需取键。
      const map = new Map();
      if (indefinite) {
        for (;;) {
          need(state, 1);
          if (state.buf[state.pos] === 0xff) {
            state.pos++;
            break;
          }
          const k = readValue(state);
          const v = readValue(state);
          map.set(normalizeKey(k), v);
        }
        return map;
      }
      if (value > 1_000_000) throw new CborError(`CBOR 映射长度异常: ${value}`);
      for (let i = 0; i < value; i++) {
        const k = readValue(state);
        const v = readValue(state);
        map.set(normalizeKey(k), v);
      }
      return map;
    }
    case 6:
      // tag：WebAuthn 场景下不需要保留 tag 语义，直接返回内部值
      return readValue(state);
    case 7: {
      switch (additional) {
        case 20:
          return false;
        case 21:
          return true;
        case 22:
          return null;
        case 23:
          return undefined;
        // 浮点数已在 readHead 中解析为 Number，直接返回
        case 25:
        case 26:
        case 27:
          return value;
        default:
          return value;
      }
    }
    default:
      throw new CborError(`未知 CBOR major type: ${major}`);
  }
}

/** Map 的键统一成可比较形式：Buffer 转 base64，其余原样 */
function normalizeKey(k) {
  return Buffer.isBuffer(k) ? k.toString('base64') : k;
}
