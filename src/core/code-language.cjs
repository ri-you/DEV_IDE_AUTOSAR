/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { assist, assistCapabilities, diagnostics } = require('./language-assist.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { LspClient } = require('./lsp-client.cjs');
const { families, detect } = require('../ui/language-services.js');
const { findProgram } = require('./project-runtime.cjs');
const { kotlinLib } = require('./kotlin.cjs');
const { windowsShimLine } = require('./commands.cjs');

// Node language servers run from real files outside ASAR. Their dependencies
// are unpacked as well, so child processes never depend on Electron's FS shim.
function packageFile(name, file) {
  return path.join(__dirname, '..', '..', 'node_modules', name, file).replace(/\.asar([\\/])/, '.asar.unpacked$1');
}
function sourceAllowed(filename, family) {
  const language = detect(filename);
  if (language?.family !== family) return false;
  return !filename.split(/[\\/]/).some(part => /^\.env(?:\.|$)|^(?:\.ssh|\.aws|\.git|\.svn|\.codex|\.agents)$/i.test(part));
}
async function serverLaunch({ family, root, env, nodeExecutable, python, buildDirectory }) {
  if (family === 'python') return { file: nodeExecutable, args: [packageFile('pyright', 'langserver.index.js'), '--stdio'], env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, settings: { python: { pythonPath: python, analysis: { autoSearchPaths: true, useLibraryCodeForTypes: true, diagnosticMode: 'openFilesOnly', typeCheckingMode: 'off' } } } };
  // Syntax-only startup results can stop at an import alias before the semantic
  // server is ready. Navigation must always wait for the full project graph.
  if (family === 'typescript') return { file: nodeExecutable, args: [packageFile('typescript-language-server', 'lib/cli.mjs'), '--stdio'], env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, initializationOptions: { disableAutomaticTypingAcquisition: true, tsserver: { path: packageFile('typescript', 'lib/tsserver.js'), useSyntaxServer: 'never' } }, settings: { typescript: { disableAutomaticTypeAcquisition: true }, javascript: { implicitProjectConfig: { checkJs: false } } } };
  const descriptor = families[family];
  if (!descriptor?.command) throw Error('当前文件尚未接入语言服务');
  const names = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''].map(extension => descriptor.command + extension) : [descriptor.command];
  const executable = await findProgram(names, env);
  if (family === 'kotlin' && !executable && await fs.stat(path.join(kotlinLib, 'studio-bundle.json')).catch(() => null)) {
    const file = await findProgram([process.platform === 'win32' ? 'java.exe' : 'java'], env);
    if (!file) throw Error('未找到 Java 运行环境，请配置 JDK');
    return { file, args: ['-DkotlinLanguageServer.version=1.3.13', '-cp', path.join(kotlinLib, '*'), 'org.javacs.kt.MainKt'], env, settings: {} };
  }
  if (!executable) throw Error(`未找到 ${descriptor.command}，请安装对应语言服务并将其加入 PATH`);
  const args = [...descriptor.args];
  if (family === 'cpp') {
    const directory = path.resolve(root, buildDirectory || 'build');
    if ((await fs.stat(path.join(directory, 'compile_commands.json')).catch(() => null))?.isFile()) args.push(`--compile-commands-dir=${directory}`);
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable)) return { file: env.ComSpec || env.COMSPEC || path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), args: ['/d', '/s', '/c', windowsShimLine(executable, args)], windowsVerbatimArguments: true, env, settings: {} };
  return { file: executable, args, env, settings: {} };
}
class CodeLanguageService {
  constructor(options) {
    Object.assign(this, options); this.label = families[this.family].label;
    this.version = 0; this.completions = new Map();
    this.documents = new Map(); this.external = new Map(); this.queue = Promise.resolve(); this.status = { state: 'idle', message: '' }; this.disposed = false;
  }
  publish(state, message = '') { this.status = { state, message, family: this.family, label: this.label }; if (!this.disposed) this.onStatus?.(this.status); }
  async start() {
    if (this.disposed) throw Error('语言服务已停止');
    if (this.failureAt && Date.now() - this.failureAt < 10000) throw this.lastError;
    if (!this.starting) this.starting = this.initialize().catch(error => { this.publish('error', error.message); this.failureAt = Date.now(); this.lastError = error; this.client?.close(); this.starting = null; throw error; });
    return this.starting;
  }
  async initialize() {
    this.publish('starting');
    this.root = await fs.realpath(this.root);
    const launch = await serverLaunch(this);
    if (this.disposed) throw Error('语言服务已停止');
    this.settings = launch.settings || {};
    const client = new LspClient({ ...launch, cwd: this.root, label: this.label,
      onNotification: (method, params) => {
        if (this.client !== client || this.disposed) return;
        if (method === 'textDocument/publishDiagnostics') diagnostics(this, params);
        if (method === '$/progress') this.publish(params.value?.kind === 'end' ? 'ready' : 'indexing', params.value?.message || '');
      },
      onRequest: async (method, params) => {
        if (method === 'workspace/configuration') return (params.items || []).map(item => item.section ? item.section.split('.').reduce((value, key) => value?.[key], this.settings) ?? null : this.settings);
        if (method === 'workspace/workspaceFolders') return [{ uri: pathToFileURL(this.root).href, name: path.basename(this.root) }];
        if (method === 'workspace/applyEdit') return { applied: false, failureReason: 'Navigation does not apply edits' };
        return null;
      },
      onExit: error => { if (this.client !== client) return; this.starting = null; this.documents.clear(); if (!this.disposed) this.publish('error', error.message); }
    });
    this.client = client;
    const response = await client.request('initialize', { processId: process.pid, rootUri: pathToFileURL(this.root).href, workspaceFolders: [{ uri: pathToFileURL(this.root).href, name: path.basename(this.root) }], clientInfo: { name: 'Local Code Studio', version: '0.15.0' }, initializationOptions: launch.initializationOptions || {}, capabilities: { general: { positionEncodings: ['utf-16'] }, offsetEncoding: ['utf-16'], workspace: { configuration: true, workspaceFolders: true }, textDocument: { ...assistCapabilities, definition: { linkSupport: true }, synchronization: { didSave: true } }, window: { workDoneProgress: true } } }, 60000);
    this.capabilities = response.capabilities || {};
    if (!response.capabilities?.definitionProvider && !response.capabilities?.completionProvider) throw Error(`${this.label} 服务未提供定义跳转能力`);
    client.notify('initialized', {}); client.notify('workspace/didChangeConfiguration', { settings: this.settings }); this.publish('ready');
  }
  async syncNow(project, documents) {
    await this.start();
    const files = new Map([...project.files].filter(([name]) => detect(name)?.family === this.family || /(?:^|\/)(?:pyproject\.toml|pyrightconfig\.json|tsconfig[^/]*\.json|jsconfig\.json|compile_commands\.json|Cargo\.toml|go\.mod|Package\.swift|pom\.xml|(?:build|settings)\.gradle(?:\.kts)?)$/.test(name)).map(([name, file]) => [name, file.hash]));
    if (this.knownFiles) {
      const changes = [];
      for (const [name, fingerprint] of files) if (this.knownFiles.get(name) !== fingerprint) changes.push({ uri: pathToFileURL(path.join(this.root, name)).href, type: this.knownFiles.has(name) ? 2 : 1 });
      for (const name of this.knownFiles.keys()) if (!files.has(name)) changes.push({ uri: pathToFileURL(path.join(this.root, name)).href, type: 3 });
      if (changes.length) this.client.notify('workspace/didChangeWatchedFiles', { changes });
    }
    this.knownFiles = files;
    const active = new Set(documents.map(document => pathToFileURL(path.join(this.root, document.path)).href));
    for (const uri of this.documents.keys()) if (!active.has(uri)) { this.client.notify('textDocument/didClose', { textDocument: { uri } }); this.documents.delete(uri); }
    for (const document of documents) {
      await project.resolve(document.path);
      const language = detect(document.path); if (language?.family !== this.family) throw Error('语言服务文档类型不匹配');
      const uri = pathToFileURL(path.join(this.root, document.path)).href, previous = this.documents.get(uri);
      if (previous?.text === document.text) continue;
      const version = ++this.version;
      if (!previous) this.client.notify('textDocument/didOpen', { textDocument: { uri, languageId: language.languageId, version, text: document.text } });
      else this.client.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text: document.text }] });
      this.documents.set(uri, { path: document.path, text: document.text, version });
    }
  }
  enqueue(run) { const result = this.queue.then(run); this.queue = result.catch(() => {}); return result; }
  sync(project, documents) { return this.enqueue(() => this.syncNow(project, documents)); }
  assist(project, input) { return assist.call(this, project, input); }
  definition(project, documents, relative, position) {
    return this.enqueue(async () => {
      await this.syncNow(project, documents);
      const value = await this.client.request('textDocument/definition', { textDocument: { uri: pathToFileURL(path.join(this.root, relative)).href }, position });
      const locations = Array.isArray(value) ? value : value ? [value] : [], results = [], seen = new Set();
      for (const location of locations.slice(0, 40)) {
        const uri = location.targetUri || location.uri, range = location.targetSelectionRange || location.range;
        if (!uri?.startsWith('file:') || !Number.isInteger(range?.start?.line) || !Number.isInteger(range?.start?.character) || range.start.line < 0 || range.start.character < 0) continue;
        const key = `${uri}:${range.start.line}:${range.start.character}`; if (seen.has(key)) continue; seen.add(key);
        const target = fileURLToPath(uri), name = path.relative(this.root, target).split(path.sep).join('/');
        if (!name.startsWith('../') && !path.isAbsolute(name)) {
          try { await project.resolve(name); results.push({ path: name, range }); continue; } catch {}
        }
        if (sourceAllowed(target, this.family)) {
          const token = crypto.createHash('sha256').update(uri).digest('hex').slice(0, 24);
          this.external.set(token, target); if (this.external.size > 500) this.external.delete(this.external.keys().next().value);
          results.push({ external: token, family: this.family, name: path.basename(target), range });
        }
      }
      return results;
    });
  }
  async source(token) {
    const target = this.external.get(token); if (!target || !sourceAllowed(target, this.family)) throw Error('此依赖源码尚未定位');
    const real = await fs.realpath(target);
    if (!sourceAllowed(real, this.family) || !(await fs.stat(real)).isFile() || (await fs.stat(real)).size > 2 * 1024 * 1024) throw Error('依赖源码格式或大小不受支持');
    const content = await fs.readFile(real, 'utf8'); if (content.includes('\0') || content.includes('\uFFFD')) throw Error('依赖源码不是有效的 UTF-8 文本'); return content;
  }
  close() { this.disposed = true; this.completions.clear(); this.documents.clear(); this.external.clear(); return this.client?.close() || Promise.resolve(); }
}
module.exports = { CodeLanguageService, serverLaunch, packageFile, sourceAllowed, kotlinLib };
