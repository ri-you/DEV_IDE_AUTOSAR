/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { prepareChunkParts } = require('../src/core/rag-chunk-parts.cjs');
const { PART_CHUNKS } = require('../src/core/rag-chunking.cjs');
const { Project } = require('../src/core/project.cjs');
const { RagIndex, validateConfig } = require('../src/core/rag.cjs');
const { pdfFixture } = require('./helpers/pdf-fixture.cjs');

test('automatic parts preserve every chunk, neighbour context, page provenance and unique IDs beyond 4096 chunks', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-auto-parts-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const paragraphs = Array.from({ length: 4200 }, (_, index) => `P${String(index).padStart(4, '0')}.`);
  const file = { path: 'manual.pdf', hash: 'large-document', text: paragraphs.slice(0, 2100).join('\n\n') + '\n\f\n' + paragraphs.slice(2100).join('\n\n'), symbols: [] };
  const plan = await prepareChunkParts(file, directory);
  assert.equal(plan.totalChunks, 4200); assert.equal(plan.totalParts, Math.ceil(4200 / PART_CHUNKS));
  assert.equal((await fs.readdir(directory)).length, 1);
  const ids = new Set(); let count = 0, last;
  for await (const { chunks, partIndex } of plan.batches()) {
    assert.ok(chunks.length <= 12);
    for (const chunk of chunks) {
      assert.equal(chunk.content, paragraphs[count]);
      assert.equal(chunk.path, 'manual.pdf'); assert.equal(chunk.partIndex, partIndex);
      if (count === 512) { assert.equal(chunk.contextBefore, paragraphs[511]); assert.equal(last.contextAfter, paragraphs[512]); }
      if (count === 2100) { assert.equal(chunk.startPage, 2); assert.equal(chunk.contextBefore, paragraphs[2099]); }
      assert.equal(chunk.partIndex, Math.floor(count / PART_CHUNKS) + 1);
      ids.add(chunk.id); last = chunk; count++;
    }
  }
  assert.equal(count, 4200); assert.equal(ids.size, count); assert.equal(last.endPage, 2);
  await plan.dispose(); assert.deepEqual(await fs.readdir(directory), []);
});

test('cancelled preparation removes all temporary parts', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-auto-parts-abort-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const file = { path: 'manual.md', hash: 'large', text: Array.from({ length: 1000 }, (_, index) => `Section ${index}.`).join('\n\n'), symbols: [] };
  await assert.rejects(prepareChunkParts(file, directory, { signal: controller.signal, onProgress: value => { if (value.preparedChunks >= 512) controller.abort(Error('cancelled')); } }), /cancelled/);
  assert.deepEqual(await fs.readdir(directory), []);
});

test('a real PDF with more than 4096 chunks indexes completely and its final page remains searchable', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-large-pdf-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, 'docs'); await fs.mkdir(folder);
  const pages = [];
  for (let index = 0; index < 4097; index += 20) pages.push(Array.from({ length: Math.min(20, 4097 - index) }, (_, line) => [720 - line * 26, `P${String(index + line).padStart(4, '0')}.`]));
  const name = 'AUTOSAR_AP_SWS_Cryptography.pdf', data = pdfFixture(pages);
  await fs.writeFile(path.join(folder, name), data);
  const source = new Project(folder, { ragDocuments: true }); await source.scan();
  assert.equal(source.ragWarnings.length, 0);
  assert.equal(source.files.get(name).pageCount, 205);
  const original = global.fetch; let requests = 0;
  global.fetch = async (_url, options) => {
    requests++;
    const input = JSON.parse(options.body).input;
    return { ok: true, json: async () => ({ embeddings: input.map(text => [Number(text.match(/P(\d{4})/)?.[1] || 0), 1]) }) };
  };
  t.after(() => { global.fetch = original; });
  const index = new RagIndex(directory, folder), config = validateConfig({ enabled: true, provider: 'ollama', model: 'large-pdf-test' });
  const status = await index.index(source, config);
  assert.equal(status.state, 'ready'); assert.equal(status.embeddedChunks, 4097); assert.equal(status.writtenChunks, 4097);
  assert.equal(status.splitFiles, 1); assert.equal(status.autoParts, 9); assert.equal(status.filePartsTotal, 9);
  assert.equal(status.embeddingCalls, requests); assert.equal(status.graphReady, true, status.graphError);
  const hits = await index.search('P4096', config, 1);
  assert.equal(hits[0].path, name); assert.equal(hits[0].matchedContent, 'P4096.');
  assert.equal(hits[0].startPage, 205); assert.equal(hits[0].partIndex, 9);
  assert.equal(hits[0].startLine, source.files.get(name).text.split('\n').findIndex(line => line === 'P4096.') + 1);
  const graph = await index.readGraph(); assert.equal(graph.stats.files, 1); assert.equal(graph.stats.chunks, 4097);
  assert.ok(!(await fs.readdir(index.directory)).some(entry => entry.startsWith('.chunk-parts-')));
  assert.deepEqual(await fs.readFile(path.join(folder, name)), data);
  const before = requests;
  assert.equal((await index.index(source, config)).embeddingCalls, 0); assert.equal(requests, before);
});

test('an embedding failure cleans prepared parts and a retry replaces partial vectors instead of duplicating them', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-parts-retry-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, 'docs'); await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'guide.md'), Array.from({ length: 600 }, (_, index) => `P${String(index).padStart(4, '0')}.`).join('\n\n'));
  const source = new Project(folder); await source.scan();
  const original = global.fetch; let requests = 0, fail = true;
  global.fetch = async (_url, options) => {
    requests++;
    if (fail && requests === 2) return { ok: false, status: 500, text: async () => 'temporary error' };
    return { ok: true, json: async () => ({ embeddings: JSON.parse(options.body).input.map(() => [1, 0]) }) };
  };
  t.after(() => { global.fetch = original; });
  const index = new RagIndex(directory, folder), config = validateConfig({ enabled: true, provider: 'ollama', model: 'retry-test' });
  await assert.rejects(index.index(source, config), /500/);
  assert.equal(index.status.writtenChunks, 12);
  assert.ok(!(await fs.readdir(index.directory)).some(entry => entry.startsWith('.chunk-parts-')));
  fail = false;
  const status = await index.index(source, config);
  assert.equal(status.chunks, 600); assert.equal(status.writtenChunks, 600);
  assert.ok(!(await fs.readdir(index.directory)).some(entry => entry.startsWith('.chunk-parts-')));
});
