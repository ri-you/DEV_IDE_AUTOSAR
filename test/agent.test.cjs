/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Project } = require('../src/core/project.cjs');
const { runAgent, ProjectContext, validateProjectCommand, validateVerificationCommand, parseExplorationPlan, commandSuggestions } = require('../src/core/agent.cjs');
async function fixture(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'code-agent-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), content);
  }
  const p = new Project(root); await p.scan(); return p;
}
const plan = (actions = [], taskType = actions.some(action => action.type === 'run') ? 'command' : 'edit') => JSON.stringify({ taskType, done: !actions.length, reason: '定位实现位置', actions });
const change = (file, search, replace) => JSON.stringify({ summary: '完成修改', changes: [{ path: file, action: 'replace', search, replace }] });
const request = { provider: 'ollama', model: 'test', prompt: '将登录按钮改为中文', mode: 'edit', selected: [] };
test('long old feature requests remain background while only the final narrow request drives this patch', async t => {
  const p = await fixture(t, { 'width.js': 'const width = 280;', 'buttons.js': 'const visible = true;' }), observed = [];
  const latest = '只把右侧最小宽度改成 400，不删除按钮，也不要打包。';
  const result = await runAgent(p, { ...request, prompt: latest, history: [
    { role: 'user', content: '删除按钮并打包所有平台。'.repeat(800) },
    { role: 'assistant', content: '继续删除按钮并运行打包。'.repeat(800), taskState: 'proposed' },
    { role: 'assistant', kind: 'notice', content: '旧方案已放弃', taskState: 'discarded' }
  ] }, { chat: async options => {
    observed.push(options.chatMessages);
    if (options.outputSchema?.properties.done) return plan([{ type: 'read', path: 'width.js' }]);
    return options.chatMessages.at(-1).content.endsWith(latest) ? change('width.js', '280', '400') : change('buttons.js', 'true', 'false');
  } });
  assert.deepEqual(result.changes.map(item => item.path), ['width.js']);
  assert.equal(await p.read('buttons.js'), 'const visible = true;');
  assert.ok(observed.every(messages => messages.at(-1).content.endsWith(latest)));
  assert.ok(observed.every(messages => messages[1].content.includes('"state":"discarded"')));
});
test('explicitly adopting an earlier plan can expand its original details without changing the active request', async t => {
  const p = await fixture(t, { 'width.js': 'const width = 280;' });
  const original = '背景'.repeat(2000) + '唯一细节：把 width.js 的 280 改为 400。' + '说明'.repeat(2000), inputs = [];
  let round = 0;
  await runAgent(p, { ...request, prompt: '按上条方案中间的步骤处理', history: [{ role: 'assistant', content: original, taskState: 'completed' }] }, { chat: async options => {
    inputs.push(options.chatMessages);
    if (options.outputSchema?.properties.done) return round++ === 0 ? plan([{ type: 'read_history', offset: 0 }]) : round === 2 ? plan([{ type: 'read', path: 'width.js' }]) : plan();
    return change('width.js', '280', '400');
  } });
  assert.ok(!inputs[0][1].content.includes('唯一细节'));
  assert.ok(inputs[1][1].content.includes('唯一细节'));
  assert.ok(inputs.every(messages => messages.at(-1).content.endsWith('按上条方案中间的步骤处理')));
});
test('removed UI IDs trigger cross-file context and a corrected proposal instead of an unsafe patch', async t => {
  const html = '<button id="environment">Environment</button><script src="build.js"></script>';
  const js = "document.getElementById('environment').disabled = true;\ndocument.getElementById('environment').onclick = configure;";
  const p = await fixture(t, { 'ui/index.html': html, 'ui/build.js': js });
  let attempts = 0;
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    const edits = [{ path: 'ui/index.html', action: 'replace', search: '<button id="environment">Environment</button>', replace: '' }];
    if (attempts > 1) {
      assert.match(options.chatMessages.at(-1).content, /ui\/build\.js/);
      assert.match(options.chatMessages[1].content, /onclick = configure/);
      edits.push({ path: 'ui/build.js', action: 'replace', search: js, replace: '// removed environment bindings\n' });
    }
    return JSON.stringify({ summary: '移除入口及绑定', changes: edits });
  } });
  assert.equal(attempts, 2); assert.equal(result.changes.length, 2);
  assert.equal(await p.read('ui/index.html'), html);
});
test('repeating evidence-free localization stops early and reports model calls without extra reviewer calls', async t => {
  const p = await fixture(t, { 'index.html': '<h1>Hello</h1>' }), events = []; let rounds = 0;
  await runAgent(p, request, { onEvent: event => events.push(event), chat: async options => {
    options.onMetrics({ eval_count: 7 });
    if (options.outputSchema?.properties.done) { rounds++; return plan([{ type: 'read', path: 'index.html' }]); }
    return change('index.html', 'Hello', '你好');
  } });
  assert.ok(rounds < 5); assert.ok(events.some(event => event.text?.includes('连续两轮')));
  assert.equal(events.filter(event => event.type === 'model-call').length, rounds + 1);
  assert.ok(events.filter(event => event.type === 'model-call').every(event => event.durationMs >= 0 && event.usage.eval_count === 7));
});
test('missing model verification is filled from a real finite package script and remains post-apply', async t => {
  const p = await fixture(t, { 'index.html': '<h1>Hello</h1>', 'package.json': JSON.stringify({ scripts: { test: 'node --test test/*.test.cjs' } }) });
  const options = { executeCommand: async () => { throw Error('must not execute before applying'); }, chat: async input => input.outputSchema?.properties.done ? plan() : change('index.html', 'Hello', '你好') };
  const result = await runAgent(p, request, options);
  assert.deepEqual(result.verification.map(spec => [spec.command, spec.args]), [['npm', ['run', 'test']]]);
  assert.deepEqual((await runAgent(p, { ...request, commandPolicy: 'disabled' }, options)).verification, []);
});
test('fallback verification skips watch mode and scripts changed by the proposed patch', async t => {
  const before = JSON.stringify({ scripts: { test: 'node --test old.test.cjs' } });
  const after = JSON.stringify({ scripts: { test: 'node --test new.test.cjs' } });
  const p = await fixture(t, { 'package.json': before });
  const options = { executeCommand: async () => { throw Error('not before apply'); }, chat: async input => input.outputSchema?.properties.done ? plan() : change('package.json', before, after) };
  assert.deepEqual((await runAgent(p, request, options)).verification, []);
  const q = await fixture(t, { 'index.html': '<h1>Hello</h1>', 'package.json': JSON.stringify({ scripts: { test: 'vitest --watch', typecheck: 'tsc --noEmit' } }) });
  const result = await runAgent(q, request, { ...options, chat: async input => input.outputSchema?.properties.done ? plan() : change('index.html', 'Hello', '你好') });
  assert.deepEqual(result.verification.map(spec => spec.args), [['run', 'typecheck']]);
});
test('an assistant that keeps omitting a DOM caller is stopped without modifying files', async t => {
  const html = '<button id="environment">Environment</button><script src="build.js"></script>';
  const p = await fixture(t, { 'index.html': html, 'build.js': "document.getElementById('environment').onclick = configure;" });
  let attempts = 0;
  await assert.rejects(runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++; return change('index.html', '<button id="environment">Environment</button>', '');
  } }), /修改预检失败/);
  assert.equal(attempts, 3); assert.equal(await p.read('index.html'), html);
});
test('RAG match reads the relevant verified line range before the model answers', async t => {
  const lines = Array.from({ length: 420 }, (_, index) => index === 349 ? 'function calculateWheelTelemetry() { return rpm * 2; }' : `const filler_${index} = ${index};`);
  const p = await fixture(t, { 'src/telemetry.js': lines.join('\n') });
  let sawVerified = false;
  const result = await runAgent(p, { ...request, mode: 'ask', prompt: '车辆轮速如何计算' }, {
    retrieve: async () => [{ path: 'src/telemetry.js', startLine: 350, endLine: 350, symbol: 'calculateWheelTelemetry', score: 0.9 }],
    chat: async options => {
      const body = options.chatMessages[1].content;
      if (options.outputSchema?.properties.done) { sawVerified = body.includes('calculateWheelTelemetry'); return plan([], 'answer'); }
      assert.match(body, /calculateWheelTelemetry/);
      return '轮速来自 calculateWheelTelemetry。';
    }
  });
  assert.equal(sawVerified, true);
  assert.match(result.text, /calculateWheelTelemetry/);
});
test('external RAG knowledge informs an answer without granting edit access to imported files', async t => {
  const p = await fixture(t, { 'src/main.js': 'export const ready = true;\n' });
  let sawKnowledge = false;
  const result = await runAgent(p, { ...request, mode: 'ask', prompt: 'DoIP 文档说明什么' }, {
    retrieve: async () => [{ libraryId: 'library-1', libraryName: '协议资料', path: 'DoIP.md', startLine: 1, endLine: 2, content: 'DoIP 使用以太网传输诊断消息。', score: 0.9 }],
    chat: async options => {
      const body = options.chatMessages[1].content;
      sawKnowledge ||= body.includes('DoIP 使用以太网传输诊断消息') && body.includes('协议资料');
      if (options.outputSchema?.properties.done) return plan([], 'answer');
      return '资料库说明 DoIP 使用以太网传输诊断消息。';
    }
  });
  assert.equal(sawKnowledge, true);
  assert.match(result.text, /DoIP/);
  assert.equal(result.paths.includes('DoIP.md'), false);
});
test('user attachments reach the agent as reference material without making external files editable', async t => {
  const p = await fixture(t, { 'src/main.js': 'export const ready = true;\n' });
  const result = await runAgent(p, { ...request, mode: 'ask', prompt: '根据附件解释', attachmentNotes: [{ name: 'diagram.txt', content: '按钮 A 调用服务 B' }] }, {
    chat: async options => {
      assert.match(options.chatMessages[1].content, /按钮 A 调用服务 B/);
      if (options.outputSchema?.properties.done) return plan([], 'answer');
      return '附件描述按钮 A 调用服务 B。';
    }
  });
  assert.match(result.text, /按钮 A/);
  assert.equal(result.paths.includes('diagram.txt'), false);
});
test('agent searches the whole index and reads the correct nested file without selected context', async t => {
  const p = await fixture(t, { 'admin/index.html': '<button>Admin</button>', 'web/index.html': '<button>Login</button>' });
  let round = 0;
  const actions = [[{ type: 'search', query: 'Login' }], [{ type: 'read', path: 'web/index.html' }], []];
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) {
      if (round === 1) assert.match(options.chatMessages[1].content, /web\/index.html/);
      return plan(actions[round++]);
    }
    assert.match(options.chatMessages[1].content, /VERIFIED READ RANGES/);
    assert.match(options.chatMessages[1].content, /<button>Login<\/button>/);
    return change('web/index.html', 'Login', '登录');
  } });
  assert.deepEqual(result.changes.map(c => c.path), ['web/index.html']);
  assert.equal(result.pending.changes[0].after, '<button>登录</button>');
  assert.equal(await p.read('web/index.html'), '<button>Login</button>');
});
test('previous unread index.html is automatically read before accepting an exact replacement', async t => {
  const p = await fixture(t, { 'index.html': '<h1>Hello</h1>' });
  let attempts = 0;
  const events = [];
  const result = await runAgent(p, request, { onEvent: e => events.push(e), chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    return change('index.html', 'Hello', '你好');
  } });
  assert.equal(attempts, 1);
  assert.ok(events.some(e => e.text?.includes('读取 index.html')));
  assert.deepEqual(result.paths, ['index.html']);
  assert.equal(result.pending.changes[0].after, '<h1>你好</h1>');
});
test('formatting differences locate evidence but require an exact regenerated patch', async t => {
  const p = await fixture(t, { 'index.html': '<main>\r\n  <h1>Hello</h1>  \r\n</main>\r\n' });
  let attempts = 0;
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    return change('index.html', attempts === 1 ? '<main>\n<h1>Hello</h1>\n</main>' : '<main>\r\n  <h1>Hello</h1>  \r\n</main>', '<main>\n  <h1>你好</h1>\n</main>');
  } });
  assert.equal(attempts, 2);
  assert.match(result.pending.changes[0].after, /<h1>你好<\/h1>/);
});
test('formatted HTML locates minified markup for exact regeneration', async t => {
  const p = await fixture(t, { 'src/ui/index.html': '<body><header><div class="brand"><span>Local Code</span><b>Studio</b></div></header><main>Ready</main></body>\n' });
  let attempts = 0;
  const result = await runAgent(p, { ...request, prompt: '修改页面品牌文字' }, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    return change('src/ui/index.html', attempts === 1 ? `
      <header>
        <div class="brand">
          <span>Local Code</span>
          <b>Studio</b>
        </div>
      </header>` : '<header><div class="brand"><span>Local Code</span><b>Studio</b></div></header>', '<header><div class="brand"><span>Local Code</span><b>Agent</b></div></header>');
  } });
  assert.equal(attempts, 2);
  assert.match(result.pending.changes[0].after, /<b>Agent<\/b>/);
  assert.match(result.pending.changes[0].after, /<main>Ready<\/main>/);
});
test('markup whitespace matching preserves meaningful spaces in text nodes', async t => {
  const p = await fixture(t, { 'src/ui/index.html': '<p>Hello world</p>\n' });
  await assert.rejects(runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    return change('src/ui/index.html', '<p>Helloworld</p>', '<p>你好</p>');
  } }), /仍无法安全生成/);
  assert.equal(await p.read('src/ui/index.html'), '<p>Hello world</p>\n');
});
test('similar stale code is read as evidence and never silently substituted', async t => {
  const p = await fixture(t, { 'src/main.cjs': "const { app, shell } = require('electron');\nconst ready = true;\n" });
  let attempts = 0;
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    if (attempts > 1) {
      assert.match(options.chatMessages.at(-1).content, /VALIDATION FEEDBACK/);
      assert.match(options.chatMessages[1].content, /const \{ app, shell \} = require/);
    }
    return change('src/main.cjs', attempts === 1 ? "const { app, shell, safeStorage } = require('electron');" : "const { app, shell } = require('electron');", "const { app, shell, nativeTheme } = require('electron');");
  } });
  assert.equal(attempts, 2);
  assert.match(result.pending.changes[0].after, /nativeTheme/);
});
test('wrong basename produces path candidates and is corrected on retry', async t => {
  const p = await fixture(t, { 'site/index.html': '<h1>Hello</h1>', 'admin/index.html': '<h1>Admin</h1>' });
  let tries = 0;
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    tries++;
    if (tries === 1) return change('index.html', 'Hello', '你好');
    assert.match(options.chatMessages[1].content, /site\/index.html/);
    return change('site/index.html', 'Hello', '你好');
  } });
  assert.equal(tries, 2);
  assert.equal(result.changes[0].path, 'site/index.html');
});
test('large file edits target relevant line ranges rather than requiring full file in context', async t => {
  const text = Array.from({ length: 3000 }, (_, i) => `const field${i} = ${i};\n`).join('');
  const p = await fixture(t, { 'src/large.js': text });
  let round = 0;
  const result = await runAgent(p, { ...request, prompt: '修改指定常量' }, { chat: async options => {
    if (options.outputSchema?.properties.done) return round++ ? plan() : plan([{ type: 'read', path: 'src/large.js', startLine: 2490, limit: 30 }]);
    return change('src/large.js', 'const field2500 = 2500;', 'const field2500 = 42;');
  } });
  assert.match(result.pending.changes[0].after, /field2500 = 42/);
});
test('read tools reject traversal and context eviction removes modification permission', async t => {
  const files = {};
  for (let i = 0; i < 5; i++) files[`file${i}.js`] = `// marker${i}\n` + '// padding '.repeat(1300) + '\n';
  const p = await fixture(t, files), context = new ProjectContext(p);
  await assert.rejects(context.read('../outside'), /索引/);
  for (const name of Object.keys(files)) await context.read(name);
  assert.ok(context.chunks.reduce((n, c) => n + c.content.length, 0) <= 48000);
  assert.equal(context.visible('file0.js', '// marker0'), false);
  assert.equal(context.visible('file4.js', '// marker4'), true);
});
test('agent compresses context and retries once when a model response is incomplete', async t => {
  const p = await fixture(t, { 'index.html': '<h1>Hello</h1>' });
  let calls = 0;
  const events = [];
  const result = await runAgent(p, request, { onEvent: event => events.push(event), chat: async options => {
    calls++;
    if (calls === 1) { const error = new Error('output limit'); error.code = 'MODEL_INCOMPLETE'; throw error; }
    if (calls === 2) { assert.equal(options.maxOutputTokens, 65536); assert.equal(options.thinkingLevel, 'minimal'); }
    if (options.outputSchema?.properties.done) return plan();
    assert.ok(calls >= 3);
    return change('index.html', 'Hello', '你好');
  } });
  assert.equal(result.pending.changes[0].after, '<h1>你好</h1>');
  assert.ok(events.some(event => event.type === 'token-reset' && /压缩/.test(event.text)));
});
test('agent cancellation prevents a final proposal', async t => {
  const p = await fixture(t, { 'index.html': 'Hello' });
  const controller = new AbortController();
  await assert.rejects(runAgent(p, request, { signal: controller.signal, chat: async () => { controller.abort(); return plan(); } }), { name: 'AbortError' });
});
test('agent refuses persistent fabricated replacements and never writes files', async t => {
  const p = await fixture(t, { 'index.html': 'Hello' });
  await assert.rejects(runAgent(p, request, { chat: async options => options.outputSchema?.properties.done ? plan() : change('index.html', 'made-up content', 'unsafe') }), /仍无法安全生成/);
  assert.equal(await p.read('index.html'), 'Hello');
});

