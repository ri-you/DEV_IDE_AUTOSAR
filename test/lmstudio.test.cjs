/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const lm = require('../src/core/lmstudio.cjs');
const providers = require('../src/core/providers.cjs');
async function server(t, fn) {
  const server = http.createServer(fn);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}
const request = base => ({ provider: 'lmstudio', base, model: 'coder', prompt: '你好', context: 'function greet() {}', mode: 'edit', onToken() {} });
test('LM Studio accepts root or /v1 and rejects remote or malformed endpoints', () => {
  for (const suffix of ['', '/', '/v1', '/v1/']) assert.equal(lm.endpoint('http://localhost:1234' + suffix), 'http://localhost:1234/v1');
  for (const value of ['https://example.com/v1', 'http://localhost:1234/api', 'http://a:b@localhost', 'http://localhost?x=1']) assert.throws(() => lm.endpoint(value));
  assert.throws(() => providers.models({ provider: 'unknown' }), /不支持/);
});
test('LM Studio model listing includes optional authentication', async t => {
  const base = await server(t, (req, res) => {
    assert.equal(req.url, '/v1/models'); assert.equal(req.headers.authorization, 'Bearer local-token');
    res.end(JSON.stringify({ data: [{ id: 'coder' }, { id: 'another' }] }));
  });
  assert.deepEqual(await providers.models({ provider: 'lmstudio', base, apiKey: 'local-token' }), ['coder', 'another']);
});
test('LM Studio streams UTF-8 SSE with CRLF and structured code changes', async t => {
  let payload;
  const base = await server(t, async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions');
    let body = ''; for await (const chunk of req) body += chunk; payload = JSON.parse(body);
    res.setHeader('Content-Type', 'text/event-stream');
    const events = ': heartbeat\r\n\r\ndata: ' + JSON.stringify({ choices: [{ delta: { role: 'assistant', reasoning_content: 'private reasoning' } }] }) + '\r\n\r\ndata: ' + JSON.stringify({ choices: [{ delta: { content: '你好，代码' } }] }) + '\r\n\r\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\r\n\r\ndata: {"choices":[],"usage":{}}\r\n\r\ndata: [DONE]\r\n\r\n';
    const bytes = Buffer.from(events);
    for (let i = 0; i < bytes.length; i += 7) { res.write(bytes.subarray(i, i + 7)); await new Promise(resolve => setImmediate(resolve)); }
    res.end();
  });
  let output = '';
  assert.equal(await providers.chat({ ...request(base), onToken: token => output += token }), '你好，代码');
  assert.equal(output, '你好，代码'); assert.equal(payload.response_format.type, 'json_schema');
  assert.equal(payload.response_format.json_schema.schema.properties.changes.type, 'array');
  assert.equal(payload.options, undefined); assert.equal(payload.format, undefined);
});
test('LM Studio ask does not force JSON, handles final event without newline', async t => {
  const base = await server(t, async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).response_format, undefined);
    res.end('data: {"choices":[{"delta":{"content":"Answer"}}]}\n\ndata: [DONE]');
  });
  assert.equal(await lm.chat({ ...request(base), mode: 'ask' }), 'Answer');
});
test('LM Studio reports auth, stream errors, truncation and length limits', async t => {
  const cases = [
    [401, '', /Token/],
    [200, 'data: {"error":{"message":"model unavailable"}}\n\n', /model unavailable/],
    [200, 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n', /中断/],
    [200, 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n', /length/],
    [200, 'data: [DONE]\n\n', /没有返回/]
  ];
  for (const [status, data, error] of cases) {
    const base = await server(t, (_req, res) => { res.statusCode = status; res.end(data); });
    await assert.rejects(lm.chat(request(base)), error);
  }
});
test('LM Studio generation can be cancelled while streaming', async t => {
  let started;
  const ready = new Promise(resolve => started = resolve);
  const base = await server(t, (_req, res) => { res.write('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'); started(); });
  const controller = new AbortController();
  const result = lm.chat({ ...request(base), signal: controller.signal });
  await ready; controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
});
