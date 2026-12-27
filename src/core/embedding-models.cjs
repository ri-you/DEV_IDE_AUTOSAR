/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const ollama = require('./ollama.cjs');
const lmstudio = require('./lmstudio.cjs');
const cloud = require('./cloud.cjs');
const { validateConfig } = require('./rag.cjs');

const embeddingName = name => /(?:^|[-_/])(embed(?:ding)?|bge|e5|gte|nomic)(?:[-_/:.]|$)/i.test(name);
async function jsonResponse(url, options, provider) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error', ...options });
  if (!response.ok) throw new Error(`${provider} 获取 Embedding 模型失败：HTTP ${response.status}`);
  return response.json();
}
async function ollamaModels(base) {
  const origin = ollama.endpoint(base);
  const tags = await jsonResponse(`${origin}/api/tags`, {}, 'Ollama');
  if (!Array.isArray(tags.models)) throw new Error('Ollama 模型列表格式无效');
  const names = tags.models.map(item => item.name).filter(name => typeof name === 'string' && name);
  const found = [];
  for (let start = 0; start < names.length; start += 4) {
    const batch = await Promise.all(names.slice(start, start + 4).map(async name => {
      try {
        const details = await jsonResponse(`${origin}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name }) }, 'Ollama');
        return Array.isArray(details.capabilities) ? details.capabilities.includes('embedding') : embeddingName(name) ? true : false;
      } catch { return embeddingName(name); }
    }));
    batch.forEach((matched, offset) => { if (matched) found.push(names[start + offset]); });
  }
  return found;
}
async function lmstudioModels(base, apiKey) {
  const origin = new URL(lmstudio.endpoint(base)).origin;
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  let response = await fetch(`${origin}/api/v1/models`, { headers, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (response.status === 404) response = await fetch(`${origin}/api/v0/models`, { headers, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new Error(`LM Studio 获取 Embedding 模型失败：HTTP ${response.status}`);
  const body = await response.json();
  const list = Array.isArray(body.models) ? body.models : body.data;
  if (!Array.isArray(list)) throw new Error('LM Studio 模型列表格式无效');
  return list.filter(item => ['embedding', 'embeddings'].includes(item.type)).map(item => item.key || item.id).filter(id => typeof id === 'string' && id);
}
async function openaiModels(base, apiKey) {
  const body = await jsonResponse(`${cloud.endpoint('openai', base)}/models`, { headers: { Authorization: `Bearer ${apiKey}` } }, 'OpenAI');
  if (!Array.isArray(body.data)) throw new Error('OpenAI 模型列表格式无效');
  return body.data.map(item => item.id).filter(id => typeof id === 'string' && /embedding/i.test(id));
}
async function geminiModels(base, apiKey) {
  const url = cloud.endpoint('gemini', base);
  const models = [];
  let pageToken = '';
  for (let page = 0; page < 10; page++) {
    const suffix = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : '';
    const body = await jsonResponse(`${url}/models${suffix}`, { headers: { 'x-goog-api-key': apiKey } }, 'Gemini');
    if (!Array.isArray(body.models)) throw new Error('Gemini 模型列表格式无效');
    models.push(...body.models.filter(item => item.supportedGenerationMethods?.some(method => ['embedContent', 'batchEmbedContents'].includes(method))).map(item => String(item.name || '').replace(/^models\//, '')));
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }
  return models;
}
async function embeddingModels(input) {
  const config = validateConfig({ ...input, enabled: false });
  if (config.provider === 'builtin') return [config.model];
  if (['openai', 'gemini'].includes(config.provider) && !config.apiKey) throw new Error('请先填写 API Key');
  const result = config.provider === 'ollama' ? await ollamaModels(config.base)
    : config.provider === 'lmstudio' ? await lmstudioModels(config.base, config.apiKey)
      : config.provider === 'openai' ? await openaiModels(config.base, config.apiKey)
        : await geminiModels(config.base, config.apiKey);
  return [...new Set(result)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

module.exports = { embeddingModels };
