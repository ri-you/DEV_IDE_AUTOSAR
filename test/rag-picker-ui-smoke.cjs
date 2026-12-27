/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/rag-picker-ui-smoke.cjs
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('RAG picker smoke timeout'); app.exit(1); }, 45000);
async function waitFor(window, expression) {
  for (let index = 0; index < 160; index++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-rag-picker-'));
  const project = path.join(directory, 'project'); await fs.mkdir(project);
  await fs.writeFile(path.join(project, 'main.js'), 'export const value = 1;');
  const folders = ['Android', 'Spring', 'AUTOSAR'].map(name => path.join(directory, name));
  for (const folder of folders) { await fs.mkdir(folder); await fs.writeFile(path.join(folder, 'guide.md'), `${path.basename(folder)} 使用说明。`); }
  const userData = path.join(directory, 'user-data'); await fs.mkdir(userData);
  app.setPath('userData', userData);
  let folderChoice = project;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folderChoice] });
  require('../src/main.cjs'); await app.whenReady();
  for (let index = 0; index < 100 && !BrowserWindow.getAllWindows().length; index++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!running && !writing && !connecting");
  const menu = Menu.getApplicationMenu();
  const menuIndex = menu.items.findIndex(item => item.id === 'rag-menu');
  assert.equal(menu.items[menuIndex - 1].label, '视图');
  assert.equal(menu.items[menuIndex + 1].label, '工具');
  assert.equal(await js("document.querySelector('#settings #rag-library-list') === null"), true);
  menu.getMenuItemById('rag-manage').click(null, window);
  await waitFor(window, "document.getElementById('rag-manager-dialog').open && document.getElementById('rag-library-list').textContent.includes('暂无资料库')");
  assert.equal(await js('info'), null);
  await js("document.getElementById('rag-manager-close').click()");
  menu.getMenuItemById('rag-new').click(null, window);
  await waitFor(window, "document.getElementById('rag-manager-dialog').open");
  assert.equal(await js("document.getElementById('rag-library-folder').value"), '');
  await js("document.getElementById('rag-library-save').click()");
  await waitFor(window, "document.getElementById('toast').matches(':popover-open') && document.getElementById('toast').textContent.includes('请选择资料目录')");
  assert.equal(await js("document.getElementById('rag-manager-dialog').open"), true);
  assert.ok(await js("(() => { const rect = document.getElementById('toast').getBoundingClientRect(); return rect.width > 0 && rect.top >= 0 && rect.bottom <= innerHeight; })()"));
  await fs.writeFile('/tmp/local-code-rag-notification.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('rag-manager-close').click()");
  await js("void openProjectPath()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  await js("document.getElementById('project-config-save').click()");
  await waitFor(window, "info && !document.getElementById('rag-picker-toggle').disabled");
  await js("document.getElementById('assistant-mode').value = 'code'; document.getElementById('assistant-mode').dispatchEvent(new Event('change'));");
  await js("document.getElementById('rag-picker-toggle').click()");
  await waitFor(window, "document.getElementById('rag-picker-dialog').open");
  assert.match(await js("document.getElementById('rag-picker-libraries').textContent"), /暂无资料库/);
  await js("document.getElementById('rag-picker-manage').click()");
  await waitFor(window, "document.getElementById('rag-manager-dialog').open");
  assert.equal(await js("document.getElementById('settings').open"), false);
  for (let index = 0; index < folders.length; index++) {
    folderChoice = folders[index];
    await js("document.getElementById('rag-library-new').click(); document.getElementById('rag-folder-choose').click()");
    await waitFor(window, `document.getElementById('rag-library-folder').value === ${JSON.stringify(folders[index])}`);
    await js("document.getElementById('rag-library-save').click()");
    await waitFor(window, `ragLibraries.length === ${index + 1} && !document.getElementById('rag-library-save').disabled`);
  }
  assert.equal((await js('api.ragLibraries()')).length, 3);
  await fs.writeFile('/tmp/local-code-rag-manager.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('rag-manager-close').click()");
  Menu.getApplicationMenu().getMenuItemById('rag-select').click(null, window);
  await waitFor(window, "document.getElementById('rag-picker-dialog').open && document.querySelectorAll('#rag-picker-libraries input').length === 3");
  await js("document.querySelectorAll('#rag-picker-libraries input')[0].click(); document.querySelectorAll('#rag-picker-libraries input')[1].click(); document.getElementById('rag-picker-apply').click()");
  await waitFor(window, "!document.getElementById('rag-picker-dialog').open && !writing && ragConfig.enabled && ragConfig.libraryIds.length === 2");
  assert.equal((await js('api.ragConfig()')).libraryIds.length, 2);
  assert.match(await js("document.getElementById('rag-picker-toggle').textContent"), /2/);
  await js("document.getElementById('rag-picker-toggle').click()");
  await waitFor(window, "document.getElementById('rag-picker-dialog').open");
  assert.equal(await js("document.querySelectorAll('#rag-picker-libraries input:checked').length"), 2);
  // Save a screenshot of the real multi-select dialog for visual inspection.
  await fs.writeFile('/tmp/local-code-rag-picker.png', (await window.webContents.capturePage()).toPNG());
  await js("document.getElementById('rag-picker-clear').click(); document.getElementById('rag-picker-close').click()");
  assert.equal((await js('api.ragConfig()')).libraryIds.length, 2);
  await js("document.getElementById('rag-picker-toggle').click()");
  await waitFor(window, "document.getElementById('rag-picker-dialog').open");
  assert.equal(await js("document.querySelectorAll('#rag-picker-libraries input:checked').length"), 2);
  await js("document.getElementById('rag-picker-clear').click(); document.getElementById('rag-picker-apply').click()");
  await waitFor(window, "!document.getElementById('rag-picker-dialog').open && !writing && !ragConfig.enabled");
  assert.deepEqual(await js('api.ragConfig()'), { enabled: false, libraryIds: [] });
  assert.equal((await js('api.ragLibraries()')).length, 3);
  await js("document.getElementById('rag-picker-toggle').click()");
  await waitFor(window, "document.getElementById('rag-picker-dialog').open");
  assert.equal(await js("document.querySelectorAll('#rag-picker-libraries input:checked').length"), 0);
  await js("document.querySelectorAll('#rag-picker-libraries input')[2].click(); document.getElementById('rag-picker-apply').click()");
  await waitFor(window, "!document.getElementById('rag-picker-dialog').open && !writing && ragConfig.libraryIds.length === 1");
  await js('loadRagForProject()');
  assert.equal((await js('api.ragConfig()')).libraryIds.length, 1);
  assert.equal(await js("document.querySelectorAll('#rag-project-libraries input:checked').length"), 1);
  assert.equal(JSON.parse(await fs.readFile(path.join(userData, 'rag-libraries.json'), 'utf8')).length, 3);
  console.log('PASS: three independent libraries, checkbox selection/persistence, cancel, clear-to-disable, and project-properties sync');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
