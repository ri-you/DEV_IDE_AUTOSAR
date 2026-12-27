/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { embeddingModels } = require('../src/core/embedding-models.cjs');

test('Ollama lists only models with embedding capability', async t => {
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'coder:latest' }, { name: 'custom-vector:latest' }, { name: 'nomic-embed-text:latest' }] });
    const model = JSON.parse(options.body).model;
    return Response.json({ capabilities: model === 'custom-vector:latest' || model === 'nomic-embed-text:latest' ? ['embedding'] : ['completion'] });
  });
  assert.deepEqual(await embeddingModels({ provider: 'ollama' }), ['custom-vector:latest', 'nomic-embed-text:latest']);
});

test('LM Studio uses native model types and falls back to older native endpoint', async t => {
  const urls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    urls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer local-token');
    if (url.endsWith('/api/v1/models')) return new Response('', { status: 404 });
    return Response.json({ data: [{ type: 'llm', id: 'coder' }, { type: 'embeddings', id: 'nomic-embed' }] });
  });
  assert.deepEqual(await embeddingModels({ provider: 'lmstudio', apiKey: 'local-token' }), ['nomic-embed']);
  assert.deepEqual(urls, ['http://127.0.0.1:1234/api/v1/models', 'http://127.0.0.1:1234/api/v0/models']);
});

test('cloud lists filter embedding models without returning chat models', async t => {
  t.mock.method(global, 'fetch', async url => url.includes('generativelanguage.googleapis.com')
    ? Response.json({ models: [{ name: 'models/gemini-chat', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] }] })
    : Response.json({ data: [{ id: 'gpt-test' }, { id: 'text-embedding-3-small' }] }));
  assert.deepEqual(await embeddingModels({ provider: 'openai', apiKey: 'test' }), ['text-embedding-3-small']);
  assert.deepEqual(await embeddingModels({ provider: 'gemini', apiKey: 'test' }), ['gemini-embedding-001']);
});
