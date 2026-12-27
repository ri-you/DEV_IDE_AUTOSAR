/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/build-ui-smoke.cjs
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

let directory;
const deadline = setTimeout(() => { console.error('Build desktop smoke test exceeded 35 seconds'); app.exit(1); }, 35000);
async function waitFor(window, expression) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`UI timeout: ${expression}`);
}

(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-build-ui-'));
  const project = path.join(directory, 'project');
  await fs.mkdir(project);
  await fs.mkdir(path.join(directory, 'user-data'));
  await fs.writeFile(path.join(project, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.18)\nproject(demo C)\n');
  app.setPath('userData', path.join(directory, 'user-data'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  require('../src/main.cjs');
  await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  assert.ok(window);
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!running && !writing && !connecting");
  await js("void openProjectPath()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  await js("document.getElementById('project-config-save').click()");
  await waitFor(window, "!document.getElementById('build-debug').disabled");
  assert.deepEqual(await js("['build-compile', 'build-run', 'build-debug'].map(id => ({ label: document.getElementById(id).getAttribute('aria-label'), icon: !!document.getElementById(id).querySelector('svg') }))"), [
    { label: '编译', icon: true }, { label: '运行', icon: true }, { label: '调试', icon: true }
  ]);
  await js("document.getElementById('build-debug').click()");
  assert.equal(await js("document.getElementById('build-system').value"), 'cmake');
  assert.match(await js("document.getElementById('build-command').value"), /^cmake /);
  await js("document.getElementById('build-system').value = 'custom'; document.getElementById('build-system').dispatchEvent(new Event('change'));");
  await js("document.getElementById('build-command').value = 'echo build-smoke'; document.getElementById('run-command').value = 'echo run-smoke'; document.getElementById('debug-command').value = 'echo debug-smoke'; document.getElementById('build-save').click()");
  await waitFor(window, "!document.getElementById('build-dialog').open");
  await js("document.getElementById('build-compile').click()");
  await waitFor(window, "document.getElementById('terminal-output').textContent.includes('build-smoke') && !document.getElementById('build-compile').classList.contains('running')");
  await js("document.getElementById('build-run').click()");
  await waitFor(window, "document.getElementById('terminal-output').textContent.includes('run-smoke') && !document.getElementById('build-run').classList.contains('running')");
  await js("document.getElementById('build-debug').click()");
  await waitFor(window, "document.getElementById('terminal-output').textContent.includes('debug-smoke') && !document.getElementById('build-debug').classList.contains('running')");
  const output = await js("document.getElementById('terminal-output').textContent");
  assert.equal((output.match(/build-smoke/g) || []).length >= 3, true);
  assert.ok(output.includes('run-smoke') && output.includes('debug-smoke'));
  assert.equal(await js("document.getElementById('terminal-panel').hidden"), false);
  console.log('PASS: top build toolbar detects CMake, saves commands, and runs build/run/debug in terminal');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  clearTimeout(deadline);
  if (directory) await fs.rm(directory, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
