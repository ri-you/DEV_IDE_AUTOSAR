/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readAttachment, parseAttachment } = require('../src/core/attachments.cjs');
const { describeImages, attachmentCapability } = require('../src/core/vision.cjs');

test('file attachments accept UTF-8 text and real images, rejecting unsupported or oversized files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-attachment-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const textFile = path.join(root, 'notes.md'), imageFile = path.join(root, 'screen.png'), invalid = path.join(root, 'fake.png'), pdfFile = path.join(root, 'manual.pdf');
  await fs.writeFile(textFile, '# 诊断说明\n故障码 P1234');
  await fs.writeFile(imageFile, Buffer.from('89504e470d0a1a0a00000000', 'hex'));
  await fs.writeFile(invalid, 'not a PNG');
  assert.equal((await readAttachment(textFile)).content.includes('P1234'), true);
  assert.equal((await readAttachment(imageFile)).mime, 'image/png');
  await assert.rejects(readAttachment(invalid), /格式与内容不匹配/);
  await fs.writeFile(pdfFile, '%PDF-1.7\n1 0 obj\n');
  await assert.rejects(readAttachment(pdfFile), /暂无法读取/);
  assert.equal((await readAttachment(pdfFile, 'gemini')).mime, 'application/pdf');
  await fs.writeFile(textFile, Buffer.alloc(1024 * 1024 + 1));
  await assert.rejects(readAttachment(textFile), /超过 1 MB/);
});

test('dropped file bytes use the same attachment validation as chosen files', () => {
  assert.equal(parseAttachment('dropped.md', Buffer.from('# hello'), 'gemini').content, '# hello');
  assert.throws(() => parseAttachment('fake.png', Buffer.from('not an image'), 'gemini'), /格式与内容不匹配/);
  assert.throws(() => parseAttachment('manual.pdf', Buffer.from('%PDF-1.7'), 'ollama'), /暂无法读取/);
  assert.equal(parseAttachment('manual.pdf', Buffer.from('%PDF-1.7'), 'gemini').kind, 'document');
});

test('Ollama vision sends image bytes only to a vision-capable model', async t => {
  const seen = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    seen.push({ url, body: JSON.parse(options.body) });
    return url.endsWith('/api/show') ? Response.json({ capabilities: ['vision', 'completion'] }) : Response.json({ message: { content: '图片显示一个错误对话框' } });
  });
  const result = await describeImages({ provider: 'ollama', model: 'vision:test', prompt: '检查界面', images: [{ mime: 'image/png', data: 'aGVsbG8=' }] });
  assert.match(result, /错误对话框/);
  assert.deepEqual(seen[1].body.messages[0].images, ['aGVsbG8=']);
  assert.match(seen[1].body.messages[0].content, /检查界面/);
});

test('a text-only Ollama model cannot use attachments even when another vision model is installed', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options = {}) => {
    calls.push({ url, body: options.body && JSON.parse(options.body) });
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'coder:7b' }, { name: 'qwen2.5vl:7b' }] });
    if (url.endsWith('/api/show')) return Response.json({ capabilities: options.body.includes('qwen2.5vl') ? ['vision', 'completion'] : ['completion'] });
    return Response.json({ message: { content: '图片中有红色错误提示' } });
  });
  assert.equal((await attachmentCapability({ provider: 'ollama', model: 'coder:7b' })).supported, false);
  await assert.rejects(describeImages({ provider: 'ollama', model: 'coder:7b', images: [{ mime: 'image/png', data: 'aGVsbG8=' }] }), /不支持图片和文件附件/);
  assert.equal(calls.some(call => call.url.endsWith('/api/tags') || call.url.endsWith('/api/chat')), false);
});

test('a text-only Ollama model blocks image requests', async t => {
  let chatCalls = 0;
  t.mock.method(global, 'fetch', async (url) => {
    if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'coder:7b' }] });
    if (url.endsWith('/api/chat')) chatCalls++;
    return Response.json({ capabilities: ['completion'] });
  });
  await assert.rejects(describeImages({ provider: 'ollama', model: 'coder:7b', images: [{ mime: 'image/png', data: 'aGVsbG8=' }] }), /不支持图片和文件附件/);
  assert.equal(chatCalls, 0);
});