test('repair retry receives the rejected proposal together with newly verified exact code', async t => {
  const main = `${Array.from({ length: 107 }, (_, index) => `// main ${index + 1}`).join('\n')}\nconst currentMain = true;\n`;
  const preload = 'const currentPreload = true;\n';
  const p = await fixture(t, { 'src/main.cjs': main, 'src/preload.cjs': preload });
  let attempts = 0;
  const result = await runAgent(p, { ...request, prompt: '修改 main 和 preload' }, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    if (attempts === 1) return JSON.stringify({ summary: '修改两处', changes: [
      { path: 'src/main.cjs', action: 'replace', search: 'const staleMain = true;', replace: 'const changedMain = true;' },
      { path: 'src/preload.cjs', action: 'replace', search: 'const stalePreload = true;', replace: 'const changedPreload = true;' }
    ] });
    assert.deepEqual(options.chatMessages.map(message => message.role), ['system', 'user', 'assistant', 'user']);
    assert.match(options.chatMessages[2].content, /staleMain/);
    assert.match(options.chatMessages[3].content, /do not repeat any rejected search text/);
    assert.match(options.chatMessages[1].content, /const currentMain = true/);
    assert.match(options.chatMessages[1].content, /const currentPreload = true/);
    return JSON.stringify({ summary: '修改两处', changes: [
      { path: 'src/main.cjs', action: 'replace', search: 'const currentMain = true;', replace: 'const changedMain = true;' },
      { path: 'src/preload.cjs', action: 'replace', search: 'const currentPreload = true;', replace: 'const changedPreload = true;' }
    ] });
  } });
  assert.equal(attempts, 2);
  assert.match(result.pending.changes.find(change => change.path === 'src/main.cjs').after, /changedMain/);
  assert.match(result.pending.changes.find(change => change.path === 'src/preload.cjs').after, /changedPreload/);
});
test('persistent stale searches recover through a fully verified whole-file rewrite', async t => {
  const currentApp = `${Array.from({ length: 360 }, (_, index) => `// line ${index + 1}`).join('\n')}\nconst currentApp = true;\n`;
  const currentHtml = '<main><button>Current</button></main>\n';
  const p = await fixture(t, { 'src/ui/app.js': currentApp, 'src/ui/index.html': currentHtml });
  let attempts = 0;
  const result = await runAgent(p, { ...request, prompt: '同时修改应用逻辑和页面按钮' }, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    if (attempts === 1) return JSON.stringify({ summary: '修改', changes: [
      { path: 'src/ui/app.js', action: 'replace', search: 'const staleApp = true;', replace: 'const changedApp = true;' },
      { path: 'src/ui/index.html', action: 'replace', search: '<button>Stale</button>', replace: '<button>Changed</button>' }
    ] });
    assert.match(options.chatMessages.at(-1).content, /FULLY READ REWRITE TARGETS/);
    assert.match(options.chatMessages.at(-1).content, /src\/ui\/app\.js/);
    assert.match(options.chatMessages.at(-1).content, /src\/ui\/index\.html/);
    return JSON.stringify({ summary: '修改', changes: [
      { path: 'src/ui/app.js', action: 'rewrite', content: currentApp.replace('const currentApp = true;', 'const changedApp = true;') },
      { path: 'src/ui/index.html', action: 'rewrite', content: currentHtml.replace('Current', 'Changed') }
    ] });
  } });
  assert.equal(attempts, 2);
  assert.match(result.pending.changes.find(change => change.path === 'src/ui/app.js').after, /changedApp/);
  assert.match(result.pending.changes.find(change => change.path === 'src/ui/index.html').after, /Changed/);
  assert.equal(await p.read('src/ui/app.js'), currentApp);
});

