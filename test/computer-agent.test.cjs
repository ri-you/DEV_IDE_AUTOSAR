/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { runComputerAgent, parseDecision } = require('../src/core/computer-agent.cjs');
const { BrowserControl } = require('../src/core/browser-control.cjs');
const { DesktopControl } = require('../src/core/desktop-control.cjs');

const decision = (tool, action, args = {}) => JSON.stringify({ type: 'tool', tool, action, arguments: args, text: '' });
const answer = text => JSON.stringify({ type: 'answer', tool: 'none', action: '', arguments: {}, text });

test('native desktop JSON preserves Unicode split between process output chunks', async () => {
  const desktop = new DesktopControl({ platform: 'win32', spawnProcess: () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdin.end = () => queueMicrotask(() => {
      const output = Buffer.from(JSON.stringify({ ok: true, result: [{ name: '中文 🌍' }] }));
      for (const byte of output) child.stdout.emit('data', Buffer.from([byte]));
      child.emit('close', 0);
    });
    return child;
  } });
  assert.equal(JSON.parse(await desktop.run('list'))[0].name, '中文 🌍');
});

test('Windows PowerShell helper includes a UTF-8 BOM for Windows PowerShell 5.1', () => {
  const bytes = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/native/windows/DesktopControl.ps1'));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test('电脑助手逐步读取真实结果，再给出回答', async () => {
  const calls = [], events = [];
  const outputs = [decision('browser', 'open', { url: 'https://example.com' }), answer('页面标题是 Example')];
  const result = await runComputerAgent({ provider: 'ollama', prompt: '打开网页', history: [] }, {
    browser: { run: async (...args) => { calls.push(args); return '网页：Example'; } },
    desktop: { run: async () => assert.fail('不应调用桌面工具') },
    chat: async request => { if (outputs.length === 1) assert.match(request.chatMessages.at(-1).content, /网页：Example/); return outputs.shift(); },
    onEvent: event => events.push(event.type)
  });
  assert.equal(result, '页面标题是 Example');
  assert.equal(calls.length, 1);
  assert.ok(events.includes('computer-tool-result'));
});

test('点击操作需要确认，拒绝后不能执行', async () => {
  let executed = false;
  const result = await runComputerAgent({ prompt: '点击按钮' }, {
    browser: { run: async () => { executed = true; } }, desktop: {},
    chat: async () => decision('browser', 'click', { role: 'button', name: '确定' }),
    approve: async () => false
  });
  assert.match(result, /已取消/);
  assert.equal(executed, false);
});

test('模型不得请求任意工具动作', () => {
  assert.throws(() => parseDecision(decision('desktop', 'shell', { command: 'rm' })), /不支持/);
});

test('浏览器拒绝非网页协议及未读取页面的点击', async () => {
  const browser = new BrowserControl();
  await assert.rejects(browser.run('open', { url: 'file:///etc/passwd' }), /HTTP\/HTTPS/);
  await assert.rejects(browser.run('click', { role: 'button', name: '运行' }), /请先打开网页/);
});

test('桌面工具在启动进程前校验控件 ID', async () => {
  const desktop = new DesktopControl({ spawnProcess: () => assert.fail('不应启动进程') });
  await assert.rejects(desktop.run('press', { pid: 12, elementId: 'other' }), /elementId/);
  await assert.rejects(desktop.run('press', { pid: 12, elementId: 'w0/1' }), /最新界面快照/);
  await assert.rejects(desktop.run('setValue', { pid: 12, elementId: 'w0/1', text: 'x'.repeat(4001) }), /4000/);
  await assert.rejects(desktop.run('setValue', { pid: 12, url: 'https://example.com', text: '你好' }), /elementId/);
  desktop.inspectedPid = 12; desktop.inspectedIds.add('w0/1');
  assert.equal(desktop.prepare('press', { pid: 12, query: 'w0/1' }).elementId, 'w0/1');
  assert.equal(desktop.prepare('setValue', { pid: 12, query: 'w0/1', text: '你好' }).elementId, 'w0/1');
  await assert.rejects(desktop.run('press', { pid: 12, query: 'w0/2' }), /最新界面快照/);
  await assert.rejects(desktop.run('setValue', { pid: 12, elementId: 'w0/1', url: 'w0/2', text: '你好' }), /不一致/);
  await assert.rejects(desktop.run('press', { pid: 12, elementId: 'w0/1', query: 'w0/2' }), /不一致/);
});

