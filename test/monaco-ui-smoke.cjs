/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/monaco-ui-smoke.cjs
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('Editor gutter smoke timeout'); app.exit(1); }, 35000);
async function waitFor(window, expression) {
  for (let i = 0; i < 50; i++) {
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
  assert.equal(await js("ed.getModel().getLanguageId()"), 'python');
  await waitFor(window, "new Set([...frame.contentDocument.querySelectorAll('.view-line:first-child span[class]')].map(el=>el.className)).size >= 4");
  assert.ok(await js("ed.getLayoutInfo().width > 100"));
  assert.equal(await js("frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector('.monaco-editor-background')).backgroundColor"),'rgb(17, 19, 21)');
  await js("frame.contentWindow.dispatchEvent(new KeyboardEvent('keydown',{key:'f',ctrlKey:true}));$('editor-find-input').value='print';$('editor-find-input').dispatchEvent(new Event('input'))");
  assert.equal(await js("$('editor-find-count').textContent"), '1 / 100');
  assert.equal(await js("ed.getModel().getAllDecorations().filter(d=>d.options.inlineClassName==='studio-current').length"),1);
  await js("closeEditorFind();codeEditor.select(10,15)");
  assert.equal(await js("ed.getModel().getOffsetAt(ed.getSelection().getEndPosition())"),15);
  await js("editorBreakpoints.toggle(info.root,currentFile,2);editorStatus()");
  assert.ok(await js("ed.getModel().getLineDecorations(2).some(d=>d.options.glyphMarginClassName==='studio-breakpoint')"));
  await js("ed.setPosition({lineNumber:1,column:1}); ed.trigger('keyboard','type',{text:'# hello\\n'})");
  assert.equal(await js("dirtyPaths().includes('main.py') && fileBuffers.get('main.py').text.startsWith('# hello')"), true);
  await js("openFile('Main.java')");
  assert.equal(await js("ed.getModel().getLanguageId()"), 'java');
  await js("openFile('main.py')");
  assert.equal(await js("ed.getValue().startsWith('# hello')"), true);
  await js("ed.getModel().undo()");
  assert.equal(await js("ed.getValue().startsWith('# helloprint')"), true);
  await js("(async()=>{for(let i=0; i<10 && ed.getModel().canUndo(); i++) await ed.getModel().undo()})()");
  assert.equal(await js("dirtyPaths().length"), 0);
  await js("running=true;controls()");
  assert.equal(await js("ed.getRawOptions().readOnly"), true);
  await js("running=false;controls();openFile('application.properties')");
  await js("ed.setPosition({lineNumber:2,column:17});ed.trigger('keyboard','type',{text:'1'});frame.contentWindow.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true}))");
  await waitFor(window, "!writing && !dirtyPaths().length");
  assert.equal(await fs.readFile(path.join(project,'application.properties'),'utf8'), '# 配置\r\nserver.port=80801\r\n');
  await js("closeEditorFile('application.properties')");
  assert.equal(await js("frame.contentWindow.studio.monaco.editor.getModels().length"), 2);
  await js("ed.getAction('studio.extensions').run()");
  assert.equal(await js("frame.contentDocument.querySelector('dialog').open"), true);
  const { zipSync, strToU8 } = require('fflate');
  const bytes = zipSync({'extension/package.json': strToU8(JSON.stringify({
    name: 'test-syntax', publisher: 'fixture', version: '1.0.0',
    contributes: { languages: [{ id: 'fixture', extensions: ['.custom'] }] }
  }))});
  await js(`(async()=>{
    const input = frame.contentDocument.querySelector('dialog input');
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([${bytes}])], 'fixture.vsix'));
    input.files = transfer.files;
    await input.onchange();
  })()`);
  assert.equal(await js("!!frame.contentWindow.localStorage.getItem('studio.vsix.fixture.test-syntax')"), true);
  await js("frame.contentWindow.location.reload()");
  await waitFor(window, "!!frame.contentWindow.studio?.languageService.isRegisteredLanguageId('fixture')");
  console.log('PASS: Monaco model switching, undo, write lock, keyboard save, CRLF, disposal');
})().then(async () => { clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(0); })
  .catch(async error => { console.error(error); clearTimeout(deadline); if (directory) await fs.rm(directory, { recursive: true, force: true }); app.exit(1); });
