/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/rag-graph-ui-smoke.cjs
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('RAG graph smoke timeout'); app.exit(1); }, 45000);
async function waitFor(window, expression) {
  for (let index = 0; index < 180; index++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-rag-graph-'));
  const userData = path.join(directory, 'user-data'), folder = path.join(directory, 'library');
  await fs.mkdir(userData); await fs.mkdir(path.join(folder, 'docs'), { recursive: true }); await fs.mkdir(path.join(folder, 'src'));
  await fs.writeFile(path.join(folder, 'README.md'), '# 车辆软件资料\n\n[设计说明](docs/intro.md)\n\n[接口说明](docs/api.md)');
  const content = '# 车辆速度接口\n\n车辆速度接口使用轮速信号计算车速，通过诊断接口查询状态。速度异常时记录诊断故障。';
  await fs.writeFile(path.join(folder, 'docs/intro.md'), content); await fs.writeFile(path.join(folder, 'docs/api.md'), content);
  await fs.writeFile(path.join(folder, 'src/main.js'), "import { vehicleSpeed } from './util.js';\nexport const speed = vehicleSpeed(10);");
  await fs.writeFile(path.join(folder, 'src/util.js'), 'export function vehicleSpeed(rpm) { return rpm * 2; }');
  app.setPath('userData', userData);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  require('../src/main.cjs'); await app.whenReady();
  for (let index = 0; index < 100 && !BrowserWindow.getAllWindows().length; index++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  const errors = []; window.webContents.on('console-message', (_event, level, message) => { if (level === 3) errors.push(message); });
  await waitFor(window, "!running && !writing && !connecting");
  Menu.getApplicationMenu().getMenuItemById('rag-new').click(null, window);
  await waitFor(window, "document.getElementById('rag-manager-dialog').open");
  await js("document.getElementById('rag-folder-choose').click()");
  await waitFor(window, "document.getElementById('rag-library-folder').value.length > 0");
  await js("document.getElementById('rag-library-name').value = '车辆软件知识库'; document.getElementById('rag-library-save').click()");
  await waitFor(window, "selectedRagLibraryId && ragLibraryStatuses.get(selectedRagLibraryId)?.graphReady && !document.getElementById('rag-library-graph').disabled");
  const graph = await js('api.ragLibraryGraph(selectedRagLibraryId)');
  assert.equal(graph.stats.files, 5); assert.equal(graph.stats.references, 3); assert.ok(graph.stats.similar > 0);
  const indexStatus = await js('(async () => (await api.ragLibraryStatuses())[selectedRagLibraryId])()');
  assert.equal(indexStatus.provider, 'builtin'); assert.equal(indexStatus.dimensions, 512);
  assert.ok(indexStatus.embeddingCalls > 0); assert.ok(indexStatus.embeddingMs > 0);
  assert.equal(indexStatus.embeddedChunks, graph.stats.chunks);
  assert.equal(await js("document.getElementById('rag-progress').hidden"), false);
  console.log(`Built-in embedding verified: ${indexStatus.embeddingCalls} batches, ${indexStatus.embeddedChunks} chunks, ${indexStatus.embeddingMs} ms inference, ${indexStatus.modelPreparationMs} ms preparation`);
  await js("document.getElementById('rag-library-graph').click()");
  await waitFor(window, "document.getElementById('rag-graph-dialog').open && document.querySelectorAll('.rag-graph-node').length > 0");
  assert.equal(await js("document.querySelectorAll('.rag-graph-node').length"), 4);
  const chooseNode = async id => js(`document.querySelector('[data-graph-node="${id}"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await chooseNode('dir:docs');
  assert.equal(await js("document.querySelectorAll('.rag-graph-node').length"), 6);
  assert.ok(await js("document.querySelectorAll('.rag-graph-edge.reference').length >= 2"));
  assert.ok(await js("document.querySelectorAll('.rag-graph-edge.similar').length > 0"));
  await chooseNode('file:docs/api.md');
  assert.match(await js("document.getElementById('rag-graph-details').textContent"), /车辆速度接口/);
  assert.match(await js("document.getElementById('rag-graph-details').textContent"), /资料分类：docs/);
  assert.match(await js("document.getElementById('rag-graph-details').textContent"), /章节分块：1/);
  assert.match(await js("document.getElementById('rag-graph-details').textContent"), /第 1 页 · 第 1 行 · 2 个片段/);
  assert.match(await js("document.getElementById('rag-graph-details').textContent"), /来源行号/);
  await fs.writeFile('/tmp/local-code-rag-graph.png', (await window.webContents.capturePage()).toPNG());
  const before = await js("document.getElementById('rag-graph-svg').getAttribute('viewBox')");
  await js("document.getElementById('rag-graph-zoom-in').click()");
  assert.notEqual(await js("document.getElementById('rag-graph-svg').getAttribute('viewBox')"), before);
  await js("document.getElementById('rag-graph-similar').click()");
  assert.equal(await js("document.querySelectorAll('.rag-graph-edge.similar').length"), 0);
  await chooseNode('dir:docs');
  assert.equal(await js("document.querySelectorAll('.rag-graph-node').length"), 4);
  await js("document.getElementById('rag-graph-search').value = 'src/main'; document.getElementById('rag-graph-search').dispatchEvent(new Event('input'))");
  assert.equal(await js("document.querySelectorAll('.rag-graph-node').length"), 3);
  assert.ok(await js("!!document.querySelector('[data-graph-node=\"file:src/main.js\"]')"));
  await js("document.getElementById('rag-graph-close').click(); document.getElementById('rag-library-reindex').click()");
  await fs.unlink(path.join(folder, 'docs/api.md'));
  await waitFor(window, "!document.getElementById('rag-library-reindex').disabled");
  await js("document.getElementById('rag-library-reindex').click()");
  await waitFor(window, "!document.getElementById('rag-library-reindex').disabled && ragLibraryStatuses.get(selectedRagLibraryId)?.graphReady");
  const updated = await js('api.ragLibraryGraph(selectedRagLibraryId)');
  assert.equal(updated.stats.files, 4); assert.equal(updated.stats.references, 2);
  assert.ok(!updated.nodes.some(node => node.path === 'docs/api.md'));
  assert.deepEqual(errors, []);
  console.log('PASS: automatic offline graph generation, references/similarity, directory collapse, search, zoom, file evidence and index refresh');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