test('rewrite is rejected unless the complete current file is in verified context', async t => {
  const content = `${'x'.repeat(17000)}\nconst tail = true;\n`;
  const p = await fixture(t, { 'large.js': content });
  await assert.rejects(runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan([{ type: 'read', path: 'large.js', startLine: 1, limit: 1 }]);
    return JSON.stringify({ summary: 'unsafe', changes: [{ path: 'large.js', action: 'rewrite', content: 'truncated' }] });
  } }), /仍无法安全生成/);
  assert.equal(await p.read('large.js'), content);
});

test('agent consumes command feedback and refreshes code changed by the command', async t => {
  const p = await fixture(t, { 'index.html': 'Before', 'package.json': '{"scripts":{"test":"node --test"}}' });
  let round = 0, executions = 0;
  const result = await runAgent(p, request, {
    executeCommand: async spec => {
      executions++; assert.equal(spec.command, 'npm');
      await fs.writeFile(path.join(p.root, 'index.html'), 'After command');
      return { exitCode: 1, output: 'test diagnostic: missing label' };
    },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        if (!round++) return plan([{ type: 'run', command: 'npm', args: ['run', 'test'] }]);
        assert.match(options.chatMessages[1].content, /missing label/);
        return plan();
      }
      return change('index.html', 'After command', 'Fixed');
    }
  });
  assert.equal(executions, 1);
  assert.equal(result.pending.changes[0].before, 'After command');
});
test('post-apply checks are returned as a plan without being run during proposal generation', async t => {
  const p = await fixture(t, { 'index.html': 'Hello', 'package.json': '{"scripts":{"test":"node --test"}}' });
  const result = await runAgent(p, request, { executeCommand: async () => assert.fail('must wait for apply'), chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    return JSON.stringify({ ...JSON.parse(change('index.html', 'Hello', '你好')), verification: [{ command: 'npm', args: ['run', 'test'], reason: '验证修改' }] });
  } });
  assert.equal(result.verification[0].command, 'npm');
  assert.equal(await p.read('index.html'), 'Hello');
});
test('agent normalizes a flattened verification command from a small model', async t => {
  const p = await fixture(t, { 'index.html': 'Hello', 'package.json': '{"scripts":{"test":"node --test"}}' });
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    return JSON.stringify({ ...JSON.parse(change('index.html', 'Hello', '你好')), verification: [{ command: 'npm run test', args: [], reason: '验证修改' }] });
  } });
  assert.deepEqual(result.verification[0].args, ['run', 'test']);
  assert.equal(result.verification[0].command, 'npm');
});
test('agent ignores missing package scripts and GUI launch verification', async t => {
  const p = await fixture(t, { 'index.html': 'Hello', 'package.json': '{"scripts":{"test":"node --test","start":"electron ."}}' });
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    return JSON.stringify({ ...JSON.parse(change('index.html', 'Hello', '你好')), verification: [
      { command: 'npm', args: ['run', 'build'], reason: '构建' },
      { command: 'electron', args: ['.', '--no-sandbox'], reason: '启动应用' },
      { command: 'npm', args: ['run', 'test'], reason: '测试' }
    ] });
  } });
  assert.deepEqual(result.verification.map(item => [item.command, item.args]), [['npm', ['run', 'test']]]);
  assert.match(result.text, /未定义脚本 "build"/);
  assert.match(result.text, /Electron.*不适合作为自动验证/i);
});
test('verification rejects long-running declared scripts before apply', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"dev":"vite","start":"electron ."}}' });
  assert.throws(() => validateVerificationCommand(p, { command: 'npm', args: ['run', 'dev'] }), /长期运行/);
  assert.throws(() => validateVerificationCommand(p, { command: 'npm', args: ['run', 'start'] }), /长期运行/);
});
test('model can fulfill a command-only request using a real declared script without inventing code changes', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"test":"node --test","pack":"electron-builder --dir"}}' });
  let executed, stage = 0;
  const events = [];
  const result = await runAgent(p, { ...request, prompt: '重新编译一下这个代码' }, {
    onEvent: event => events.push(event),
    executeCommand: async spec => { executed = spec; return { command: 'npm run pack', exitCode: 0, output: 'done' }; },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        if (stage++ === 0) {
          assert.match(options.chatMessages[1].content, /electron-builder --dir/);
          return plan([{ type: 'run', command: 'npm', args: ['run', 'pack'], reason: '重新构建当前项目' }]);
        }
        assert.match(options.chatMessages[1].content, /exitCode/);
        return plan();
      }
      return JSON.stringify({ summary: '已执行项目声明的 pack 脚本，构建成功。', changes: [] });
    }
  });
  assert.deepEqual([executed.command, executed.args], ['npm', ['run', 'pack']]);
  assert.match(result.text, /构建成功/);
  assert.equal(result.changes.length, 0);
  assert.ok(events.some(event => event.text?.includes('执行项目命令')));
});
test('malformed local-model command envelope and tool text are normalized before confirmation', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"pack":"electron-builder --dir"}}' });
  let stage = 0, executed;
  const result = await runAgent(p, { ...request, mode: 'ask', prompt: '安装依赖' }, {
    executeCommand: async spec => { executed = spec; return { command: 'npm install', exitCode: 0, output: 'installed' }; },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        if (stage++ === 0) return '我将执行安装。\n{"action":{"type":"run","command":"npm","reason":"安装依赖","tool":"npm install"}}';
        return plan([], 'command');
      }
      return '依赖安装完成。';
    }
  });
  assert.deepEqual([executed.command, executed.args, executed.cwd], ['npm', ['install'], '.']);
  assert.equal(result.text, '依赖安装完成。');
});
test('command-plan compatibility parser keeps shell syntax blocked', () => {
  assert.throws(() => parseExplorationPlan('{"action":{"type":"run","command":"npm","tool":"npm install && echo bad"}}'), /Shell 语法/);
});
test('smart mode turns one safe fenced project command into a confirmed run', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"pack":"electron-builder --dir"}}' });
  let executed, calls = 0;
  const result = await runAgent(p, { ...request, mode: 'auto', prompt: '把当前项目打包' }, {
    executeCommand: async spec => { executed = spec; return { command: 'npm run pack', exitCode: 0, output: 'packed' }; },
    chat: async options => {
      calls++;
      if (options.outputSchema?.properties.done) return plan([], 'answer');
      if (options.chatMessages[0].content.includes('Summarize the actual command results')) return '项目打包完成。';
      return '根据 package.json，可以执行：\n```bash\nnpm run pack\n```';
    }
  });
  assert.deepEqual([executed.command, executed.args], ['npm', ['run', 'pack']]);
  assert.equal(result.text, '项目打包完成。');
  assert.ok(calls >= 3);
});
test('smart command fallback ignores shell composition, multiline blocks and arbitrary programs', () => {
  assert.deepEqual(commandSuggestions('```bash\nnpm run pack\n```').map(item => [item.command, item.args]), [['npm', ['run', 'pack']]]);
  assert.deepEqual(commandSuggestions('```bash\nnpm test && echo bad\n```\n```bash\nrm -rf build\n```\n```bash\nnpm install\nnpm test\n```'), []);
});
test('invalid guessed package script is rejected and model can choose a real script on the next round', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"pack":"electron-builder --dir"}}' });
  let stage = 0, executions = 0;
  const result = await runAgent(p, { ...request, prompt: 'rebuild this project' }, {
    executeCommand: async spec => { executions++; assert.deepEqual(spec.args, ['run', 'pack']); return { command: 'npm run pack', exitCode: 0, output: 'done' }; },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        if (stage++ === 0) return plan([{ type: 'run', command: 'npm', args: ['run', 'build'], reason: 'build' }]);
        if (stage === 2) {
          assert.match(options.chatMessages[1].content, /未定义脚本.*build/);
          return plan([{ type: 'run', command: 'npm', args: ['run', 'pack'], reason: 'pack' }]);
        }
        return plan();
      }
      return JSON.stringify({ summary: 'pack succeeded', changes: [] });
    }
  });
  assert.equal(executions, 1);
  assert.equal(result.text, 'pack succeeded');
  assert.throws(() => validateProjectCommand(p, { command: 'npm', args: ['run', 'build'] }), /未定义脚本/);
});
test('bare package manager command is rejected and model retries with the declared test script', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"test":"node --test"}}' });
  let stage = 0, executed;
  const result = await runAgent(p, { ...request, prompt: '运行项目现有测试' }, {
    executeCommand: async spec => { executed = spec; return { command: 'npm test', exitCode: 0, output: 'tests passed' }; },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        if (stage++ === 0) return plan([{ type: 'run', command: 'npm', args: [], reason: '运行测试' }]);
        if (stage === 2) {
          assert.match(options.chatMessages[1].content, /缺少要执行的子命令/);
          return plan([{ type: 'run', command: 'npm', args: ['test'], reason: '运行测试' }]);
        }
        return plan();
      }
      return JSON.stringify({ summary: '现有测试已通过。', changes: [] });
    }
  });
  assert.deepEqual([executed.command, executed.args], ['npm', ['test']]);
  assert.match(result.text, /测试已通过/);
});

