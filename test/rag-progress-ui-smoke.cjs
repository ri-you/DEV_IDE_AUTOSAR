/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/rag-progress-ui-smoke.cjs
const { app, BrowserWindow, Menu, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
let directory, server, release;
const deadline = setTimeout(() => { console.error('RAG progress smoke timeout'); app.exit(1); }, 45000);
async function waitFor(window, expression) {
  for (let index = 0; index < 180; index++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-rag-progress-'));
  const folder = path.join(directory, 'docs'), userData = path.join(directory, 'user-data');
  await fs.mkdir(folder); await fs.mkdir(userData);
  for (let index = 0; index < 3; index++) await fs.writeFile(path.join(folder, `guide-${index}.md`), index === 0 ? '# Guide 0\n\n' + Array.from({ length: 600 }, (_, part) => `Paragraph ${part}.`).join('\n\n') : `# Guide ${index}\n\n车辆速度与诊断说明。`);
  let requests = 0;
  server = http.createServer(async (request, response) => {
    if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: 'test-embedding' }] }));
    if (request.url !== '/api/embed') { response.statusCode = 404; return response.end(); }
    let body = ''; for await (const chunk of request) body += chunk;
    const input = JSON.parse(body).input; requests++;
    // Hold the first test-server response until the UI has observed pending work.
    if (requests === 1) await new Promise(resolve => { release = resolve; });
    response.end(JSON.stringify({ embeddings: input.map(() => [1, 0, 0]) }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  app.setPath('userData', userData);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  require('../src/main.cjs'); await app.whenReady();
  for (let index = 0; index < 100 && !BrowserWindow.getAllWindows().length; index++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!running && !writing && !connecting");
  Menu.getApplicationMenu().getMenuItemById('rag-new').click(null, window);
  await waitFor(window, "document.getElementById('rag-manager-dialog').open");
  await js("document.getElementById('rag-folder-choose').click()");
  await waitFor(window, "document.getElementById('rag-library-folder').value.length > 0");
  await js(`document.getElementById('rag-provider').value = 'ollama'; document.getElementById('rag-provider').dispatchEvent(new Event('change')); document.getElementById('rag-endpoint').value = 'http://127.0.0.1:${server.address().port}'; document.getElementById('rag-model').value = 'test-embedding'; document.getElementById('rag-library-save').click()`);
  await waitFor(window, "selectedRagLibraryId && ragLibraryStatuses.get(selectedRagLibraryId)?.phase === 'embedding' && !document.getElementById('rag-progress').hidden && document.getElementById('rag-progress-phase').textContent.includes('正在建立索引')");
  assert.equal(requests, 1);
  assert.match(await js("document.getElementById('rag-progress-phase').textContent"), /正在建立索引/);
  assert.equal(await js("document.getElementById('rag-library-save').disabled"), true);
  assert.equal(await js("document.getElementById('rag-progress-bar').value"), 0);
  assert.equal(await js("document.getElementById('rag-progress-parts').hidden"), false);
  assert.match(await js("document.getElementById('rag-progress-parts').textContent"), /当前 1\/2 段/);
  const before = await js("document.getElementById('rag-progress-timing').textContent");
  await js(`(() => {
    window.ragTestButton = document.querySelector('.rag-library-item');
    window.ragTestPhaseChanges = [];
    window.ragTestObserver = new MutationObserver(() => window.ragTestPhaseChanges.push(document.getElementById('rag-progress-phase').textContent));
    window.ragTestObserver.observe(document.getElementById('rag-progress-phase'), { childList: true, characterData: true, subtree: true });
    const snapshot = { ...ragLibraryStatuses.get(selectedRagLibraryId) };
    for (let index = 0; index < 20; index++) for (const phase of ['model', 'chunking', 'writing', 'embedding']) onRagLibraryStatus({ id: selectedRagLibraryId, status: { ...snapshot, phase } });
  })()`);
  await waitFor(window, `document.getElementById('rag-progress-timing').textContent !== ${JSON.stringify(before)}`);
  assert.equal(await js("document.getElementById('rag-progress-phase').textContent"), '正在建立索引');
  assert.equal(await js("window.ragTestButton === document.querySelector('.rag-library-item')"), true);
  assert.deepEqual(await js('window.ragTestPhaseChanges'), []);
  await js('window.ragTestObserver.disconnect()');
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await fs.writeFile('/tmp/local-code-rag-progress.png', (await window.webContents.capturePage()).toPNG());
  release();
  await waitFor(window, "ragLibraryStatuses.get(selectedRagLibraryId)?.state === 'ready' && !document.getElementById('rag-library-reindex').disabled");
  const completed = await js('(async () => (await api.ragLibraryStatuses())[selectedRagLibraryId])()');
  assert.equal(completed.embeddingCalls, requests); assert.ok(completed.embeddingCalls > 3);
  assert.equal(completed.splitFiles, 1); assert.equal(completed.autoParts, 2);
  assert.equal(completed.embeddedChunks, completed.writtenChunks); assert.equal(completed.dimensions, 3);
  assert.equal(await js("document.getElementById('rag-progress-bar').value"), 100);
  const count = requests;
  await js("document.getElementById('rag-library-reindex').click()");
  await waitFor(window, "ragLibraryStatuses.get(selectedRagLibraryId)?.phase === 'reused' && !document.getElementById('rag-library-reindex').disabled");
  assert.equal(requests, count);
  assert.match(await js("document.getElementById('rag-progress-current').textContent"), /未调用 Embedding/);
  assert.match(await js("document.getElementById('rag-progress-timing').textContent"), /模型调用 0 次/);
  await js("document.getElementById('rag-manager-close').click()");
  Menu.getApplicationMenu().getMenuItemById('rag-manage').click(null, window);
  await waitFor(window, "document.getElementById('rag-manager-dialog').open && !document.getElementById('rag-progress').hidden");
  assert.match(await js("document.getElementById('rag-progress-current').textContent"), /未调用 Embedding/);
  console.log('PASS: live progress, actual model-call counters/timing, completed summary, zero-call incremental reuse and reopening');
})().then(async () => { clearTimeout(deadline); server?.close(); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); release?.(); server?.close(); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
