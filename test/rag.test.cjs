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
const { Project } = require('../src/core/project.cjs');
const { RagIndex, validateConfig, chunksFor, embed } = require('../src/core/rag.cjs');

test('RAG indexes changed files and retrieves source lines from an imported directory', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-rag-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'project'); await fs.mkdir(source);
  await fs.writeFile(path.join(source, 'speed.js'), 'function calculateVehicleSpeed() { return wheelRpm * 2; }\n');
  await fs.writeFile(path.join(source, 'dashboard.arxml'), '<AUTOSAR><APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>Dashboard</SHORT-NAME></APPLICATION-SW-COMPONENT-TYPE></AUTOSAR>');
  const project = new Project(source); await project.scan();
  const config = validateConfig({ enabled: true, provider: 'ollama', base: 'http://127.0.0.1:11434', model: 'embedding-test' });
  assert.ok(chunksFor(project.files.get('dashboard.arxml')).some(chunk => chunk.symbol === 'Dashboard'));
  const previousFetch = global.fetch; let requests = 0;
  global.fetch = async (_url, options) => {
    requests++;
    const input = JSON.parse(options.body).input;
    return { ok: true, json: async () => ({ embeddings: input.map(text => [text.includes('Speed') || text.includes('speed') ? 1 : 0, text.includes('Dashboard') ? 1 : 0]) }) };
  };
  t.after(() => { global.fetch = previousFetch; });
  const index = new RagIndex(root, source);
  const first = await index.index(project, config);
  assert.equal(first.state, 'ready'); assert.equal(first.indexed, 2);
  assert.ok((await index.search('speed calculation', config)).some(hit => hit.path === 'speed.js' && hit.startLine === 1));
  const count = requests;
  assert.equal((await index.index(project, config)).indexed, 0);
  assert.equal(requests, count);
  await fs.writeFile(path.join(source, 'speed.js'), 'function calculateVehicleSpeed() { return wheelRpm * 3; }\n');
  await project.scan();
  assert.equal((await index.index(project, config)).indexed, 1);
  const dbPath = path.join(root, 'rag');
  assert.ok((await fs.readdir(dbPath)).length > 0);
  // Simulate an index produced by the old line/character chunker. Reopening
  // must rebuild it even though none of the source files have changed.
  const manifest = JSON.parse(await fs.readFile(index.manifestPath, 'utf8'));
  manifest.signature = 'old-line-chunker';
  await fs.writeFile(index.manifestPath, JSON.stringify(manifest));
  const reopened = new RagIndex(root, source);
  assert.equal((await reopened.index(project, config)).indexed, 2);
  await fs.unlink(path.join(source, 'dashboard.arxml'));
  await project.scan(); await reopened.index(project, config);
  assert.ok((await reopened.search('Dashboard', config)).every(hit => hit.path !== 'dashboard.arxml'));
});

test('bundled Embedding indexes a project without any model service or network', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-rag-builtin-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'project'); await fs.mkdir(source);
  await fs.writeFile(path.join(source, 'speed.js'), 'export function vehicleSpeed(wheelRpm) { return wheelRpm * 2; }\n');
  const project = new Project(source); await project.scan();
  const config = validateConfig({ enabled: true, provider: 'builtin' });
  const previousFetch = global.fetch;
  global.fetch = () => { throw new Error('内置模型不应联网'); };
  t.after(() => { global.fetch = previousFetch; });
  const [query] = await embed(['车辆速度'], config, undefined, 'query');
  assert.equal(query.length, 512);
  const index = new RagIndex(root, source);
  assert.equal((await index.index(project, config)).state, 'ready');
  assert.ok((await index.search('车辆速度', config)).some(hit => hit.path === 'speed.js'));
});