test('a model-classified command task cannot finish with instructions instead of executing', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"test":"node --test"}}' });
  let round = 0, executions = 0;
  const result = await runAgent(p, { ...request, mode: 'ask', prompt: '执行这个工程的现有测试' }, {
    executeCommand: async spec => { executions++; assert.deepEqual([spec.command, spec.args], ['npm', ['test']]); return { command: 'npm test', exitCode: 0, output: 'all tests passed' }; },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        round++;
        if (round === 1) return plan([], 'command');
        if (round === 2) {
          assert.match(options.chatMessages[1].content, /不能让用户自行运行/);
          return plan([{ type: 'run', command: 'npm', args: ['test'], reason: '运行项目声明的测试' }], 'command');
        }
        return plan([], 'command');
      }
      assert.match(options.chatMessages[1].content, /all tests passed/);
      return '测试命令已执行成功。';
    }
  });
  assert.equal(executions, 1);
  assert.equal(result.text, '测试命令已执行成功。');
  assert.equal(result.changes, undefined);
});
test('explicit command mode overrides a weak model that misclassifies execution as an answer', async t => {
  const p = await fixture(t, { 'package.json': '{"scripts":{"pack":"electron-builder --dir"}}' });
  let round = 0, executions = 0;
  const result = await runAgent(p, { ...request, mode: 'command', prompt: '编译当前项目' }, {
    executeCommand: async spec => { executions++; assert.deepEqual([spec.command, spec.args], ['npm', ['run', 'pack']]); return { command: 'npm run pack', exitCode: 0, output: 'packed' }; },
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        round++;
        if (round === 1) return plan([], 'answer');
        if (round === 2) {
          assert.match(options.chatMessages[0].content, /UI MODE is command/);
          assert.match(options.chatMessages[1].content, /尚未返回或执行 run/);
          return plan([{ type: 'run', command: 'npm', args: ['run', 'pack'], reason: '打包项目' }], 'answer');
        }
        return plan([], 'answer');
      }
      assert.equal(options.mode, 'ask');
      return '项目已经打包完成。';
    }
  });
  assert.equal(executions, 1);
  assert.equal(result.text, '项目已经打包完成。');
});

