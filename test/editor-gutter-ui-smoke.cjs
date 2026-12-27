/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/editor-gutter-ui-smoke.cjs
// Exercise the fallback's DOM-based gutter. Monaco has its own smoke test.
process.env.LOCAL_CODE_LEGACY_EDITOR = '1';
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('Editor gutter smoke timeout'); app.exit(1); }, 35000);
async function waitFor(window, expression) {
  for (let i = 0; i < 120; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-gutter-'));
  const project = path.join(directory, 'project'); await fs.mkdir(project);
  await fs.mkdir(path.join(directory, 'user-data'));
  await fs.writeFile(path.join(project, 'main.py'), Array.from({ length: 100 }, (_, i) => `print(${i}) # ${'long text '.repeat(30)}`).join('\n') + '\n');
  await fs.writeFile(path.join(project, 'Main.java'), 'class Main {\n  int value = 1;\n}\n');
  await fs.writeFile(path.join(project, 'data.json'), '{\n  "value": 1\n}\n');
  await fs.writeFile(path.join(project, 'application.properties'), '# 配置\r\nserver.port=8080\r\n');
  await fs.writeFile(path.join(project, 'notes.custom'), 'plain text fallback\n');
  app.setPath('userData', path.join(directory, 'user-data'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  require('../src/main.cjs'); await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await waitFor(window, "!running && !writing && !connecting");
  await js("void openProjectPath()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  await js("document.getElementById('project-config-save').click()");
  await waitFor(window, "info?.files.some(file => file.path === 'main.py')");
  await js("openFile('main.py')");
  assert.equal(await js("document.querySelectorAll('.editor-line-number').length"), 101);
  assert.equal(await js("document.querySelector('.editor-line-number').textContent"), '1');
  assert.ok(await js("document.getElementById('line-numbers').getBoundingClientRect().width >= 72"));
  await js("document.querySelector('.editor-breakpoint[data-line=\"2\"]').click()");
  assert.equal(await js("document.querySelector('.editor-breakpoint[data-line=\"2\"]').getAttribute('aria-pressed')"), 'true');
  await js("const input = document.getElementById('code-input'); input.scrollTop = input.scrollHeight; input.dispatchEvent(new Event('scroll'))");
  assert.equal(await js("document.getElementById('line-numbers').scrollTop"), await js("document.getElementById('code-input').scrollTop"));
  assert.equal(await js("Math.round(document.querySelector('.editor-gutter-row[data-line=\"101\"]').getBoundingClientRect().top - (document.getElementById('code-input').getBoundingClientRect().top + 16 + 100 * 22 - document.getElementById('code-input').scrollTop))"), 0);
  await js("openFile('Main.java')");
  assert.equal(await js("document.querySelectorAll('.editor-breakpoint').length"), 4);
  await js("document.querySelector('.editor-breakpoint[data-line=\"2\"]').click(); openFile('main.py')");
  assert.equal(await js("document.querySelector('.editor-breakpoint[data-line=\"2\"]').getAttribute('aria-pressed')"), 'true');
  await js("document.querySelector('.editor-breakpoint[data-line=\"2\"]').click()");
  assert.equal(await js("document.querySelector('.editor-breakpoint[data-line=\"2\"]').getAttribute('aria-pressed')"), 'false');
  await js("openFile('data.json')");
  assert.equal(await js("document.querySelectorAll('.editor-breakpoint').length"), 0);
  assert.equal(await js("document.querySelectorAll('.editor-line-number').length"), 4);
  await js("document.querySelector('[data-path=\"application.properties\"]').click()");
  await waitFor(window, "currentFile==='application.properties'");
  assert.equal(await js("document.getElementById('code-input').value"), '# 配置\nserver.port=8080\n');
  await js("document.getElementById('code-input').value='# 配置\\nserver.port=9090\\n';document.getElementById('code-input').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('save-file').click()");
  await waitFor(window, "!writing && !dirtyPaths().length");
  assert.equal(await fs.readFile(path.join(project, 'application.properties'), 'utf8'), '# 配置\r\nserver.port=9090\r\n');
  await js("drawTree([{path:'notes.custom'}], '');document.querySelector('[data-path=\"notes.custom\"]').click()");
  await waitFor(window, "currentFile==='notes.custom'");
  assert.equal(await js("document.getElementById('code-input').value"), 'plain text fallback\n');
  assert.equal(await js("document.getElementById('toast').textContent.includes('尚未索引或不支持编辑')"), false);
  console.log('PASS: visible line numbers, Python/Java breakpoint toggles, file isolation, non-code files and bottom scroll alignment');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
