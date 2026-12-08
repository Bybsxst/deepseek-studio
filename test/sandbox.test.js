import './setup-env.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runInSandbox } from '../server/lib/sandbox.js';

/**
 * 沙箱契约：前端按钮文案承诺「无文件 / 无网络 / 无子进程，5 秒超时」，
 * 这里的每一条测试都是在验证那句承诺不是空话。
 */

describe('沙箱：正常执行', () => {
  test('返回表达式求值结果', async () => {
    const r = await runInSandbox('1 + 2 * 3');
    assert.equal(r.ok, true);
    assert.equal(r.result, 7);
  });

  test('捕获 console 各类输出', async () => {
    const r = await runInSandbox('console.log("a"); console.warn("b"); console.error("c"); 1');
    assert.equal(r.ok, true);
    assert.match(r.output, /a/);
    assert.match(r.output, /b/);
    assert.match(r.output, /c/);
  });

  test('对象返回值可读化（前端会直接插值展示）', async () => {
    const r = await runInSandbox('({x:1, y:[2,3]})');
    assert.equal(r.ok, true);
    assert.equal(typeof r.result, 'string');
    assert.match(r.result, /x:\s*1/);
  });

  test('undefined 结果不下发 result 字段', async () => {
    const r = await runInSandbox('const a = 1;');
    assert.equal(r.ok, true);
    assert.ok(!('result' in r), '前端用 result!==undefined 判断是否展示，多给会显示 undefined');
  });

  test('await Promise 结果', async () => {
    const r = await runInSandbox('Promise.resolve("async-ok")');
    assert.equal(r.ok, true);
    assert.equal(r.result, 'async-ok');
  });

  test('标准内置对象可用', async () => {
    const r = await runInSandbox('JSON.stringify([1,2].map(n=>n**2)) + Math.max(3,9) + new Date(0).getUTCFullYear()');
    assert.equal(r.ok, true);
    assert.match(String(r.result), /\[1,4\]91970/);
  });

  test('抛出的异常作为 error 返回，ok=false', async () => {
    const r = await runInSandbox('throw new Error("boom")');
    assert.equal(r.ok, false);
    assert.match(r.error, /boom/);
  });

  test('语法错误被捕获', async () => {
    const r = await runInSandbox('function (');
    assert.equal(r.ok, false);
    assert.ok(r.error, '应给出语法错误信息');
  });

  test('空代码被拒绝', async () => {
    const r = await runInSandbox('   ');
    assert.equal(r.ok, false);
    assert.match(r.error, /没有可执行的代码/);
  });

  test('超长代码被拒绝', async () => {
    const r = await runInSandbox('1+'.repeat(200000) + '1');
    assert.equal(r.ok, false);
    assert.match(r.error, /代码过长/);
  });
});

