/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { messages, schema } = require('./ollama.cjs');
const { readStream, readGeminiInteractionStream } = require('./chat-stream.cjs');
const services = {
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com/v1' },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1' },
  gemini: { name: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta' }
};
function endpoint(provider, value) {
  const service = services[provider]; if (!service) throw new Error('不支持的云端平台');
  let url; try { url = new URL(value || service.base); } catch { throw new Error(`${service.name} 服务地址无效`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('云端服务地址必须为 HTTPS，且不能包含账号、密码或查询参数');
  const official = new URL(service.base);
  const suffix = url.pathname.replace(/\/$/, '');
  if (url.origin === official.origin && (provider === 'gemini' ? ['', '/v1beta', '/v1beta/openai'] : ['', '/v1']).includes(suffix)) return service.base;
  return `${url.origin}${suffix || '/v1'}`;
}
function headers(apiKey) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || /[\r\n]/.test(apiKey) || apiKey.length > 8192) throw new Error('请填写有效的 API Key');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` };
}
function geminiHeaders(apiKey) {
  headers(apiKey); // Reuse API key validation without sending a bearer token.
  return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() };
}
function nativeGemini(provider, url) {
  return provider === 'gemini' && new URL(url).origin === 'https://generativelanguage.googleapis.com';
}
function failure(message) { const error = new Error(message); error.fatal = true; return error; }
function normalizeModel(provider, model) {
  const value = typeof model === 'string' ? model.trim() : '';
  return provider === 'gemini' ? value.replace(/^models\//, '') : value;
}
function quotaDescription(body, response) {
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  const violations = details.flatMap(item => Array.isArray(item.violations) ? item.violations : []);
  const retry = details.find(item => typeof item.retryDelay === 'string')?.retryDelay || response.headers.get('retry-after') || '';
  const values = violations.map(item => [item.quotaId, item.quotaMetric, item.description, item.subject].filter(Boolean).join(' ')).join('；');
  let kind = '';
  if (/limit[^0-9]*0|quota[^0-9]*0/i.test(`${body?.error?.message || ''} ${values}`)) kind = '当前项目对该模型的可用配额为 0';
  else if (/per.?day|requests.?per.?day|tokens.?per.?day|rpd|tpd/i.test(values)) kind = '今日项目配额已用完（按太平洋时间午夜重置）';
  else if (/token.*per.?minute|per.?minute.*token|tpm/i.test(values)) kind = '项目每分钟输入 Token 配额已用完';
  else if (/request.*per.?minute|per.?minute.*request|rpm/i.test(values)) kind = '项目每分钟请求配额已用完';
  else if (violations.length) kind = '项目配额已用完';
  const parts = [kind, retry && `建议等待 ${retry} 后重试`, values && `配额项：${values}`].filter(Boolean);
  return parts.join('；').slice(0, 700);
}
async function retryPlan(response) {
  let value = response.headers.get('retry-after') || '';
  let quota = '';
  try {
    const body = await response.clone().json();
    value ||= body.error?.details?.find(item => typeof item.retryDelay === 'string')?.retryDelay || '';
    quota = body.error?.details?.flatMap(item => item.violations || []).map(item => [item.quotaId, item.quotaMetric, item.description].filter(Boolean).join(' ')).join(' ') || '';
  } catch {}
  const match = String(value).match(/^([0-9]+(?:\.[0-9]+)?)s?$/i);
  return { delay: match ? Number(match[1]) * 1000 : 0, permanent: /per.?day|rpd|tpd|limit[^0-9]*0/i.test(quota) };
}
async function geminiFetch(url, options, onStatus = () => {}, maxDelay = 60000) {
  let response = await fetch(url, options);
  if (response.status !== 429) return response;
  const plan = await retryPlan(response);
  const delay = plan.delay || 60000;
  if (plan.permanent || delay > maxDelay) return response;
  onStatus(`Gemini 暂时达到项目速率限制，将在 ${Math.ceil(delay / 1000)} 秒后自动重试一次…`);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, Math.max(250, delay));
    options.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal.reason || new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
  return fetch(url, options);
}
async function check(response, name, apiKey, model = '') {
  if (response.ok) return;
  const selected = normalizeModel(name === 'Gemini' ? 'gemini' : '', model);
  let detail = '', quota = '';
  try { const body = await response.json(); detail = typeof body.error?.message === 'string' ? body.error.message : ''; quota = quotaDescription(body, response); } catch {}
  detail = [quota, detail].filter(Boolean).join('。').split(apiKey.trim()).join('[已隐藏密钥]').slice(0, 1000);
  const restrictedGemini = name === 'Gemini' && response.status === 404 && /no longer available to new users/i.test(detail);
  const hint = restrictedGemini ? `模型“${selected}”不向新的 API 项目开放，请改用 gemini-3.6-flash` : { 400: '请检查模型是否支持文本对话和 JSON 输出', 401: '请检查 API Key', 403: '请检查 API Key 权限及服务地区', 402: '请检查账户余额', 404: selected ? `模型“${selected}”不可用于当前接口，请刷新模型列表后重新选择` : '请检查模型名称及访问权限', 429: name === 'Gemini' ? 'Google 按项目计算的请求或 Token 配额受限，请在 AI Studio 的 Rate limits 查看实际额度' : '请求受限，请检查余额、配额或稍后重试' }[response.status] || '平台请求失败，请稍后重试';
  throw failure(`${name} HTTP ${response.status}：${hint}${detail ? `。${detail}` : ''}`);
}
function textModel(provider, id) {
  if (/(embedding|image|audio|tts|transcribe|whisper|realtime|search|moderation|deep-research|codex)/i.test(id)) return false;
  if (provider === 'openai') return /^(gpt-|chatgpt-|o[134](?:-|$))/.test(id) && !/(-pro(?:-|$)|^o1(?:-|$))/.test(id);
  if (provider === 'gemini') return /^(models\/)?gemini-/.test(id) && !/(live|robotics)/i.test(id);
  return true;
}
async function models(provider, base, apiKey) {
  const url = endpoint(provider, base), native = nativeGemini(provider, url), auth = native ? geminiHeaders(apiKey) : headers(apiKey), name = services[provider].name;
  const options = { headers: auth, signal: AbortSignal.timeout(15000), redirect: 'error' };
  const response = native ? await geminiFetch(`${url}/models`, options, undefined, 10000) : await fetch(`${url}/models`, options);
  await check(response, name, apiKey);
  const body = await response.json();
  const list = native ? body.models : body.data;
  if (!Array.isArray(list)) throw new Error(`${name} 模型列表格式无效`);
  return [...new Set(list
    .filter(item => !native || item.supportedGenerationMethods?.includes('generateContent'))
    .map(item => normalizeModel(provider, native ? item.name : item.id))
    .filter(id => !native || !/^gemini-2(?:\.|-|$)/i.test(id))
    .filter(id => id && textModel(provider, id)))].sort();
}
async function chat({ provider, base, apiKey, model, prompt, context, mode, signal, onToken, onStatus, chatMessages, outputSchema, maxOutputTokens, thinkingLevel, locale }) {
  const url = endpoint(provider, base), native = nativeGemini(provider, url), auth = native ? geminiHeaders(apiKey) : headers(apiKey), name = services[provider].name;
  model = normalizeModel(provider, model);
  if (!model || !prompt?.trim()) throw failure('请选择模型并输入需求');
  const format = outputSchema || (mode === 'edit' ? schema : null);
  let input = (chatMessages || messages(prompt, context, mode, locale)).map(message => ({ ...message }));
  if (format) {
    const instructions = `Return only a JSON object matching this JSON Schema. Do not use Markdown fences.\n${JSON.stringify(format)}`;
    if (input[0]?.role === 'system') input[0].content += '\n' + instructions;
    else input.unshift({ role: 'system', content: instructions });
  }
  if (native) {
    const system = input.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
    const turns = input.filter(message => message.role !== 'system');
    const interactionInput = turns.length === 1 ? String(turns[0].content || '') : turns.map(message => `${message.role === 'assistant' ? 'Assistant' : 'User'}:\n${String(message.content || '')}`).join('\n\n');
    const outputLimit = Number.isInteger(maxOutputTokens) ? Math.max(1024, Math.min(65536, maxOutputTokens)) : format ? 32768 : 16384;
    const thinking = ['minimal', 'low', 'medium', 'high'].includes(thinkingLevel) ? thinkingLevel : 'low';
    const body = {
      model, input: interactionInput, stream: true, store: false,
      generation_config: { max_output_tokens: outputLimit, thinking_level: thinking }
    };
    if (system) body.system_instruction = system;
    if (format) body.response_format = { type: 'text', mime_type: 'application/json', schema: format };
    const response = await geminiFetch(`${url}/interactions`, { method: 'POST', headers: auth, body: JSON.stringify(body), signal, redirect: 'error' }, onStatus);
    await check(response, name, apiKey, model);
    try { return await readGeminiInteractionStream(response, onToken); }
    catch (error) { error.message = error.message.split(apiKey.trim()).join('[已隐藏密钥]'); throw error; }
  }
  const body = { model, messages: input, stream: true };
  if (format) body.response_format = { type: 'json_object' };
  // Leave sampling parameters at platform defaults, including reasoning models.
  if (provider === 'openai') body.store = false;
  const response = await fetch(`${url}/chat/completions`, { method: 'POST', headers: auth, body: JSON.stringify(body), signal, redirect: 'error' });
  await check(response, name, apiKey, model);
  try { return await readStream(response, onToken, name); }
  catch (error) { error.message = error.message.split(apiKey.trim()).join('[已隐藏密钥]'); throw error; }
}
module.exports = { services, endpoint, normalizeModel, models, chat };