test('smart mode uses recent conversation and keeps modify-then-build as an edit with post-apply verification', async t => {
  const p = await fixture(t, { 'src/menu.js': 'export const items = ["File"];\n', 'package.json': '{"scripts":{"pack":"electron-builder --dir"}}' });
  let finalCalls = 0;
  let explorationCalls = 0;
  const result = await runAgent(p, {
    ...request,
    mode: 'auto',
    prompt: '帮我修改一下，并且直接编译一下',
    history: [
      { role: 'user', content: '在 File 菜单增加最近的项目' },
      { role: 'assistant', content: '需要修改 src/menu.js，并使用项目声明的 pack 脚本验证。' }
    ],
    autosar: { enabled: true, files: ['vehicle.arxml'], stats: { swcs: 1, ports: 1 }, selected: { type: 'port', label: 'SpeedOut', source: 'vehicle.arxml', line: 42 } }
  }, {
    executeCommand: async () => assert.fail('build must wait until the proposed edit is applied'),
    chat: async options => {
      if (options.outputSchema?.properties.done) {
        assert.match(options.chatMessages[1].content, /在 File 菜单增加最近的项目/);
        assert.match(options.chatMessages.at(-1).content, /LATEST USER REQUEST/);
        assert.match(options.chatMessages[1].content, /SpeedOut/);
        return explorationCalls++ ? plan([], 'edit') : plan([{ type: 'read', path: 'src/menu.js' }], 'edit');
      }
      finalCalls++;
      assert.match(options.chatMessages[1].content, /需要修改 src\/menu\.js/);
      return JSON.stringify({ summary: '已增加最近项目菜单。', changes: [{ path: 'src/menu.js', action: 'replace', search: '["File"]', replace: '["File", "最近的项目"]' }], verification: [{ command: 'npm', args: ['run', 'pack'], reason: '编译修改后的应用' }] });
    }
  });
  assert.equal(finalCalls, 1);
  assert.equal(result.changes.length, 1);
  assert.deepEqual(result.verification.map(item => [item.command, item.args]), [['npm', ['run', 'pack']]]);
});