test('Windows 桌面工具从独立参数启动脚本并传递 UTF-8 JSON 请求', async () => {
  const calls = [];
  const desktop = new DesktopControl({ platform: 'win32', packaged: true, resourcesPath: 'C:\\App\\resources', spawnProcess: (file, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = input => {
      const request = JSON.parse(input); calls.push({ file, args, options, request });
      queueMicrotask(() => {
        const result = request.action === 'inspect' ? [{ id: 'w0', children: [{ id: 'w0/1' }] }]
          : request.action === 'find' ? { matches: [{ id: 'w0/3/0', selectableAncestorId: 'w0/3' }], scanned: 10, truncated: false }
            : request.action === 'key' ? { action: 'key', inputCleared: true }
              : request.action === 'setValue' ? { action: 'setValue' } : [];
        child.stdout.emit('data', Buffer.from(JSON.stringify({ ok: true, result }), 'utf8'));
        child.emit('close', 0);
      });
    };
    return child;
  } });
  await desktop.run('inspect', { pid: 123 });
  const written = JSON.parse(await desktop.run('setValue', { pid: 123, url: 'w0/1', text: '中文输入' }));
  assert.deepEqual(written.nextAction.arguments, { pid: 123, elementId: 'w0/1', key: 'Return' });
  await desktop.run('key', { pid: 123, url: 'w0/1', key: 'Return' });
  await desktop.run('find', { pid: 123, query: '联系人' });
  assert.equal(desktop.prepare('press', { pid: 123, elementId: 'w0/3' }).elementId, 'w0/3');
  await desktop.run('press', { pid: 123, query: 'w0/3' });
  assert.equal(calls.at(-1).request.elementId, 'w0/3');
  await desktop.run('inspect', { pid: 123 });
  const sent = JSON.parse(await desktop.run('sendText', { pid: 123, url: 'w0/1', text: '第二条消息' }));
  assert.equal(sent.action, 'sendText');
  assert.equal(sent.inputCleared, true);
  assert.equal(calls[0].file, 'powershell.exe');
  assert.ok(calls[0].args.includes('-Sta'));
  assert.equal(calls[0].options.windowsHide, true);
  assert.match(calls[0].args.at(-1), /runtime[/\\]native-windows[/\\]DesktopControl\.ps1$/);
  assert.equal(calls[1].request.text, '中文输入');
  assert.equal(calls[1].request.elementId, 'w0/1');
  assert.equal(calls[2].request.expectedText, '中文输入');
  assert.equal(calls[3].request.query, '联系人');
  assert.equal(calls.at(-2).request.elementId, 'w0/1');
  assert.equal(calls.at(-1).request.expectedText, '第二条消息');
});

test('sendText 作为一个操作只请求一次确认', async () => {
  let approvals = 0, sends = 0;
  const outputs = [decision('desktop', 'sendText', { pid: 12, url: 'w0/1', text: '你好' }), answer('已尝试发送')];
  const desktop = { prepare: (_action, args) => ({ ...args, elementId: args.url }), run: async () => { sends++; return '{"action":"sendText","inputCleared":true}'; } };
  const result = await runComputerAgent({ prompt: '发送你好' }, { browser: {}, desktop, chat: async () => outputs.shift(), approve: async () => { approvals++; return true; } });
  assert.match(result, /^已尝试发送\n操作已执行，最终效果仍需确认/);
  assert.equal(approvals, 1);
  assert.equal(sends, 1);
});

