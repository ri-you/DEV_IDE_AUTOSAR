/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/project-config-ui-smoke.cjs
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const softwareModes = require('../src/ui/software-modes.js');
let directory;
const deadline = setTimeout(() => { console.error('Project configuration UI timeout'); app.exit(1); }, 35000);
async function waitFor(window, expression) {
  for (let i = 0; i < 120; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-project-modes-'));
  const project = path.join(directory, 'project'); await fs.mkdir(project);
  await fs.mkdir(path.join(directory, 'user-data'));
  await fs.writeFile(path.join(directory, 'user-data', 'recent-projects.json'), JSON.stringify([{ name: '历史测试项目', root: project }]));
  await fs.writeFile(path.join(project, 'Ecu.arxml'), '<AUTOSAR/>');
  await fs.writeFile(path.join(project, 'Application.java'), 'class Application {}');
  app.setPath('userData', path.join(directory, 'user-data'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  require('../src/main.cjs'); await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code).catch(error => { throw Error(`${code}: ${error.message}`); });
  await waitFor(window, "!running && !writing && !connecting");
  await waitFor(window, "document.querySelector('#recent-projects .recent-item')?.textContent.includes('历史测试项目')");
  assert.equal(await js("document.getElementById('project-environment')"), null);
  assert.equal(await js("document.querySelector('.project-open-actions')"), null);
  assert.equal(await js("document.getElementById('project-empty-actions').hidden"), false);
  await js("document.getElementById('empty-project-new').click()");
  await waitFor(window, "document.getElementById('new-project-dialog').open");
  await js("document.getElementById('new-project-cancel').click()");
  const menu = Menu.getApplicationMenu();
  assert.equal(menu.getMenuItemById('project-new').label, '新建项目');
  assert.equal(menu.getMenuItemById('project-open').label, '打开本地项目');
  menu.getMenuItemById('project-new').click(null, window);
  await waitFor(window, "document.getElementById('new-project-dialog').open");
  await js("document.getElementById('new-project-cancel').click()");
  await js("document.getElementById('empty-project-open').click()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  assert.deepEqual(await js("[...document.querySelectorAll('.project-capability-group legend')].map(node => node.textContent)"), ['车载软件', '普通软件开发']);
  assert.equal(await js("document.querySelectorAll('[data-capability-group=automotive] input[type=checkbox]').length"), 5);
  assert.equal(await js("document.querySelectorAll('[data-capability-group=software] input[type=checkbox]').length"), Object.keys(softwareModes).length);
  assert.equal(await js("document.querySelectorAll('.project-capability-choice input:checked').length"), 0);
  assert.match(await js("document.querySelector('[data-capability=autosar] .project-capability-evidence').textContent"), /识别到 1 项/);
  await js("document.querySelectorAll('[data-capability-group=software] input').forEach(input => { input.checked = true; input.dispatchEvent(new Event('change')); }); document.querySelector('[data-capability=calibration] input').checked = true; document.getElementById('project-springboot-sourceRoot').value = 'src/main/kotlin'; document.getElementById('project-android-moduleRoot').value = 'app'; document.getElementById('project-ios-targetRoot').value = 'MyApp'; document.getElementById('project-config-save').click()");
  await waitFor(window, "info?.projectConfig?.capabilities.ios && !running && !writing && !connecting");
  const saved = await js('window.studio.projectConfig()');
  for (const id of Object.keys(softwareModes)) assert.equal(saved.capabilities[id], true);
  assert.equal(saved.capabilities.calibration, true);
  assert.equal(saved.capabilities.aaos, false);
  assert.equal(saved.domains.springboot.sourceRoot, 'src/main/kotlin');
  assert.equal(saved.domains.android.moduleRoot, 'app');
  assert.equal(saved.domains.ios.targetRoot, 'MyApp');
  assert.match(await js("document.getElementById('project-type-label').title"), /Spring Boot.*Android.*iOS/);
  await js("void openProjectProperties()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  assert.equal(await js("document.querySelectorAll('.project-capability-choice input:checked').length"), 8);
  await js("document.querySelector('[data-capability=springboot] button').click()");
  assert.equal(await js("document.getElementById('project-config-kind-title').textContent"), 'Spring Boot');
  assert.equal(await js("document.getElementById('project-springboot-sourceRoot').value"), 'src/main/kotlin');
  await js("document.querySelectorAll('.project-capability-choice input').forEach(input => { input.checked = false; input.dispatchEvent(new Event('change')); }); document.getElementById('project-config-save').click()");
  await waitFor(window, "!document.getElementById('project-config-dialog').open");
  assert.equal(await js('Object.values(info.projectConfig.capabilities).some(Boolean)'), false);
  assert.equal(await js("document.getElementById('project-type-label').title"), '通用工程');
  await js("void openProjectProperties()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  assert.equal(await js("document.querySelectorAll('.project-capability-choice input:checked').length"), 0);
  assert.equal(await js("document.getElementById('project-config-kind-title').textContent"), '通用代码工程');
  await js("document.getElementById('project-config-cancel').click()");
  assert.equal(await js("document.getElementById('project-empty-actions').hidden"), true);
  console.log('PASS: grouped optional modes, no evidence-based preselection, software directories, mixed selections, summary, restoration and all unchecked');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