test('LM Studio and Gemini use their supported multimodal request formats', async t => {
  const bodies = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    bodies.push({ url, headers: options.headers, body: options.body && JSON.parse(options.body) });
    if (url.endsWith('/api/v1/models')) return Response.json({ models: [{ key: 'vlm', type: 'llm', capabilities: { vision: true } }] });
    return url.endsWith('/interactions') ? Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '一张架构图' }] }] }) : Response.json({ choices: [{ message: { content: '一个按钮' } }] });
  });
  const image = [{ mime: 'image/png', data: 'aGVsbG8=' }];
  assert.equal(await describeImages({ provider: 'lmstudio', model: 'vlm', images: image }), '一个按钮');
  assert.equal(bodies[1].body.messages[0].content[1].image_url.url, 'data:image/png;base64,aGVsbG8=');
  assert.equal(await describeImages({ provider: 'gemini', apiKey: 'secret', model: 'gemini-vision', images: image }), '一张架构图');
  assert.equal(bodies[2].body.input[1].mime_type, 'image/png');
  assert.equal(bodies[2].headers['x-goog-api-key'], 'secret');
});

test('LM Studio rejects attachments for a text model even when a VLM is available', async t => {
  const calls = [], used = [];
  t.mock.method(global, 'fetch', async (url, options = {}) => {
    calls.push({ url, body: options.body && JSON.parse(options.body) });
    if (url.endsWith('/api/v1/models')) return Response.json({ models: [
      { key: 'coder', type: 'llm', capabilities: { vision: false }, loaded_instances: [{ id: 'coder' }] },
      { key: 'qwen-vl', type: 'llm', capabilities: { vision: true }, loaded_instances: [{ id: 'qwen-vl' }] }
    ] });
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'coder' }, { id: 'qwen-vl' }] });
    return Response.json({ choices: [{ message: { content: '图片是一张架构图' } }] });
  });
  assert.equal((await attachmentCapability({ provider: 'lmstudio', model: 'coder' })).supported, false);
  await assert.rejects(describeImages({ provider: 'lmstudio', model: 'coder', images: [{ mime: 'image/png', data: 'aGVsbG8=' }], onModel: model => used.push(model) }), /不支持图片和文件附件/);
  assert.deepEqual(used, []);
  assert.equal(calls.some(call => call.url.endsWith('/chat/completions')), false);
  assert.equal((await attachmentCapability({ provider: 'lmstudio', model: 'qwen-vl' })).supported, true);
});

test('Gemini 3.1 Flash-Lite accepts image and PDF attachments through the selected model', async t => {
  const seen = [];
  t.mock.method(global, 'fetch', async (_url, options) => {
    seen.push(JSON.parse(options.body));
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '文档中包含一张界面截图' }] }] });
  });
  const settings = { provider: 'gemini', model: 'gemini-3.1-flash-lite', apiKey: 'test-key' };
  assert.equal((await attachmentCapability(settings)).supported, true);
  const description = await describeImages({ ...settings, images: [{ mime: 'image/png', data: 'aGVsbG8=' }], documents: [{ mime: 'application/pdf', data: 'cGRm' }] });
  assert.match(description, /界面截图/);
  assert.equal(seen[0].model, 'gemini-3.1-flash-lite');
  assert.deepEqual(seen[0].input.slice(1).map(item => item.type), ['image', 'document']);
});

test('Gemini attachment analysis reports incomplete responses accurately', async t => {
  t.mock.method(global, 'fetch', async () => Response.json({ status: 'incomplete', steps: [] }));
  await assert.rejects(describeImages({ provider: 'gemini', model: 'gemini-3.1-flash-lite', apiKey: 'test-key', images: [{ mime: 'image/png', data: 'aGVsbG8=' }] }), /输出 Token 上限/);
});
