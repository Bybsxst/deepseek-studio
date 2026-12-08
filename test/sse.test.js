import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, createSseParser, SSE_EVENT_TYPES } from '../server/lib/sse.js';

describe('SSE 编码器：帧格式必须与前端解析逻辑严格对齐', () => {
  test('帧格式为 "data: <json>\\n\\n"', () => {
    const frame = encodeFrame({ type: 'content', text: 'hi' });
    assert.equal(frame, 'data: {"type":"content","text":"hi"}\n\n');
    assert.ok(frame.endsWith('\n\n'), '必须以空行结尾，否则前端 split("\\n\\n") 切不出帧');
  });

  test('JSON 内不得出现裸换行（前端按 \\n 分行）', () => {
    const frame = encodeFrame({ type: 'content', text: '第一行\n第二行' });
    const body = frame.slice('data: '.length, -2);
    assert.ok(!body.includes('\n'), '裸换行会让前端把一帧误切成两行');
    assert.equal(JSON.parse(body).text, '第一行\n第二行', '内容需可无损还原');
  });

  test('所有前端支持的事件类型都能编码', () => {
    for (const type of SSE_EVENT_TYPES) {
      assert.doesNotThrow(() => encodeFrame({ type }), `${type} 应可编码`);
    }
  });

  test('拒绝前端不认识的事件类型，避免静默丢数据', () => {
    assert.throws(() => encodeFrame({ type: 'unknown_event' }), /未知的 SSE 事件类型/);
  });

  test('usage 字段名必须是 output_tokens / input_tokens', () => {
    // 前端用 Number(D.output_tokens)||0 与 D.input_tokens??null，字段名错一位就算不出 tps
    const frame = encodeFrame({ type: 'usage', output_tokens: 93, input_tokens: 41 });
    const parsed = JSON.parse(frame.slice(6, -2));
    assert.equal(parsed.output_tokens, 93);
    assert.equal(parsed.input_tokens, 41);
  });
});

describe('SSE 解析器：消费上游流', () => {
  test('完整帧解析', () => {
    const p = createSseParser();
    const out = [...p.push('data: {"a":1}\n\ndata: {"b":2}\n\n')];
    assert.deepEqual(out, ['{"a":1}', '{"b":2}']);
  });

  test('跨 chunk 切分的帧能正确拼接', () => {
    const p = createSseParser();
    assert.deepEqual([...p.push('data: {"par')], []);
    assert.deepEqual([...p.push('tial":true}\n\n')], ['{"partial":true}']);
  });

  test('一帧多行只取 data: 行', () => {
    const p = createSseParser();
    const out = [...p.push('event: message\ndata: {"x":1}\n: comment\n\n')];
    assert.deepEqual(out, ['{"x":1}']);
  });

  test('兼容 "data:x"（无空格）写法', () => {
    const p = createSseParser();
    assert.deepEqual([...p.push('data:{"y":2}\n\n')], ['{"y":2}']);
  });

  test('[DONE] 作为原始字符串返回，由调用方识别', () => {
    const p = createSseParser();
    assert.deepEqual([...p.push('data: [DONE]\n\n')], ['[DONE]']);
  });

  test('flush 处理末尾缺失 \\n\\n 的残余帧', () => {
    const p = createSseParser();
    assert.deepEqual([...p.push('data: {"z":3}')], []);
    assert.deepEqual([...p.flush()], ['{"z":3}']);
  });

  test('空行帧被跳过', () => {
    const p = createSseParser();
    assert.deepEqual([...p.push('data:\n\ndata:   \n\n')], []);
  });
});
