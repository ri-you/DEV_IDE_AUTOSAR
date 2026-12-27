/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/agent-reliability-ui-smoke.cjs
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
let directory, window, attempts = 0;
let pythonAttempts = 0;
const modelInputs = [];
const deadline = setTimeout(() => { console.error('Assistant reliability UI timeout'); app.exit(1); }, 45000);
async function wait(expression) {
  for (let i = 0; i < 250; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(`UI timeout: ${expression}`);
}
(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-agent-reliability-'));
  const root = path.join(directory, 'project'); await fs.mkdir(root); await fs.mkdir(path.join(directory, 'data'));
  const html = '<button id="project-environment">Environment</button><script src="build.js"></script>';
  const before = "const $ = id => document.getElementById(id);\nfunction syncButtons() { $('project-environment').disabled = true; }\n$('project-environment').onclick = () => {};\nsyncButtons();\n";
  const after = "const $ = id => document.getElementById(id);\nfunction syncButtons() {}\nsyncButtons();\n";
  await fs.writeFile(path.join(root, 'index.html'), html); await fs.writeFile(path.join(root, 'build.js'), before);
  await fs.writeFile(path.join(root, 'helper.py'), 'def old_name():\n    return 1\n');
  await fs.writeFile(path.join(root, 'main.py'), 'from helper import old_name\nprint(old_name())\n');
  await fs.writeFile(path.join(root, 'pyproject.toml'), '[project]\nname="fixture"\nversion="0.1.0"\n');
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node --test checks.test.cjs' } }));
  await fs.writeFile(path.join(root, 'checks.test.cjs'), "const test=require('node:test');const fs=require('node:fs');const vm=require('node:vm');test('startup without the removed button',()=>vm.runInNewContext(fs.readFileSync('build.js','utf8'),{document:{getElementById:()=>null}}));");
  app.setPath('userData', path.join(directory, 'data')); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
  const providers = require('../src/core/providers.cjs'); providers.models = async () => ['fixture-coder'];
  providers.chat = async options => {
    if (options.outputSchema?.properties.done || options.outputSchema?.properties.changes) modelInputs.push({ prompt: options.prompt, messages: options.chatMessages });
    options.onMetrics?.({ eval_count: 20, prompt_eval_count: 120, load_duration: 1000000 });
    if (options.outputSchema?.properties.done) return JSON.stringify({ taskType: 'edit', done: true, reason: '修改界面入口', actions: [] });
    if (!options.outputSchema) return options.prompt.includes('Python') ? 'Python 解释器语法检查已通过。' : '工程启动回归检查已通过。';
    if (options.prompt.includes('Python')) {
      pythonAttempts++;
      const changes = [{ path: 'helper.py', action: 'replace', search: 'old_name', replace: 'new_name' }];
      if (pythonAttempts > 1) changes.push({ path: 'main.py', action: 'replace', search: 'from helper import old_name\nprint(old_name())\n', replace: 'from helper import new_name\nprint(new_name())\n' });
      const result = JSON.stringify({ summary: '重命名 Python 函数并更新调用', changes }); options.onToken?.(result); return result;
    }
    attempts++;
    const changes = [{ path: 'index.html', action: 'replace', search: '<button id="project-environment">Environment</button>', replace: '' }];
    if (attempts > 1) changes.push({ path: 'build.js', action: 'replace', search: before, replace: after });
    const result = JSON.stringify({ summary: '移除按钮和引用', changes }); options.onToken?.(result); return result;
  };
  require('../src/main.cjs'); await app.whenReady();
  while (!BrowserWindow.getAllWindows().length) await new Promise(resolve => setTimeout(resolve, 20));
  window = BrowserWindow.getAllWindows()[0]; if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
  const js = code => window.webContents.executeJavaScript(code);
  await wait('!connecting && !writing'); await js('void openProjectPath()');
  await wait("document.getElementById('project-config-dialog').open"); await js("document.getElementById('project-config-save').click()");
  await wait('info?.root && connectedModel && !writing && !connecting');
  await js("document.getElementById('prompt').value='删除工程环境按钮并清理关联代码';document.getElementById('send').click()");
  await wait('hasChanges && !running');
  assert.equal(attempts, 2); assert.equal(await fs.readFile(path.join(root, 'index.html'), 'utf8'), html);
  assert.equal(await js("document.querySelectorAll('.diff-files details.diff-file').length"), 2);
  assert.equal(await js("document.querySelectorAll('.diff-files details[open]').length"), 0);
  assert.equal(await js("document.querySelectorAll('.diff-files .diff-body').length"), 0);
  assert.equal(await js("document.querySelector('.diff-file-counts').textContent"), '+1−1');
  await js("document.querySelector('.diff-file-summary').click()");
  await wait("document.querySelector('.diff-file').open && !!document.querySelector('.diff-file .diff-body')");
  await js("document.querySelector('[data-diff-expand=true]').click()");
  await wait("document.querySelectorAll('.diff-files .diff-body').length===2");
  assert.equal(await js("document.querySelectorAll('.diff-files details[open]').length"), 2);
  await js("window.studio.setLocale('en')"); await wait("document.documentElement.lang==='en'");
  assert.equal(await js("document.querySelector('[data-diff-expand=true]').textContent"), 'Expand all');
  assert.equal(await js("document.querySelectorAll('.diff-files details[open]').length"), 2);
  assert.equal(await js("document.querySelector('.diff-title').textContent"), 'index.html');
  await js("window.studio.setLocale('zh-CN')"); await wait("document.documentElement.lang==='zh-CN'");
  await js("document.querySelector('[data-diff-expand=false]').click()");
  assert.equal(await js("document.querySelectorAll('.diff-files details[open]').length"), 0);
  await js("document.querySelector('.diff-file-summary').click()");
  await fs.writeFile('/tmp/local-code-diff-files.png', (await window.webContents.capturePage()).toPNG());

  assert.match(await js("document.getElementById('diff-content').textContent"), /build\.js/);
  assert.match(await js("document.getElementById('diff-content').textContent"), /npm.*run.*test/);
  assert.match(await js("document.querySelector('.task-basis').textContent"), /删除工程环境按钮并清理关联代码/);
  const rejected = await js("studio.apply({repair:false,taskId:'stale-task'}).then(()=>'',error=>error.message)");
  assert.match(rejected, /不匹配/);
  assert.equal(await fs.readFile(path.join(root, 'index.html'), 'utf8'), html);
  await js("document.getElementById('apply').click()");
  await wait('commandApprovalId || !validating');
  if (await js('Boolean(commandApprovalId)')) await js("document.getElementById('command-allow').click()");
  await wait('!writing && !validating && !hasChanges');
  assert.equal(await fs.readFile(path.join(root, 'build.js'), 'utf8'), after);
  assert.ok(await js("document.getElementById('messages').textContent.includes('验证结果：通过')"));
  await js("document.getElementById('bottom-log-tab').click()");
  assert.match(await js("document.getElementById('app-log-list').textContent"), /模型调用.*代码定位/);
  assert.match(await js("document.getElementById('app-log-list').textContent"), /修改预检完成/);
  await js("document.getElementById('prompt').value='重命名 Python 函数并更新所有调用';document.getElementById('send').click()");
  await wait('hasChanges && !running');
  assert.equal(pythonAttempts, 2);
  assert.match(await js("document.getElementById('diff-content').textContent"), /helper\.py.*python.*语法已检查/);
  assert.match(await js("document.getElementById('diff-content').textContent"), /compileall/);
  assert.match(await js("document.querySelector('.task-basis').textContent"), /重命名 Python 函数并更新所有调用/);
  const pythonInputs = modelInputs.filter(item => item.prompt.includes('Python'));
  assert.ok(pythonInputs.every(item => item.messages.at(-1).content.endsWith(item.prompt)));
  assert.ok(pythonInputs.some(item => item.messages[1].content.includes('"state":"applied"')));
  await js("document.getElementById('apply').click()");
  await wait('commandApprovalId || !validating');
  if (await js('Boolean(commandApprovalId)')) await js("document.getElementById('command-allow').click()");
  await wait('!writing && !validating && !hasChanges');
  assert.equal(await fs.readFile(path.join(root, 'main.py'), 'utf8'), 'from helper import new_name\nprint(new_name())\n');
  assert.ok(await js("document.querySelector('#messages .message:last-child').textContent.includes('验证结果：通过')"));
  console.log('PASS: JS button binding and Python cross-file repair, explicit language coverage, actual post-apply Node startup and Python compiler checks, timing logs');
})().then(() => 0).catch(error => { console.error(error); return 1; }).then(async code => {
  clearTimeout(deadline); if (window && !window.isDestroyed()) window.destroy();
  if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  app.exit(code);
});