test('模型把 find 的控件 ID 放在 press.query 时仍能完成点击', async () => {
  const actions = [], outputs = [
    decision('desktop', 'list'),
    decision('desktop', 'find', { pid: 654, query: '文慧' }),
    decision('desktop', 'press', { pid: 654, query: 'w0/8/1/0/0' }),
    answer('已打开会话')
  ];
  const desktop = new DesktopControl({ platform: 'win32', spawnProcess: (_file, _args, _options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdin.end = input => {
      const request = JSON.parse(input); actions.push(request);
      const result = request.action === 'find' ? { matches: [{ id: 'w0/8/1/0/0' }] } : [];
      queueMicrotask(() => { child.stdout.emit('data', Buffer.from(JSON.stringify({ ok: true, result }))); child.emit('close', 0); });
    };
    return child;
  } });
  let approvals = 0;
  const result = await runComputerAgent({ prompt: '打开文慧的会话' }, {
    browser: {}, desktop, chat: async () => outputs.shift(), approve: async () => { approvals++; return true; }
  });
  assert.match(result, /^已打开会话\n操作已执行，最终效果仍需确认/);
  assert.deepEqual(actions.map(item => item.action), ['list', 'find', 'press']);
  assert.equal(actions[2].elementId, 'w0/8/1/0/0');
  assert.equal(approvals, 1);
});

test('唯一可写聊天输入框能补全 sendText 缺失的 elementId', async () => {
  const requests = [], approvals = [];
  const desktop = new DesktopControl({ platform: 'darwin' });
  desktop.macOSModule = () => ({ run: async input => {
    const request = JSON.parse(input); requests.push(request);
    const result = request.action === 'inspect' ? [{ id: 'w0', children: [{ id: 'w0/8/1/0/0' }] }]
      : request.action === 'find' ? { matches: [{ id: 'w0/8/4/11/0', role: 'AXTextArea', canSetValue: true }] }
        : request.action === 'key' ? { action: 'key', inputCleared: true }
          : { action: request.action };
    return JSON.stringify({ ok: true, result });
  } });
  const outputs = [
    decision('desktop', 'inspect', { pid: 654 }),
    decision('desktop', 'press', { pid: 654, elementId: 'w0/8/1/0/0' }),
    decision('desktop', 'inspect', { pid: 654 }),
    decision('desktop', 'find', { pid: 654, query: 'AXTextArea' }),
    decision('desktop', 'sendText', { pid: 654, text: '你去健身了吗？' }),
    answer('已尝试发送')
  ];
  const result = await runComputerAgent({ prompt: '给文慧发送文字' }, {
    browser: {}, desktop, chat: async () => outputs.shift(),
    approve: async item => { approvals.push(item); return true; }
  });
  assert.match(result, /^已尝试发送\n操作已执行，最终效果仍需确认/);
  assert.deepEqual(requests.map(item => item.action), ['inspect', 'press', 'inspect', 'find', 'setValue', 'key']);
  assert.equal(requests.at(-2).elementId, 'w0/8/4/11/0');
  assert.equal(requests.at(-1).expectedText, '你去健身了吗？');
  assert.equal(approvals.length, 2);
  assert.match(approvals[1].detail, /w0\/8\/4\/11\/0/);
});

test('多个可写输入框时拒绝猜测发送目标', () => {
  const desktop = new DesktopControl({ platform: 'darwin' });
  desktop.inspectedPid = 654;
  desktop.inspectedIds = new Set(['w0/1', 'w0/2']);
  desktop.writableInputs = ['w0/1', 'w0/2'];
  assert.throws(() => desktop.prepare('sendText', { pid: 654, text: '你好' }), /多个可写输入框/);
  assert.equal(desktop.prepare('sendText', { pid: 654, elementId: 'w0/2', text: '你好' }).elementId, 'w0/2');
  desktop.writableInputs = [];
  assert.throws(() => desktop.prepare('sendText', { pid: 654, text: '你好' }), /请先 find/);
});

