/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/completion-ui-smoke.cjs
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('Editor gutter smoke timeout'); app.exit(1); }, 65000);
async function waitFor(window, expression) {
  for (let i = 0; i < 120; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  console.log(await window.webContents.executeJavaScript("[ed.getValue().slice(-42),ed.hasTextFocus(),ed.getPosition().column,$('java-language-status').title,frame.contentDocument.querySelector('.suggest-widget')?.className]"));
  throw new Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-completion-'));
  const project = path.join(directory, 'project'); await fs.mkdir(project);
  await fs.mkdir(path.join(directory, 'user-data'));
  const cases = [
    ['main.py','class Example:\n    studioMember = 1\nExample()', '.','studioMember'],
    ['main.ts','const typedObj = {tsMember:1}; typedObj', '.', 'tsMember'],
    ['main.js','const obj = {jsMember:1}; obj', '.', 'jsMember'],
    ['Main.kt','class Example { fun kotlinMember() = 1 }\nfun main() { Example()', '.', 'kotlinMember'],
    ['sample.kts','', 'pri', 'println'],
    ['query.sql','', 'sel', 'SELECT']
  ];
  for (const [file, source] of cases) await fs.writeFile(path.join(project,file),source);
  app.setPath('sessionData', path.join(directory, 'user-data'));
  app.setPath('userData', path.join(directory, 'user-data'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  app.on('web-contents-created', (_, contents) => contents.on('console-message', (e) => console.log(e.message.slice(0,400),e.lineNumber)));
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
  await waitFor(window, "!!$('studio-editor').contentWindow.studio");
  await waitFor(window, "!$('studio-editor').hidden && $('studio-editor').parentNode === $('code')");
  await js("window.frame = $('studio-editor'); window.ed = frame.contentWindow.studio.editor; void 0");
  for (const [file,source,typed,label] of cases) {
    await js(`openFile(${JSON.stringify(file)})`);
    window.focus();
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{ed.focus();resolve(true)})))");
    await waitFor(window,'ed.hasTextFocus()');
    await js('ed.setPosition(ed.getModel().getPositionAt(ed.getValue().length));ed.focus()');
    for (const keyCode of typed) {
      for (const type of ['keyDown','char','keyUp']) window.webContents.sendInputEvent({type,keyCode});
      await new Promise(resolve=>setTimeout(resolve,65));
    }
    await waitFor(window,`[...frame.contentDocument.querySelectorAll('.suggest-widget .monaco-list-row')].some(row=>row.textContent.includes('${label}'))`);
    await js("ed.trigger('keyboard','hideSuggestWidget',{})");
    await waitFor(window,"!frame.contentDocument.querySelector('.suggest-widget.visible')");
    assert.equal(await fs.readFile(path.join(project,file),'utf8'),source);
    console.log('PASS: automatic suggestion',label);
  }
  await js('studio.codeStop()');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