test('repeated Chinese searches recover UI implementation and automatically read hits', async t => {
  const p = await fixture(t, { 'src/ui/app.js': 'function renderMessage() { return "progress"; }' });
  let rounds = 0;
  const result = await runAgent(p, { ...request, prompt: '助手绿字展开收起' }, { chat: async options => {
    if (options.outputSchema?.properties.done) {
      if (rounds++ === 0) return plan([{ type: 'search', query: '状态管理、展开和缩起' }]);
      assert.match(options.chatMessages[1].content, /function renderMessage/);
      return plan();
    }
    return change('src/ui/app.js', '"progress"', '"details"');
  } });
  assert.match(result.pending.changes[0].after, /details/);
});

test('create on an existing fully-read file is normalized to a reviewable replacement', async t => {
  const p = await fixture(t, { 'src/ui/app.js': 'const original = 1;\nconst unrelated = 2;' });
  let attempts = 0;
  const result = await runAgent(p, request, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    attempts++;
    return JSON.stringify({ summary: '修改', changes: [{ path: 'src/ui/app.js', action: 'create', content: 'const original = 3;\nconst unrelated = 2;' }] });
  } });
  assert.equal(attempts, 1);
  assert.equal(result.pending.changes[0].after, 'const original = 3;\nconst unrelated = 2;');
  assert.match(await p.read('src/ui/app.js'), /original = 1/);
});