test('Windows 将 AXTextArea 查找转换为可写编辑框查找', () => {
  const desktop = new DesktopControl({ platform: 'win32' });
  assert.equal(desktop.prepare('find', { pid: 654, query: 'AXTextArea' }).query, 'ControlType.Edit');
});

test('重复的无效桌面点击不请求确认并及时停止', async () => {
  let approvals = 0;
  const result = await runComputerAgent({ prompt: '操作软件' }, {
    browser: {}, desktop: { prepare: () => { throw new Error('必须使用 elementId'); } },
    chat: async () => decision('desktop', 'press', { pid: 123, role: 'AXCell', text: '联系人' }),
    approve: async () => { approvals++; return true; }
  });
  assert.match(result, /已停止连续/);
  assert.equal(approvals, 0);
});

test('模型在写入后提前结束时不能声称消息已经发送', async () => {
  const desktop = { pendingText: null, async run() { this.pendingText = { pid: 12, elementId: 'w0/1', text: '你好' }; return '{"action":"setValue"}'; } };
  const outputs = [decision('desktop', 'setValue', { pid: 12, elementId: 'w0/1', text: '你好' }), answer('已经发送')];
  const result = await runComputerAgent({ prompt: '发送你好' }, { browser: {}, desktop, chat: async () => outputs.shift(), approve: async () => true });
  assert.match(result, /尚未执行回车发送/);
  assert.doesNotMatch(result, /已经发送/);
});

test('回车后输入框仍有文字时不能声称消息已经发送', async () => {
  const outputs = [decision('desktop', 'sendText', { pid: 12, elementId: 'w0/1', text: '你好' }), answer('已经发送')];
  const result = await runComputerAgent({ prompt: '发送你好' }, {
    browser: {}, desktop: { run: async () => '{"action":"sendText","inputCleared":false}' },
    chat: async () => outputs.shift(), approve: async () => true
  });
  assert.match(result, /无法确认消息已发出/);
  assert.doesNotMatch(result, /已经发送/);
});

test('帮我批准：独立 AI 审查普通点击后自动执行', async () => {
  let approvals = 0, executed = 0, reviews = 0;
  const events = [];
  const outputs = [decision('browser', 'click', { role: 'button', name: '查看详情' }), answer('已查看')];
  const result = await runComputerAgent({ prompt: '查看详情', computerApprovalPolicy: 'assist' }, {
    browser: { run: async () => { executed++; return '详情内容'; } },
    chat: async request => {
      if (request.outputSchema.properties.dangerous) {
        reviews++;
        const candidate = JSON.parse(request.chatMessages.at(-1).content).candidate;
        assert.equal(candidate.arguments.name, '查看详情');
        return JSON.stringify({ dangerous: false, reason: '仅查看详情' });
      }
      assert.match(request.chatMessages[0].content, /independent AI reviews computer-action risk/);
      return outputs.shift();
    },
    approve: async () => { approvals++; return true; }, onEvent: event => events.push(event)
  });
  assert.match(result, /^已查看\n操作已执行，最终效果仍需确认/); assert.equal(executed, 1); assert.equal(approvals, 0); assert.equal(reviews, 1);
  assert.ok(events.some(event => event.type === 'computer-approval-review' && !event.dangerous));
});

test('帮我批准：危险操作请求批准，拒绝则不执行', async () => {
  let executed = false, approvals = 0;
  const result = await runComputerAgent({ prompt: '删除账户', computerApprovalPolicy: 'assist' }, {
    browser: { run: async () => { executed = true; } },
    chat: async request => request.outputSchema.properties.dangerous
      ? JSON.stringify({ dangerous: true, reason: '永久删除账户及其数据' })
      : decision('browser', 'click', { role: 'button', name: '删除账户' }),
    approve: async call => { approvals++; assert.equal(call.reviewReason, '永久删除账户及其数据'); return false; }
  });
  assert.match(result, /已取消/); assert.equal(executed, false); assert.equal(approvals, 1);
});

