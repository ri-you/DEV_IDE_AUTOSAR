/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with Electron: verify actual shell output, colors, progress replacement,
// command input, native prompts and clear without using a configured model.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
let directory;
const timeout = setTimeout(() => { console.error('Terminal smoke timed out'); app.exit(1); }, 30000);
async function waitFor(window, expression) {
  for (let i = 0; i < 180; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'terminal-platform-ui-'));
  app.setPath('userData', directory); require('../src/main.cjs'); await app.whenReady();
  while (!BrowserWindow.getAllWindows().length) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!document.getElementById('terminal-input').disabled");
  const state = await js('studio.terminalState()');
  assert.equal(state.platform, process.platform); assert.ok(state.shellName);
  const script = path.join(directory, 'display.cjs');
  await fs.writeFile(script, "process.stdout.write('\\x1b[32mGREEN_NATIVE\\x1b[0m\\nprogress 10%\\r\\x1b[2KDONE_NATIVE\\n')");
  const executable = process.platform === 'darwin'
    ? path.join(path.dirname(process.execPath), '..', 'Frameworks', `${path.basename(process.execPath)} Helper.app`, 'Contents', 'MacOS', `${path.basename(process.execPath)} Helper`)
    : process.execPath;
  const environment = process.platform === 'win32' ? 'set "ELECTRON_RUN_AS_NODE=1" && ' : 'ELECTRON_RUN_AS_NODE=1 ';
  const command = `${environment}${JSON.stringify(executable)} ${JSON.stringify(script)}`;
  await js("document.getElementById('toggle-bottom-panel').click()");
  await js(`document.getElementById('terminal-input').value = ${JSON.stringify(command)}; document.getElementById('terminal-form').requestSubmit()`);
  await waitFor(window, "!document.getElementById('terminal-input').disabled && document.getElementById('terminal-output').textContent.includes('DONE_NATIVE')");
  const displayed = await js("document.getElementById('terminal-output').textContent");
  assert.match(displayed, /GREEN_NATIVE\nDONE_NATIVE/); assert.doesNotMatch(displayed, /progress 10%|退出码 0|\x1b/);
  assert.ok(await js("[...document.querySelectorAll('#terminal-output span')].some(node => node.textContent === 'GREEN_NATIVE' && node.style.color === 'rgb(13, 188, 121)')"));
  assert.equal(await js("document.getElementById('terminal-panel').dataset.platform"), process.platform);
  assert.equal(await js("document.querySelector('#terminal-shell, #terminal-cwd, #terminal-session-heading')"), null);
  const prompt = await js("document.getElementById('terminal-prompt-icon').textContent");
  const activeState = await js('studio.terminalState()');
  assert.equal(prompt, require('../src/ui/terminal-display.js').prompt(activeState));
  for (const environment of activeState.environments || []) assert.ok(prompt.includes(`(${environment.name}) `));
  console.log('Active prompt environments:', JSON.stringify(activeState.environments || []));
  const latency = await js(`(async () => {
    const start = performance.now(); let firstOutputMs = null, uiMs = null;
    const off = studio.onTerminal(event => { if (event.type === 'output' && firstOutputMs === null) firstOutputMs = performance.now() - start; });
    const observer = new MutationObserver(() => { if (uiMs === null && [...document.querySelectorAll('#terminal-output span')].some(node => !node.className && node.textContent.trim() === 'STUDIO_FAST_RESULT')) uiMs = performance.now() - start; });
    observer.observe(document.getElementById('terminal-output'), { childList: true, subtree: true, characterData: true });
    await studio.terminalRun('echo STUDIO_FAST_RESULT');
    await Promise.resolve(); off(); observer.disconnect();
    return { firstOutputMs, uiMs, totalMs: performance.now() - start };
  })()`);
  assert.ok(latency.firstOutputMs !== null && latency.uiMs !== null);
  console.log('Warm command latency (ms):', JSON.stringify(latency));
  const hiddenLogRows = await js("document.querySelectorAll('#app-log-list .app-log-entry').length");
  await js("window.appLog('terminal', 'info', 'hidden log refresh check')");
  assert.equal(await js("document.querySelectorAll('#app-log-list .app-log-entry').length"), hiddenLogRows);
  await js("document.getElementById('bottom-log-tab').click()");
  assert.ok(await js("document.getElementById('app-log-list').textContent.includes('hidden log refresh check')"));
  await js("document.getElementById('bottom-terminal-tab').click()");
  const project = path.join(directory, 'project'), child = path.join(project, 'src');
  const scripts = path.join(project, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin');
  await fs.mkdir(scripts, { recursive: true }); await fs.mkdir(child);
  await fs.writeFile(path.join(project, '.venv', 'pyvenv.cfg'), 'home = test-fixture\n');
  await fs.writeFile(path.join(scripts, process.platform === 'win32' ? 'python.exe' : 'python'), '#!/bin/sh\n', { mode: 0o700 });
  await js(`studio.terminalRun(${JSON.stringify('cd ' + JSON.stringify(project))})`);
  await waitFor(window, "document.getElementById('terminal-prompt-icon').textContent.startsWith('(.venv) ')");
  await js(`studio.terminalRun(${JSON.stringify('cd ' + JSON.stringify(child))})`);
  assert.ok(await js("document.getElementById('terminal-prompt-icon').textContent.startsWith('(.venv) ')"));
  await js(`studio.terminalRun(${JSON.stringify('cd ' + JSON.stringify(state.cwd))})`);
  assert.equal(await js("document.getElementById('terminal-prompt-icon').textContent.startsWith('(.venv) ')"), false);
  await fs.writeFile('/tmp/local-code-terminal-platform.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('terminal-clear').click()");
  assert.equal(await js("document.getElementById('terminal-output').textContent"), '');
  console.log(`PASS: ${state.platform}/${state.shellName}, native prompt, ANSI green, progress replacement and clear`);
})().then(async () => { clearTimeout(timeout); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(timeout); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
