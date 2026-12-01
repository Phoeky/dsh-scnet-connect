import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createModelCatalog } from '../lib/scnet-catalog.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scnet-catalog-'));
const modelsPath = path.join(dir, 'models.json');
const free = { id: 'SCNet-Max', priceLabel: 'free' };
const paid = { id: 'paid-model', priceLabel: 'none' };
function save(models) {
  fs.writeFileSync(modelsPath, JSON.stringify({ providers: { scnet: { models } } }));
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
function ids(catalog) {
  return catalog.models().map((model) => model.id);
}

try {
  // 刷新等待凭据时切回免费模式，旧快照不能把付费模型带回来。
  save([free, paid]);
  const key = deferred();
  const catalog = createModelCatalog({ modelsPath, freeOnly: false, resolveApiKey: () => key.promise });
  const refreshing = catalog.refresh();
  catalog.setFreeOnly(true);
  key.resolve('');
  await refreshing;
  assert.deepEqual(ids(catalog), [free.id]);
  console.log('✓ 刷新期间切换免费开关不会被旧结果覆盖');

  // 两次刷新乱序返回时，只保留后发起的刷新结果。
  save([free, paid]);
  const olderKey = deferred();
  let calls = 0;
  const concurrent = createModelCatalog({ modelsPath, freeOnly: false, resolveApiKey: () => ++calls === 1 ? olderKey.promise : '' });
  const older = concurrent.refresh();
  save([free]);
  await concurrent.refresh();
  olderKey.resolve('');
  await older;
  assert.deepEqual(ids(concurrent), [free.id]);
  console.log('✓ 并发刷新乱序完成不会回滚目录');

  // 网关校验期间本地目录有更新，不能给旧内容记录新的 mtime。
  save([free, paid]);
  const waitingKey = deferred();
  const changing = createModelCatalog({ modelsPath, freeOnly: false, resolveApiKey: () => waitingKey.promise });
  const pending = changing.refresh();
  save([free]);
  const nextTime = new Date(Date.now() + 2000);
  fs.utimesSync(modelsPath, nextTime, nextTime);
  waitingKey.resolve('');
  await pending;
  assert.deepEqual(ids(changing), [free.id]);
  console.log('✓ 刷新期间目录变化不会被错误缓存');

  // 刷新期间同步读状态不应取消有效的网关过滤结果。
  save([free, paid]);
  const originalFetch = globalThis.fetch;
  const gateway = deferred();
  globalThis.fetch = () => gateway.promise;
  try {
    const verified = createModelCatalog({ modelsPath, freeOnly: false, resolveApiKey: () => 'test-key' });
    const checking = verified.refresh();
    assert.deepEqual(ids(verified), [free.id, paid.id]);
    gateway.resolve(new Response(JSON.stringify({ data: [{ id: free.id }] }), { status: 200 }));
    await checking;
    assert.deepEqual(ids(verified), [free.id]);
    assert.equal(verified.snapshot().gateway.ok, true);
    console.log('✓ 同步读状态不会丢弃有效的网关校验结果');
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 免客户端（无本地 models.json）+ 取消勾选仅免费模型：点击刷新从网关获取实时全量模型列表并持久化。
  const missingPath = path.join(dir, 'absent-models.json');
  const cachePath = path.join(dir, 'gateway-cache.json');
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 'DeepSeek-V4.1-Flash-1017' },
          { id: 'Qwen4-Max' },
          { id: 'SCNet-Max' },
          { id: 'qwen4-max' }, // 重复大小写应被去重
        ],
      }),
      { status: 200 },
    );
  try {
    const remoteOnly = createModelCatalog({
      modelsPath: missingPath,
      gatewayCachePath: cachePath,
      freeOnly: false,
      resolveApiKey: () => 'test-key',
    });
    await remoteOnly.refresh();
    assert.deepEqual(ids(remoteOnly), ['SCNet-Max', 'DeepSeek-V4.1-Flash-1017', 'Qwen4-Max']);
    assert.equal(remoteOnly.snapshot().source, 'gateway');
    assert.equal(remoteOnly.snapshot().error, undefined);
    assert.equal(remoteOnly.snapshot().gateway.ok, true);
    assert.equal(remoteOnly.snapshot().gateway.count, 4);
    assert.equal(remoteOnly.models()[0].priceLabel, 'free');
    assert.deepEqual(remoteOnly.models()[0].input, ['text', 'image']);
    assert.equal(remoteOnly.models()[1].priceLabel, undefined);
    console.log('✓ 免客户端关闭仅免费后，刷新可获取网关实时全量模型并置顶 SCNet-Max');

    // 重启后通过持久化缓存恢复实时模型列表，不退回内置单模型。
    const restarted = createModelCatalog({
      modelsPath: missingPath,
      gatewayCachePath: cachePath,
      freeOnly: false,
      resolveApiKey: () => '',
    });
    assert.deepEqual(ids(restarted), ['SCNet-Max', 'DeepSeek-V4.1-Flash-1017', 'Qwen4-Max']);
    assert.equal(restarted.snapshot().source, 'gateway');
    // 切回仅免费模式时，必须立即收窄为免费模型，不能泄露网关付费模型。
    restarted.setFreeOnly(true);
    assert.deepEqual(ids(restarted), ['SCNet-Max']);
    console.log('✓ 持久化网关缓存重启可用，切回仅免费模式不泄露付费模型');

    // 本地目录存在且陈旧时，刷新以网关实时列表为准，并叠加本地元数据 + 记录下线模型。
    save([
      { id: 'SCNet-Max', priceLabel: 'free', contextWindow: 1048576, input: ['text', 'image'] },
      { id: 'Qwen4-Max', priceLabel: 'none', contextWindow: 262144, input: ['text', 'image'] },
      { id: 'Legacy-Model', priceLabel: 'none' },
    ]);
    const merged = createModelCatalog({
      modelsPath,
      freeOnly: false,
      resolveApiKey: () => 'test-key',
    });
    await merged.refresh();
    assert.deepEqual(ids(merged), ['SCNet-Max', 'DeepSeek-V4.1-Flash-1017', 'Qwen4-Max']);
    const qwen = merged.models().find((m) => m.id === 'Qwen4-Max');
    assert.equal(qwen.contextWindow, 262144);
    assert.deepEqual(qwen.input, ['text', 'image']);
    assert.deepEqual(merged.snapshot().gateway.missing, ['Legacy-Model']);
    console.log('✓ 有本地目录时，刷新可合并网关新增模型并保留本地元数据');
  } finally {
    globalThis.fetch = originalFetch;
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