test('帮我批准：审查失败或无效结果仍需用户批准', async () => {
  for (const review of ['invalid', '{"dangerous":"false","reason":"safe"}', '{"dangerous":false,"reason":""}', null]) {
    let executed = false, approvals = 0;
    await runComputerAgent({ prompt: '点击', computerApprovalPolicy: 'assist' }, {
      browser: { run: async () => { executed = true; } },
      chat: async request => {
        if (!request.outputSchema.properties.dangerous) return decision('browser', 'click', { role: 'button', name: '确定' });
        if (review === null) throw new Error('模型不可用');
        return review;
      },
      approve: async call => { approvals++; assert.match(call.reviewReason, /未能可靠判断/); return false; }
    });
    assert.equal(executed, false); assert.equal(approvals, 1);
  }
});

test('帮我批准：只读无需审查，导航也评估风险', async () => {
  let reviewCount = 0, approvals = 0;
  const actions = [];
  const outputs = [decision('browser', 'read'), decision('browser', 'open', { url: 'https://example.com/delete' }), answer('结束')];
  await runComputerAgent({ prompt: '打开网页', computerApprovalPolicy: 'assist' }, {
    browser: { run: async action => { actions.push(action); return '快照'; } },
    chat: async request => {
      if (request.outputSchema.properties.dangerous) { reviewCount++; return '{"dangerous":true,"reason":"链接可能删除数据"}'; }
      return outputs.shift();
    }, approve: async () => { approvals++; return false; }
  });
  assert.deepEqual(actions, ['read']); assert.equal(reviewCount, 1); assert.equal(approvals, 1);
});

test('完全授权权限：点击和发送自动批准，无需风险审查', async () => {
  const actions = [], outputs = [decision('browser', 'click', { role: 'button', name: '提交' }), decision('desktop', 'sendText', { pid: 123, elementId: 'w0/1', text: '你好' }), answer('完成')];
  await runComputerAgent({ prompt: '操作', computerApprovalPolicy: 'full' }, {
    browser: { run: async action => { actions.push(action); return '完成'; } },
    desktop: { run: async action => { actions.push(action); return '{"inputCleared":true}'; } },
    chat: async request => { assert.ok(!request.outputSchema.properties.dangerous); assert.match(request.chatMessages[0].content, /all supported computer actions are approved automatically/); return outputs.shift(); },
    approve: async () => assert.fail('完全授权不应请求批准')
  });
  assert.deepEqual(actions, ['click', 'sendText']);
});

test('无效审批模式被拒绝；完全授权仍进行工具参数校验', async () => {
  await assert.rejects(runComputerAgent({ prompt: '操作', computerApprovalPolicy: 'unknown' }), /审批模式无效/);
  const result = await runComputerAgent({ prompt: '操作', computerApprovalPolicy: 'full' }, {
    desktop: { prepare: () => { throw new Error('无效控件'); }, run: async () => assert.fail('无效参数不得执行') },
    chat: async () => decision('desktop', 'press', { pid: 123, elementId: 'invalid' })
  });
  assert.match(result, /已停止连续的无效/);
});

test('AI 审查期间取消任务，不能进入审批或执行', async () => {
  const controller = new AbortController();
  await assert.rejects(runComputerAgent({ prompt: '点击', computerApprovalPolicy: 'assist' }, {
    signal: controller.signal, browser: { run: async () => assert.fail('取消后不得执行') },
    approve: async () => assert.fail('取消后不得审批'),
    chat: async request => {
      if (!request.outputSchema.properties.dangerous) return decision('browser', 'click', { role: 'button', name: '确定' });
      controller.abort(); return '{"dangerous":false,"reason":"普通操作"}';
    }
  }), { name: 'AbortError' });
});
