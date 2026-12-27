/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ConnectionStore } = require('../src/core/connections.cjs');
async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'connection-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, store: new ConnectionStore(dir) };
}
const config = { provider: 'openai', name: '公司网关', base: 'https://gateway.example/team/v1', apiKey: 'super-secret-token', model: 'gpt-test' };
test('connection store saves locally, restores after restart and omits tokens from summaries', async t => {
  const { dir, store } = await setup(t); const saved = await store.save(config);
  assert.ok(!JSON.stringify(saved).includes(config.apiKey)); assert.equal(saved.records[0].hasToken, true);
  const text = await fs.readFile(store.file, 'utf8'); assert.ok(text.includes(config.apiKey)); assert.ok(text.includes(config.base));
  if (process.platform !== 'win32') assert.equal((await fs.stat(store.file)).mode & 0o777, 0o600);
  const restarted = new ConnectionStore(dir); assert.equal((await restarted.get(saved.id)).apiKey, config.apiKey);
  assert.equal((await restarted.list()).activeId, saved.id);
});
test('same connection updates, new address adds a record and token edits update it and deletion persists', async t => {
  const { store, dir } = await setup(t); const first = await store.save(config);
  const same = await store.save({ ...config, name: '新名称' }); assert.equal(first.id, same.id); assert.equal(same.records.length, 1);
  const second = await store.save({ ...config, base: 'https://second.example/v1' });
  const third = await store.save({ ...config, apiKey: 'second-secret' }); assert.equal(third.records.length, 2); assert.equal(third.id, first.id); assert.equal((await store.get(first.id)).apiKey, 'second-secret');
  await store.remove(third.id); await store.remove(first.id);
  const restarted = new ConnectionStore(dir); assert.equal((await restarted.list()).records.length, 1);
  assert.equal((await restarted.get(second.id)).base, 'https://second.example/v1'); await assert.rejects(restarted.get(first.id), /不存在/);
});
test('concurrent saves serialize without losing entries', async t => {
  const { store } = await setup(t);
  await Promise.all(Array.from({ length: 10 }, (_, i) => store.save({ ...config, base: `https://gateway-${i}.example/v1` })));
  assert.equal((await store.list()).records.length, 10);
});
test('corrupt local storage is preserved instead of overwritten', async t => {
  const { store } = await setup(t);
  await fs.writeFile(store.file, 'corrupt'); await assert.rejects(store.save(config), /未被覆盖/);
  assert.equal(await fs.readFile(store.file, 'utf8'), 'corrupt');
});
test('invalid metadata is rejected without persisting credentials', async t => {
  const { store } = await setup(t);
  for (const input of [{ ...config, base: 'https://user:pass@example.com' }, { ...config, provider: 'bad' }, { ...config, apiKey: 'abc\nsecret' }]) await assert.rejects(store.save(input));
  assert.equal((await store.list()).records.length, 0);
});
