/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/new-file-ui-smoke.cjs
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
let directory, window, chooseCreate = true;
const deadline = setTimeout(() => app.exit(1), 35000);
const originalPopup = Menu.prototype.popup;
Menu.prototype.popup = function (options) {
  const item = this.items.find(item => item.label === '新建文件');
  if (!item) return originalPopup.call(this, options);
  if (chooseCreate) { assert.ok(item.enabled); item.click(); }
  options.callback();
};
async function wait(expression) {
  for (let i = 0; i < 150; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-new-file-ui-'));
  const project = path.join(directory, 'project'); await fs.mkdir(path.join(project, 'src'), { recursive: true });
  await fs.writeFile(path.join(project, 'src', 'keep.txt'), 'original content');
  await fs.mkdir(path.join(directory, 'data')); app.setPath('userData', path.join(directory, 'data'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  require('../src/main.cjs'); await app.whenReady();
  while (!BrowserWindow.getAllWindows().length) await new Promise(resolve => setTimeout(resolve, 20));
  window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await wait('!running && !writing && !connecting');
  Menu.getApplicationMenu().getMenuItemById('project-open').click(null, window);
  await wait("document.getElementById('project-config-dialog').open"); await js("document.getElementById('project-config-save').click()");
  await wait('info?.root && !writing');
  async function rightClick(selector) {
    await js(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await wait("document.getElementById('new-file-dialog').open");
  }
  async function submit(name) { await js(`document.getElementById('new-file-name').value=${JSON.stringify(name)};document.getElementById('new-file-form').requestSubmit()`); }
  await rightClick('.tree-folder[data-path="src"]');
  assert.match(await js("document.getElementById('new-file-directory').textContent"), /\/src$/);
  await submit('keep.txt'); await wait("!document.getElementById('new-file-error').hidden && !writing");
  assert.equal(await fs.readFile(path.join(project, 'src/keep.txt'), 'utf8'), 'original content');
  await submit('../escape.txt'); await wait("!document.getElementById('new-file-error').hidden && !writing");
  await submit('中文 notes.custom'); await wait("currentFile==='src/中文 notes.custom' && !writing");
  assert.equal(await fs.readFile(path.join(project, 'src/中文 notes.custom'), 'utf8'), '');
  assert.ok(await js("document.querySelector('.tree-row[data-path=\"src/中文 notes.custom\"]') !== null"));
  await js("document.getElementById('code-input').value='saved text';document.getElementById('code-input').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('save-file').click()");
  await wait('!writing && dirtyPaths().length===0');
  assert.equal(await fs.readFile(path.join(project, 'src/中文 notes.custom'), 'utf8'), 'saved text');
  await rightClick('#project-name'); await submit('root.txt'); await wait("currentFile==='root.txt' && !writing");
  assert.equal(await fs.readFile(path.join(project, 'root.txt'), 'utf8'), '');
  await rightClick('#project-name'); await js("document.getElementById('new-file-name').value='cancel.txt';document.getElementById('new-file-cancel').click()");
  await assert.rejects(fs.stat(path.join(project, 'cancel.txt')), { code: 'ENOENT' });
  chooseCreate = false;
  await js("document.getElementById('project-name').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))");
  console.log('PASS: root and subfolder context menus, filename dialog, duplicates, invalid paths, cancel, tree refresh, opening and saving unknown text');
})().then(() => 0).catch(error => { console.error(error); return 1; }).then(async code => {
  clearTimeout(deadline); if (window && !window.isDestroyed()) window.destroy();
  if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  app.exit(code);
});
