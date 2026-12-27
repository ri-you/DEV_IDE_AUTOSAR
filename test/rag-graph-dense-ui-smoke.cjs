/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/rag-graph-dense-ui-smoke.cjs
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('Dense RAG graph timeout'); app.exit(1); }, 45000);
async function waitFor(window, expression) {
  for (let index = 0; index < 180; index++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-spread-ui-'));
  const folder = path.join(directory, 'documents'), data = path.join(directory, 'user-data');
  await fs.mkdir(folder); await fs.mkdir(data);
  const filename = index => `spec-${String(index % 18).padStart(2, '0')}.md`;
  for (let index = 0; index < 18; index++) await fs.writeFile(path.join(folder, filename(index)), `# Vehicle Specification ${index}\n\n车辆速度、诊断与接口设计说明。\n\n[Previous](${filename(index + 1)})\n\n[Related](${filename(index + 2)})`);
  app.setPath('userData', data);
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
  await js("document.getElementById('rag-library-name').value = 'Vehicle specifications'; document.getElementById('rag-library-save').click()");
  await waitFor(window, "selectedRagLibraryId && ragLibraryStatuses.get(selectedRagLibraryId)?.graphReady && !document.getElementById('rag-library-graph').disabled");
  const graph = await js('api.ragLibraryGraph(selectedRagLibraryId)');
  await js("document.getElementById('rag-library-graph').click()");
  await waitFor(window, "document.querySelectorAll('.rag-graph-node.file').length === 18");
  const positions = await js("[...document.querySelectorAll('.rag-graph-node.file')].map(node => node.getAttribute('transform').match(/[-\\d.]+/g).map(Number))");
  assert.ok(new Set(positions.map(value => value[0])).size >= 3);
  assert.ok(new Set(positions.map(value => value[1])).size >= 3);
  const count = () => js("document.querySelectorAll('.rag-graph-edge:not(.contains)').length");
  const overview = await count(); assert.ok(overview <= 32);
  await js("document.getElementById('rag-graph-links').value = 'all'; document.getElementById('rag-graph-links').dispatchEvent(new Event('change'))");
  const all = await count(); assert.equal(all, graph.edges.filter(edge => edge.kind !== 'contains').length); assert.ok(all > overview);
  await js("document.getElementById('rag-graph-links').value = 'focus'; document.getElementById('rag-graph-links').dispatchEvent(new Event('change'))");
  assert.equal(await count(), 0);
  await js("document.querySelector('[data-graph-node=\"file:spec-09.md\"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))");
  const expected = graph.edges.filter(edge => edge.kind !== 'contains' && [edge.source, edge.target].includes('file:spec-09.md')).length;
  assert.equal(await count(), expected);
  assert.equal(await js("document.querySelectorAll('.rag-graph-edge:not(.contains):not(.highlighted)').length"), 0);
  const before = await js("document.getElementById('rag-graph-svg').getAttribute('viewBox')");
  await js("document.getElementById('rag-graph-all').click()");
  assert.notEqual(await js("document.getElementById('rag-graph-svg').getAttribute('viewBox')"), before);
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await fs.writeFile('/tmp/local-code-rag-spread.png', (await window.webContents.capturePage()).toPNG());
  assert.equal((await js('api.ragLibraryGraph(selectedRagLibraryId)')).edges.length, graph.edges.length);
  console.log('PASS: two-dimensional grid layout, simplified links, selected-link highlighting, full graph view, and unchanged relationship data');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