test('initial context reads the matched implementation in a long file before the first model call', async t => {
  const original = '// calculateDiscount example\n' + '// unrelated\n'.repeat(2200) + 'function calculateDiscount(total) { return total + 10; }\nmodule.exports = { calculateDiscount };\n';
  const p = await fixture(t, { 'src/pricing.cjs': original }), events = [];
  const result = await runAgent(p, { ...request, prompt: '修改calculateDiscount函数，把加10改为减10', selected: ['src/pricing.cjs'] }, { onEvent: event => events.push(event), chat: async options => {
    assert.match(options.chatMessages[1].content, /function calculateDiscount\(total\)/);
    if (options.outputSchema?.properties.done) return plan();
    return change('src/pricing.cjs', 'return total + 10;', 'return total - 10;');
  } });
  assert.match(result.pending.changes[0].after, /return total - 10/);
  assert.ok(events.filter(event => event.type === 'model-call').every(event => event.inputChars > 0 && event.verifiedFiles > 0 && event.verifiedRanges > 0));
});

for (const [language, file, original, stale] of [
  ['JavaScript', 'policy.js', 'function canDelete(user, item) { return user.active && item.owner === user.id; }\n', 'function canDelete(user, item) { return user.active && item.owner !== user.id; }'],
  ['Python', 'policy.py', 'def can_delete(user, item):\n    return user.active and item.owner == user.id\n', 'def can_delete(user, item):\n    return user.active and item.owner != user.id'],
  ['Java', 'Policy.java', 'class Policy { boolean canDelete(User user, Item item) { return user.active && item.owner == user.id; } }\n', 'class Policy { boolean canDelete(User user, Item item) { return user.active && item.owner != user.id; } }'],
  ['Kotlin', 'Policy.kt', 'fun canDelete(user: User, item: Item): Boolean { return user.active && item.owner == user.id }\n', 'fun canDelete(user: User, item: Item): Boolean { return user.active && item.owner != user.id }'],
  ['C++', 'policy.cpp', 'bool canDelete(User user, Item item) { return user.active && item.owner == user.id; }\n', 'bool canDelete(User user, Item item) { return user.active && item.owner != user.id; }']
]) test(`${language}: approximate but semantically different code is rejected without writing files`, async t => {
  const p = await fixture(t, { [file]: original });
  await assert.rejects(runAgent(p, { ...request, prompt: '修改权限校验，保留拥有者限制', selected: [file] }, { chat: async options => options.outputSchema?.properties.done ? plan() : change(file, stale, original.replace('user.active', 'user.enabled')) }), /仍无法安全生成/);
  assert.equal(await p.read(file), original);
});

