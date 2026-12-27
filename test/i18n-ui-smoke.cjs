/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/i18n-ui-smoke.cjs
const { app, BrowserWindow, Menu, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
let directory;
const deadline = setTimeout(() => { console.error('Language smoke test timed out'); app.exit(1); }, 45000);
async function waitFor(window, expression) {
  for (let i = 0; i < 150; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-language-ui-'));
  app.setPath('userData', directory);
  const project = path.join(directory, 'AUTOSAR-Vehicle-Demo');
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, 'main.cpp'), 'int main() { return 0; }\n');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  const modelRequests = [];
  require('../src/core/providers.cjs').chat = async request => { modelRequests.push(request); return 'model response'; };
  require('../src/main.cjs');
  await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code).catch(error => { console.error('Failed renderer expression:', code); throw error; });
  await waitFor(window, '!!window.i18n && !!window.studio');
  const errors = [];
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) { errors.push(event.message); console.error('Renderer:', event.message); } });
  await js(`
    document.getElementById('endpoint').value = 'http://127.0.0.1:11434';
    document.getElementById('prompt').value = '用户原文：保存项目';
    document.getElementById('code-input').value = 'const 保存 = "项目";';
    window.originalButton = document.getElementById('settings-toggle');
    const user = document.createElement('div'); user.className = 'message-body'; user.id = 'language-user-probe'; user.textContent = '保存项目代码'; document.body.append(user);
    const folder = document.createElement('span'); folder.className = 'tree-label'; folder.textContent = '项目保存'; document.body.append(folder);
    const dynamic = document.createElement('span'); dynamic.id = 'language-dynamic-probe'; dynamic.textContent = 'RAG 正在索引 · 3/9 个文件'; document.body.append(dynamic);
    const status = document.createElement('div'); status.className = 'message-body'; status.id = 'language-status-probe'; document.body.append(status); window.i18n.text(status, '正在回复…');
    const filename = document.createElement('button'); filename.id = 'language-file-probe'; document.body.append(filename); window.i18n.text(filename, '删除 {name}', {name:'项目保存.js'}, 'title'); window.i18n.text(filename, '删除 {name}', {name:'项目保存.js'}, 'aria-label');
  `);
  await js(`
    window.appLog('project', 'success', window.logText('已加载 {p0} · {p1} · {p2} 个文件', {p0:'保存项目',p1:'/tmp/中文项目',p2:3}));
    window.appLog('command', 'info', window.logText('执行：{p0}', {p0:'echo 保存项目'}));
    window.appLog('terminal', 'error', {raw:'工具原始输出：保存项目'});
  `);
  const expected = {
    en: ['Connection Settings', 'Code Editor', 'No File Open', 'Replying…'],
    ja: ['接続設定', 'コード編集', 'ファイル未選択', '返信中…'],
    'zh-TW': ['連線設定', '程式碼編輯', '未打開檔案', '正在回覆…'],
    'zh-CN': ['连接设置', '代码编辑', '未打开文件', '正在回复…']
  };
  for (const locale of ['en', 'ja', 'zh-TW', 'zh-CN', 'en']) {
    await js(`window.studio.setLocale('${locale}')`);
    await waitFor(window, `document.documentElement.lang === '${locale}'`);
    await js("document.getElementById('right-splitter').dispatchEvent(new KeyboardEvent('keydown',{key:'Home'}))");
    const composer = await js("(() => { const panel=document.getElementById('chat-sidebar').getBoundingClientRect(),row=document.querySelector('#chat-sidebar > .composer .send-row'),items=[...row.children].filter(node=>!node.hidden).map(node=>{const box=node.getBoundingClientRect();return {left:box.left,right:box.right,center:box.top+box.height/2,whiteSpace:getComputedStyle(node).whiteSpace}});return {width:panel.width,row:row.getBoundingClientRect().toJSON(),items,overflow:row.scrollWidth>row.clientWidth}; })()");
    assert.ok(composer.width >= 400, JSON.stringify(composer));
    assert.equal(composer.overflow, false, `${locale}: ${JSON.stringify(composer)}`);
    assert.ok(composer.items.every(item => item.whiteSpace==='nowrap' && item.left >= composer.row.left && item.right <= composer.row.right && Math.abs(item.center-composer.items[0].center)<1), `${locale}: ${JSON.stringify(composer)}`);
    await js("document.getElementById('bottom-log-tab').click()");
    const actual = await js("['settings-toggle','code-tab','file-path','language-status-probe'].map(id => document.getElementById(id).textContent)");
    assert.deepEqual(actual, expected[locale]);
    const logs = await js("[...document.querySelectorAll('.app-log-message')].map(item => item.textContent)");
    const loaded = windowLocale => ({en:'Loaded',ja:'を読み込み','zh-TW':'已載入','zh-CN':'已加载'})[windowLocale];
    const projectLog = logs.find(text => text.includes('/tmp/中文项目'));
    assert.ok(projectLog.includes(loaded(locale)), projectLog);
    assert.ok(projectLog.includes('保存项目'), projectLog);
    assert.ok(logs.some(text => text.includes('echo 保存项目')));
    assert.ok(logs.includes('工具原始输出：保存项目'));

    assert.equal(await js("document.getElementById('prompt').value"), '用户原文：保存项目');
    assert.equal(await js("document.getElementById('code-input').value"), 'const 保存 = "项目";');
    assert.equal(await js("document.getElementById('language-user-probe').textContent"), '保存项目代码');
    await js('editorStatus()');
    assert.equal(await js("document.getElementById('file-path').textContent"), expected[locale][2]);
    assert.equal(await js("document.querySelector('.tree-label').textContent"), '项目保存');
    assert.equal(await js("document.getElementById('settings-toggle') === window.originalButton"), true);
    assert.ok((await js("document.getElementById('language-file-probe').title")).includes('项目保存.js'));
    assert.ok((await js("document.getElementById('language-file-probe').getAttribute('aria-label')")).includes('项目保存.js'));
  }
  await js("document.getElementById('app-log-search').value = 'Loaded'; document.getElementById('app-log-search').dispatchEvent(new Event('input'))");
  assert.ok((await js("[...document.querySelectorAll('.app-log-message')].map(item => item.textContent)")).some(text => text.includes('/tmp/中文项目')));
  await js("document.getElementById('app-log-search').value = ''; document.getElementById('app-log-search').dispatchEvent(new Event('input'))");
  assert.equal(await js("document.getElementById('language-dynamic-probe').textContent"), 'RAG Indexing ·  3/9 Files');
  await js("document.getElementById('language-dynamic-probe').textContent = 'RAG 已就绪 · 12 片段'");
  await waitFor(window, "document.getElementById('language-dynamic-probe').textContent.includes('Chunks')");
  await js("document.getElementById('settings-toggle').click()");
  assert.equal(await js("document.getElementById('settings').open"), true);
  assert.equal(Menu.getApplicationMenu().items.find(item => item.label === 'Language').submenu.items.find(item => item.label === 'English').checked, true);
  Menu.getApplicationMenu().items.find(item => item.label === 'File').submenu.items.find(item => item.label === 'New Window').click();
  for (let i = 0; i < 100 && BrowserWindow.getAllWindows().length < 2; i++) await new Promise(resolve => setTimeout(resolve, 30));
  const second = BrowserWindow.getAllWindows().find(item => item !== window);
  assert.ok(second);
  await waitFor(second, "document.documentElement.lang === 'en'");
  Menu.getApplicationMenu().items.find(item => item.label === 'Language').submenu.items.find(item => item.label === '日本語').click();
  await waitFor(window, "document.documentElement.lang === 'ja'");
  await waitFor(second, "document.documentElement.lang === 'ja'");
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'language.json'), 'utf8')).locale, 'ja');
  second.webContents.reload();
  await new Promise(resolve => second.webContents.once('did-finish-load', resolve));
  await waitFor(second, "document.documentElement.lang === 'ja'");
  // Remove injected probes before measuring the real application layout.
  await js("['language-user-probe','language-dynamic-probe','language-status-probe','language-file-probe'].forEach(id => document.getElementById(id).remove()); document.body.querySelector(':scope > .tree-label').remove()");
  // Opening a real project must localize its application-generated welcome message.
  await js("(async () => { document.getElementById('settings').close(); await showProject(await window.studio.open()); })()");
  const welcomeText = {
    ja: 'AUTOSAR-Vehicle-Demo を開きました。分析や変更のご希望を入力してください。',
    en: 'Opened AUTOSAR-Vehicle-Demo. Describe what you would like me to analyze or change.',
    'zh-TW': '已開啟 AUTOSAR-Vehicle-Demo。請描述你希望我分析或修改的內容。',
    'zh-CN': '已打开 AUTOSAR-Vehicle-Demo。描述你希望我分析或修改的内容。'
  };
  assert.equal(await js("document.getElementById('project-properties') === null"), true);
  assert.equal(await js("document.getElementById('project-type-label').parentElement === document.getElementById('project-name').parentElement"), true);
  await js("window.projectWelcome = document.querySelector('#messages .message-body')");
  assert.equal(await js("window.projectWelcome.textContent"), welcomeText.ja);
  for (const locale of ['en', 'zh-TW', 'zh-CN', 'ja']) {
    await js(`window.studio.setLocale('${locale}')`);
    await waitFor(window, `document.documentElement.lang === '${locale}'`);
    assert.equal(await js("window.projectWelcome.textContent"), welcomeText[locale]);
    assert.equal(await js("document.querySelector('#messages .message-body') === window.projectWelcome"), true);
  }
  for (const [locale, name] of [['en','English'],['ja','Japanese'],['zh-TW','Traditional Chinese'],['zh-CN','Simplified Chinese']]) {
    await js(`window.studio.setLocale('${locale}')`);
    await js(`window.studio.generalChatAsk({provider:'ollama',base:'http://127.0.0.1:11434',apiKey:'',model:'test',prompt:'保留中文输入',history:[],locale:'invalid'})`);
    const request = modelRequests.at(-1);
    assert.equal(request.locale, locale);
    assert.ok(request.chatMessages[0].content.includes('application language is ' + name));
    assert.equal(request.chatMessages.at(-1).content, '保留中文输入');
  }
  await js("window.studio.setLocale('ja')");
  await waitFor(window, "document.documentElement.lang === 'ja'");
  // Long Japanese labels fit at the minimum supported sidebar width without truncation.
  window.setSize(1000, 680);
  await js("document.getElementById('left-splitter').dispatchEvent(new KeyboardEvent('keydown', {key:'Home'}))");
  await waitFor(window, "document.getElementById('project-sidebar').getBoundingClientRect().width <= 181");
  const heading = await js("(() => { const name = document.getElementById('project-name').getBoundingClientRect(), type = document.getElementById('project-type-label').getBoundingClientRect(), row = document.querySelector('.project-heading').getBoundingClientRect(); return {rightOfName: type.left >= name.right, fits: type.right <= row.right, label: document.getElementById('project-type-label').textContent}; })()");
  assert.equal(heading.rightOfName, true, JSON.stringify(heading)); assert.equal(heading.fits, true, JSON.stringify(heading)); assert.equal(heading.label, '汎用');
  assert.equal(await js("document.querySelector('#open, #new-project, #build-configure, #language-select, .language-picker') === null"), true);
  // The top-edge handle tracks upward expansion and downward shrinking, with keyboard reset.
  await js("document.getElementById('prompt').value='用户原文：保存项目'");
  const inputBefore=await js("(() => { const p=document.getElementById('prompt').getBoundingClientRect(),h=document.getElementById('composer-resizer').getBoundingClientRect(),s=document.getElementById('send').getBoundingClientRect();return {height:p.height,top:p.top,bottom:s.bottom,x:Math.round(h.left+h.width/2),y:Math.round(h.top+h.height/2)};})()");
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',x:inputBefore.x,y:inputBefore.y,clickCount:1});
  window.webContents.sendInputEvent({type:'mouseMove',x:inputBefore.x,y:inputBefore.y-36});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',x:inputBefore.x,y:inputBefore.y-36,clickCount:1});
  await waitFor(window, `document.getElementById('prompt').getBoundingClientRect().height > ${inputBefore.height+20}`);
  const inputAfter=await js("(() => {const p=document.getElementById('prompt').getBoundingClientRect(),s=document.getElementById('send').getBoundingClientRect();return {height:p.height,top:p.top,bottom:s.bottom};})()");
  assert.ok(inputAfter.top<inputBefore.top);assert.ok(Math.abs(inputAfter.bottom-inputBefore.bottom)<1);
  await js("document.getElementById('composer-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}))");
  assert.ok((await js("document.getElementById('prompt').getBoundingClientRect().height"))<inputAfter.height);
  await js("document.getElementById('composer-resizer').dispatchEvent(new MouseEvent('dblclick'))");
  assert.equal(await js("getComputedStyle(document.getElementById('prompt')).resize"),'none');
  assert.equal(await js("document.getElementById('prompt').value"),'用户原文：保存项目');
  await js("window.appLogs.openView('activity')");
  const filterLayout=await js("['engineering-view','app-log-search','app-log-source','app-log-level'].map(id=>{const box=document.getElementById(id).getBoundingClientRect();return {id,x:box.x,y:box.y+box.height/2};})");
  assert.ok(filterLayout[0].x<filterLayout[1].x);
  assert.ok(filterLayout.every(item=>Math.abs(item.y-filterLayout[0].y)<1));
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await fs.writeFile('/tmp/studio-language-japanese.png', (await window.webContents.capturePage()).toPNG());
  await waitFor(window, '!vcsLoading');
  await js('info = null');
  assert.deepEqual(errors, []);
  console.log('PASS: four languages, native menus, dynamic text, user data preservation, live forms, multi-window sync, reload persistence, project welcome messages, and Japanese button layout');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  clearTimeout(deadline);
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => console.warn('Temporary test directory cleanup:', error.message));
  app.exit(process.exitCode || 0);
});
