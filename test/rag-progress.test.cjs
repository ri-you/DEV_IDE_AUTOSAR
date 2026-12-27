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
const { Project } = require('../src/core/project.cjs');
const { RagIndex, validateConfig } = require('../src/core/rag.cjs');

test('progress reports real embedding batches, database writes, elapsed time and persistent reuse statistics', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-progress-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'docs'); await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'guide.md'), '车辆速度接口需要根据轮速信号计算车辆速度。'.repeat(250));
  await fs.writeFile(path.join(folder, 'overview.md'), '诊断说明。');
  const scanning = [];
  const source = new Project(folder, { ragDocuments: true, onScanProgress: value => scanning.push(value) }); await source.scan();
  assert.equal(scanning.at(-1).files, 2);
  const config = validateConfig({ enabled: true, provider: 'ollama', model: 'test-embedding' });
  const previousFetch = global.fetch; let requests = 0, embedded = 0;
  global.fetch = async (_url, options) => {
    requests++; const input = JSON.parse(options.body).input; embedded += input.length;
    // A real pending request is observable before its vector results are written.
    await new Promise(resolve => setTimeout(resolve, 3));
    return { ok: true, json: async () => ({ embeddings: input.map(() => [1, 0, 0]) }) };
  };
  t.after(() => { global.fetch = previousFetch; });
  const index = new RagIndex(root, folder), statuses = [];
  const status = await index.index(source, config, { startedAt: Date.now() - 10, onStatus: value => statuses.push(value) });
  assert.ok(requests > 2);
  assert.equal(status.embeddingCalls, requests); assert.equal(status.embeddedChunks, embedded);
  assert.equal(status.writtenChunks, embedded); assert.equal(status.chunks, embedded);
  assert.equal(status.changedFiles, 2); assert.equal(status.reusedFiles, 0); assert.equal(status.dimensions, 3);
  assert.ok(status.elapsedMs >= 10); assert.ok(status.embeddingMs > 0); assert.equal(status.progress, 100);
  for (const phase of ['preparing', 'chunking', 'embedding', 'writing', 'graph', 'complete']) assert.ok(statuses.some(value => value.phase === phase), phase);
  assert.ok(statuses.some(value => value.phase === 'embedding' && value.embeddingActiveAt && value.embeddingCalls > 0 && value.writtenChunks === 0));
  assert.ok(statuses.some(value => value.phase === 'writing' && value.embeddedChunks > value.writtenChunks));
  const fractions = statuses.map(value => value.progress).filter(value => typeof value === 'number');
  assert.ok(fractions.every((value, index) => value >= (fractions[index - 1] || 0) && value <= 100));
  const callsBefore = requests;
  const reused = await index.index(source, config);
  assert.equal(requests, callsBefore); assert.equal(reused.phase, 'reused'); assert.equal(reused.reusedFiles, 2);
  assert.equal(reused.embeddingCalls, 0); assert.equal(reused.embeddedChunks, 0); assert.equal(reused.embeddingMs, 0);
  assert.equal(reused.cachedChunks, embedded);
  const persisted = await new RagIndex(root, folder).readStatus();
  assert.equal(persisted.phase, 'reused'); assert.equal(persisted.embeddingCalls, 0); assert.equal(persisted.chunks, embedded);
  await fs.unlink(path.join(folder, 'overview.md')); await source.scan();
  const removed = await index.index(source, config);
  assert.equal(removed.removedFiles, 1); assert.equal(removed.phase, 'complete'); assert.equal(removed.embeddingCalls, 0);
});

test('failed embedding preserves truthful progress and never claims vectors have been written', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-progress-error-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'guide.md'), '需要建立向量索引的资料。');
  const source = new Project(root); await source.scan();
  const config = validateConfig({ enabled: true, provider: 'ollama', model: 'bad-model' });
  const previousFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, text: async () => 'model unavailable' });
  t.after(() => { global.fetch = previousFetch; });
  const index = new RagIndex(root, root), statuses = [];
  await assert.rejects(index.index(source, config, { onStatus: value => statuses.push(value) }), /500/);
  const failed = statuses.at(-1);
  assert.equal(failed.state, 'error'); assert.equal(failed.phase, 'error'); assert.equal(failed.embeddingCalls, 1);
  assert.equal(failed.embeddedChunks, 0); assert.equal(failed.writtenChunks, 0); assert.equal(failed.embeddingActiveAt, null);
  assert.equal(failed.currentFile, 'guide.md'); assert.equal(failed.progress, 0);
});