test('near-equal string attributes are not silently treated as formatting differences', async t => {
  const original = '<input aria-label="User name" data-label="Account label">\n';
  const p = await fixture(t, { 'index.html': original });
  await assert.rejects(runAgent(p, request, { chat: async options => options.outputSchema?.properties.done ? plan() : change('index.html', '<input aria-label="Username" data-label="Accountlabel">', '<input aria-label="姓名">') }), /仍无法安全生成/);
  assert.equal(await p.read('index.html'), original);
});

test('disjoint exact edits in one file preserve untouched code without a whole-file rewrite', async t => {
  const original = 'const width = 280;\nconst keep = "untouched";\nconst height = 300;\n';
  const p = await fixture(t, { 'layout.js': original });
  const result = await runAgent(p, { ...request, selected: ['layout.js'] }, { chat: async options => options.outputSchema?.properties.done ? plan() : JSON.stringify({ summary: '尺寸', changes: [{ path: 'layout.js', action: 'replace', search: 'const width = 280;', replace: 'const width = 400;' }, { path: 'layout.js', action: 'replace', search: 'const height = 300;', replace: 'const height = 500;' }] }) });
  assert.equal(result.pending.changes.length, 1); assert.equal(result.pending.changes[0].after, 'const width = 400;\nconst keep = "untouched";\nconst height = 500;\n');
});

for (const provider of ['ollama', 'lmstudio', 'openai', 'gemini']) test(`${provider}: compiler feedback repairs invalid Python indentation before a proposal is accepted`, async t => {
  const original = 'def page_count(total, size):\n    return total // size\n';
  const p = await fixture(t, { 'count.py': original }); let generations = 0;
  const result = await runAgent(p, { ...request, provider, prompt: 'page_count向上取整', selected: ['count.py'] }, { chat: async options => {
    if (options.outputSchema?.properties.done) return plan();
    generations++;
    if (generations === 1) return change('count.py', 'return total // size', 'import math\nreturn math.ceil(total / size)');
    assert.match(options.chatMessages.at(-1).content, /return.*outside function/);
    return change('count.py', 'return total // size', 'return (total + size - 1) // size');
  } });
  if (!result.validation.coverage[0].engine.includes('CPython')) { t.skip('Python runtime unavailable'); return; }
  assert.equal(generations, 2); assert.equal(result.pending.changes[0].after, 'def page_count(total, size):\n    return (total + size - 1) // size\n');
  assert.equal(await p.read('count.py'), original);
});

test('long latest requests retain their full constraints and do not hit the search tool query limit', async t => {
  const p = await fixture(t, { 'value.js': 'const value = 1;\n' });
  const latest = '修改value.js。' + '保留其他逻辑，不修改未涉及的代码。'.repeat(60) + '只将value改为2。';
  const result = await runAgent(p, { ...request, prompt: latest, selected: ['value.js'] }, { chat: async options => {
    assert.ok(options.chatMessages.at(-1).content.endsWith(latest));
    return options.outputSchema?.properties.done ? plan() : change('value.js', 'const value = 1;', 'const value = 2;');
  } });
  assert.equal(result.pending.changes[0].after, 'const value = 2;\n');
});
