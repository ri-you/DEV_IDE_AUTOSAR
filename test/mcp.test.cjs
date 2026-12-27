/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const { McpManager, McpConfigStore, validateConfig, isNpxCommand, runtimeCommandKind, startupFailureDetail } = require('../src/core/mcp.cjs');
const { Project } = require('../src/core/project.cjs');
const { runAgent } = require('../src/core/agent.cjs');
const execFileAsync = promisify(execFile);
async function setup(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-client-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new McpConfigStore(root), manager = new McpManager({ store, root: () => root, ...options });
  t.after(() => manager.close());
  return { root, store, manager };
}
const local = root => ({ type: 'stdio', command: process.execPath, args: [path.join(__dirname, 'fixtures/mcp-server.cjs')], env: { MCP_TEST_ROOT: root }, approval: 'auto' });
test('new and existing MCP configs receive common defaults once without restoring deleted entries', async t => {
  const { root, store } = await setup(t);
  const fresh = await store.read();
  assert.equal(fresh.defaultsVersion, 2);
  assert.deepEqual(Object.keys(fresh.mcpServers), ['google-search', 'web-fetch', 'project-files']);
  assert.deepEqual(fresh.mcpServers['web-fetch'].args, ['--with', 'mcp<2', 'mcp-server-fetch']);
  assert.equal(fresh.mcpServers['project-files'].autoStart, false);
  delete fresh.mcpServers['google-search']; await store.write(fresh);
  assert.equal((await store.read()).mcpServers['google-search'], undefined);

  const legacyDirectory = path.join(root, 'legacy'); await fs.mkdir(legacyDirectory);
  const legacyStore = new McpConfigStore(legacyDirectory);
  await fs.writeFile(legacyStore.file, JSON.stringify({ mcpServers: { custom: local(root) } }));
  const migrated = await legacyStore.read();
  assert.ok(migrated.mcpServers.custom); assert.ok(migrated.mcpServers['web-fetch']); assert.equal(migrated.defaultsVersion, 2);
});
test('version 1 Brave default migrates to the prior keyless Google search without overwriting configured Brave', async t => {
  const { root } = await setup(t);
  const migrate = async (name, key) => {
    const directory = path.join(root, name); await fs.mkdir(directory);
    const store = new McpConfigStore(directory);
    await fs.writeFile(store.file, JSON.stringify({ defaultsVersion: 1, mcpServers: { 'web-search': { command: 'npx', args: ['-y', '@brave/brave-search-mcp-server', '--transport', 'stdio'], env: { BRAVE_API_KEY: key }, autoStart: true } } }));
    return store.read();
  };
  const empty = await migrate('empty', '');
  assert.equal(empty.defaultsVersion, 2);
  assert.equal(empty.mcpServers['web-search'], undefined);
  assert.deepEqual(empty.mcpServers['google-search'].args, ['-y', '@mcp-server/google-search-mcp@latest']);
  assert.equal(empty.mcpServers['google-search'].autoStart, true);
  const configured = await migrate('configured', 'secret');
  assert.equal(configured.mcpServers['google-search'], undefined);
  assert.equal(configured.mcpServers['web-search'].env.BRAVE_API_KEY, 'secret');
});
test('MCP configuration validates transports, arguments and sensitive header placement', () => {
  assert.equal(validateConfig({ mcpServers: { demo: { command: 'npx', args: ['-y', 'server'] } } }).mcpServers.demo.type, 'stdio');
  assert.equal(validateConfig({ mcpServers: { demo: { command: 'node', autoStart: true } } }).mcpServers.demo.autoStart, true);
  assert.equal(validateConfig({ mcpServers: { demo: { command: 'npx', args: ['server'], timeoutSeconds: 300 } } }).mcpServers.demo.timeoutSeconds, 300);
  for (const config of [{ mcpServers: { bad: { url: 'http://remote.example/mcp' } } }, { mcpServers: { bad: { command: 'node', args: 'server.js' } } }, { mcpServers: { bad: { url: 'https://example.com/mcp?token=secret' } } }, { mcpServers: { bad: { command: 'node', timeoutSeconds: 2 } } }, { mcpServers: { bad: { command: 'node', autoStart: 'yes' } } }]) assert.throws(() => validateConfig(config));
});
test('legacy npm Fetch MCP configs automatically migrate to bundled uvx', async t => {
  const input = { mcpServers: { fetch: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-fetch@latest', '--ignore-robots-txt'], approval: 'auto', autoStart: true } } };
  const migrated = validateConfig(input).mcpServers.fetch;
  assert.equal(migrated.command, 'uvx');
  assert.deepEqual(migrated.args, ['mcp-server-fetch', '--ignore-robots-txt']);
  assert.equal(migrated.approval, 'auto');
  assert.equal(migrated.autoStart, true);
  const { store } = await setup(t);
  await store.write(input);
  assert.deepEqual((await store.read()).mcpServers.fetch.args, ['mcp-server-fetch', '--ignore-robots-txt']);
});
test('npx commands receive a longer first-download window without special-casing a server', async t => {
  assert.equal(isNpxCommand('npx'), true);
  assert.equal(isNpxCommand('npx.cmd'), true);
  assert.equal(isNpxCommand('node'), false);
  const { manager } = await setup(t);
  assert.equal(manager.npxConnectTimeoutMs, 600000);
  assert.equal(manager.packageRunnerConnectTimeoutMs, 600000);
});
test('bundled runtime names are recognized across macOS and Windows command forms', () => {
  for (const [command, expected] of [['node', 'node'], ['node.exe', 'node'], ['npm.cmd', 'npm'], ['npx.exe', 'npx'], ['uv', 'uv'], ['uvx.exe', 'uvx']]) assert.equal(runtimeCommandKind(command), expected);
  assert.equal(runtimeCommandKind('/custom/bin/server'), null);
});
test('bundled node, npx and uvx launch without resolving an operating-system runtime', async t => {
  const { root, manager } = await setup(t);
  await manager.configure({ mcpServers: { local: { ...local(root), command: 'node' } } });
  await manager.connect('local');
  assert.equal(manager.status()[0].tools.length, 5);

  const npx = await manager.stdioLaunch({ command: 'npx', args: ['--version'] }, { PATH: '' });
  assert.equal(npx.command, process.execPath);
  assert.match(npx.args[0], /npm[/\\]bin[/\\]npx-cli\.js$/);
  assert.equal(npx.env.ELECTRON_RUN_AS_NODE, '1');
  assert.match(npx.env.npm_config_cache, /npm-cache$/);
  const npxResult = await execFileAsync(npx.command, npx.args, { env: npx.env });
  assert.match(npxResult.stdout, /^11\.19\.1\s*$/);

  const uvx = await manager.stdioLaunch({ command: 'uvx', args: ['--version'] }, { PATH: '' });
  assert.equal(uvx.command, manager.bundledUv('uvx'));
  assert.match(uvx.env.UV_PYTHON_INSTALL_DIR, /uv-python$/);
  const uvxResult = await execFileAsync(uvx.command, uvx.args, { env: uvx.env });
  assert.match(uvxResult.stdout, /^uvx 0\.12\.15/);
});
test('npx and its node shim use the configured background Node executable', async t => {
  const { manager } = await setup(t, { nodeExecutable: process.execPath });
  const launch = await manager.stdioLaunch({ command: 'npx', args: ['--version'] }, { PATH: '' });
  assert.equal(launch.command, process.execPath);
  assert.equal(launch.env.npm_node_execpath, process.execPath);
  if (process.platform !== 'win32') assert.equal(await fs.readlink(path.join(launch.env.PATH.split(path.delimiter)[0], 'node')), process.execPath);
});
test('npx E404 explains a missing package or wrong runtime instead of suggesting Playwright', () => {
  const detail = startupFailureDetail({ command: 'npx' }, 'MCP error -32000: Connection closed', 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/example', false, 600000);
  assert.match(detail, /找不到配置的 MCP 包/);
  assert.match(detail, /uvx\/Python/);
  assert.doesNotMatch(detail, /Playwright/);
  const fetch = startupFailureDetail({ command: 'npx' }, 'MCP error -32000: Connection closed', 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@modelcontextprotocol%2fserver-fetch', false, 600000);
  assert.match(fetch, /command: "uvx"/);
  assert.match(fetch, /mcp-server-fetch/);
});
test('auto-start state persists, reconnects enabled servers and toggles without dropping a live session', async t => {
  const { root, store, manager } = await setup(t);
  await manager.configure({ mcpServers: { enabled: { ...local(root), autoStart: true }, manual: { ...local(root), autoStart: false } } });
  await manager.startEnabled();
  assert.equal(manager.status().find(server => server.name === 'enabled').state, 'connected');
  assert.equal(manager.status().find(server => server.name === 'manual').state, 'disconnected');
  await manager.setAutoStart('enabled', false);
  assert.equal(manager.status().find(server => server.name === 'enabled').state, 'connected');
  assert.equal((await store.read()).mcpServers.enabled.autoStart, false);
});
test('MCP configs save locally and restore credentials; corrupted config is preserved', async t => {
  const { store } = await setup(t), input = { mcpServers: { remote: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer secret-token' } } } };
  await store.write(input); assert.ok((await fs.readFile(store.file, 'utf8')).includes('secret-token'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(store.file)).mode & 0o777, 0o600);
  assert.equal((await store.read()).mcpServers.remote.headers.Authorization, 'Bearer secret-token');
  await fs.writeFile(store.file, 'broken'); await assert.rejects(store.read(), /已损坏/);
});
test('real stdio MCP handshake, pagination, roots, calls, denial, errors and cleanup', async t => {
  const { root, manager } = await setup(t);
  await manager.configure({ mcpServers: { local: { ...local(root), approval: 'ask' } } });
  await manager.connect('local'); assert.equal(manager.status()[0].tools.length, 5);
  assert.equal(manager.catalog().length, 5);
  let denied = await manager.call('local', 'echo', { message: 'hello' }); assert.equal(denied.skipped, true);
  const events = [];
  const success = await manager.call('local', 'echo', { message: '你好' }, { approve: async () => true, onEvent: event => events.push(event) });
  assert.equal(success.output, 'MCP echo: 你好'); assert.equal(events.at(-1).type, 'mcp-end');
  await assert.rejects(manager.call('local', 'echo', {}), /Schema/);
  assert.equal((await manager.call('local', 'fail', { message: 'bad' }, { approve: async () => true })).isError, true);
  assert.match((await manager.call('local', 'roots', { message: '' }, { approve: async () => true })).output, /file:\/\//);
  const signal = AbortSignal.timeout(50);
  const cancelled = await manager.call('local', 'slow', { message: '' }, { signal, approve: async () => true }); assert.equal(cancelled.cancelled, true);
  await manager.disconnect('local'); assert.equal(manager.status()[0].state, 'disconnected'); assert.equal(manager.catalog().length, 0);
});
test('stdio MCP allows slow first startup and reports a clear connection timeout', async t => {
  const slow = await setup(t, { stdioConnectTimeoutMs: 1000 });
  await slow.manager.configure({ mcpServers: { delayed: { ...local(slow.root), env: { MCP_TEST_ROOT: slow.root, MCP_TEST_DELAY: '120' } } } });
  await slow.manager.connect('delayed'); assert.equal(slow.manager.status()[0].state, 'connected');

  const timeout = await setup(t, { stdioConnectTimeoutMs: 50 });
  await timeout.manager.configure({ mcpServers: { delayed: { ...local(timeout.root), env: { MCP_TEST_ROOT: timeout.root, MCP_TEST_DELAY: '500' } } } });
  await assert.rejects(timeout.manager.connect('delayed'), /连接超时（1 秒）/);
  assert.match(timeout.manager.status()[0].error, /MCP Server 是否能正常启动/);
});
test('package runner timeouts explain the matching bundled runtime', () => {
  assert.match(startupFailureDetail({ command: 'npx' }, 'AbortError', '', true, 600000), /内置 npx.*npm 包/);
  assert.match(startupFailureDetail({ command: 'uvx' }, 'AbortError', '', true, 600000), /内置 uvx.*Python/);
});
test('real Streamable HTTP MCP sends configured auth and handles tool results', async t => {
  const { manager } = await setup(t);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID });
  const server = new Server({ name: 'http-test', version: '1' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [{ name: 'ping', inputSchema: { type: 'object' } }] }));
  server.setRequestHandler(CallToolRequestSchema, () => ({ content: [{ type: 'text', text: 'pong' }] }));
  await server.connect(transport);
  let terminated = false;
  const host = http.createServer((req, res) => { if (req.method === 'DELETE') terminated = true; if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401).end(); return; } transport.handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500).end(); }); });
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await manager.close(); await server.close(); host.closeAllConnections(); await new Promise(resolve => host.close(resolve)); });
  await manager.configure({ mcpServers: { remote: { type: 'http', url: `http://127.0.0.1:${host.address().port}/mcp`, headers: { Authorization: 'Bearer test-token' }, approval: 'auto' } } });
  await manager.connect('remote'); assert.equal((await manager.call('remote', 'ping', {})).output, 'pong');
  await manager.disconnect('remote'); assert.equal(terminated, true);
});
test('agent consumes MCP output, refreshes changed code and reads it before generating edits', async t => {
  const { root, manager } = await setup(t); await fs.writeFile(path.join(root, 'index.js'), 'const value = 1;\n');
  await manager.configure({ mcpServers: { local: local(root) } }); await manager.connect('local');
  const project = new Project(root); await project.scan(); let round = 0;
  const result = await runAgent(project, { prompt: 'change value', mode: 'edit', selected: [] }, {
    mcpTools: manager.catalog(), executeMcp: (...args) => manager.call(...args),
    chat: async request => {
      if (request.outputSchema?.properties.done) {
        round++;
        if (round === 1) return JSON.stringify({ taskType: 'edit', done: false, reason: 'MCP 修改', actions: [{ type: 'mcp', server: 'local', tool: 'rewrite', argumentsJson: '{"message":"update"}' }] });
        if (round === 2) { assert.match(request.chatMessages[1].content, /MCP rewrite/); return JSON.stringify({ taskType: 'edit', done: false, reason: '读取最新代码', actions: [{ type: 'read', path: 'index.js' }] }); }
        return JSON.stringify({ taskType: 'edit', done: true, reason: '完成', actions: [] });
      }
      assert.match(request.chatMessages[1].content, /value = 2/);
      return JSON.stringify({ summary: 'change to 3', changes: [{ path: 'index.js', action: 'replace', search: 'value = 2', replace: 'value = 3' }] });
    }
  });
  assert.match(result.changes[0].diff, /value = 3/);
});
test('legacy SSE MCP authenticates both event stream and message requests', async t => {
  const { manager } = await setup(t);
  const { SSEServerTransport } = require('@modelcontextprotocol/sdk/server/sse.js');
  const server = new Server({ name: 'sse-test', version: '1' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [{ name: 'ping', inputSchema: { type: 'object' } }] }));
  server.setRequestHandler(CallToolRequestSchema, () => ({ content: [{ type: 'text', text: 'sse pong' }] }));
  let transport;
  const host = http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer sse-token') { res.writeHead(401).end(); return; }
    try {
      if (req.method === 'GET') { transport = new SSEServerTransport('/messages', res); await server.connect(transport); }
      else await transport.handlePostMessage(req, res);
    } catch { if (!res.headersSent) res.writeHead(500).end(); }
  });
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await manager.close(); await server.close(); host.closeAllConnections(); await new Promise(resolve => host.close(resolve)); });
  await manager.configure({ mcpServers: { legacy: { type: 'sse', url: `http://127.0.0.1:${host.address().port}/sse`, headers: { Authorization: 'Bearer sse-token' }, approval: 'auto' } } });
  await manager.connect('legacy'); assert.equal((await manager.call('legacy', 'ping', {})).output, 'sse pong');
});
test('stdio launch failure leaves no callable tools and preserves the error for UI', async t => {
  const { manager } = await setup(t);
  await manager.configure({ mcpServers: { bad: { command: 'nonexistent-mcp-test-executable' } } });
  await assert.rejects(manager.connect('bad'), /连接失败/);
  assert.equal(manager.status()[0].state, 'error'); assert.equal(manager.catalog().length, 0);
});
test('stdio process exit reports its startup diagnostics instead of only Connection closed', async t => {
  const { root, manager } = await setup(t);
  await manager.configure({ mcpServers: { bad: { ...local(root), env: { MCP_TEST_ROOT: root, MCP_TEST_EXIT_MESSAGE: '1' } } } });
  await assert.rejects(manager.connect('bad'), /Playwright Chromium download was interrupted/);
  assert.match(manager.status()[0].error, /Playwright Chromium download was interrupted/);
});