describe('沙箱：隔离边界', () => {
  test('无法访问 require（拿不到文件系统）', async () => {
    const r = await runInSandbox('require("fs")');
    assert.equal(r.ok, false);
    assert.match(r.error, /require is not defined/);
  });

  test('无法访问 process（读不到环境变量里的 API Key）', async () => {
    const r = await runInSandbox('process.env.DEEPSEEK_API_KEY');
    assert.equal(r.ok, false);
    assert.match(r.error, /process is not defined/);
  });

  test('vm 逃逸即便成功也读不到任何环境变量（子进程 env 为空）', async () => {
    // 已知限制：把宿主对象桥接进 vm 后，构造器链可以爬回宿主 realm 拿到 process。
    // 这里不假装能挡住逃逸，而是断言「逃逸了也没东西可偷」——
    // 沙箱子进程以 env:{} 拉起，密钥泄露面为零。
    const r = await runInSandbox(
      'Object.keys(globalThis.constructor.constructor("return process")().env).length',
    );
    assert.equal(r.ok, true, '探测本身应能执行');
    assert.equal(r.result, 0, '逃逸后拿到的 process.env 必须为空');
  });

  test('逃逸后读不到 DEEPSEEK_API_KEY', async () => {
    const r = await runInSandbox(
      'globalThis.constructor.constructor("return process")().env.DEEPSEEK_API_KEY',
    );
    assert.equal(r.result, undefined);
    assert.ok(!JSON.stringify(r).includes(process.env.DEEPSEEK_API_KEY ?? '__none__'));
  });

  test('逃逸后无法读文件（权限模型 + 无 require）', async () => {
    const r = await runInSandbox(
      'globalThis.constructor.constructor("return require")()("fs").readFileSync("/etc/hostname","utf8")',
    );
    assert.equal(r.ok, false);
    assert.match(r.error, /require is not defined/);
  });

  test('逃逸后无法起子进程', async () => {
    const r = await runInSandbox(
      'globalThis.constructor.constructor("return require")()("child_process").execSync("id").toString()',
    );
    assert.equal(r.ok, false);
  });

  test('权限模型处于启用状态且拒绝 fs.read', async () => {
    const r = await runInSandbox(
      'globalThis.constructor.constructor("return process")().permission?.has?.("fs.read")',
    );
    assert.equal(r.result, false, '沙箱子进程必须以 --permission 且不授予 fs.read 运行');
  });

  test('动态 import 被禁用', async () => {
    const r = await runInSandbox('(async()=>{const m=await import("node:fs");return typeof m.readFileSync})()');
    assert.equal(r.ok, false);
  });

  test('没有 fetch / XMLHttpRequest（无网络）', async () => {
    const r = await runInSandbox('[typeof fetch, typeof XMLHttpRequest, typeof WebSocket].join(",")');
    assert.equal(r.ok, true);
    assert.equal(r.result, 'undefined,undefined,undefined');
  });

  test('禁用 eval 与 new Function（阻断字符串转代码）', async () => {
    const r1 = await runInSandbox('eval("1+1")');
    assert.equal(r1.ok, false);
    const r2 = await runInSandbox('new Function("return 1")()');
    assert.equal(r2.ok, false);
  });

  test('setTimeout / setInterval 在沙箱中不存在（避免挂起定时器绕过超时）', async () => {
    const r = await runInSandbox('setTimeout(()=>{}, 1000)');
    assert.equal(r.ok, false);
    // 回归：错误信息必须如实反映 ReferenceError，不能被误判成「执行超时」。
    // 曾经用过 /timed?\s*out/ 判定超时，结果 set`Time``Out` 这个标识符自己就匹配上了。
    assert.match(r.error, /setTimeout is not defined/);
    assert.doesNotMatch(r.error, /超时/, '不得把 ReferenceError 误报为超时');

    const r2 = await runInSandbox('[typeof setTimeout, typeof setInterval, typeof setImmediate].join(",")');
    assert.equal(r2.result, 'undefined,undefined,undefined');
  });
});

describe('沙箱：超时与资源限制', () => {
  test('同步死循环被硬超时终止', async () => {
    const started = Date.now();
    const r = await runInSandbox('while(true){}', { timeoutMs: 800 });
    assert.equal(r.ok, false);
    assert.match(r.error, /超时/);
    // 硬超时 + 兜底余量，不应远超设定值
    assert.ok(Date.now() - started < 4000, `实际耗时 ${Date.now() - started}ms，超时兜底未生效`);
  });

  test('超时后仍能正常执行下一个任务（worker 未被污染）', async () => {
    await runInSandbox('while(true){}', { timeoutMs: 500 });
    const r = await runInSandbox('"still-alive"');
    assert.equal(r.ok, true);
    assert.equal(r.result, 'still-alive');
  });

  test('输出过长被截断，不会撑爆内存', async () => {
    const r = await runInSandbox('for(let i=0;i<200000;i++) console.log("x".repeat(20));');
    assert.equal(r.ok, true);
    assert.ok(r.output.length < 200 * 1024, `输出 ${r.output.length} 字符，截断未生效`);
    assert.match(r.output, /已截断/);
  });
});
