/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { responseLanguageInstruction } = require('./response-language.cjs');
const ollama = require('./ollama.cjs');
const lmstudio = require('./lmstudio.cjs');
const cloud = require('./cloud.cjs');

async function checked(response, provider, apiKey = '') {
  if (response.ok) return response.json();
  const detail = (await response.text()).split(apiKey || '\0').join('[已隐藏密钥]').slice(0, 300);
  const hint = [400, 415, 422].includes(response.status) ? '当前模型可能不支持图片，请选择视觉模型' : '请检查模型、服务地址和访问权限';
  throw new Error(`${provider} 图片分析失败（HTTP ${response.status}）：${hint}${detail ? `。${detail}` : ''}`);
}
async function lmstudioSupportsVision(base, apiKey, selectedModel, signal) {
  const origin = new URL(lmstudio.endpoint(base)).origin;
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  let response = await fetch(`${origin}/api/v1/models`, { headers, signal, redirect: 'error' });
  if (response.status === 404) response = await fetch(`${origin}/api/v0/models`, { headers, signal, redirect: 'error' });
  if (response.status === 404) return false;
  const body = await checked(response, 'LM Studio', apiKey);
  const records = Array.isArray(body.models) ? body.models : body.data;
  if (!Array.isArray(records)) throw new Error('LM Studio 模型列表格式无效');
  const namesOf = item => [item.key, item.id, ...(item.loaded_instances || []).map(instance => instance.id)].filter(Boolean);
  const current = records.find(item => namesOf(item).includes(selectedModel));
  return current?.capabilities?.vision === true || current?.type === 'vlm';
}
async function attachmentCapability({ provider, base, apiKey = '', model }, signal) {
  if (!model) return { supported: false, reason: '请先选择支持图片的模型' };
  let supported = false;
  if (provider === 'ollama') {
    const response = await fetch(`${ollama.endpoint(base)}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }), signal, redirect: 'error' });
    supported = (await checked(response, 'Ollama')).capabilities?.includes('vision') === true;
  } else if (provider === 'lmstudio') supported = await lmstudioSupportsVision(base, apiKey, model, signal);
  else if (provider === 'gemini') supported = /^gemini-/i.test(model.replace(/^models\//, ''));
  else if (provider === 'openai') supported = /^(?:gpt-(?:4o|4\.1|4\.5|5|6)(?:-|$)|chatgpt-4o(?:-|$)|o[134](?:-|$))/i.test(model);
  return { supported, reason: supported ? '' : `当前模型“${model}”不支持图片和文件附件，请选择支持多模态的模型` };
}
function geminiInteractionText(body) {
  const status = body?.status;
  if (status === 'incomplete') throw new Error('Gemini 附件分析达到输出 Token 上限，请缩小需求或减少附件后重试');
  if (status && status !== 'completed') throw new Error(`Gemini 附件分析未完成（${status}），请稍后重试`);
  const steps = Array.isArray(body?.steps) ? body.steps : [];
  const current = steps.filter(step => step.type === 'model_output').flatMap(step => Array.isArray(step.content) ? step.content : []);
  const legacy = Array.isArray(body?.outputs) ? body.outputs : Array.isArray(body?.output) ? body.output : [];
  const text = [...current, ...legacy].filter(item => item?.type === 'text' && typeof item.text === 'string').map(item => item.text).join('\n');
  return text || body?.output_text || '';
}
async function describeImages({ provider, base, apiKey = '', model, prompt, images = [], documents = [], signal, onModel = () => {}, locale }) {
  if (!images.length && !documents.length) return '';
  if (!model) throw new Error('请先选择支持图片的视觉模型');
  if (documents.length && provider !== 'gemini') throw new Error('当前仅 Gemini 支持 PDF 附件');
  const capability = await attachmentCapability({ provider, base, apiKey, model }, signal);
  if (!capability.supported) throw new Error(capability.reason);
  const instruction = `Describe visible information in the attached images or documents relevant to the user request, including text, layout, components, errors, and important details. Do not guess invisible content. ${responseLanguageInstruction(locale)} USER REQUEST: ${String(prompt || '').slice(0, 2000)}`;
  const timeout = AbortSignal.timeout(120000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response, output;
  if (provider === 'ollama') {
    const origin = ollama.endpoint(base);
    onModel(model);
    response = await fetch(`${origin}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: requestSignal, redirect: 'error', body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: instruction, images: images.map(item => item.data) }] }) });
    output = (await checked(response, 'Ollama')).message?.content;
  } else if (provider === 'lmstudio' || provider === 'openai') {
    onModel(model);
    const url = provider === 'lmstudio' ? lmstudio.endpoint(base) : cloud.endpoint('openai', base);
    const content = [{ type: 'text', text: instruction }, ...images.map(item => ({ type: 'image_url', image_url: { url: `data:${item.mime};base64,${item.data}` } }))];
    response = await fetch(`${url}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) }, signal: requestSignal, redirect: 'error', body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content }] }) });
    output = (await checked(response, provider === 'lmstudio' ? 'LM Studio' : 'OpenAI', apiKey)).choices?.[0]?.message?.content;
  } else if (provider === 'gemini') {
    onModel(model);
    const url = cloud.endpoint('gemini', base);
    response = await fetch(`${url}/interactions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, signal: requestSignal, redirect: 'error', body: JSON.stringify({ model: model.replace(/^models\//, ''), input: [{ type: 'text', text: instruction }, ...images.map(item => ({ type: 'image', data: item.data, mime_type: item.mime })), ...documents.map(item => ({ type: 'document', data: item.data, mime_type: item.mime }))] }) });
    const body = await checked(response, 'Gemini', apiKey);
    output = geminiInteractionText(body);
  } else throw new Error('当前模型服务不支持图片输入');
  if (typeof output !== 'string' || !output.trim()) throw new Error(`${provider === 'gemini' ? 'Gemini 附件分析已完成，但响应中没有文本描述' : '视觉模型没有返回图片描述，请检查所选模型是否支持图片'}`);
  return output.trim().slice(0, 12000);
}

module.exports = { describeImages, attachmentCapability };
