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
const { Project, MAX_BYTES } = require('../src/core/project.cjs');
const { saveFiles } = require('../src/core/editor.cjs');
const { ChangeManager, prepare } = require('../src/core/changes.cjs');

test('apply preflight also blocks an unsafe DOM removal before writing any file', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-apply-preflight-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const html = '<button id="environment"></button><script src="build.js"></script>';
  await fs.writeFile(path.join(root, 'index.html'), html);
  await fs.writeFile(path.join(root, 'build.js'), "document.getElementById('environment').disabled = false;");
  const project = new Project(root); await project.scan();
  const manager = new ChangeManager(project);
  manager.pending = await prepare(project, { summary: '删除按钮', changes: [{ path: 'index.html', action: 'replace', search: '<button id="environment"></button>', replace: '' }] }, ['index.html']);
  await assert.rejects(manager.apply(), /修改预检失败/);
  assert.equal(await fs.readFile(path.join(root, 'index.html'), 'utf8'), html);
  assert.equal(manager.undoState, null);
});
test('apply rechecks dependencies edited externally while a proposal awaited review', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-fresh-preflight-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const html = '<button id="environment"></button><script src="build.js"></script>';
  await fs.writeFile(path.join(root, 'index.html'), html); await fs.writeFile(path.join(root, 'build.js'), '');
  const project = new Project(root); await project.scan(); const manager = new ChangeManager(project);
  manager.pending = await prepare(project, { summary: '删除按钮', changes: [{ path: 'index.html', action: 'replace', search: '<button id="environment"></button>', replace: '' }] }, ['index.html']);
  const external = "document.getElementById('environment').disabled = false;";
  await fs.writeFile(path.join(root, 'build.js'), external);
  await assert.rejects(manager.apply(), /修改预检失败/);
  assert.equal(await fs.readFile(path.join(root, 'index.html'), 'utf8'), html);
  assert.equal(await fs.readFile(path.join(root, 'build.js'), 'utf8'), external);
});

test('new files stay in the chosen directory, can be edited and never overwrite existing files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-create-file-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'src'));
  const project = new Project(root);
  assert.equal(await project.createFile('src', '中文 notes.custom'), 'src/中文 notes.custom');
  assert.equal(await project.openText('src/中文 notes.custom'), '');
  await saveFiles(project, [{ path: 'src/中文 notes.custom', original: '', content: 'saved text' }]);
  await assert.rejects(project.createFile('src', '中文 notes.custom'), /同名/);
  assert.equal(await fs.readFile(path.join(root, 'src/中文 notes.custom'), 'utf8'), 'saved text');
  const snapshot = await project.scan();
  assert.ok(snapshot.textFiles.includes('src/中文 notes.custom'));
  assert.equal(project.files.has('src/中文 notes.custom'), false);
  assert.equal(await project.revealPath('src/中文 notes.custom'), path.join(root, 'src/中文 notes.custom'));
  assert.equal(await project.createFile('', 'Main.java'), 'Main.java');
  assert.ok((await project.scan()).files.some(file => file.path === 'Main.java'));
  for (const name of ['', ' ', '../outside.txt', 'sub/file.py', 'sub\\file.py', 'bad\nname.py', '.env', 'CON.txt', 'bad?.txt']) await assert.rejects(project.createFile('src', name));
  await assert.rejects(project.createFile('../', 'outside.txt'));
  await assert.rejects(project.createFile('missing', 'file.py'));
  if (process.platform !== 'win32') {
    await fs.symlink(os.tmpdir(), path.join(root, 'link'));
    await assert.rejects(project.createFile('link', 'outside.txt'), /符号链接/);
  }
});

test('properties are indexed as text; explicitly opened unknown text remains editable without entering automatic indexes', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-editor-text-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'application.properties'), '# 配置\r\nserver.port=8080\r\n');
  await fs.writeFile(path.join(root, 'notes.custom'), 'plain text\n');
  const project = new Project(root); await project.scan();
  assert.ok(project.files.has('application.properties'));
  assert.equal(await project.openText('application.properties'), '# 配置\r\nserver.port=8080\r\n');
  const original = await project.openText('notes.custom');
  assert.equal(project.files.has('notes.custom'), false);
  await saveFiles(project, [{ path: 'notes.custom', original, content: 'edited text\n' }]);
  await project.scan(); assert.equal(project.files.has('notes.custom'), false);
  assert.equal(await fs.readFile(path.join(root, 'notes.custom'), 'utf8'), 'edited text\n');
  await fs.writeFile(path.join(root, 'notes.custom'), 'changed externally');
  await assert.rejects(saveFiles(project, [{ path: 'notes.custom', original: 'edited text\n', content: 'stale edit' }]), /外部修改/);
});

test('plain text fallback does not admit binary, oversized, sensitive or unapproved files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-editor-text-limits-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await Promise.all([
    fs.writeFile(path.join(root, 'binary.custom'), Buffer.from([1, 0, 2, 255])),
    fs.writeFile(path.join(root, 'large.custom'), 'a'.repeat(MAX_BYTES + 1)),
    fs.writeFile(path.join(root, '.env'), 'TOKEN=value'),
    fs.writeFile(path.join(root, 'unopened.custom'), 'not opened'),
  ]);
  const project = new Project(root); await project.scan();
  for (const file of ['binary.custom', 'large.custom', '.env', '../outside']) { await assert.rejects(project.openText(file)); assert.equal(project.openedTextFiles.has(file), false); }
  await assert.rejects(saveFiles(project, [{ path: 'unopened.custom', original: 'not opened', content: 'changed' }]), /当前项目/);
});
