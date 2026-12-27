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
const { discoverRuntimes, projectRuntime, javaRequirement } = require('./project-runtime.cjs');

const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 24);
async function javaRelease(home) {
  try { const text = await fs.readFile(path.join(home, 'release'), 'utf8'); return Number(text.match(/JAVA_VERSION="(?:1\.)?(\d+)/)?.[1] || 0); } catch { return 0; }
}
async function serverJdk(root, runtime, env) {
  const found = await discoverRuntimes(root, env);
  const candidates = [...new Set([runtime.javaHome && path.resolve(root, runtime.javaHome), ...found.java.map(item => item.path)].filter(Boolean))];
  for (const home of candidates) if (await javaRelease(home) >= 21) return home;
  throw Error('Java 代码跳转需要 JDK 21 或更高版本来运行语言服务；工程仍可使用较低版本 JDK');
}
class JavaLanguageService {
  constructor({ root, directory, serverDirectory, runtime, env, onStatus = () => {}, onDiagnostics = () => {} }) {
    Object.assign(this, { root, directory, serverDirectory, runtime, env, onStatus, onDiagnostics });
    this.version = 0; this.completions = new Map();
    this.documents = new Map(); this.external = new Map(); this.queue = Promise.resolve(); this.disposed = false;
    this.status = { state: 'idle', message: '' };
  }
  publish(state, message = '') { this.status = { state, message }; if (!this.disposed) this.onStatus(this.status); }
  async start() {
    if (this.disposed) throw Error('Java 语言服务已停止');
    if (!this.starting) this.starting = this.initialize().catch(error => { this.publish('error', error.message); this.client?.close(); this.starting = null; throw error; });
    return this.starting;
  }
  async initialize() {
    this.publish('starting', '正在启动 Java 语言服务');
    const launcher = (await fs.readdir(path.join(this.serverDirectory, 'plugins')).catch(() => [])).find(name => /^org\.eclipse\.equinox\.launcher_[\d.].*\.jar$/.test(name));
    if (!launcher) throw Error('Java 语言服务组件缺失，请运行 npm run prepare:java 后重启工具');
    const home = await serverJdk(this.root, this.runtime, this.env);
    const compiler = await projectRuntime(this.root, this.runtime, this.env, { strict: false, javaRequired: true });
    const projectHome = compiler.env.JAVA_HOME || home;
    const major = await javaRelease(projectHome), required = await javaRequirement(this.root);
    const sourceVersion = required?.version || major;
    let sourcePaths = [];
    for (const name of ['src/main/java', 'src/test/java']) if ((await fs.stat(path.join(this.root, name)).catch(() => null))?.isDirectory()) sourcePaths.push(name);
    if (!sourcePaths.length) sourcePaths = [(await fs.stat(path.join(this.root, 'src')).catch(() => null))?.isDirectory() ? 'src' : '.'];
    const javaName = version => version <= 8 ? `JavaSE-1.${version}` : `JavaSE-${version}`;
    this.settings = { java: { home: projectHome, autobuild: { enabled: true }, configuration: { updateBuildConfiguration: 'automatic', runtimes: [{ name: javaName(major), path: projectHome, default: true }] }, project: { sourcePaths, referencedLibraries: ['lib/**/*.jar'], sourceVersion: String(sourceVersion) }, import: { gradle: { java: { home: projectHome }, wrapper: { enabled: true } } }, errors: { incompleteClasspath: { severity: 'ignore' } } } };
    const gradle = this.settings.java.import.gradle;
    if (this.runtime.gradleJavaHome) gradle.java.home = path.resolve(this.root, this.runtime.gradleJavaHome);
    if (this.runtime.gradleHome) gradle.home = path.resolve(this.root, this.runtime.gradleHome);
    if (this.runtime.gradleUserHome) gradle.user = { home: path.resolve(this.root, this.runtime.gradleUserHome) };
    if (this.runtime.mavenSettings) this.settings.java.configuration.maven = { userSettings: path.resolve(this.root, this.runtime.mavenSettings) };
    const work = path.join(this.directory, hash(this.root)); await fs.mkdir(work, { recursive: true });
    const platformConfig = process.platform === 'darwin' ? process.arch === 'arm64' ? 'config_mac_arm' : 'config_mac' : process.platform === 'win32' ? 'config_win' : process.arch === 'arm64' ? 'config_linux_arm' : 'config_linux';
    const configuration = path.join(work, 'configuration');
    await fs.mkdir(configuration, { recursive: true });
    // Equinox must write its state to application data, never bundled resources.
    await fs.copyFile(path.join(this.serverDirectory, platformConfig, 'config.ini'), path.join(configuration, 'config.ini'));
    const environment = { ...this.env, JAVA_HOME: home };
    for (const key of ['CLIENT_PORT', 'CLIENT_HOST', 'CLIENT_CONNECTION', 'CLIENT_PIPE', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS']) delete environment[key];
    if (this.disposed) throw Error('Java 语言服务已停止');
    const client = new LspClient({ file: path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'), cwd: this.root, env: environment,
      args: ['-Declipse.application=org.eclipse.jdt.ls.core.id1', '-Dosgi.bundles.defaultStartLevel=4', '-Declipse.product=org.eclipse.jdt.ls.core.product', `-Dosgi.install.area=${pathToFileURL(this.serverDirectory + path.sep).href}`, '-Dlog.level=WARNING', '-Xms128m', '-Xmx1G', '--add-modules=ALL-SYSTEM', '--add-opens', 'java.base/java.util=ALL-UNNAMED', '--add-opens', 'java.base/java.lang=ALL-UNNAMED', '-jar', path.join(this.serverDirectory, 'plugins', launcher), '-configuration', configuration, '-data', path.join(work, 'workspace')],
      onNotification: (method, params) => {
        if (this.client !== client || this.disposed) return;
        if (method === 'textDocument/publishDiagnostics') diagnostics(this, params);
        if (method === 'language/status') {
          if (params.type === 'ServiceReady' || params.type === 'Started') this.publish('ready', 'Java 语言服务已就绪');
          else this.publish('indexing', params.message || '正在分析 Java 工程');
        }
        if (method === '$/progress' && params.value?.message) this.publish('indexing', params.value.message);
      },
      onRequest: async (method, params) => {
        if (method === 'workspace/configuration') return (params.items || []).map(item => item.section ? item.section.split('.').reduce((value, key) => value?.[key], this.settings) ?? null : this.settings);
        if (method === 'workspace/workspaceFolders') return [{ uri: pathToFileURL(this.root).href, name: path.basename(this.root) }];
        if (method === 'workspace/applyEdit') return { applied: false, failureReason: 'Navigation does not apply workspace edits' };
        return null;
      },
      onExit: error => { if (this.client !== client) return; if (!this.disposed && this.status.state !== 'error') this.publish('error', error.message); this.starting = null; this.documents.clear(); }
    });
    this.client = client;
    const response = await this.client.request('initialize', { processId: process.pid, rootUri: pathToFileURL(this.root).href, workspaceFolders: [{ uri: pathToFileURL(this.root).href, name: path.basename(this.root) }], capabilities: { workspace: { configuration: true, workspaceFolders: true, didChangeWatchedFiles: { dynamicRegistration: true } }, textDocument: {
      ...assistCapabilities, definition: { linkSupport: true }, synchronization: { didSave: true } }, window: { workDoneProgress: true } }, initializationOptions: { settings: this.settings, extendedClientCapabilities: { classFileContentsSupport: true, progressReportProvider: false } }, clientInfo: { name: 'Local Code Studio', version: '0.15.0' } }, 90000);
    this.capabilities = response.capabilities || {};
    if (!response.capabilities?.definitionProvider && !response.capabilities?.completionProvider) throw Error('Java 语言服务未提供定义跳转能力');
    this.client.notify('initialized', {}); this.client.notify('workspace/didChangeConfiguration', { settings: this.settings });
    this.publish('ready', 'Java 语言服务已就绪');
  }
  async syncNow(project, documents) {
    await this.start();
    const files = new Map([...project.files].filter(([name]) => /\.java$|(?:^|\/)(?:pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?)$/i.test(name)).map(([name, file]) => [name, file.hash]));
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
      const uri = pathToFileURL(path.join(this.root, document.path)).href, previous = this.documents.get(uri);
      if (previous?.text === document.text) continue;
      const version = ++this.version;
      if (!previous) this.client.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'java', version, text: document.text } });
      else this.client.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text: document.text }] });
      this.documents.set(uri, { path: document.path, text: document.text, version });
    }
  }
  sync(project, documents) {
    const result = this.queue.then(() => this.syncNow(project, documents)); this.queue = result.catch(() => {}); return result;
  }
  assist(project, input) { return assist.call(this, project, input); }
  async definition(project, documents, relative, position) {
    const run = async () => {
      await this.syncNow(project, documents);
      const uri = pathToFileURL(path.join(this.root, relative)).href;
      const value = await this.client.request('textDocument/definition', { textDocument: { uri }, position }, 60000);
      const locations = Array.isArray(value) ? value : value ? [value] : [], result = [];
      for (const location of locations.slice(0, 30)) {
        const uri = location.targetUri || location.uri, range = location.targetSelectionRange || location.range;
        if (!uri || !range) continue;
        if (uri.startsWith('file:')) {
          const target = fileURLToPath(uri), relative = path.relative(this.root, target).split(path.sep).join('/');
          if (!relative.startsWith('../') && !path.isAbsolute(relative)) { try { await project.resolve(relative); result.push({ path: relative, range }); } catch {} }
        } else if (uri.startsWith('jdt:')) {
          const token = hash(uri); this.external.set(token, uri);
          result.push({ external: token, name: decodeURIComponent(uri.split('?')[0].split('/').at(-1)).replace(/\.class$/, '.java'), range });
        }
      }
      return result;
    };
    const result = this.queue.then(run); this.queue = result.catch(() => {}); return result;
  }
  async source(token) {
    const uri = this.external.get(token); if (!uri) throw Error('此 Java 依赖源码尚未定位');
    const content = await this.client.request('java/classFileContents', { uri }, 30000);
    if (typeof content !== 'string' || content.length > 2 * 1024 * 1024) throw Error('未能读取此 Java 依赖的源码');
    return content;
  }
  close() { this.disposed = true; this.completions.clear(); this.documents.clear(); this.external.clear(); return this.client?.close() || Promise.resolve(); }
}
module.exports = { JavaLanguageService, javaRelease, serverJdk };
