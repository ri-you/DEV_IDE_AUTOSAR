/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/model-switch-ui-smoke.cjs
const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

let directory, server, failModels = false;
const deadline = setTimeout(() => { console.error('Model switch smoke test exceeded 35 seconds'); app.exit(1); }, 35000);
async function waitFor(window, expression) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`UI timeout: ${expression}`);
}

(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-model-ui-'));
  const userData = path.join(directory, 'user-data'); await fs.mkdir(userData);
  server = http.createServer((request, response) => {
    if (request.url !== '/api/tags') { response.writeHead(404).end(); return; }
    if (failModels) { response.writeHead(503).end('unavailable'); return; }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ models: [{ name: 'model-a' }, { name: 'model-b' }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  app.setPath('userData', userData);
  require('../src/main.cjs');
  await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0]; assert.ok(window);
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!document.getElementById('connect').disabled");
  await js(`document.getElementById('endpoint').value = 'http://127.0.0.1:${server.address().port}'; document.getElementById('endpoint').dispatchEvent(new Event('input')); document.getElementById('connect').click()`);
  await waitFor(window, "window.activeModelConnection()?.model === 'model-a'");
  assert.equal(await js("document.getElementById('model-connect')"), null);
  await js("document.getElementById('model').value = 'model-b'; document.getElementById('model').dispatchEvent(new Event('change'))");
  assert.equal(await js("window.activeModelConnection().model"), 'model-b');
  assert.equal(await js("localStorage.getItem('ollama:model')"), 'model-b');
  await waitFor(window, "savedConnections.some(record => record.provider === 'ollama' && record.model === 'model-b')");
  await js("document.getElementById('settings-toggle').click()");
  await waitFor(window, "document.getElementById('settings').open");
  await js("document.getElementById('provider').value = 'gemini'; document.getElementById('provider').dispatchEvent(new Event('change')); document.getElementById('api-key').value = 'draft-only'; document.getElementById('api-key').dispatchEvent(new Event('input'));");
  assert.equal(await js("window.activeModelConnection().provider"), 'ollama');
  assert.equal(await js("document.getElementById('provider-badge').textContent"), 'OLLAMA');
  await js("document.getElementById('settings-close').click()");
  assert.equal(await js("document.getElementById('provider').value"), 'ollama');
  assert.equal(await js("window.activeModelConnection().model"), 'model-b');
  assert.equal(await js("localStorage.getItem('provider')"), 'ollama');
  assert.equal(await js("document.getElementById('model').value"), 'model-b');
  failModels = true;
  await js("document.getElementById('settings-toggle').click(); document.getElementById('connect').click()");
  await waitFor(window, "!document.getElementById('connect').disabled && document.getElementById('toast').textContent.includes('503')");
  assert.equal(await js("window.activeModelConnection().model"), 'model-b');
  assert.equal(await js("localStorage.getItem('ollama:model')"), 'model-b');
  await js("document.getElementById('settings-close').click()");
  console.log('PASS: model dropdown switches directly; unconfirmed supplier changes roll back on close');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  clearTimeout(deadline);
  if (server) await new Promise(resolve => server.close(resolve));
  if (directory) await fs.rm(directory, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
