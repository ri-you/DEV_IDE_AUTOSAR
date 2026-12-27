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
const { cleanDocument, chunksFor, embeddingText, retrievedContent } = require('../src/core/rag-chunking.cjs');
const { builtinTokenCounter, embedBuiltin } = require('../src/core/builtin-embedding.cjs');
const { Project } = require('../src/core/project.cjs');
const { RagIndex, validateConfig } = require('../src/core/rag.cjs');

const file = (text, name = 'guide.md') => ({ text, path: name, hash: 'test', symbols: [] });
const countTokens = text => Array.from(text).length + 2;

test('page cleaning removes repeated margin lines and page numbers, preserving body and source positions', () => {
  const pages = [1, 2, 3].map(page => ['设备使用指南', `本页独有标题 ${page}`, '', `第 ${page} 页的正文。`, '操作说明。', `本页独有结论 ${page}`, '', `Page ${page} of 3`].join('\n'));
  const input = file(pages.join('\n\f\n'), 'manual.txt');
  const cleaned = cleanDocument(input);
  assert.equal(cleaned.removedMarginLines, 6);
  assert.equal(cleaned.rows[0].text, '');
  assert.equal(cleaned.rows[3].line, 4);
  const chunks = chunksFor(input, { countTokens });
  const text = chunks.map(chunk => chunk.content).join('\n');
  assert.doesNotMatch(text, /设备使用指南|Page \d/);
  assert.match(text, /第 3 页的正文/);
  assert.ok(chunks.some(chunk => chunk.startPage === 3));
  assert.ok(chunks.some(chunk => chunk.content.includes('第 1 页的正文') && chunk.startLine === 4));
});

test('repeated prose without pagination and repeated PDF body outside margins are not removed', () => {
  const text = '标题\n\n重复正文\n\n重复正文\n\n标题';
  assert.equal(cleanDocument(file(text)).removedMarginLines, 0);
  const paginated = file('头一\n重复正文\n尾一\n\f\n头二\n重复正文\n尾二', 'manual.pdf');
  paginated.marginLines = [1, 3, 5, 7];
  assert.equal(cleanDocument(paginated).removedMarginLines, 0);
});

test('paragraphs and heading ancestry are retained with list context, without inventing text', () => {
  const input = file('# 启动\n\n## 前置条件\n\n必须满足以下条件：\n- 电源接通\n- 网络正常\n- 温度合适\n\n上述三个条件满足后即可启动。\n\n## 停止\n\n按停止按钮。');
  const chunks = chunksFor(input, { countTokens });
  const target = chunks.find(chunk => chunk.content.includes('上述三个'));
  assert.equal(target.section, '启动 > 前置条件');
  assert.match(target.contextBefore, /电源接通[\s\S]*网络正常[\s\S]*温度合适/);
  assert.match(retrievedContent(target), /【原文前文】/);
  assert.doesNotMatch(target.contextAfter, /停止按钮/);
  assert.ok(input.text.includes(target.contextBefore));
  assert.equal(target.startLine, 10);
});

test('oversized Chinese and English paragraphs split at sentences and never discard a suffix or Unicode characters', () => {
  for (const text of ['这是第一句话。'.repeat(250) + '这是最终结论。', 'A long sentence about vehicle software. '.repeat(200) + 'THE LAST FACT.', '界😀'.repeat(600)]) {
    const chunks = chunksFor(file(text), { countTokens, maxTokens: 120 });
    assert.ok(chunks.length > 1);
    assert.equal(chunks.map(chunk => chunk.content).join(''), text);
    assert.ok(chunks.every(chunk => countTokens(embeddingText(chunk)) <= 120));
    assert.ok(chunks.every(chunk => !/[\uD800-\uDBFF]$/.test(chunk.content)));
    assert.ok(chunks.slice(1).every(chunk => chunk.contextBefore.length > 0));
  }
});

