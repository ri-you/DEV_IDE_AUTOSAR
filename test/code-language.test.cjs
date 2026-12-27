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
const execute = require('node:util').promisify(require('node:child_process').execFile);
const { CodeLanguageService, sourceAllowed, serverLaunch } = require('../src/core/code-language.cjs');
const { detect } = require('../src/ui/language-services.js');
const { findProgram } = require('../src/core/project-runtime.cjs');
const { Project } = require('../src/core/project.cjs');
const activeServices = new WeakMap();
async function fixture(t, records) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-code-language-')));
  for (const [name, content] of Object.entries(records)) { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), content); }
  const project = new Project(root); await project.scan();
  activeServices.set(t, []);
  t.after(async () => { await Promise.allSettled(activeServices.get(t).map(service => service.close())); await fs.rm(root, { recursive: true, force: true }); }); return { root, project };
}
function service(t, root, family, extra = {}) {
  const value = new CodeLanguageService({ root, family, env: process.env, nodeExecutable: process.execPath, ...extra });
  activeServices.get(t).push(value); return value;
}
async function definition(value, project, documents, name, needle, occurrence = 'last') {
  const text = documents.find(item => item.path === name).text, offset = occurrence === 'last' ? text.lastIndexOf(needle) : text.indexOf(needle), before = text.slice(0, offset + 1).split('\n');
  for (let count = 0; count < 12; count++) {
    const hits = await value.definition(project, documents, name, { line: before.length - 1, character: before.at(-1).length });
    if (hits.length) return hits;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return [];
}
test('language detection groups related files and external source checks reject secrets or unrelated types', () => {
  assert.equal(detect('app.py').family, 'python'); assert.equal(detect('models.pyi').family, 'python');
  assert.equal(detect('view.tsx').languageId, 'typescriptreact'); assert.equal(detect('view.jsx').languageId, 'javascriptreact');
  assert.equal(detect('module.cts').family, 'typescript'); assert.equal(detect('worker.C').languageId, 'cpp');
  assert.equal(detect('Main.java').family, 'java'); assert.equal(detect('settings.json'), null);
  assert.equal(sourceAllowed('/pkg/node_modules/typescript/lib/lib.es5.d.ts', 'typescript'), true);
  assert.equal(sourceAllowed('/project/.env.py', 'python'), false);
  assert.equal(sourceAllowed('/home/.ssh/config.py', 'python'), false);
  assert.equal(sourceAllowed('/private/credentials.json', 'typescript'), false);
});
test('Python resolves aliases, unsaved methods and dependencies from the selected real virtual environment', { timeout: 30000 }, async t => {
  const main = 'from helper import Worker as Alias\nanswer = Alias().process("a")\n', helper = 'class Worker:\n    def process(self, value: str) -> str:\n        return value\n';
  const { root, project } = await fixture(t, { 'main.py': main, 'helper.py': helper, 'unrelated.py': 'def process():\n    pass\n' });
  const python = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  await execute(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'venv', '--without-pip', path.join(root, '.venv')]);
  const sites = JSON.parse((await execute(python, ['-c', 'import site,json;print(json.dumps(site.getsitepackages()))'])).stdout);
  const dependency = path.join(sites[0], 'fixture_dependency'); await fs.mkdir(dependency, { recursive: true });
  await fs.writeFile(path.join(dependency, '__init__.py'), 'def package_value():\n    return 42\n');
  const value = service(t, root, 'python', { python });
  const documents = [{ path: 'main.py', text: main }, { path: 'helper.py', text: helper }];
  const hits = await definition(value, project, documents, 'main.py', 'process');
  assert.equal(hits[0]?.path, 'helper.py', JSON.stringify({ hits, status: value.status, stderr: value.client?.stderr })); assert.equal(hits[0].range.start.line, 1);
  documents[1].text = '\n' + helper;
  assert.equal((await definition(value, project, documents, 'main.py', 'process'))[0].range.start.line, 2);
  assert.equal(await fs.readFile(path.join(root, 'helper.py'), 'utf8'), helper);
  documents[0].text = 'from fixture_dependency import package_value\nresult = package_value()\n';
  const external = await definition(value, project, documents, 'main.py', 'package_value');
  assert.ok(external[0]?.external, JSON.stringify(external)); assert.match(await value.source(external[0].external), /def package_value/);
  await assert.rejects(value.source('not-issued'), /尚未定位/);
});
test('TypeScript, JavaScript, JSX and TSX resolve real module exports and preserve UTF-16 positions', { timeout: 30000 }, async t => {
  const records = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', allowJs: true, jsx: 'preserve' }, include: ['**/*'] }),
    'helper.ts': 'export function greet(name: string) { return name; }\n',
    'main.ts': 'import { greet as hello } from "./helper";\n/* 中文😀 */ const value = hello("a");\n',
    'js-helper.cjs': 'exports.greet = function greet(name) { return name; };\n',
    'main.cjs': 'const { greet } = require("./js-helper.cjs");\nconst value = greet("a");\n',
    'Card.tsx': 'export function Card(props: {name: string}) { return props.name; }\n',
    'view.tsx': 'import { Card } from "./Card";\nconst view = <Card name="a" />;\n',
    'Button.jsx': 'export function Button(props) { return props.name; }\n',
    'view.jsx': 'import { Button } from "./Button";\nconst view = <Button name="a" />;\n'
  };
  const { root, project } = await fixture(t, records), value = service(t, root, 'typescript');
  const documents = Object.entries(records).filter(([name]) => detect(name)?.family === 'typescript').map(([path, text]) => ({ path, text }));
  const closedTarget = await definition(value, project, [documents.find(item => item.path === 'main.ts')], 'main.ts', 'hello');
  assert.equal(closedTarget[0]?.path, 'helper.ts', JSON.stringify(closedTarget));
  for (const [name, needle, target] of [['main.ts', 'hello', 'helper.ts'], ['main.cjs', 'greet', 'js-helper.cjs'], ['view.tsx', 'Card', 'Card.tsx'], ['view.jsx', 'Button', 'Button.jsx']]) {
    const hits = await definition(value, project, documents, name, needle);
    assert.equal(hits[0]?.path, target, JSON.stringify({ name, hits, status: value.status, stderr: value.client?.stderr }));
  }
  documents.find(item => item.path === 'helper.ts').text = '\nexport function greet(name: string) { return name; }\n';
  assert.equal((await definition(value, project, documents, 'main.ts', 'hello'))[0].range.start.line, 1);
});
test('C++ uses installed clangd for overload resolution rather than same-name text matching', { timeout: 30000 }, async t => {
  if (!await findProgram([process.platform === 'win32' ? 'clangd.exe' : 'clangd'], process.env)) { t.skip('clangd unavailable'); return; }
  const records = { 'main.cpp': '#include "helper.hpp"\nint main() { /* 中文😀 */ return twice(2); }\n', 'helper.hpp': '#pragma once\ninline int twice(int n) { return n*2; }\ninline double twice(double n) { return n*2; }\n' };
  const { root, project } = await fixture(t, records), value = service(t, root, 'cpp');
  const hits = await definition(value, project, Object.entries(records).map(([path, text]) => ({ path, text })), 'main.cpp', 'twice');
  assert.equal(hits[0]?.path, 'helper.hpp', JSON.stringify({ hits, status: value.status, stderr: value.client?.stderr })); assert.equal(hits[0].range.start.line, 1);
});
test('missing native language servers produce an explicit error without falling back to guesses', async () => {
  await assert.rejects(serverLaunch({ family: 'go', root: process.cwd(), env: { PATH: '' } }), /gopls/);
});

