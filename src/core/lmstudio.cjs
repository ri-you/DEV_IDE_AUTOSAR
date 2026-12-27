/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { readStream } = require('./chat-stream.cjs');
const { messages, schema } = require('./ollama.cjs');

function endpoint(value) {
  const url = new URL(value || 'http://127.0.0.1:1234/v1');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !['/', '/v1', '/v1/'].includes(url.pathname)) throw new Error('请输入本机 LM Studio 地址，例如 http://127.0.0.1:1234/v1');
  return `${url.origin}/v1`;
}
function headers(apiKey) {
  if (apiKey != null && (typeof apiKey !== 'string' || /[\r\n]/.test(apiKey) || apiKey.length > 8192)) throw new Error('API Token 格式无效');
  return { 'Content-Type': 'application/json', ...(apiKey?.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}) };
}
async function check(response) {
  if (response.ok) return;
  if ([401, 403].includes(response.status)) throw new Error('LM Studio 拒绝访问，请检查连接设置中的 API Token');
  throw new Error(`LM Studio HTTP ${response.status}：${(await response.text()).slice(0, 600)}`);
}
async function models(base, apiKey) {
  const response = await fetch(`${endpoint(base)}/models`, { headers: headers(apiKey), signal: AbortSignal.timeout(8000), redirect: 'error' });
  await check(response);
  const result = await response.json();
  if (!Array.isArray(result.data)) throw new Error('LM Studio 模型列表格式无效');
  return result.data.map(m => m.id).filter(id => typeof id === 'string' && id);
}
async function chat({ base, apiKey, model, prompt, context, mode, signal, onToken, chatMessages, outputSchema, locale }) {
  if (!model || !prompt?.trim()) throw new Error('请选择模型并输入需求');
  const response = await fetch(`${endpoint(base)}/chat/completions`, {
    method: 'POST', headers: headers(apiKey), signal, redirect: 'error',
    body: JSON.stringify({ model, stream: true, temperature: 0.15, messages: chatMessages || messages(prompt, context, mode, locale), ...(outputSchema || mode === 'edit' ? { response_format: { type: 'json_schema', json_schema: { name: outputSchema ? 'project_exploration' : 'code_changes', schema: outputSchema || schema } } } : {}) })
  });
  await check(response);
  return readStream(response, onToken, 'LM Studio');
}

module.exports = { endpoint, models, chat };
