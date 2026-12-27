/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport, getDefaultEnvironment } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { SSEClientTransport } = require('@modelcontextprotocol/sdk/client/sse.js');
const { ListRootsRequestSchema, ToolListChangedNotificationSchema } = require('@modelcontextprotocol/sdk/types.js');
const { AjvJsonSchemaValidator } = require('@modelcontextprotocol/sdk/validation/ajv-provider.js');
const MCP_DEFAULTS_VERSION = 2;
const defaultMcpServers = () => ({
  'google-search': { type: 'stdio', command: 'npx', args: ['-y', '@mcp-server/google-search-mcp@latest'], env: {}, approval: 'ask', autoStart: false, setupHint: '无需 API Key；首次连接会通过内置 npm 下载搜索服务及浏览器组件，可能需要等待几分钟。' },
  'web-fetch': { type: 'stdio', command: 'uvx', args: ['--with', 'mcp<2', 'mcp-server-fetch'], env: { PYTHONIOENCODING: 'utf-8' }, approval: 'ask', autoStart: false, setupHint: '读取网页和在线文档；首次连接会通过内置 uvx 下载运行包。' },
  'project-files': { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'], env: {}, approval: 'ask', autoStart: false, setupHint: '通过 MCP Roots 自动访问当前打开的项目，无需填写操作系统路径。' }
});
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const isNpxCommand = command => ['npx', 'npx.cmd', 'npx.exe'].includes(path.basename(command || '').toLowerCase());
const runtimeCommandKind = command => {
  const name = path.basename(command || '').toLowerCase();
  if (['node', 'node.exe'].includes(name)) return 'node';
  if (['npm', 'npm.cmd', 'npm.exe'].includes(name)) return 'npm';
  if (['npx', 'npx.cmd', 'npx.exe'].includes(name)) return 'npx';
  if (['uv', 'uv.exe'].includes(name)) return 'uv';
  if (['uvx', 'uvx.exe'].includes(name)) return 'uvx';
  return null;
};
function startupFailureDetail(spec, errorMessage, stderr, timedOut, timeoutMs) {
  const runner = runtimeCommandKind(spec.command);
  const aborted = timedOut || /AbortError|operation was aborted|-32001/i.test(errorMessage);
  const closed = /Connection closed|-32000/i.test(errorMessage);
  const npmNotFound = /npm error code E404|404 Not Found[^\n]*registry\.npmjs/i.test(stderr);
  const fetchNpmName = /@modelcontextprotocol(?:%2f|\/)server-fetch/i.test(stderr);
  const playwrightInstall = /playwright install|Downloading (?:Chrome|Chromium)|Playwright Chromium/i.test(stderr);
  if (aborted && runner === 'npx') return `连接超时（${Math.ceil(timeoutMs / 1000)} 秒）。内置 npx 首次连接需要下载 npm 包，请确认网络可用后重试`;
  if (aborted && runner === 'uvx') return `连接超时（${Math.ceil(timeoutMs / 1000)} 秒）。内置 uvx 首次连接可能需要下载 Python 和服务器包，请确认网络可用后重试`;
  if (aborted) return `连接超时（${Math.ceil(timeoutMs / 1000)} 秒）。请检查 MCP Server 是否能正常启动`;
  if (closed && isNpxCommand(spec.command) && npmNotFound && fetchNpmName) return 'Fetch MCP 不是 npm 包。请将配置改为 command: "uvx"、args: ["mcp-server-fetch"]；软件会使用内置 uvx';
  if (closed && isNpxCommand(spec.command) && npmNotFound) return 'npm registry 中找不到配置的 MCP 包。请检查包名；部分 MCP Server 使用 uvx/Python，而不是 npx/npm';
  if (closed && isNpxCommand(spec.command) && playwrightInstall) return 'MCP 包正在安装 Playwright 浏览器，安装未完成。请确认网络可用并在下载完成后重试';
  if (closed && isNpxCommand(spec.command)) return 'npx 启动的 MCP 进程在握手前退出，请查看下方 npm 启动日志';
  return errorMessage;
}
function validateConfig(input) {
  if (!plain(input) || !plain(input.mcpServers) || Object.keys(input.mcpServers).length > 20 || JSON.stringify(input).length > 200000) throw new Error('请输入包含 mcpServers 的 JSON，最多 20 个服务器、200 KB');
  const servers = {};
  const dictionary = (value = {}, headers = false) => {
    if (!plain(value) || Object.keys(value).length > 80) throw new Error('env / headers 必须为字符串键值对象');
    for (const [key, val] of Object.entries(value)) {
      if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key) || typeof val !== 'string' || val.length > 8192 || /[\0\r\n]/.test(val) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('env / headers 配置无效');
      if (headers && /^(host|content-length|connection|mcp-session-id|mcp-protocol-version)$/i.test(key)) throw new Error('headers 包含由客户端管理的请求头');
    }
    return { ...value };
  };
  for (const [name, spec] of Object.entries(input.mcpServers)) {
    if (!/^[\w-]{1,64}$/.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name) || !plain(spec)) throw new Error('服务器名称仅支持字母、数字、下划线和横线（1–64 字符）');
    const type = spec.type || (spec.command ? 'stdio' : 'http');
    const approval = spec.approval || 'ask';
    if (!['ask', 'auto'].includes(approval)) throw new Error('approval 仅支持 ask 或 auto');
    if (spec.autoStart !== undefined && typeof spec.autoStart !== 'boolean') throw new Error('autoStart 必须为 true 或 false');
    const autoStart = spec.autoStart === true;
    if (spec.setupHint !== undefined && (typeof spec.setupHint !== 'string' || spec.setupHint.length > 500 || /[\0\r]/.test(spec.setupHint))) throw new Error('setupHint 必须是不超过 500 字符的文本');
    const setupHint = spec.setupHint || '';
    const timeoutSeconds = spec.timeoutSeconds;
    if (timeoutSeconds !== undefined && (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 600)) throw new Error('timeoutSeconds 必须为 5–600 的整数');
    if (type === 'stdio') {
      if (typeof spec.command !== 'string' || !spec.command.trim() || spec.command.length > 2048 || /[\0\r\n]/.test(spec.command)) throw new Error('command 必须是程序名或可执行文件路径');
      let command = spec.command.trim(), args = spec.args || [];
      if (!Array.isArray(args) || args.length > 100 || args.some(a => typeof a !== 'string' || a.length > 8192 || /[\0\r\n]/.test(a))) throw new Error('args 必须是独立参数的字符串数组');
      const legacyFetch = isNpxCommand(command) ? args.findIndex(arg => /^@modelcontextprotocol\/server-fetch(?:@(?:latest|\*))?$/i.test(arg)) : -1;
      if (legacyFetch >= 0) { command = 'uvx'; args = ['mcp-server-fetch', ...args.slice(legacyFetch + 1)]; }
      if (spec.cwd !== undefined && (typeof spec.cwd !== 'string' || !path.isAbsolute(spec.cwd) || /[\0\r\n]/.test(spec.cwd))) throw new Error('cwd 必须是本机的绝对目录路径');
      servers[name] = { type, command, args, env: dictionary(spec.env), ...(spec.cwd ? { cwd: spec.cwd } : {}), ...(timeoutSeconds ? { timeoutSeconds } : {}), ...(setupHint ? { setupHint } : {}), approval, autoStart };
    } else if (['http', 'streamable-http', 'sse'].includes(type)) {
      let url; try { url = new URL(spec.url); } catch { throw new Error('MCP 服务 URL 无效'); }
      if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) || url.username || url.password || url.hash || url.search) throw new Error('远程 MCP 使用 HTTPS；本机允许 HTTP。认证请使用 headers');
      servers[name] = { type: type === 'streamable-http' ? 'http' : type, url: url.href, headers: dictionary(spec.headers, true), ...(timeoutSeconds ? { timeoutSeconds } : {}), ...(setupHint ? { setupHint } : {}), approval, autoStart };
    } else throw new Error('type 支持 stdio、http（Streamable HTTP）或 sse');
  }
  const defaultsVersion = Number.isInteger(input.defaultsVersion) && input.defaultsVersion >= 0 ? input.defaultsVersion : 0;
  return { defaultsVersion, mcpServers: servers };
}
class McpConfigStore {
  constructor(directory) { this.file = path.join(directory, 'mcp-servers.json'); }
  async read() {
    let text;
    try { text = await fs.readFile(this.file, 'utf8'); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return this.write({ defaultsVersion: MCP_DEFAULTS_VERSION, mcpServers: defaultMcpServers() });
    }
    let config;
    try { config = validateConfig(JSON.parse(text)); }
    catch { throw new Error('MCP 配置已损坏，原文件未被覆盖'); }
    if (config.defaultsVersion >= MCP_DEFAULTS_VERSION) return config;
    const servers = { ...config.mcpServers };
    if (config.defaultsVersion === 1) {
      const brave = servers['web-search'];
      const isUnconfiguredDefault = brave?.command === 'npx'
        && brave.args?.includes('@brave/brave-search-mcp-server')
        && !brave.env?.BRAVE_API_KEY;
      if (isUnconfiguredDefault) {
        delete servers['web-search'];
        if (!servers['google-search']) servers['google-search'] = { ...defaultMcpServers()['google-search'], autoStart: brave.autoStart };
      }
      return this.write({ defaultsVersion: MCP_DEFAULTS_VERSION, mcpServers: servers });
    }
    return this.write({ defaultsVersion: MCP_DEFAULTS_VERSION, mcpServers: { ...defaultMcpServers(), ...servers } });
  }
  async write(input) {
    const config = validateConfig(input);
    const content = JSON.stringify(config, null, 2);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try { await fs.writeFile(temp, content, { mode: 0o600, flag: 'wx' }); await fs.rename(temp, this.file); await fs.chmod(this.file, 0o600); }
    finally { await fs.rm(temp, { force: true }).catch(() => {}); }
    return config;
  }
}
function summarize(result) {
  const parts = [];
  for (const block of result.content || []) {
    if (block.type === 'text') parts.push(block.text);
    else if (block.type === 'resource' && typeof block.resource?.text === 'string') parts.push(block.resource.text);
    else if (block.type === 'resource_link') parts.push(`资源链接：${block.uri}`);
    else parts.push(`[${block.type || '未知'} 内容未转为文本]`);
  }
  if (result.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  const full = parts.join('\n');
  return { isError: !!result.isError, output: full.slice(0, 20000), truncated: full.length > 20000 };
}
class McpManager {
  constructor({ store, root = () => null, onChange = () => {}, runtimeData = path.join(os.tmpdir(), 'local-code-studio-mcp-runtime'), runtimeDirectory = path.join(__dirname, '..', '..', 'build', 'runtime', `${process.platform}-${process.arch}`), nodeExecutable = process.execPath, stdioConnectTimeoutMs = 120000, packageRunnerConnectTimeoutMs = 600000, npxConnectTimeoutMs = packageRunnerConnectTimeoutMs, remoteConnectTimeoutMs = 20000 } = {}) {
    this.store = store; this.root = root; this.onChange = onChange; this.runtimeData = runtimeData; this.runtimeDirectory = runtimeDirectory; this.nodeExecutable = nodeExecutable; this.stdioConnectTimeoutMs = stdioConnectTimeoutMs; this.packageRunnerConnectTimeoutMs = npxConnectTimeoutMs; this.npxConnectTimeoutMs = npxConnectTimeoutMs; this.remoteConnectTimeoutMs = remoteConnectTimeoutMs; this.sessions = new Map(); this.config = { mcpServers: {} }; this.validator = new AjvJsonSchemaValidator();
  }
  async nodeShimDirectory() {
    if (!this.nodeShimPromise) this.nodeShimPromise = (async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-studio-node-'));
      if (process.platform === 'win32') await fs.writeFile(path.join(directory, 'node.cmd'), `@"${this.nodeExecutable}" %*\r\n`, { mode: 0o700 });
      else await fs.symlink(this.nodeExecutable, path.join(directory, 'node'));
      return directory;
    })();
    return this.nodeShimPromise;
  }
  bundledUv(command) {
    const executable = process.platform === 'win32' ? `${command}.exe` : command;
    return path.join(this.runtimeDirectory, executable);
  }
  async stdioLaunch(spec, env) {
    const kind = runtimeCommandKind(spec.command);
    if (kind === 'node') return { command: this.nodeExecutable, args: spec.args, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } };
    if (kind === 'npm' || kind === 'npx') {
      const npmRoot = path.dirname(require.resolve('npm/package.json'));
      const cli = path.join(npmRoot, 'bin', kind === 'npx' ? 'npx-cli.js' : 'npm-cli.js');
      const shim = await this.nodeShimDirectory();
      await fs.mkdir(path.join(this.runtimeData, 'npm-cache'), { recursive: true });
      return { command: this.nodeExecutable, args: [cli, ...spec.args], env: { ...env, ELECTRON_RUN_AS_NODE: '1', PATH: `${shim}${path.delimiter}${env.PATH || ''}`, npm_config_cache: path.join(this.runtimeData, 'npm-cache'), npm_node_execpath: this.nodeExecutable, npm_execpath: cli } };
    }
    if (kind === 'uv' || kind === 'uvx') {
      const command = this.bundledUv(kind);
      try { await fs.access(command); } catch { throw new Error(`当前安装包不包含 ${process.platform}-${process.arch} 的内置 ${kind} 运行时`); }
      const directories = { UV_CACHE_DIR: path.join(this.runtimeData, 'uv-cache'), UV_PYTHON_INSTALL_DIR: path.join(this.runtimeData, 'uv-python'), UV_TOOL_DIR: path.join(this.runtimeData, 'uv-tools'), UV_TOOL_BIN_DIR: path.join(this.runtimeData, 'uv-bin'), UV_PYTHON_NO_REGISTRY: '1' };
      await Promise.all(Object.values(directories).filter(value => path.isAbsolute(value)).map(directory => fs.mkdir(directory, { recursive: true })));
      return { command, args: spec.args, env: { ...env, ...directories } };
    }
    return { command: spec.command, args: spec.args, env };
  }
  async load() { if (!this.loading) this.loading = this.store.read().then(config => { this.config = config; }).catch(e => { this.loading = null; throw e; }); await this.loading; }
  status() {
    return Object.entries(this.config.mcpServers).map(([name, spec]) => {
      const session = this.sessions.get(name);
      return { name, type: spec.type, target: spec.url || spec.command, approval: spec.approval, autoStart: spec.autoStart, setupHint: spec.setupHint || '', state: session?.state || 'disconnected', error: session?.error || '', tools: (session?.tools || []).map(({ name, description }) => ({ name, description })) };
    });
  }
  changed() { this.onChange(this.status()); }
  async configure(input) {
    await this.load(); const config = validateConfig(input);
    await this.store.write(config);
    const connectionSpec = spec => { if (!spec) return spec; const { autoStart, ...rest } = spec; return rest; };
    for (const name of this.sessions.keys()) if (JSON.stringify(connectionSpec(this.config.mcpServers[name])) !== JSON.stringify(connectionSpec(config.mcpServers[name]))) { await this.disconnect(name); this.sessions.delete(name); }
    this.config = config; this.changed(); return this.status();
  }
  async setAutoStart(name, enabled) {
    await this.load();
    if (!this.config.mcpServers[name]) throw new Error('MCP Server 不存在');
    if (typeof enabled !== 'boolean') throw new Error('自动连接开关无效');
    const config = JSON.parse(JSON.stringify(this.config)); config.mcpServers[name].autoStart = enabled;
    return this.configure(config);
  }
  async startEnabled() {
    await this.load();
    const names = Object.entries(this.config.mcpServers).filter(([name, spec]) => spec.autoStart && !['connected', 'connecting'].includes(this.sessions.get(name)?.state)).map(([name]) => name);
    await Promise.allSettled(names.map(name => this.connect(name)));
    return this.status();
  }
  redact(name, message) {
    const spec = this.config.mcpServers[name]; let text = String(message);
    for (const value of [...Object.values(spec?.env || {}), ...Object.values(spec?.headers || {})]) {
      if (value.length > 2) { text = text.split(value).join('[已隐藏]'); const token = value.replace(/^Bearer\s+/i, ''); if (token) text = text.split(token).join('[已隐藏]'); }
    }
    return text.slice(0, 1000);
  }
  async connect(name) {
    await this.load(); const spec = this.config.mcpServers[name]; if (!spec) throw new Error('MCP Server 不存在');
    await this.disconnect(name);
    const client = new Client({ name: 'local-code-studio', version: '0.10.1' }, { capabilities: { roots: { listChanged: true } } });
    client.setRequestHandler(ListRootsRequestSchema, () => ({ roots: this.root() ? [{ uri: pathToFileURL(this.root()).href, name: path.basename(this.root()) }] : [] }));
    let transport, stderr = '';
    if (spec.type === 'stdio') {
      const env = { ...getDefaultEnvironment(), ...spec.env };
      if (process.platform !== 'win32') env.PATH = `${env.PATH || '/usr/bin:/bin'}:/opt/homebrew/bin:/usr/local/bin`;
      else { const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH'); if (!env.PATH) env.PATH = process.env[pathKey] || ''; }
      const launch = await this.stdioLaunch(spec, env);
      transport = new StdioClientTransport({ command: launch.command, args: launch.args, cwd: spec.cwd || this.root() || undefined, env: launch.env, stderr: 'pipe', maxBufferSize: 2 * 1024 * 1024 });
      transport.stderr?.setEncoding('utf8');
      transport.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    } else {
      const url = new URL(spec.url);
      const guardedFetch = (input, init = {}) => {
        const target = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
        if (target.origin !== url.origin) throw new Error('MCP 拒绝跨站发送认证信息');
        const signal = init.method === 'DELETE' ? AbortSignal.any([AbortSignal.timeout(3000), ...(init.signal ? [init.signal] : [])]) : init.signal;
        return fetch(input, { ...init, signal, redirect: 'error' });
      };
      const options = { requestInit: { headers: spec.headers }, fetch: guardedFetch };
      transport = spec.type === 'sse' ? new SSEClientTransport(url, options) : new StreamableHTTPClientTransport(url, options);
    }
    const session = { client, transport, state: 'connecting', tools: [], error: '' }; this.sessions.set(name, session); this.changed();
    client.onclose = () => { session.state = 'disconnected'; session.tools = []; this.changed(); };
    client.onerror = error => { session.error = this.redact(name, error.message); this.changed(); };
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => this.refresh(name).catch(error => { session.error = this.redact(name, error.message); this.changed(); }));
    const runner = runtimeCommandKind(spec.command);
    const timeoutMs = spec.timeoutSeconds ? spec.timeoutSeconds * 1000 : spec.type === 'stdio' && ['npx', 'uvx'].includes(runner) ? this.packageRunnerConnectTimeoutMs : spec.type === 'stdio' ? this.stdioConnectTimeoutMs : this.remoteConnectTimeoutMs;
    let timedOut = false;
    const deadline = new AbortController(), timer = setTimeout(() => { timedOut = true; deadline.abort(); transport.close().catch(() => {}); }, timeoutMs);
    try {
      await client.connect(transport, { signal: deadline.signal, timeout: timeoutMs });
      deadline.signal.throwIfAborted(); session.state = 'connected'; await this.refresh(name); session.error = ''; this.changed(); return this.status();
    } catch (error) {
      await client.close().catch(() => {}); session.state = 'error';
      // A short-lived stdio process can close the protocol before its final npm/node
      // diagnostics have drained from stderr. Give that pipe one event-loop turn so
      // the UI reports the useful startup failure instead of only "Connection closed".
      if (spec.type === 'stdio' && !stderr.trim()) await new Promise(resolve => setTimeout(resolve, 150));
      const detail = startupFailureDetail(spec, error.message, stderr, timedOut, timeoutMs);
      const logs = stderr.trim() ? `\n启动日志：${stderr.trim()}` : '';
      session.error = this.redact(name, detail + logs); this.changed(); throw new Error(`MCP ${name} 连接失败：${session.error}`);
    } finally { clearTimeout(timer); }
  }
  async refresh(name) {
    const session = this.sessions.get(name); if (session?.state !== 'connected') throw new Error('MCP 尚未连接');
    const tools = [], cursors = new Set(); let cursor;
    if (!session.client.getServerCapabilities()?.tools) { session.tools = []; this.changed(); return this.status(); }
    do {
      const result = await session.client.listTools(cursor ? { cursor } : {}, { timeout: 10000 });
      tools.push(...result.tools); if (tools.length > 200) throw new Error('单个 MCP Server 最多加载 200 个工具');
      cursor = result.nextCursor; if (cursor && cursors.has(cursor)) throw new Error('MCP 工具列表分页重复'); cursors.add(cursor);
    } while (cursor);
    session.tools = tools; this.changed(); return this.status();
  }
  catalog() {
    const entries = []; let size = 0;
    for (const [server, session] of this.sessions) if (session.state === 'connected') for (const tool of session.tools) {
      const entry = { server, tool: tool.name, description: (tool.description || '').slice(0, 1500), inputSchema: tool.inputSchema };
      const length = JSON.stringify(entry).length; if (size + length > 30000) continue;
      entries.push(entry); size += length;
    }
    return entries;
  }
  async call(server, toolName, args, { signal, approve = async () => false, onEvent = () => {} } = {}) {
    const session = this.sessions.get(server), spec = this.config.mcpServers[server];
    const tool = session?.state === 'connected' && session.tools.find(t => t.name === toolName);
    if (!tool) throw new Error('MCP 工具不存在或服务器未连接');
    if (!plain(args) || JSON.stringify(args).length > 16000) throw new Error('MCP 参数必须是 JSON 对象且不超过 16 KB');
    const validation = this.validator.getValidator(tool.inputSchema)(args);
    if (!validation.valid) throw new Error(`MCP 工具参数不符合 Schema：${validation.errorMessage || '校验失败'}`);
    signal?.throwIfAborted();
    const id = randomUUID(); onEvent({ type: 'mcp-start', id, server, tool: toolName, awaitingApproval: spec.approval !== 'auto' });
    let result;
    try {
      if (spec.approval !== 'auto' && !(await approve({ server, tool: toolName, arguments: args }))) result = { skipped: true, output: '用户未允许调用此 MCP 工具' };
      else { signal?.throwIfAborted(); result = summarize(await session.client.callTool({ name: toolName, arguments: args }, undefined, { signal, timeout: 60000 })); }
    } catch (error) { result = { isError: true, cancelled: !!signal?.aborted, output: this.redact(server, error.message) }; }
    result.output = this.redactOutput(server, result.output);
    onEvent({ type: 'mcp-end', id, server, tool: toolName, result }); return result;
  }
  redactOutput(server, output) { // Preserve the output budget while masking configured credentials.
    const spec = this.config.mcpServers[server]; let text = output;
    for (const value of [...Object.values(spec?.env || {}), ...Object.values(spec?.headers || {})]) if (value.length > 2) { text = text.split(value).join('[已隐藏]'); text = text.split(value.replace(/^Bearer\s+/i, '')).join('[已隐藏]'); }
    return text;
  }
  async rootsChanged() { await Promise.allSettled([...this.sessions.values()].filter(s => s.state === 'connected').map(s => s.client.sendRootsListChanged())); }
  async disconnect(name) {
    const session = this.sessions.get(name);
    if (session) {
      if (session.transport.terminateSession) await session.transport.terminateSession().catch(() => {});
      await session.client.close().catch(() => {}); session.state = 'disconnected'; session.tools = []; session.error = '';
    }
    this.changed();
  }
  async close() {
    await Promise.allSettled([...this.sessions.keys()].map(name => this.disconnect(name)));
    if (this.nodeShimPromise) await fs.rm(await this.nodeShimPromise, { recursive: true, force: true }).catch(() => {});
    this.nodeShimPromise = null;
  }
}
module.exports = { McpManager, McpConfigStore, validateConfig, summarize, isNpxCommand, runtimeCommandKind, startupFailureDetail, defaultMcpServers, MCP_DEFAULTS_VERSION };
