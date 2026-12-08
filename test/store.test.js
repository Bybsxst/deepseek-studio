import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../server/store/memory.js';
import { FileStore } from '../server/store/file.js';

/**
 * 两个实现跑同一套契约测试，确保适配器可互换 —— 这是「上云只换实现」的前提。
 */
function contractSuite(name, makeStore) {
  describe(`Store 契约：${name}`, () => {
    let store;
    beforeEach(async () => {
      store = await makeStore();
      if (store.clear) await store.clear();
    });

    test('get 未写入的 key 返回 null', async () => {
      assert.equal(await store.get('session:nope'), null);
    });

    test('set / get 往返', async () => {
      await store.set('session:abc', { user: 'owner', n: 1 });
      assert.deepEqual(await store.get('session:abc'), { user: 'owner', n: 1 });
    });

    test('覆盖写入', async () => {
      await store.set('k:1', 'a');
      await store.set('k:1', 'b');
      assert.equal(await store.get('k:1'), 'b');
    });

    test('del 删除后返回 null', async () => {
      await store.set('k:1', 'v');
      await store.del('k:1');
      assert.equal(await store.get('k:1'), null);
    });

    test('del 不存在的 key 不报错', async () => {
      await assert.doesNotReject(() => store.del('k:ghost'));
    });

    test('TTL 过期后读不到', async () => {
      await store.set('ch:1', 'v', 0.05); // 50ms
      assert.equal(await store.get('ch:1'), 'v');
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await store.get('ch:1'), null, '过期项应被惰性清理');
    });

    test('无 TTL 的项不过期', async () => {
      await store.set('cred:1', 'v');
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(await store.get('cred:1'), 'v');
    });

    test('list 按前缀过滤', async () => {
      await store.set('session:a', 1);
      await store.set('session:b', 2);
      await store.set('cred:x', 3);
      const keys = await store.list('session:');
      assert.deepEqual(keys.sort(), ['session:a', 'session:b']);
    });

    test('list 不返回过期项', async () => {
      await store.set('ch:live', 1);
      await store.set('ch:dead', 2, 0.05);
      await new Promise((r) => setTimeout(r, 120));
      assert.deepEqual(await store.list('ch:'), ['ch:live']);
    });

    test('incr 从 0 开始自增', async () => {
      assert.equal(await store.incr('login:ip1', 60), 1);
      assert.equal(await store.incr('login:ip1', 60), 2);
      assert.equal(await store.incr('login:ip1', 60), 3);
    });

    test('incr 不续期已有窗口（否则限流窗口永不结束）', async () => {
      await store.incr('login:ip2', 0.1);
      await new Promise((r) => setTimeout(r, 40));
      await store.incr('login:ip2', 999); // 传入长 TTL，但不应覆盖原窗口
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await store.get('login:ip2'), null, '原窗口到期后计数应清零');
    });

    test('incr 过期后重新从 1 开始', async () => {
      await store.incr('login:ip3', 0.05);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await store.incr('login:ip3', 60), 1);
    });

    test('拒绝目录穿越式 key', async () => {
      await assert.rejects(() => store.get('../../etc/passwd'), /非法的 store key 命名空间|必须是非空字符串/);
      await assert.rejects(() => store.set('../evil', 1), /非法的 store key 命名空间/);
    });

    test('拒绝空 key', async () => {
      await assert.rejects(() => store.get(''), /非空字符串/);
    });

    test('存储各种 JSON 值', async () => {
      await store.set('v:str', 'hello');
      await store.set('v:num', 42);
      await store.set('v:bool', false);
      await store.set('v:null', null);
      await store.set('v:arr', [1, 'two', { three: 3 }]);
      assert.equal(await store.get('v:str'), 'hello');
      assert.equal(await store.get('v:num'), 42);
      assert.equal(await store.get('v:bool'), false);
      assert.equal(await store.get('v:null'), null);
      assert.deepEqual(await store.get('v:arr'), [1, 'two', { three: 3 }]);
    });
  });
}

contractSuite('MemoryStore', async () => new MemoryStore());
contractSuite('FileStore', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ds-store-'));
  return new FileStore(dir);
});

describe('FileStore：持久化与原子性', () => {
  test('写入落盘为合法 JSON，且按命名空间分文件', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-persist-'));
    try {
      const s1 = await new FileStore(dir).init();
      await s1.set('session:tok1', { ip: '1.2.3.4' });
      await s1.set('wa-cred:c1', { alg: -7 });

      const raw = JSON.parse(await readFile(join(dir, 'session.json'), 'utf8'));
      assert.deepEqual(raw['session:tok1'].v, { ip: '1.2.3.4' });
      assert.ok(await readFile(join(dir, 'wa-cred.json'), 'utf8'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('新实例能读回上一个实例写入的数据', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-reload-'));
    try {
      const s1 = await new FileStore(dir).init();
      await s1.set('cred:persist', { jwk: { kty: 'EC' } });

      const s2 = await new FileStore(dir).init();
      assert.deepEqual(await s2.get('cred:persist'), { jwk: { kty: 'EC' } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('过期项不会落盘', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-ttl-'));
    try {
      const s = await new FileStore(dir).init();
      await s.set('ch:tmp', 'v', 0.02);
      await new Promise((r) => setTimeout(r, 60));
      await s.set('ch:other', 'keep'); // 触发一次落盘
      const raw = JSON.parse(await readFile(join(dir, 'ch.json'), 'utf8'));
      assert.ok(!('ch:tmp' in raw), '过期项不应写入磁盘');
      assert.ok('ch:other' in raw);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('损坏文件被备份而非导致启动失败', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-corrupt-'));
    try {
      const { writeFile } = await import('node:fs/promises');
      await writeFile(join(dir, 'session.json'), '{ 这不是合法 JSON', 'utf8');

      const s = await new FileStore(dir).init();
      assert.equal(await s.get('session:x'), null, '损坏时应退化为空存储');
      await s.set('session:y', 'ok');
      assert.equal(await s.get('session:y'), 'ok');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('构造时缺少 dir 直接报错', () => {
    assert.throws(() => new FileStore(), /需要 dir 参数/);
  });
});
