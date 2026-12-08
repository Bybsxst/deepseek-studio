import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeBasePath,
  stripBasePath,
  prefixUrl,
  rewritePaths,
  needsRewrite,
} from '../server/lib/base-path.js';

test('normalizeBasePath 规范化各种写法', () => {
  assert.equal(normalizeBasePath(''), '');
  assert.equal(normalizeBasePath('/'), '');
  assert.equal(normalizeBasePath('test'), '/test');
  assert.equal(normalizeBasePath('/test/'), '/test');
  assert.equal(normalizeBasePath('  /a/b/  '), '/a/b');
  assert.equal(normalizeBasePath(undefined), '');
});

test('stripBasePath 剥前缀与边界', () => {
  assert.equal(stripBasePath('', '/api/x'), '/api/x');
  assert.equal(stripBasePath('/test', '/test'), '/');
  assert.equal(stripBasePath('/test', '/test/'), '/');
  assert.equal(stripBasePath('/test', '/test/api/x'), '/api/x');
  assert.equal(stripBasePath('/test', '/test/assets/a.js'), '/assets/a.js');
  // 不在前缀下：null 由调用方决定重定向
  assert.equal(stripBasePath('/test', '/api/x'), null);
  assert.equal(stripBasePath('/test', '/testing'), null);
  assert.equal(stripBasePath('/test', '/'), null);
});

test('prefixUrl 不重复加前缀', () => {
  assert.equal(prefixUrl('', '/api/x'), '/api/x');
  assert.equal(prefixUrl('/test', '/api/x'), '/test/api/x');
  assert.equal(prefixUrl('/test', '/test/api/x'), '/test/api/x');
  // 外部链接与相对路径不动
  assert.equal(prefixUrl('/test', 'https://e.com/x'), 'https://e.com/x');
  assert.equal(prefixUrl('/test', 'api/x'), 'api/x');
});

test('rewritePaths 处理 HTML 属性位', () => {
  const html =
    '<script src="/assets/a.js?v=4"></script>' +
    '<link rel="stylesheet" href="/assets/b.css">' +
    '<img data-src="/api/apk/thumb?id=1">' +
    '<meta property="og:image" content="/assets/c.png">';
  const out = rewritePaths(html, '/test');
  assert.match(out, /src="\/test\/assets\/a\.js\?v=4"/);
  assert.match(out, /href="\/test\/assets\/b\.css"/);
  assert.match(out, /data-src="\/test\/api\/apk\/thumb\?id=1"/);
  // content= 由字符串规则命中：og:image 指向本应用资源，本来就该带前缀
  assert.match(out, /content="\/test\/assets\/c\.png"/);
});

test('rewritePaths 处理 JS 字符串与 CSS url()', () => {
  const js =
    "fetch('/api/chat');x(\"/api/models\");y(`/api/exec`);" +
    "location.href='/apk.html';z='/vendor/react.js';" +
    "const re=/\\/api\\/chat/;";
  const out = rewritePaths(js, '/test');
  assert.match(out, /fetch\('\/test\/api\/chat'\)/);
  assert.match(out, /x\("\/test\/api\/models"\)/);
  assert.match(out, /y\(`\/test\/api\/exec`\)/);
  assert.match(out, /location\.href='\/test\/apk\.html'/);
  assert.match(out, /'\/test\/vendor\/react\.js'/);
  // 正则字面量里的转义斜杠不能被改写
  assert.match(out, /const re=\/\\\/api\\\/chat\//);

  const css = '@font-face{src:url(/assets/k.woff2) format("woff2")}';
  assert.match(rewritePaths(css, '/test'), /url\(\/test\/assets\/k\.woff2\)/);
});

test('rewritePaths 不二次加前缀、不动外部链接与普通文本', () => {
  const src = '<a href="/test/apk.html">x</a><a href="//cdn.e.com/a.js">y</a>' +
    "t('访问 /api/chat 查看');u('https://e.com/api/x');";
  const out = rewritePaths(src, '/test');
  assert.equal(out, src);
});

test('rewritePaths 处理 srcset', () => {
  const html = '<img srcset="/assets/a.png 1x, /assets/b.png 2x">';
  const out = rewritePaths(html, '/test');
  assert.match(out, /srcset="\/test\/assets\/a\.png 1x, \/test\/assets\/b\.png 2x"/);
});

test('rewritePaths 空前缀时是恒等变换', () => {
  const src = "fetch('/api/chat')";
  assert.equal(rewritePaths(src, ''), src);
});

test('needsRewrite 只挑文本资源', () => {
  assert.equal(needsRewrite('.html'), true);
  assert.equal(needsRewrite('.js'), true);
  assert.equal(needsRewrite('.css'), true);
  assert.equal(needsRewrite('.png'), false);
  assert.equal(needsRewrite('.woff2'), false);
});
