import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSafe, mimeOf } from '../server/lib/static.js';
import { join } from 'node:path';

const ROOT = '/srv/app/public';

describe('静态资源路径安全', () => {
  test('正常路径解析到 publicDir 内', () => {
    assert.equal(resolveSafe(ROOT, '/index.html'), join(ROOT, 'index.html'));
    assert.equal(resolveSafe(ROOT, '/assets/app.js'), join(ROOT, 'assets', 'app.js'));
  });

  test('根路径映射到 publicDir 本身', () => {
    assert.equal(resolveSafe(ROOT, '/'), ROOT);
  });

  test('拒绝 ../ 目录穿越', () => {
    assert.equal(resolveSafe(ROOT, '/../etc/passwd'), null);
    assert.equal(resolveSafe(ROOT, '/assets/../../etc/passwd'), null);
    assert.equal(resolveSafe(ROOT, '/..%2f..%2fetc/passwd'), null);
  });

  test('拒绝编码后的穿越（%2e%2e）', () => {
    assert.equal(resolveSafe(ROOT, '/%2e%2e/%2e%2e/etc/passwd'), null);
  });

  test('拒绝 NUL 字节注入', () => {
    assert.equal(resolveSafe(ROOT, '/index.html%00.png'), null);
  });

  test('拒绝畸形百分号编码', () => {
    assert.equal(resolveSafe(ROOT, '/%E0%A4%A'), null);
  });

  test('拒绝越出 publicDir 的同前缀目录（publicX 陷阱）', () => {
    // /srv/app/public 与 /srv/app/public-secret 前缀相同，必须按分隔符边界判断
    const resolved = resolveSafe(ROOT, '/../public-secret/key.pem');
    assert.equal(resolved, null);
  });

  test('允许文件名中包含点号', () => {
    assert.equal(resolveSafe(ROOT, '/assets/index-DVUyC68x.css'), join(ROOT, 'assets', 'index-DVUyC68x.css'));
  });
});

describe('MIME 类型', () => {
  test('前端产物涉及的关键类型', () => {
    assert.equal(mimeOf('/index.html'), 'text/html; charset=utf-8');
    assert.equal(mimeOf('/a.js'), 'text/javascript; charset=utf-8');
    assert.equal(mimeOf('/a.css'), 'text/css; charset=utf-8');
    assert.equal(mimeOf('/a.svg'), 'image/svg+xml');
  });

  test('KaTeX 字体三件套（缺一个公式就渲染不出来）', () => {
    assert.equal(mimeOf('/a.woff2'), 'font/woff2');
    assert.equal(mimeOf('/a.woff'), 'font/woff');
    assert.equal(mimeOf('/a.ttf'), 'font/ttf');
  });

  test('未知扩展名回退为二进制流，不当作文本', () => {
    assert.equal(mimeOf('/a.unknown'), 'application/octet-stream');
  });
});
