/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const cloud = require('../src/core/cloud.cjs');
const providers = require('../src/core/providers.cjs');
const { Project } = require('../src/core/project.cjs');
const { runAgent } = require('../src/core/agent.cjs');
const ids = { openai: 'gpt-test', deepseek: 'deepseek-test', gemini: 'gemini-3.6-flash' };
const sse = content => new Response('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'not output', content }, finish_reason: 'stop' }] }) + '\r\n\r\ndata: [DONE]\r\n\r\n');
const geminiSse = content => new Response([
  'event: step.delta\r\ndata: ' + JSON.stringify({ event_type: 'step.delta', index: 0, delta: { type: 'text', text: content } }),
  'event: interaction.completed\r\ndata: ' + JSON.stringify({ event_type: 'interaction.completed', interaction: { status: 'completed' } }),
  'event: done\r\ndata: [DONE]\r\n\r\n'
].join('\r\n\r\n'));
for (const provider of Object.keys(cloud.services)) {
  test(`${provider}: official HTTPS endpoints, key requirement and model list`, async t => {
    assert.equal(cloud.endpoint(provider), cloud.services[provider].base);
    for (const bad of ['http://api.openai.com/v1', cloud.services[provider].base + '?key=secret']) assert.throws(() => cloud.endpoint(provider, bad));
    assert.equal(cloud.endpoint(provider, 'https://gateway.example/team/v1/'), 'https://gateway.example/team/v1');
    let calls = 0;
    t.mock.method(global, 'fetch', async (url, options) => {
      calls++; assert.equal(url, cloud.services[provider].base + '/models');
      if (provider === 'gemini') {
        assert.equal(options.headers['x-goog-api-key'], 'key');
        assert.equal(options.headers.Authorization, undefined);
      } else assert.equal(options.headers.Authorization, 'Bearer key');
      assert.equal(options.redirect, 'error');
      if (provider === 'gemini') return Response.json({ models: [
        { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-embed', supportedGenerationMethods: ['embedContent'] }
      ] });
      return Response.json({ data: [{ id: ids[provider] }, { id: ids[provider] }, { id: 'text-embedding-3-small' }, { id: 'gemini-test-image' }] });
    });
    await assert.rejects(providers.models({ provider }), /API Key/); assert.equal(calls, 0);
    assert.deepEqual(await providers.models({ provider, apiKey: 'key' }), [ids[provider]]);
  });
  test(`${provider}: whole project exploration and validated code changes use cloud adapter`, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-agent-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.writeFile(path.join(root, 'index.js'), 'const value = 1;\n');
    const project = new Project(root); await project.scan();
    const calls = [];
    t.mock.method(global, 'fetch', async (url, options) => {
      assert.equal(url, provider === 'gemini' ? cloud.services.gemini.base + '/interactions' : cloud.services[provider].base + '/chat/completions');
      if (provider === 'gemini') assert.equal(options.headers['x-goog-api-key'], `key-${provider}`);
      else assert.equal(options.headers.Authorization, `Bearer key-${provider}`);
      assert.equal(options.redirect, 'error');
      const body = JSON.parse(options.body); calls.push(body);
      const responseFormat = body.response_format;
      assert.equal(body.temperature, undefined);
      if (provider === 'gemini') {
        assert.equal(body.model, ids.gemini); assert.equal(body.stream, true); assert.equal(body.store, false);
        assert.equal(body.generation_config.thinking_level, 'low');
        assert.equal(body.generation_config.max_output_tokens, responseFormat ? 32768 : 16384);
      }
      else assert.equal(body.model, ids[provider]);
      if (provider === 'openai') assert.equal(body.store, false);
      const system = provider === 'gemini' ? body.system_instruction || '' : body.messages[0].content;
      const exploring = system.includes('locating the correct');
      if (responseFormat) {
        if (provider === 'gemini') assert.equal(responseFormat.mime_type, 'application/json');
        else assert.equal(responseFormat.type, 'json_object');
        assert.match(system, /JSON Schema/);
      }
      const content = exploring ? JSON.stringify({ taskType: 'edit', done: true, reason: '已定位', actions: [] }) : responseFormat ? JSON.stringify({ summary: '改为 2', changes: [{ path: 'index.js', action: 'replace', search: 'value = 1', replace: 'value = 2' }] }) : 'index.js 定义了 value。';
      return provider === 'gemini' ? geminiSse(content) : sse(content);
    });
    const request = { provider, apiKey: `key-${provider}`, model: ids[provider], prompt: '修改 index.js', mode: 'edit', selected: [] };
    const result = await runAgent(project, request);
    assert.equal(result.changes.length, 1); assert.match(result.changes[0].diff, /value = 2/);
    assert.equal(await fs.readFile(path.join(root, 'index.js'), 'utf8'), 'const value = 1;\n');
    assert.match((await runAgent(project, { ...request, mode: 'ask' })).text, /index.js/);
    assert.equal(calls.length, 4); assert.equal(calls[3].response_format, undefined);
  });
}
test('cloud HTTP failures stop agent retries, redact keys and identify account errors', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-errors-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = new Project(root); await project.scan();
  let calls = 0;
  t.mock.method(global, 'fetch', async () => { calls++; return Response.json({ error: { message: 'bad secret-key' } }, { status: 401 }); });
  await assert.rejects(runAgent(project, { provider: 'openai', apiKey: 'secret-key', model: 'gpt-test', mode: 'ask', prompt: 'hello' }), e => /401/.test(e.message) && !e.message.includes('secret-key'));
  assert.equal(calls, 1);
});
test('cloud requests report throttling, interrupted streams, refusals and cancellation', async t => {
  const request = { provider: 'gemini', apiKey: 'key', model: 'gemini-test', prompt: 'hello', mode: 'ask' };
  const fetchMock = t.mock.method(global, 'fetch', async () => Response.json({ error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProject' }] }] } }, { status: 429 }));
  await assert.rejects(providers.chat(request), /配额/);
  fetchMock.mock.mockImplementation(async () => new Response('data: {"event_type":"interaction.completed","interaction":{"status":"completed"}}\n\n'));
  await assert.rejects(providers.chat(request), /没有返回内容/);
  fetchMock.mock.mockImplementation(async () => new Response('data: {"error":{"message":"模型拒绝了此请求"}}\n\n'));
  await assert.rejects(providers.chat(request), /拒绝/);
  fetchMock.mock.mockImplementation(async (_url, options) => { options.signal.throwIfAborted(); return geminiSse('no'); });
  await assert.rejects(providers.chat({ ...request, signal: AbortSignal.abort() }), { name: 'AbortError' });
});
test('Gemini uses Interactions API, hides unavailable 2.x models and normalizes old endpoints', async t => {
  assert.equal(cloud.normalizeModel('gemini', 'models/gemini-2.5-flash'), 'gemini-2.5-flash');
  assert.equal(cloud.normalizeModel('openai', 'models/gpt-test'), 'models/gpt-test');
  assert.equal(cloud.endpoint('gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'), cloud.services.gemini.base);
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push({ url, body: options.body && JSON.parse(options.body) });
    assert.equal(options.headers['x-goog-api-key'], 'key');
    assert.equal(options.headers.Authorization, undefined);
    if (url.endsWith('/models')) return Response.json({ models: [
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] }
    ] });
    return geminiSse('ok');
  });
  assert.deepEqual(await cloud.models('gemini', '', 'key'), ['gemini-3.6-flash']);
  assert.equal(await cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'models/gemini-3.6-flash', prompt: 'hello', mode: 'ask', chatMessages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'hello' }] }), 'ok');
  assert.equal(calls[1].url, cloud.services.gemini.base + '/interactions');
  assert.equal(calls[1].body.model, 'gemini-3.6-flash');
  assert.equal(calls[1].body.system_instruction, 'system');
  assert.equal(calls[1].body.input, 'hello');
  assert.equal(calls[1].body.store, false);
});
test('Gemini 404 identifies the normalized model that failed', async t => {
  t.mock.method(global, 'fetch', async () => Response.json({ error: { message: 'model not found' } }, { status: 404 }));
  await assert.rejects(cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'models/gemini-retired', prompt: 'hello', mode: 'ask' }), /模型“gemini-retired”.*刷新模型列表/);
});
test('Gemini reports incomplete output as retryable and reserves a larger answer budget', async t => {
  let payload;
  t.mock.method(global, 'fetch', async (_url, options) => {
    payload = JSON.parse(options.body);
    return new Response('data: ' + JSON.stringify({ event_type: 'interaction.completed', interaction: { status: 'incomplete' } }) + '\n\n');
  });
  await assert.rejects(cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'gemini-3.6-flash', prompt: 'hello', mode: 'ask' }), error => error.code === 'MODEL_INCOMPLETE' && /Token 上限/.test(error.message));
  assert.deepEqual(payload.generation_config, { max_output_tokens: 16384, thinking_level: 'low' });
});
test('Gemini accepts the agent retry budget up to the model 64K output limit', async t => {
  let payload;
  t.mock.method(global, 'fetch', async (_url, options) => { payload = JSON.parse(options.body); return geminiSse('ok'); });
  assert.equal(await cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'gemini-3.6-flash', prompt: 'hello', mode: 'edit', maxOutputTokens: 65536, thinkingLevel: 'minimal' }), 'ok');
  assert.deepEqual(payload.generation_config, { max_output_tokens: 65536, thinking_level: 'minimal' });
});
test('Gemini explains new-project model restrictions and recommends the current model', async t => {
  t.mock.method(global, 'fetch', async () => Response.json({ error: { message: 'This model models/gemini-2.5-flash is no longer available to new users.' } }, { status: 404 }));
  await assert.rejects(cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'gemini-2.5-flash', prompt: 'hello', mode: 'ask' }), /不向新的 API 项目开放.*gemini-3\.6-flash/);
});
test('Gemini reports the quota dimension and retries only a short server-requested delay', async t => {
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    calls++;
    if (calls === 1) return Response.json({ error: { message: 'Quota exceeded', details: [
      { violations: [{ quotaId: 'GenerateRequestsPerMinutePerProject', quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests' }] },
      { retryDelay: '0.01s' }
    ] } }, { status: 429 });
    return geminiSse('ok');
  });
  assert.equal(await cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'gemini-3.6-flash', prompt: 'hello', mode: 'ask' }), 'ok');
  assert.equal(calls, 2);

  t.mock.restoreAll();
  t.mock.method(global, 'fetch', async () => Response.json({ error: { message: 'Quota exceeded', details: [
    { violations: [{ quotaId: 'GenerateTokensPerDayPerProject', quotaMetric: 'tokens' }] },
    { retryDelay: '30s' }
  ] } }, { status: 429 }));
  await assert.rejects(cloud.chat({ provider: 'gemini', apiKey: 'key', model: 'gemini-3.6-flash', prompt: 'hello', mode: 'ask' }), /今日项目配额已用完.*30s/);
});