test('Swift uses an installed SourceKit language server for real local definitions and unsaved edits', { timeout: 30000 }, async t => {
  if (!await findProgram([process.platform === 'win32' ? 'sourcekit-lsp.exe' : 'sourcekit-lsp'], process.env)) { t.skip('SourceKit unavailable'); return; }
  const text = 'func greet(_ value: String) -> String { return value }\nlet result = greet("a")\n';
  const { root, project } = await fixture(t, { 'main.swift': text }), value = service(t, root, 'swift');
  const documents = [{ path: 'main.swift', text }];
  const hits = await definition(value, project, documents, 'main.swift', 'greet');
  assert.equal(hits[0]?.path, 'main.swift'); assert.equal(hits[0].range.start.line, 0);
  documents[0].text = '\n' + text;
  assert.equal((await definition(value, project, documents, 'main.swift', 'greet'))[0].range.start.line, 1);
});

for (const [family, name, text, expected] of [
  ['typescript', 'main.ts', 'const sample = { studioMember: 1 }; sample.stu', 'studioMember'],
  ['typescript', 'main.js', 'const sample = { studioMember: 1 }; sample.stu', 'studioMember'],
  ['python', 'main.py', 'class Example:\n    studioMember = 1\nExample().stu', 'studioMember'],
  ['cpp', 'main.cpp', 'struct Item { int studioMember; }; void f() { Item a; a.stu', 'studioMember'],
  ['kotlin', 'Main.kt', 'class Example { fun studioMember() = 1 }\nfun main() { Example().stu', 'studioMember']
]) test('real automatic member completion on unsaved ' + name, {timeout:90000}, async t => {
  const {root, project} = await fixture(t,{[name]:''});
  const server = family === 'cpp' ? 'clangd' : family === 'kotlin' ? 'kotlin-language-server' : '';
  if (server && !await findProgram([server],process.env) && !(family === 'kotlin' && await fs.stat(require('../src/core/code-language.cjs').kotlinLib).catch(()=>null))) return t.skip(server);
  const value = service(t,root,family);
  const lines = text.split('\n');
  const input = { kind:'completion', path:name, documents:[{path:name,text}],position:{line:lines.length-1,character:lines.at(-1).length} };
  let items;
  for (let i=0;i<12;i++) {
    items=(await value.assist(project,input))?.items || [];
    if (items.some(item=>item.label.includes(expected))) break;
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  assert.ok(items.some(item=>item.label.includes(expected)),JSON.stringify([items.slice(0,2),value.client.stderr?.slice(-900)]));
  assert.equal(await fs.readFile(path.join(root,name),'utf8'),'');
});
