import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { decodeCbor, decodeCborStrict, decodeCborWithLength, CborError } from '../server/lib/cbor.js';

const b = (hex) => Buffer.from(hex, 'hex');

describe('CBOR 解码：基础类型', () => {
  test('无符号整数（含 1/2/4/8 字节宽度）', () => {
    assert.equal(decodeCbor(b('00')), 0);
    assert.equal(decodeCbor(b('17')), 23);
    assert.equal(decodeCbor(b('1818')), 24);
    assert.equal(decodeCbor(b('18ff')), 255);
    assert.equal(decodeCbor(b('190100')), 256);
    assert.equal(decodeCbor(b('19ffff')), 65535);
    assert.equal(decodeCbor(b('1a00010000')), 65536);
  });

  test('负整数', () => {
    assert.equal(decodeCbor(b('20')), -1);
    assert.equal(decodeCbor(b('26')), -7); // WebAuthn ES256 的 alg 值
    assert.equal(decodeCbor(b('390100')), -257); // RS256
    assert.equal(decodeCbor(b('21')), -2);
    assert.equal(decodeCbor(b('38ff')), -256);
  });

  test('字节串', () => {
    assert.deepEqual(decodeCbor(b('43010203')), Buffer.from([1, 2, 3]));
    assert.deepEqual(decodeCbor(b('40')), Buffer.alloc(0));
  });

  test('文本串', () => {
    assert.equal(decodeCbor(b('646e6f6e65')), 'none'); // fmt 常见值
    assert.equal(decodeCbor(b('60')), ''); // 空文本串
    assert.equal(decodeCbor(b('686175746844617461')), 'authData');
  });

  test('布尔 / null', () => {
    assert.equal(decodeCbor(b('f4')), false);
    assert.equal(decodeCbor(b('f5')), true);
    assert.equal(decodeCbor(b('f6')), null);
  });

  test('数组', () => {
    assert.deepEqual(decodeCbor(b('83010203')), [1, 2, 3]);
    assert.deepEqual(decodeCbor(b('80')), []);
  });

  test('映射返回 Map（WebAuthn COSE 用整数键，不能退化为普通对象）', () => {
    // {1:2, 3:-7}
    const m = decodeCbor(b('a2010203 26'.replace(/\s/g, '')));
    assert.ok(m instanceof Map);
    assert.equal(m.get(1), 2);
    assert.equal(m.get(3), -7);
  });

  test('字符串键映射', () => {
    // {"fmt":"none"}
    const m = decodeCbor(b('a163666d74646e6f6e65'));
    assert.equal(m.get('fmt'), 'none');
  });

  test('浮点数', () => {
    assert.ok(Math.abs(decodeCbor(b('fa47c35000')) - 100000) < 1e-3); // float32
    assert.equal(decodeCbor(b('fb4008000000000000')), 3); // float64
  });
});

describe('CBOR 解码：长度与边界', () => {
  test('decodeCborWithLength 返回精确消费字节数', () => {
    // {1:2, 3:-7} 后跟垃圾字节，应只消费前面的映射
    const buf = b('a20102032 6'.replace(/\s/g, '') + 'ffff');
    const { value, bytesRead } = decodeCborWithLength(buf);
    assert.equal(value.get(1), 2);
    assert.equal(bytesRead, buf.length - 2, '应恰好消费映射本身，不含尾部垃圾');
  });

  test('decodeCborStrict 拒绝尾部残留', () => {
    assert.throws(() => decodeCborStrict(b('0102')), /尾部有 1 字节未解析/);
  });

  test('截断数据抛错而非返回脏值', () => {
    assert.throws(() => decodeCbor(b('1901')), CborError);
    assert.throws(() => decodeCbor(b('4301')), /被截断/);
  });

  test('超长数组声明被拒绝（畸形数据防护）', () => {
    // 声明长度 0xFFFFFFFF 的数组
    assert.throws(() => decodeCbor(b('9affffffff')), /长度异常/);
  });

  test('嵌套结构', () => {
    // {"a":[1,{"b":2}]}
    const m = decodeCbor(b('a16161 82 01 a1616202'.replace(/\s/g, '')));
    const arr = m.get('a');
    assert.equal(arr[0], 1);
    assert.equal(arr[1].get('b'), 2);
  });

  test('tag 透明化（返回内部值）', () => {
    // tag(0) + text(10) "2013-03-21"
    assert.equal(decodeCbor(b('c06a323031332d30332d3231')), '2013-03-21');
  });
});
