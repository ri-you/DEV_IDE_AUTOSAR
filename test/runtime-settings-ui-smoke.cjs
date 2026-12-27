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
let root;
const deadline = setTimeout(() => { console.error('Runtime UI timeout'); app.exit(1); }, 45000);
async function wait(window, expression) {
  for (let i = 0; i < 250; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-runtime-ui-')));
  const project = path.join(root, 'project'), chosen = path.join(root, 'chosen'), automatic = path.join(project, '.venv');
  await fs.mkdir(path.join(project, 'work'), { recursive: true }); await fs.mkdir(path.join(root, 'data'));
  await Promise.all([execute('python3', ['-m', 'venv', '--without-pip', chosen]), execute('python3', ['-m', 'venv', '--without-pip', automatic])]);
  await fs.writeFile(path.join(project, 'pyproject.toml'), '[project]\nname="runtime-fixture"\nversion="1.0"\n');
  await fs.writeFile(path.join(project, 'main.py'), 'import sys,os,json\nprint("RUNTIME_RESULT:"+json.dumps({"prefix":sys.prefix,"args":sys.argv[1:],"cwd":os.getcwd(),"flag":os.getenv("FLAG"),"global":os.getenv("GLOBAL")}))\n');
  const python = path.join(chosen, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  app.setPath('userData', path.join(root, 'data')); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  require('../src/main.cjs'); await app.whenReady();
  while (!BrowserWindow.getAllWindows().length) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code), errors = [];
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) errors.push(event.message); });
  await wait(window, "!running && !writing && !connecting"); await js("void openProjectPath()");
  await wait(window, "document.getElementById('project-config-dialog').open"); await js("document.getElementById('project-config-save').click()");
  await wait(window, "!document.getElementById('build-debug').disabled"); await js("document.getElementById('build-debug').click()");
  await js(`document.getElementById('runtime-python').value=${JSON.stringify(python)}; document.getElementById('runtime-check').click()`);
  await wait(window, "!document.getElementById('runtime-check').disabled");
  assert.ok((await js("document.getElementById('runtime-feedback').textContent")).includes(python));
  await js("document.getElementById('runtime-discover').click()"); await wait(window, "!document.getElementById('runtime-discover').disabled");
  assert.ok(await js("document.querySelectorAll('#runtime-python-options option').length>0"));
  await js("document.getElementById('launch-new').click()");
  const args = ['space value', '$(echo must-not-run)', '; echo also-data'];
  await js(`document.getElementById('launch-name').value='Python demo'; document.getElementById('launch-entry').value='main.py'; document.getElementById('launch-cwd').value='work'; document.getElementById('launch-args').value=${JSON.stringify(JSON.stringify(args))}; document.getElementById('launch-env').value='{"FLAG":"profile"}'; document.getElementById('build-environment').value='{"GLOBAL":"project"}'; document.getElementById('build-save').click()`);
  await wait(window, "!document.getElementById('build-dialog').open");
  const config = await js('studio.buildConfig()'); assert.equal(config.config.runtime.python, python); assert.equal(config.config.launches.length, 1);
  assert.ok(config.effectiveRun.includes('main.py')); assert.equal(config.config.run, '');
  await js("document.getElementById('build-run').click()");
  await wait(window, "!document.getElementById('build-run').classList.contains('running') && document.getElementById('terminal-output').textContent.includes('RUNTIME_RESULT:')");
  const output = await js("document.getElementById('terminal-output').textContent");
  const result = JSON.parse(output.match(/RUNTIME_RESULT:(\{[^\n]+\})/)[1]);
  assert.equal(result.prefix, chosen); assert.deepEqual(result.args, args); assert.equal(result.cwd, path.join(project, 'work')); assert.equal(result.flag, 'profile'); assert.equal(result.global, 'project');
  const command = 'python -c "import sys;print(sys.prefix)"';
  assert.equal((await js(`studio.terminalRun(${JSON.stringify(command)})`)).output.trim(), chosen);
  await js("document.getElementById('build-debug').click()");
  assert.equal(await js("document.getElementById('launch-name').value"), 'Python demo');
  await js("document.querySelector('#build-dialog .build-dialog-body').scrollTop = document.getElementById('runtime-settings').offsetTop - 110");
  await fs.writeFile('/tmp/local-code-runtime-config.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('runtime-python').value='';document.getElementById('build-save').click()");
  await wait(window, "!document.getElementById('build-dialog').open");
  assert.equal((await js(`studio.terminalRun(${JSON.stringify(command)})`)).output.trim(), automatic);
  await fs.writeFile('/tmp/local-code-runtime-settings.png', (await window.webContents.capturePage()).toPNG());
  assert.deepEqual(errors, []);
  console.log('PASS: interpreter discovery/check, persisted profiles, real selected Python for terminal/build/run, safe argv, working directory, environment layering and automatic venv restoration');
})().then(async () => { clearTimeout(deadline); if (root) await fs.rm(root, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (root) await fs.rm(root, { recursive: true, force: true }); app.exit(1); });
