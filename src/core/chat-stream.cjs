/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Shared OpenAI-compatible SSE reader. Ignores reasoning and usage-only events.
async function readStream(response, onToken = () => {}, name = '模型服务') {
  if (!response.body) throw new Error(`${name} 未返回响应流`);
  const decoder = new TextDecoder();
  let buffer = '', data = [], output = '', finished = false;
  function event() {
    if (!data.length) return;
    const raw = data.join('\n'); data = [];
    if (raw.trim() === '[DONE]') { finished = true; return; }
    const item = JSON.parse(raw);
    if (item.error) throw new Error(typeof item.error === 'string' ? item.error : item.error.message || `${name} 生成失败`);
    const choice = item.choices?.[0];
    if (!choice) return; // Usage-only chunks and metadata carry no content.
    if (choice.finish_reason && choice.finish_reason !== 'stop') {
      const error = new Error(choice.finish_reason === 'length' ? '模型输出达到 Token 上限（length）' : `模型未正常完成（${choice.finish_reason}）`);
      error.code = 'MODEL_INCOMPLETE'; error.status = choice.finish_reason; throw error;
    }
    if (choice.delta?.refusal) throw new Error('模型拒绝了此请求，请调整需求后重试');
    const token = choice.delta?.content;
    if (typeof token === 'string') {
      output += token;
      if (output.length > 600000) throw new Error('模型输出过长，请缩小修改范围');
      if (token) onToken(token);
    }
  }
  function line(value) {
    if (!value) event();
    else if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
  }
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length + data.join('').length > 1000000) throw new Error(`${name} 响应异常`);
    const lines = buffer.split('\n'); buffer = lines.pop();
    for (const value of lines) line(value.replace(/\r$/, ''));
    if (finished) break;
  }
  if (!finished) { line((buffer + decoder.decode()).replace(/\r$/, '')); event(); }
  if (!finished) throw new Error('模型响应中断，请重试');
  if (!output.trim()) throw new Error('模型没有返回内容，请检查模型或重试');
  return output;
}
async function readGeminiInteractionStream(response, onToken = () => {}) {
  if (!response.body) throw new Error('Gemini 未返回响应流');
  const decoder = new TextDecoder();
  let buffer = '', data = [], output = '', completed = false, status = '';
  function event() {
    if (!data.length) return;
    const raw = data.join('\n'); data = [];
    if (raw.trim() === '[DONE]') return;
    const item = JSON.parse(raw);
    if (item.error) throw new Error(typeof item.error === 'string' ? item.error : item.error.message || 'Gemini 生成失败');
    if (item.event_type === 'step.delta' && item.delta?.type === 'text' && typeof item.delta.text === 'string') {
      output += item.delta.text;
      if (output.length > 600000) throw new Error('模型输出过长，请缩小修改范围');
      if (item.delta.text) onToken(item.delta.text);
    }
    if (item.event_type === 'interaction.completed') {
      status = item.interaction?.status || '';
      completed = status === 'completed';
    }
  }
  function line(value) {
    if (!value) event();
    else if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
  }
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length + data.join('').length > 1000000) throw new Error('Gemini 响应异常');
    const lines = buffer.split('\n'); buffer = lines.pop();
    for (const value of lines) line(value.replace(/\r$/, ''));
  }
  line((buffer + decoder.decode()).replace(/\r$/, '')); event();
  if (!completed) {
    if (status === 'incomplete' || status === 'budget_exceeded') {
      const error = new Error(status === 'budget_exceeded' ? 'Gemini 本次生成的 Token 预算已用完' : 'Gemini 输出达到 Token 上限');
      error.code = 'MODEL_INCOMPLETE'; error.status = status; throw error;
    }
    throw new Error(status ? `Gemini 未正常完成（${status}），请重试` : '模型响应中断，请重试');
  }
  if (!output.trim()) throw new Error('模型没有返回内容，请检查模型或重试');
  return output;
}
module.exports = { readStream, readGeminiInteractionStream };
