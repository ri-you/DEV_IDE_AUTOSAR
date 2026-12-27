/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Project } = require('../src/core/project.cjs');
const { prepare, ChangeManager } = require('../src/core/changes.cjs');
const { endpoint, models, chat } = require('../src/core/ollama.cjs');
const { saveFiles } = require('../src/core/editor.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src/app.js'), 'export function greet(name) {\n  return "Hi " + name;\n}\n');
  const project = new Project(root); await project.scan(); return project;
}
const edit = { summary: '修改问候语', changes: [{ path: 'src/app.js', action: 'replace', search: '"Hi "', replace: '"你好，"' }, { path: 'src/new.js', action: 'create', content: 'export const enabled = true;\n' }] };

test('index respects nested gitignore, sensitive files and dependency directories', async t => {
  const p = await fixture(t);
  await fs.writeFile(path.join(p.root, '.gitignore'), 'ignored.js\n');
  await fs.writeFile(path.join(p.root, 'ignored.js'), 'secret');
  await fs.writeFile(path.join(p.root, '.env'), 'TOKEN=secret');
  await fs.writeFile(path.join(p.root, 'connections.json'), '{"apiKey":"secret"}');
  await fs.writeFile(path.join(p.root, 'mcp-servers.json'), '{"headers":{"Authorization":"secret"}}');
  await fs.writeFile(path.join(p.root, 'src/.gitignore'), 'generated.js\n');
  await fs.writeFile(path.join(p.root, 'src/generated.js'), 'generated');
  await fs.mkdir(path.join(p.root, 'node_modules'));
  await fs.writeFile(path.join(p.root, 'node_modules/a.js'), 'dependency');
  if (process.platform !== 'win32') await fs.symlink(path.join(p.root, 'src/app.js'), path.join(p.root, 'link.js'));
  const info = await p.scan();
  assert.deepEqual(info.files.map(f => f.path).sort(), ['.gitignore', 'src/.gitignore', 'src/app.js']);
  assert.equal(p.search('greet')[0].path, 'src/app.js');
  assert.deepEqual(p.files.get('src/app.js').symbols, [{ name: 'greet', line: 1 }]);
  assert.ok(p.context('greet').paths.includes('src/app.js'));
});
test('rejects traversal, links, reserved Windows paths and secret files', async t => {
  const p = await fixture(t);
  for (const relative of ['../outside', '/tmp/a', 'C:/a', 'src/../a', 'src\\a', '.env', 'connections.json', 'mcp-servers.json', 'src/CON.txt', 'src/a.', '.git/config', 'node_modules/a.js']) await assert.rejects(p.resolve(relative, { create: true }));
  await fs.symlink(p.root, path.join(p.root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(p.resolve('alias/src/app.js'), /符号链接/);
});
test('multi-file changes apply and undo preserving originals', async t => {
  const p = await fixture(t), manager = new ChangeManager(p);
  const original = await p.read('src/app.js');
  manager.pending = await prepare(p, edit, ['src/app.js']);
  assert.match(manager.pending.changes[0].diff, /你好/);
  await manager.apply();
  assert.match(await p.read('src/app.js'), /你好/);
  assert.equal(await p.read('src/new.js'), 'export const enabled = true;\n');
  await manager.undo();
  assert.equal(await p.read('src/app.js'), original);
  await assert.rejects(p.read('src/new.js'), { code: 'ENOENT' });
});
test('preflight protects all files when one changed externally', async t => {
  const p = await fixture(t), manager = new ChangeManager(p);
  manager.pending = await prepare(p, edit, ['src/app.js']);
  await fs.writeFile(path.join(p.root, 'src/app.js'), 'external');
  await assert.rejects(manager.apply(), /外部修改/);
  assert.equal(await p.read('src/app.js'), 'external');
  await assert.rejects(p.read('src/new.js'), { code: 'ENOENT' });
});
test('undo refuses to overwrite later manual work', async t => {
  const p = await fixture(t), manager = new ChangeManager(p);
  manager.pending = await prepare(p, edit, ['src/app.js']); await manager.apply();
  await fs.writeFile(path.join(p.root, 'src/new.js'), 'manual');
  await assert.rejects(manager.undo(), /外部修改/);
  assert.match(await p.read('src/app.js'), /你好/);
});
test('rejects edits to unread files, duplicate replacements and existing create targets', async t => {
  const p = await fixture(t);
  await assert.rejects(prepare(p, edit, []), /未读取/);
  await assert.rejects(prepare(p, { summary: '', changes: [{ path: 'src/app.js', action: 'create', content: '' }] }, []), /已存在/);
  await assert.rejects(prepare(p, { summary: '', changes: [{ path: 'src/app.js', action: 'replace', search: ' ', replace: '' }] }, ['src/app.js']), /精确匹配/);
});
test('multiple exact replacements for one file are applied in order and returned as one diff', async t => {
  const p = await fixture(t);
  const result = await prepare(p, { summary: '两处修改', changes: [
    { path: 'src/app.js', action: 'replace', search: 'greet', replace: 'welcome' },
    { path: 'src/app.js', action: 'replace', search: '"Hi "', replace: '"Hello "' }
  ] }, ['src/app.js']);
  assert.equal(result.changes.length, 1);
  assert.match(result.changes[0].after, /function welcome/);
  assert.match(result.changes[0].after, /"Hello "/);
});
test('retrieval keeps selected files complete and updates cached index', async t => {
  const p = await fixture(t);
  assert.ok(p.context('unrelated', ['src/app.js']).text.includes('greet'));
  await fs.writeFile(path.join(p.root, 'src/app.js'), 'export function renamed() {}');
  await p.scan();
  assert.equal(p.search('renamed')[0].symbols[0].name, 'renamed');
});
test('Ollama endpoint only accepts loopback HTTP endpoints', () => {
  assert.equal(endpoint('http://localhost:11434/'), 'http://localhost:11434');
  for (const url of ['https://example.com', 'file:///tmp/a', 'http://user:pass@localhost:11434', 'http://localhost:11434?x=1']) assert.throws(() => endpoint(url));
});
test('manual save writes UTF-8 content and keeps CRLF provided by the editor', async t => {
  const p = await fixture(t);
  const original = await p.read('src/app.js');
  const content = 'export function greet() {\r\n  return "你好";\r\n}\r\n';
  await saveFiles(p, [{ path: 'src/app.js', original, content }]);
  assert.equal(await p.read('src/app.js'), content);
});
test('manual batch save rejects external changes before writing any files', async t => {
  const p = await fixture(t);
  const original = await p.read('src/app.js');
  await fs.writeFile(path.join(p.root, 'src/other.js'), 'original');
  await p.scan();
  await fs.writeFile(path.join(p.root, 'src/other.js'), 'external');
  await assert.rejects(saveFiles(p, [{ path: 'src/app.js', original, content: 'edited' }, { path: 'src/other.js', original: 'original', content: 'edited' }]), /外部修改/);
  assert.equal(await p.read('src/app.js'), original);
  assert.equal(await p.read('src/other.js'), 'external');
});
test('manual save rejects unknown paths, binary content and missing files', async t => {
  const p = await fixture(t), original = await p.read('src/app.js');
  await assert.rejects(saveFiles(p, [{ path: '../outside', original, content: '' }]), /当前项目/);
  await assert.rejects(saveFiles(p, [{ path: 'src/app.js', original, content: '\0' }]), /UTF-8/);
  await fs.unlink(path.join(p.root, 'src/app.js'));
  await assert.rejects(saveFiles(p, [{ path: 'src/app.js', original, content: 'edited' }]), { code: 'ENOENT' });
});
test('reveal resolves indexed files, ancestor folders and root using native paths', async t => {
  const p = await fixture(t);
  await fs.mkdir(path.join(p.root, 'src/中文 目录'));
  await fs.writeFile(path.join(p.root, 'src/中文 目录/file.js'), 'export const x = 1;');
  await p.scan();
  assert.equal(await p.revealPath(''), p.root);
  assert.equal(await p.revealPath('src'), path.join(p.root, 'src'));
  assert.equal(await p.revealPath('src/中文 目录/file.js'), path.join(p.root, 'src/中文 目录/file.js'));
  for (const relative of ['../outside', '/tmp/a', 'C:/outside', 'src/../src', 'src/not-indexed.js']) await assert.rejects(p.revealPath(relative));
  await fs.unlink(path.join(p.root, 'src/app.js'));
  await assert.rejects(p.revealPath('src/app.js'), { code: 'ENOENT' });
});
test('reveal rejects an indexed directory replaced with a symlink or junction', async t => {
  const p = await fixture(t);
  await fs.rename(path.join(p.root, 'src'), path.join(p.root, 'moved'));
  await fs.symlink(path.join(p.root, 'moved'), path.join(p.root, 'src'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(p.revealPath('src'), /符号链接/);
  await assert.rejects(p.revealPath('src/app.js'), /符号链接/);
});
test('Ollama lists models, streams UTF-8 and requests structured edits', async t => {
  let payload;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test-coder' }] }));
    let body = ''; for await (const chunk of req) body += chunk;
    payload = JSON.parse(body);
    res.setHeader('Content-Type', 'application/x-ndjson');
    const output = Buffer.from(JSON.stringify({ message: { content: '你好' } }) + '\n' + JSON.stringify({ done: true, eval_count: 8, prompt_eval_count: 120, load_duration: 1000000, eval_duration: 3000000 }));
    for (const byte of output) res.write(Buffer.from([byte]));
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await models(base), ['test-coder']);
  let streamed = '', metrics;
  const output = await chat({ base, model: 'test-coder', prompt: 'test', context: 'code', mode: 'edit', onToken: x => streamed += x, onMetrics: value => { metrics = value; } });
  assert.equal(output, '你好'); assert.equal(streamed, output); assert.equal(payload.format.type, 'object');
  assert.deepEqual(metrics, { eval_count: 8, prompt_eval_count: 120, load_duration: 1000000, eval_duration: 3000000 });
});
test('Ollama rejects a truncated stream and supports cancellation', async t => {
  const server = http.createServer((_req, res) => res.end(JSON.stringify({ message: { content: 'partial' } }) + '\n'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = { base: `http://127.0.0.1:${server.address().port}`, model: 'test', prompt: 'test', context: '', mode: 'ask', onToken() {} };
  await assert.rejects(chat(request), /中断/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(chat({ ...request, signal: controller.signal }), { name: 'AbortError' });
});
