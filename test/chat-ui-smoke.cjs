/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/chat-ui-smoke.cjs
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

let directory;
let dangerousReview = false, reviewCount = 0, pressCount = 0;
let multiStepCount = 0;
const deadline = setTimeout(() => { console.error('Chat desktop smoke test exceeded 30 seconds'); app.exit(1); }, 30000);
async function waitFor(window, expression) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`UI timeout: ${expression}`);
}

(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-chat-ui-'));
  await fs.mkdir(path.join(directory, 'project'));
  await fs.mkdir(path.join(directory, 'user-data'));
  const attachmentPath = path.join(directory, 'sample-note.txt');
  await fs.writeFile(attachmentPath, '附件中的测试内容');
  const project = await fs.realpath(path.join(directory, 'project'));
  app.setPath('userData', path.join(directory, 'user-data'));
  dialog.showOpenDialog = async (_window, options) => ({ canceled: false, filePaths: [options.properties.includes('openFile') ? attachmentPath : project] });
  const desktopControl = require('../src/core/desktop-control.cjs').DesktopControl;
  desktopControl.prototype.run = async action => { if (action === 'press') pressCount++; return '[{"pid":123,"name":"Test App"}]'; };
  desktopControl.prototype.prepare = (action, args) => ({ action, ...args });
  require('../src/core/providers.cjs').chat = async request => {
    if (request.prompt === '多步操作') {
      if (multiStepCount++ < 3) return JSON.stringify({ type: 'tool', tool: 'desktop', action: 'list', arguments: {}, text: '' });
      return JSON.stringify({ type: 'answer', tool: 'none', action: '', arguments: {}, text: '多步操作完成' });
    }
    if (request.outputSchema?.properties.dangerous) { reviewCount++; return JSON.stringify({ dangerous: dangerousReview, reason: dangerousReview ? '可能删除重要数据' : '普通切换窗口' }); }
    if (request.outputSchema && request.chatMessages.at(-1).content === '点击测试') return JSON.stringify({ type: 'tool', tool: 'desktop', action: 'press', arguments: { pid: 123, elementId: 'w0/1' }, text: '' });
    if (request.outputSchema && request.chatMessages.at(-1).content === '列出软件') return JSON.stringify({ type: 'tool', tool: 'desktop', action: 'list', arguments: {}, text: '' });
    if (request.outputSchema && request.chatMessages.at(-1).content.includes('Test App')) return JSON.stringify({ type: 'answer', tool: 'none', action: '', arguments: {}, text: '找到 Test App' });
    if (request.chatMessages.at(-1).content.includes('文件 sample-note.txt')) {
      assert.match(request.chatMessages.at(-1).content, /附件中的测试内容/);
      request.onToken('已读取附件');
      return '已读取附件';
    }
    assert.equal(request.chatMessages.at(-1).content, '你好');
    request.onToken('你好，'); request.onToken('这是聊天回复。');
    return '你好，这是聊天回复。';
  };
  require('../src/main.cjs');
  await app.whenReady();
  for (let i = 0; i < 100 && !BrowserWindow.getAllWindows().length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const window = BrowserWindow.getAllWindows()[0];
  assert.ok(window);
  if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = async code => {
    try { return await window.webContents.executeJavaScript(code); }
    catch (error) { console.error(`Failed UI expression: ${code}`); throw error; }
  };
  await waitFor(window, "!running && !writing && !connecting");
  await js("document.getElementById('assistant-mode').value = 'chat'; document.getElementById('assistant-mode').dispatchEvent(new Event('change'))");
  await waitFor(window, "document.querySelectorAll('.general-chat-item').length === 1");
  assert.equal(await js("document.querySelector('main').classList.contains('chat-mode')"), true);
  assert.equal(await js("document.getElementById('general-chat-history-toggle').previousElementSibling.id"), 'mcp-toggle');
  assert.equal(await js("document.getElementById('general-chat-history-toggle').querySelector('.layout-icon-left') !== null"), true);
  assert.equal(await js("getComputedStyle(document.getElementById('general-chat-history-toggle')).display"), 'grid');
  assert.equal(await js("document.getElementById('model').parentElement.id"), 'chat-model-slot');
  assert.equal(await js("document.getElementById('general-chat-computer').nextElementSibling.id"), 'general-chat-approval-policy');
  assert.deepEqual(await js("[...document.getElementById('general-chat-approval-policy').options].map(option => option.textContent)"), ['请求批准', '帮我批准', '完全授权权限']);
  assert.equal(await js("document.getElementById('general-chat-approval-policy').value"), 'ask');
  assert.equal(await js("getComputedStyle(document.querySelector('#chat-sidebar .model-row')).display"), 'none');
  await js("document.getElementById('general-chat-history-toggle').click()");
  assert.equal(await js("document.getElementById('general-chat-sidebar').hidden"), true);
  await js("document.getElementById('general-chat-history-toggle').click()");
  assert.equal(await js("document.getElementById('general-chat-sidebar').hidden"), false);
  await js("document.getElementById('general-chat-new').click()");
  await waitFor(window, "document.querySelectorAll('.general-chat-item').length === 2");
  await js("connectedSettings = { provider: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'test' }; connectedModel = 'gemini-test'; document.getElementById('general-chat-prompt').value = '你好'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "[...document.querySelectorAll('.general-chat-message.assistant .message-body')].some(node => node.textContent === '你好，这是聊天回复。')");
  assert.equal(await js("window.studio.generalChatOpen().then(result => result.current.messages.length)"), 2);
  await js("document.getElementById('general-chat-attach').click()");
  await waitFor(window, "document.querySelector('#general-chat-attachments .attachment-chip')?.textContent.includes('sample-note.txt')");
  await js("document.getElementById('general-chat-prompt').value = '读取附件'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "[...document.querySelectorAll('.general-chat-message.assistant .message-body')].some(node => node.textContent === '已读取附件')");
  await waitFor(window, "!document.querySelector('#general-chat-attachments .attachment-chip')");
  assert.equal(await js("window.studio.generalChatOpen().then(result => result.current.messages.length)"), 4);
  await js("document.getElementById('general-chat-computer').click(); document.getElementById('general-chat-prompt').value = '列出软件'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "[...document.querySelectorAll('.general-chat-message.assistant .message-body')].some(node => node.textContent === '找到 Test App')");
  assert.equal(await js("document.getElementById('general-chat-computer').getAttribute('aria-pressed')"), 'true');
  assert.equal(await js("document.querySelectorAll('.general-computer-step').length"), 1);
  assert.equal(await js("document.querySelectorAll('.general-computer-records').length"), 1);
  assert.equal(await js("document.querySelector('.general-computer-records').open"), false);
  assert.equal(await js("document.querySelector('.general-computer-records').closest('.general-chat-message').classList.contains('assistant')"), true);
  await js("document.getElementById('general-chat-prompt').value = '点击测试'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "!document.getElementById('general-computer-approval').hidden");
  assert.equal(await js("document.getElementById('general-chat-approval-policy').disabled"), true);
  assert.match(await js("document.getElementById('general-computer-action').textContent"), /press/);
  await js("document.getElementById('general-computer-deny').click()");
  await waitFor(window, "[...document.querySelectorAll('.general-chat-message.assistant .message-body')].some(node => node.textContent.includes('已取消本次电脑操作'))");
  await waitFor(window, "!document.getElementById('general-chat-send').hidden");
  await js("document.getElementById('general-chat-approval-policy').value = 'assist'; document.getElementById('general-chat-approval-policy').dispatchEvent(new Event('change')); document.getElementById('general-chat-prompt').value = '点击测试'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "!document.getElementById('general-chat-send').hidden");
  assert.equal(reviewCount, 1); assert.equal(pressCount, 1);
  assert.equal(await js("document.getElementById('general-computer-approval').hidden"), true);
  assert.ok(await js("[...document.querySelectorAll('.general-computer-step')].some(node => node.textContent.includes('AI 自动批准'))"));
  dangerousReview = true;
  await js("document.getElementById('general-chat-prompt').value = '点击测试'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "!document.getElementById('general-computer-approval').hidden");
  assert.equal(await js("document.getElementById('general-computer-reason').textContent"), '可能删除重要数据');
  assert.equal(reviewCount, 2); assert.equal(pressCount, 1);
  await js("document.getElementById('general-computer-deny').click()");
  await waitFor(window, "!document.getElementById('general-chat-send').hidden");
  await js("document.getElementById('general-chat-approval-policy').value = 'full'; document.getElementById('general-chat-approval-policy').dispatchEvent(new Event('change')); document.getElementById('general-chat-prompt').value = '点击测试'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "!document.getElementById('general-chat-send').hidden");
  assert.equal(pressCount, 2); assert.equal(reviewCount, 2);
  assert.equal(await js("document.getElementById('general-computer-approval').hidden"), true);
  await js("document.getElementById('general-chat-prompt').value = '多步操作'; document.getElementById('general-chat-form').requestSubmit()");
  await waitFor(window, "!document.getElementById('general-chat-send').hidden");
  assert.equal(await js("document.querySelector('.general-chat-message.assistant:last-child .message-body').textContent"), '多步操作完成');
  assert.equal(await js("document.querySelector('.general-chat-message.assistant:last-child .general-computer-records').open"), false);
  assert.equal(await js("document.querySelectorAll('.general-chat-message.assistant:last-child .general-computer-records').length"), 1);
  assert.equal(await js("document.querySelectorAll('.general-chat-message.assistant:last-child .general-computer-step').length"), 3);
  assert.equal(await js("document.querySelector('.general-chat-message.assistant:last-child .general-computer-records > summary').textContent"), '电脑操作记录 · 已结束 · 3 步');
  assert.equal(await js("document.querySelectorAll('#general-chat-messages > .general-computer-step').length"), 0);
  await js("document.querySelector('.general-chat-message.assistant:last-child .general-computer-records > summary').click()");
  assert.equal(await js("document.querySelector('.general-chat-message.assistant:last-child .general-computer-records').open"), true);
  assert.ok(await js("parseInt(getComputedStyle(document.querySelector('.general-chat-message.assistant:last-child .general-computer-record-list')).maxHeight) <= 320"));
  await js("document.querySelectorAll('.general-chat-row .chat-delete-button')[1].click()");
  await waitFor(window, "document.getElementById('chat-delete-dialog').open");
  await js("new Promise(resolve => { document.getElementById('chat-delete-dialog').addEventListener('close', resolve, { once: true }); document.querySelector('#chat-delete-dialog button[value=cancel]').click(); })");
  assert.equal(await js("document.querySelectorAll('.general-chat-item').length"), 2);
  await js("document.querySelectorAll('.general-chat-row .chat-delete-button')[1].click()");
  await waitFor(window, "document.getElementById('chat-delete-dialog').open");
  await js("document.querySelector('#chat-delete-dialog button[value=delete]').click()");
  await waitFor(window, "document.querySelectorAll('.general-chat-item').length === 1");
  await js("document.getElementById('general-chat-history-toggle').click()");
  assert.equal(await js("document.getElementById('general-chat-sidebar').hidden"), true);
  await js("document.getElementById('assistant-mode').value = 'code'; document.getElementById('assistant-mode').dispatchEvent(new Event('change'))");
  assert.equal(await js("document.querySelector('main').classList.contains('chat-mode')"), false);
  assert.equal(await js("getComputedStyle(document.getElementById('general-chat-history-toggle')).display"), 'none');
  assert.equal(await js("document.getElementById('model').parentElement.className"), 'model-row');
  await js("void openProjectPath()");
  await waitFor(window, "document.getElementById('project-config-dialog').open");
  await js("document.getElementById('project-config-save').click()");
  await waitFor(window, 'activeChatId && !document.getElementById("chat-new").disabled');
  const firstId = await js('activeChatId');
  await js("window.studio.chatAppend(activeChatId, { role: 'user', content: '分析这个项目' }).then(showChat)");
  assert.equal(await js("document.querySelector('.message.user .message-body').textContent"), '分析这个项目');
  await js("document.getElementById('chat-new').click()");
  await waitFor(window, `activeChatId !== ${JSON.stringify(firstId)}`);
  assert.equal(await js("document.querySelectorAll('.message.user').length"), 0);
  await js("document.getElementById('chat-history-toggle').click()");
  assert.equal(await js("document.querySelectorAll('.chat-history-item').length"), 2);
  await js("document.querySelectorAll('.chat-history-item')[1].click()");
  await waitFor(window, `activeChatId === ${JSON.stringify(firstId)}`);
  assert.equal(await js("document.querySelector('.message.user .message-body').textContent"), '分析这个项目');
  await js("document.getElementById('chat-history-toggle').click()");
  await js(`document.querySelectorAll('.chat-history-row .chat-delete-button')[chatSessions.findIndex(chat => chat.id !== ${JSON.stringify(firstId)})].click()`);
  await waitFor(window, "document.getElementById('chat-delete-dialog').open");
  await js("document.querySelector('#chat-delete-dialog button[value=delete]').click()");
  await waitFor(window, "document.querySelectorAll('.chat-history-item').length === 1");
  const loaded = new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  window.webContents.reload();
  await loaded;
  await waitFor(window, "!running && !writing && !connecting");
  assert.equal(await js("document.getElementById('general-chat-approval-policy').value"), 'full');
  await js("document.getElementById('assistant-mode').value = 'chat'; document.getElementById('assistant-mode').dispatchEvent(new Event('change'))");
  await waitFor(window, "document.querySelectorAll('.general-chat-item').length === 1");
  assert.equal(await js("document.getElementById('general-chat-sidebar').hidden"), true);
  assert.equal(await js("document.getElementById('model').parentElement.id"), 'chat-model-slot');
  await js("document.getElementById('assistant-mode').value = 'code'; document.getElementById('assistant-mode').dispatchEvent(new Event('change'))");
  await js("void openProjectPath()");
  await waitFor(window, `activeChatId === ${JSON.stringify(firstId)}`);
  assert.equal(await js("document.querySelector('.message.user .message-body').textContent"), '分析这个项目');
  console.log('PASS: chat modes, approval policies, merged and collapsible computer records, policy persistence, deletion and restoration');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  clearTimeout(deadline);
  if (directory) await fs.rm(directory, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
