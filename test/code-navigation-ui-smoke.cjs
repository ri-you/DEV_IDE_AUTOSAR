/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const execute = require('node:util').promisify(require('node:child_process').execFile);
const { findProgram } = require('../src/core/project-runtime.cjs');
let directory, window;
const instances = [];
const { CodeLanguageService } = require('../src/core/code-language.cjs');
const initialize = CodeLanguageService.prototype.initialize;
CodeLanguageService.prototype.initialize = function () { instances.push(this); return initialize.call(this); };
const deadline = setTimeout(() => { console.error('Multi-language navigation timeout'); app.exit(1); }, 90000);
async function wait(expression) {
  for (let i = 0; i < 400; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-code-navigation-')));
  const project = path.join(directory, 'project'); await fs.mkdir(project); await fs.mkdir(path.join(directory, 'data'));
  const records = {
    'main.py': 'from helper import Worker as Alias\nanswer = Alias().process("a")\n',
    'helper.py': 'class Worker:\n    def process(self, value: str) -> str:\n        return value\n',
    'tsconfig.json': '{"compilerOptions":{"target":"ES2022","module":"CommonJS","allowJs":true,"jsx":"preserve"},"include":["*.ts","*.tsx","*.js","*.jsx"]}',
    'main.ts': 'import { greet as hello } from "./helper";\n/* 中文😀 */ const value = hello("a");\n',
    'helper.ts': 'export function greet(name: string) { return name; }\n',
    'Card.tsx': 'export function Card(props: {name:string}) { return props.name; }\n',
    'view.tsx': 'import { Card } from "./Card";\nconst view = <Card name="a" />;\n',
    'main.cpp': '#include "helper.hpp"\nint main() { return twice(2); }\n',
    'helper.hpp': '#pragma once\ninline int twice(int n) { return n*2; }\ninline double twice(double n) { return n*2; }\n'
  };
  for (const [name, content] of Object.entries(records)) await fs.writeFile(path.join(project, name), content);
  const prefix = path.join(project, '.venv');
  await execute(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'venv', '--without-pip', prefix]);
  const python = path.join(prefix, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const site = JSON.parse((await execute(python, ['-c', 'import site,json;print(json.dumps(site.getsitepackages()))'])).stdout)[0];
  await fs.mkdir(path.join(site, 'fixture_dependency'), { recursive: true }); await fs.writeFile(path.join(site, 'fixture_dependency', '__init__.py'), 'def package_value():\n    return 42\n');
  app.setPath('userData', path.join(directory, 'data')); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  require('../src/main.cjs'); await app.whenReady(); while (!BrowserWindow.getAllWindows().length) await new Promise(resolve => setTimeout(resolve, 20));
  window = BrowserWindow.getAllWindows()[0]; if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code), errors = [];
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) errors.push(event.message); });
  await wait("!running && !writing && !connecting"); await js("void openProjectPath()");
  await wait("document.getElementById('project-config-dialog').open"); await js("document.getElementById('project-config-save').click()");
  await wait('info?.root && !writing'); await js(`studio.runtimeUpdate({python:${JSON.stringify(python)}})`);
  await js("openFile('main.py')");
  let offset = records['main.py'].lastIndexOf('process') + 2;
  await js(`document.getElementById('code-input').setSelectionRange(${offset},${offset});document.getElementById('code-input').dispatchEvent(new KeyboardEvent('keydown',{key:'F12',bubbles:true}))`);
  await wait("currentFile==='helper.py'"); assert.equal(await js("document.getElementById('code-input').selectionStart"), records['helper.py'].indexOf('process'));
  await js("document.getElementById('code-input').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',altKey:true,bubbles:true}))"); await wait("currentFile==='main.py'");
  assert.equal(await js("document.getElementById('code-input').selectionStart"), offset);
  await js("document.getElementById('code-input').value='from fixture_dependency import package_value\\nresult = package_value()\\n';document.getElementById('code-input').dispatchEvent(new Event('input',{bubbles:true}))");
  await js("const at=document.getElementById('code-input').value.lastIndexOf('package_value')+2;document.getElementById('code-input').setSelectionRange(at,at);document.getElementById('java-definition').click()");
  await wait("document.getElementById('java-source-dialog').open"); assert.match(await js("document.getElementById('java-source-content').textContent"), /def package_value/);
  await js("document.getElementById('java-source-close').click()");
  await js("openFile('main.ts')"); offset = records['main.ts'].lastIndexOf('hello') + 2;
  await js(`document.getElementById('code-input').setSelectionRange(${offset},${offset});document.getElementById('code-input').dispatchEvent(new MouseEvent('click',{metaKey:true,bubbles:true}))`);
  await wait("currentFile==='helper.ts'"); assert.equal(await js("document.getElementById('code-input').selectionStart"), records['helper.ts'].indexOf('greet'));
  assert.ok((await js("document.getElementById('java-language-status').textContent")).includes('TypeScript'));
  await js("document.getElementById('java-back').click()"); await wait("currentFile==='main.ts'"); assert.equal(await js("document.getElementById('code-input').selectionStart"), offset);
  await js("openFile('view.tsx')"); offset = records['view.tsx'].lastIndexOf('Card') + 1;
  await js(`document.getElementById('code-input').setSelectionRange(${offset},${offset});document.getElementById('java-definition').click()`); await wait("currentFile==='Card.tsx'");
  if (await findProgram([process.platform === 'win32' ? 'clangd.exe' : 'clangd'], process.env)) {
    await js("openFile('main.cpp')"); offset = records['main.cpp'].lastIndexOf('twice') + 2;
    await js(`document.getElementById('code-input').setSelectionRange(${offset},${offset});document.getElementById('code-input').dispatchEvent(new KeyboardEvent('keydown',{key:'F12',bubbles:true}))`);
    await wait("currentFile==='helper.hpp'"); assert.equal(await js("document.getElementById('code-input').selectionStart"), records['helper.hpp'].indexOf('twice'));
  }
  await fs.writeFile('/tmp/local-code-multilanguage-navigation.png', (await window.webContents.capturePage()).toPNG());
  assert.deepEqual(errors, []);
  console.log('PASS: bundled Node Python/TS services, selected venv dependency source, Python/TypeScript/TSX/C++ navigation, UTF-16 caret positions, cross-language status and back history');
})().then(() => 0).catch(async error => {
  console.error(error);
  for (const value of instances) console.error(JSON.stringify({ family: value.family, status: value.status, stderr: value.client?.stderr, pending: value.client ? [...value.client.pending.keys()] : [] }));
  if (window && !window.isDestroyed()) console.error(await window.webContents.executeJavaScript("JSON.stringify({currentFile,toast:document.getElementById('toast').textContent,status:document.getElementById('java-language-status').textContent,title:document.getElementById('java-language-status').title,targets:document.getElementById('java-targets-dialog').open,list:document.getElementById('java-targets-list').textContent})"));
  return 1;
}).then(async code => {
  clearTimeout(deadline); if (window && !window.isDestroyed()) { await window.webContents.executeJavaScript('studio.codeStop()').catch(() => {}); window.destroy(); }
  if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(error => console.error('Temporary data cleanup:', error.message)); app.exit(code);
});
