/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { LspClient } = require('../src/core/lsp-client.cjs');
function create(t, options = {}) {
  const client = new LspClient({ file: process.execPath, args: [path.join(__dirname, 'helpers/lsp-server-fixture.cjs')], env: process.env, ...options });
  t.after(() => client.close()); return client;
}
test('LSP framing handles split UTF-8 responses and server configuration requests', async t => {
  let configured;
  const notification = new Promise(resolve => { configured = resolve; });
  const client = create(t, { onNotification: (method, params) => { if (method === 'fixture/configured') configured(params); }, onRequest: async method => method === 'workspace/configuration' ? [{ home: 'JDK 路径' }] : null });
  const ready = await client.request('initialize', {}); assert.equal(ready.capabilities.definitionProvider, true);
  assert.deepEqual(await notification, [{ home: 'JDK 路径' }]);
  assert.deepEqual(await client.request('echo', { text: '中文😀', position: { line: 4, character: 8 } }), { text: '中文😀', position: { line: 4, character: 8 } });
  await assert.rejects(client.request('fixture-error', {}), /fixture failure/);
});
test('LSP pending requests time out or fail when the server exits, without hanging the editor', async t => {
  const client = create(t); await client.request('initialize', {});
  await assert.rejects(client.request('hang', {}, 20), /超时/);
  assert.equal(client.pending.size, 0);
  await assert.rejects(client.request('fixture-exit', {}), /已结束/);
  assert.equal(client.closed, true); assert.equal(client.pending.size, 0);
});
test('LSP rejects invalid protocol lengths before decoding a response', t => {
  const client = create(t);
  assert.throws(() => client.consume(Buffer.from('Content-Length: 99999999\r\n\r\n')), /长度无效/);
});
