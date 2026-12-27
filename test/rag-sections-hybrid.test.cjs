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
const { chunksFor, embeddingText } = require('../src/core/rag-chunking.cjs');
const { terms, ensureKeywords, searchKeywords, fuseRanks } = require('../src/core/rag-keywords.cjs');
const { readPdf } = require('../src/core/rag-document.cjs');
const { RagIndex, validateConfig } = require('../src/core/rag.cjs');
const { Project } = require('../src/core/project.cjs');
const { pdfFixture } = require('./helpers/pdf-fixture.cjs');
const source = (text, filename = '汽车/诊断/guide.md') => ({ text, path: filename, hash: 'fixture', symbols: [] });
const table = rows => ({ query: () => ({ select: () => ({ async *[Symbol.asyncIterator]() { yield { toArray: () => rows }; } }) }) });

test('directory categories, mixed heading formats and repeated sections retain their own original context', () => {
  const text = '诊断指南\n===\n\n第一章 初始化\n\n第一节 条件\n\n先完成电源检查。\n\n1. Turn ignition on\n2. Wait for startup\n\n上述条件成立后运行。\n\n第一节 条件\n\n这是另一节的独立条件。\n\n2 Diagnostics\n\n2.1 Fault codes\n\nRead DTCs.\n\nAppendix A References\n\nISO documents.';
  const chunks = chunksFor(source(text));
  const target = chunks.find(row => row.content.includes('上述条件'));
  assert.equal(target.category, '汽车 / 诊断'); assert.equal(target.documentTitle, '诊断指南');
  assert.equal(target.section, '第一章 初始化 > 第一节 条件');
  assert.match(target.contextBefore, /Turn ignition/); assert.equal(target.contextAfter, '');
  assert.ok(chunks.find(row => row.content === 'Read DTCs.').section.includes('2 Diagnostics > 2.1 Fault codes'));
  assert.equal(chunks.at(-1).section, 'Appendix A References');
  assert.ok(chunks.every(row => Buffer.byteLength(embeddingText(row)) + 2 <= 480));
  assert.ok(target.embeddingContext && text.includes(target.embeddingContext));
});

test('contents leaders do not open body sections and PDF headings survive with source page and line provenance', async t => {
  const chunks = chunksFor(source('# Contents\n\n1 Introduction ........ 3\n\n# Body\n\nActual text.'));
  assert.equal(chunks.find(row => row.content.includes('........')).section, 'Contents');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-heading-pdf-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filename = path.join(root, 'outline.pdf');
  await fs.writeFile(filename, pdfFixture([
    [[650, 'Architecture', 20], [610, 'A normal body paragraph.', 12], [580, 'More ordinary content.', 12]],
    [[650, 'Security', 12], [610, 'Cryptographic key handling.', 12], [580, 'Another paragraph.', 12]],
  ], [{ page: 2, title: 'Security' }]));
  const document = await readPdf(filename);
  assert.ok(document.headings.some(item => item.title === 'Architecture'));
  assert.ok(document.headings.some(item => item.title === 'Security' && item.level === 1));
  const rows = chunksFor({ ...source(document.text, 'manual.pdf'), ...document });
  const hit = rows.find(row => row.content.includes('Cryptographic'));
  assert.equal(hit.section, 'Security'); assert.equal(hit.startPage, 2);
  assert.equal(document.text.split('\n')[hit.startLine - 1], hit.content);
  assert.doesNotMatch(hit.contextBefore, /ordinary content/);
});

test('portable keyword index handles identifiers, Chinese segmentation, cache, deletion and cancellation', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-bm25-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filename = path.join(root, 'keywords.sqlite');
  const rows = chunksFor(source('# 密钥管理\n\n调用 Crypto_KeyElementSet 设置密钥。\n\n诊断接口执行故障码清除。')).map((row, index) => ({ ...row, id: String(index) }));
  await ensureKeywords(filename, table(rows), 'v1');
  assert.ok(terms('Crypto_KeyElementSet').includes('crypto_keyelementset'));
  assert.ok(terms('Crypto_KeyElementSet').includes('element'));
  assert.ok(searchKeywords(filename, 'Crypto_KeyElementSet')[0].id === rows.find(row => row.content.includes('调用')).id);
  assert.ok(searchKeywords(filename, '如何清除故障码')[0].id === rows.find(row => row.content.includes('诊断接口')).id);
  const before = (await fs.stat(filename)).mtimeMs;
  await ensureKeywords(filename, { query() { throw Error('unchanged cache must not scan'); } }, 'v1');
  assert.equal((await fs.stat(filename)).mtimeMs, before);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(ensureKeywords(filename, table(rows), 'v2', abort.signal), /abort/i);
  assert.ok(searchKeywords(filename, 'Crypto_KeyElementSet').length);
  assert.deepEqual((await fs.readdir(root)).filter(name => name.endsWith('.tmp')), []);
  await ensureKeywords(filename, table([]), 'v3');
  assert.deepEqual(searchKeywords(filename, 'Crypto_KeyElementSet'), []);
});

test('hybrid retrieval recovers an exact interface outside vector candidates and exposes chapters in the graph', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-hybrid-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'docs'); await fs.mkdir(path.join(folder, '接口'), { recursive: true });
  const filler = Array.from({ length: 80 }, (_, index) => `P${index} unrelated navigation content.`).join('\n\n');
  await fs.writeFile(path.join(folder, '接口', 'manual.md'), `${filler}\n\n# 密钥接口\n\nCrypto_KeyElementSet stores a cryptographic key element.`);
  const config = validateConfig({ enabled: true, provider: 'ollama', model: 'fixture' });
  const previousFetch = global.fetch;
  global.fetch = async (_url, options) => ({ ok: true, json: async () => ({ embeddings: JSON.parse(options.body).input.map(text => text.includes('Crypto_KeyElementSet') ? [100, 0] : [0, 1]) }) });
  t.after(() => { global.fetch = previousFetch; });
  const project = new Project(folder); await project.scan(); const index = new RagIndex(root, folder);
  await index.index(project, config);
  // Force a poor semantic query vector. The matching interface is outside its top 40.
  global.fetch = async () => ({ ok: true, json: async () => ({ embeddings: [[0, 1]] }) });
  const hits = await index.search('Crypto_KeyElementSet', config, 3);
  const hit = hits.find(row => row.matchedContent.includes('stores a cryptographic'));
  assert.ok(hit, 'expected source must appear in top three despite the misleading vector');
  assert.deepEqual(hit.retrievalMethods, ['keyword']); assert.equal(hit.category, '接口'); assert.equal(hit.section, '密钥接口');
  const graph = await index.readGraph(), node = graph.nodes.find(node => node.kind === 'file');
  assert.equal(node.category, '接口'); assert.equal(node.sections[0].title, '密钥接口');
  assert.equal(node.sections[0].chunks, 2);
  assert.equal(fuseRanks([{ id: 'same' }], [{ id: 'same' }], 5).length, 1);
});
