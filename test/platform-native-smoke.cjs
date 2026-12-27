/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');

(async () => {
  const resources = process.env.STUDIO_TEST_RESOURCES;
  if (resources) process.resourcesPath = resources;
  const load = createRequire(resources ? path.join(resources, 'app.asar', 'package.json') : path.join(__dirname, '..', 'package.json'));
  const { embedBuiltin } = load('./src/core/builtin-embedding.cjs');
  const { connect } = load('@lancedb/lancedb');
  const { runCommand } = load('./src/core/commands.cjs');
  const { Project } = load('./src/core/project.cjs');
  const { prepare, ChangeManager } = load('./src/core/changes.cjs');
  const { CheckpointStore } = load('./src/core/checkpoints.cjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-native-'));
  let database;
  try {
    const projectRoot = path.join(directory, '中文 工程');
    await fs.mkdir(projectRoot);
    await fs.writeFile(path.join(projectRoot, 'sample.js'), 'const message = "原文";\n');
    const project = new Project(await fs.realpath(projectRoot));
    await project.scan();
    const checkpoints = new CheckpointStore(path.join(directory, 'checkpoints'));
    const manager = new ChangeManager(project, checkpoints);
    manager.pending = await prepare(project, { summary: 'Platform check', changes: [{ path: 'sample.js', action: 'replace', search: '原文', replace: '修改' }] }, ['sample.js']);
    await manager.apply();
    const result = await runCommand(project.root, { command: 'node', args: ['--check', 'sample.js'] }, { policy: 'ask', approve: async () => true, logDirectory: path.join(directory, 'logs') });
    assert.equal(result.exitCode, 0, result.output);
    await checkpoints.restore(project, manager, (await checkpoints.list(project.root))[0].id);
    assert.match(await project.read('sample.js'), /原文/);
    const vectors = await embedBuiltin(['跨平台文件修改与恢复', '编译失败修复']);
    assert.equal(vectors.length, 2);
    assert.equal(vectors[0].length, 512);
    assert.ok(vectors.flat().every(Number.isFinite));
    database = await connect(path.join(directory, 'vectors'));
    const table = await database.createTable('acceptance', vectors.map((vector, index) => ({ id: index, vector })));
    try {
      const matches = await table.vectorSearch(vectors[0]).limit(1).toArray();
      assert.equal(matches[0].id, 0);
    } finally { table.close(); }
    console.log(`PASS ${process.platform}-${process.arch}: native embeddings, vector search, Chinese paths, real command, reviewed edits and persistent restore`);
  } finally {
    database?.close();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