test('ARXML keeps complete large elements and unmatched XML, with accurate original line ranges', () => {
  const body = '<APPLICATION-SW-COMPONENT-TYPE>\n<SHORT-NAME>Dashboard</SHORT-NAME>\n' + '<VALUE>车速</VALUE>\n'.repeat(600) + '</APPLICATION-SW-COMPONENT-TYPE>';
  const text = `<AUTOSAR>\n<UNMAPPED>保留前文</UNMAPPED>\n${body}\n<UNMAPPED>保留后文</UNMAPPED>\n</AUTOSAR>`;
  const chunks = chunksFor(file(text, 'dashboard.arxml'), { countTokens, maxTokens: 240 });
  assert.equal(chunks.map(chunk => chunk.content).join(''), text);
  assert.ok(chunks.some(chunk => chunk.symbol === 'Dashboard'));
  for (const chunk of chunks) {
    assert.ok(text.split('\n').slice(chunk.startLine - 1, chunk.endLine).join('\n').includes(chunk.content));
    assert.ok(chunk.tokenCount <= 240);
  }
});

test('bundled tokenizer includes labels in the budget and an oversized passage fails instead of truncating', async () => {
  const count = await builtinTokenCounter();
  const source = '车辆速度过快时需要减速。'.repeat(650) + '最终检查轮胎温度。';
  const chunks = chunksFor(file(source), { countTokens: count });
  assert.equal(chunks.map(chunk => chunk.content).join(''), source);
  assert.ok(chunks.every(chunk => count(embeddingText(chunk)) <= 480));
  await assert.rejects(embedBuiltin([source]), /超过 512 Token/);
});

// A real, tiny PDF fixture with multiple pages and positioned header/footer text.
const { pdfFixture } = require('./helpers/pdf-fixture.cjs');

test('RAG imports real PDF text locally, cleans positioned margins, and reports invalid/scanned PDFs', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-pdf-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'manual.pdf'), pdfFixture([1, 2, 3].map(page => [[770, 'Repeated document header'], [650, `Unique paragraph ${page}.`], [610, 'Same body must survive.'], [30, `Page ${page} of 3`]])));
  await fs.writeFile(path.join(root, 'scanned.pdf'), pdfFixture([[]]));
  await fs.writeFile(path.join(root, 'broken.pdf'), 'not a PDF');
  const ordinary = new Project(root); await ordinary.scan();
  assert.equal(ordinary.files.size, 0);
  const project = new Project(root, { ragDocuments: true });
  const previousFetch = global.fetch;
  global.fetch = () => { throw Error('PDF 解析不应联网'); };
  t.after(() => { global.fetch = previousFetch; });
  await project.scan();
  assert.equal(project.files.size, 1);
  assert.equal(project.ragWarnings.length, 2);
  assert.ok(project.ragWarnings.some(warning => /OCR/.test(warning)));
  const document = project.files.get('manual.pdf');
  assert.equal(document.pageCount, 3);
  const chunks = chunksFor(document, { countTokens });
  assert.doesNotMatch(chunks.map(chunk => chunk.content).join('\n'), /Repeated document header|Page \d/);
  assert.equal(chunks.filter(chunk => chunk.content.includes('Same body must survive')).length, 3);
  assert.ok(chunks.some(chunk => chunk.startPage === 3 && chunk.content.includes('Unique paragraph 3')));
  const index = new RagIndex(root, 'pdf-library');
  const config = validateConfig({ enabled: true, provider: 'builtin' });
  const status = await index.index(project, config);
  assert.equal(status.state, 'ready'); assert.equal(status.warnings.length, 2);
  const hits = await index.search('Unique paragraph 3', config);
  assert.ok(hits.some(hit => hit.startPage === 3));
  assert.ok(hits.every(hit => !/Repeated document header|Page \d/.test(hit.content)));
  // Text extraction must also work on platforms without optional native canvas.
  const { promisify } = require('node:util');
  const { execFile } = require('node:child_process');
  const script = `const Module = require('node:module');
    const load = Module._load;
    Module._load = function(id, ...args) { if (id.startsWith('@napi-rs/canvas')) throw Error('optional canvas unavailable'); return load.call(this, id, ...args); };
    require(process.argv[1]).readPdf(process.argv[2]).then(result => { if (!result.text.includes('Unique paragraph 3')) process.exitCode = 1; else console.log('TEXT_OK'); }).catch(error => { console.error(error); process.exitCode = 1; });`;
  const result = await promisify(execFile)(process.execPath, ['-e', script, require.resolve('../src/core/rag-document.cjs'), path.join(root, 'manual.pdf')], { timeout: 15000 });
  assert.match(result.stdout, /TEXT_OK/);
});
