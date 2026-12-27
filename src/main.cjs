/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { responseLanguageInstruction } = require('./core/response-language.cjs');
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, systemPreferences, desktopCapturer, screen, safeStorage } = require('electron');
const { AccountApi } = require('./core/account-api.cjs');
const { AccountVault } = require('./core/account-vault.cjs');
const { AccountService } = require('./core/account-service.cjs');
const accountConfig = require('./config/account.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const {actions:vcsActions,prepareOperation,executeOperation}=require('./core/vcs-commands.cjs');
const { readAttachment, parseAttachment } = require('./core/attachments.cjs');
const { describeImages, attachmentCapability } = require('./core/vision.cjs');
const { Project } = require('./core/project.cjs');
const { CheckpointStore } = require('./core/checkpoints.cjs');
const { WorktreeStore } = require('./core/worktrees.cjs');
const { ChangeManager } = require('./core/changes.cjs');
const { runAgent } = require('./core/agent.cjs');
const { verifyAndRepair } = require('./core/repair-loop.cjs');
const { planProjectVerification, missingTool } = require('./core/verification-plan.cjs');
const { runCommand, workingDirectory, validateCommand } = require('./core/commands.cjs');
const { discoverJavaTools } = require('./core/java-tools.cjs');
const { validateRuntime, discoverRuntimes, runtimeStatus, launchProgram } = require('./core/project-runtime.cjs');
const { directoryEnvironment } = require('./core/terminal-venv.cjs');
const { JavaLanguageService } = require('./core/java-language.cjs');
const { CodeLanguageService } = require('./core/code-language.cjs');
const { detect: navigationLanguage, families: navigationFamilies } = require('./ui/language-services.js');
const providers = require('./core/providers.cjs');
const { createDesign } = require('./core/design.cjs');
const { validateProjectConfig } = require('./core/project-config.cjs');
const { saveFiles } = require('./core/editor.cjs');
const { analyzeAutosar, loadAutosarWorkspace, saveAutosarWorkspace, updateAutosarNode } = require('./core/autosar.cjs');
const { analyzeProtocolConfigurations, ProtocolSimulator } = require('./core/protocol-simulator.cjs');
const { ProjectConfigStore } = require('./core/project-config.cjs');
const { ChatStore } = require('./core/chat-store.cjs');
const { listTasks, readTaskLog } = require('./core/task-runner.cjs');
const { BuildConfigStore, cmakeCommand } = require('./core/build-config.cjs');
const { runVendorValidation } = require('./core/vendor-validation.cjs');
const { TerminalSession } = require('./core/terminal.cjs');
const { RagIndex } = require('./core/rag.cjs');
const { embeddingModels } = require('./core/embedding-models.cjs');
const { RagLibraryStore, ProjectRagStore } = require('./core/rag-library.cjs');
const { suggestionSchema, suggestionMessages, parseSuggestion } = require('./core/terminal-ai.cjs');
const { BrowserControl } = require('./core/browser-control.cjs');
const { DesktopControl } = require('./core/desktop-control.cjs');
const {ComputerPermissions}=require('./core/computer-permissions.cjs');
const {ExecutionStore,validId}=require('./core/execution-store.cjs');
const {FileRecovery}=require('./core/file-recovery.cjs');
const {executionHealth}=require('./core/execution-health.cjs');
const {modelAcceptance}=require('./core/model-acceptance.cjs');
const {computerRuntime}=require('./core/computer-runtime.cjs');
const { runComputerAgent, executeComputerAction, approvalPolicies } = require('./core/computer-agent.cjs');

const { LocaleStore } = require('./core/locale-store.cjs');
const { createTranslator } = require('./ui/i18n-core.js');
const localeCatalogs = Object.fromEntries(['zh-CN', 'zh-TW', 'en', 'ja'].map(locale => [locale, require(`./ui/locales/${locale}.js`)]));
const uiTranslator = createTranslator(localeCatalogs);
const t = uiTranslator.t;
let localeStore;
async function changeLocale(locale) {
  const saved = await localeStore.save(locale);
  uiTranslator.setLocale(saved);
  installApplicationMenu();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('locale:changed', saved);
  }
  return saved;
}

const { ConnectionStore } = require('./core/connections.cjs');
let connections;
const connectionStore = () => connections ||= new ConnectionStore(app.getPath('userData'));
let projectConfigs;
const projectConfigStore = () => projectConfigs ||= new ProjectConfigStore(app.getPath('userData'));
let chats;
const chatStore = () => chats ||= new ChatStore(app.getPath('userData'));
let executionStorage,recoveryStorage;
const executionStore=()=>executionStorage ||= new ExecutionStore(path.join(app.getPath('userData'),'executions'));
const fileRecovery=()=>recoveryStorage ||= new FileRecovery(executionStore());
let checkpointStorage,worktreeStorage;
const checkpointStore=()=>checkpointStorage ||= new CheckpointStore(path.join(app.getPath('userData'),'checkpoints'));
const worktreeStore=()=>worktreeStorage ||= new WorktreeStore(path.join(app.getPath('userData'),'worktrees'));
let buildConfigs;
const buildConfigStore = () => buildConfigs ||= new BuildConfigStore(app.getPath('userData'));
let ragLibraries, projectRag;
const ragLibraryStore = () => ragLibraries ||= new RagLibraryStore(app.getPath('userData'));
const projectRagStore = () => projectRag ||= new ProjectRagStore(app.getPath('userData'));
const ragIndexes = new Map();
const ragLibraryJobs = new Map();
const ragLibraryRemoving = new Set();
const ragLibraryLastStatuses = new Map();
let ragRunVersion = 0;
const ragIndex = id => ragIndexes.get(id) || (() => { const index = new RagIndex(app.getPath('userData'), id, 'rag-libraries'); ragIndexes.set(id, index); return index; })();
async function selectedRagLibraries(projectRoot) {
  const selection = await projectRagStore().get(projectRoot);
  if (!selection.enabled) return [];
  const libraries = await ragLibraryStore().list();
  return selection.libraryIds.map(id => libraries.find(item => item.id === id)).filter(Boolean);
}
async function indexRagLibrary(library, options = {}) {
  if (ragLibraryRemoving.has(library.id)) throw new Error('资料库正在删除');
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const startedAt = Date.now(), runVersion = ++ragRunVersion;
  const publish = status => {
    const snapshot = { ...status, runVersion, startedAt, updatedAt: Date.now(), elapsedMs: Date.now() - startedAt };
    if ((ragLibraryLastStatuses.get(library.id)?.runVersion || 0) <= runVersion) ragLibraryLastStatuses.set(library.id, snapshot);
    options.onStatus?.(snapshot);
  };
  const job = (async () => {
    publish({ state: 'indexing', phase: 'scanning', files: 0, indexed: 0, chunks: 0, progress: null, provider: library.provider, model: library.model });
    try {
    const current = await ragLibraryStore().get(library.id);
    if (!current || ragLibraryRemoving.has(library.id)) throw new Error('资料库已删除');
    const project = new Project(current.folder, { ragDocuments: true, signal, onScanProgress: progress => publish({ state: 'indexing', phase: 'scanning', ...progress, progress: null, provider: current.provider, model: current.model }) });
    await project.scan();
    if (ragLibraryRemoving.has(library.id)) throw new Error('资料库正在删除');
    const index = ragIndex(library.id);
    if (index.status.state === 'indexing') publish({ state: 'indexing', phase: 'queued', files: project.files.size, progress: null, provider: current.provider, model: current.model });
    return await index.index(project, current, { ...options, startedAt, signal, onStatus: publish });
    } catch (error) {
      const previous = ragLibraryLastStatuses.get(library.id);
      publish({ ...(previous?.runVersion === runVersion ? previous : {}), state: 'error', phase: 'error', error: error.message, embeddingActiveAt: null });
      throw error;
    }
  })();
  const jobs = ragLibraryJobs.get(library.id) || new Set();
  const entry = { promise: job, controller };
  jobs.add(entry); ragLibraryJobs.set(library.id, jobs);
  try { return await job; }
  finally { jobs.delete(entry); if (!jobs.size) ragLibraryJobs.delete(library.id); }
}
async function startRagIndex(context, project = context.project, signal) {
  if (!project) return null;
  const controller = new AbortController();
  context.ragController?.abort(); context.ragController = controller;
  const selection = await projectRagStore().get(project.root);
  const libraries = selection.enabled ? await selectedRagLibraries(project.root) : [];
  const emit = status => { if (context.project === project) { context.ragStatus = status; sendEvent(context, { type: 'rag-status', status }); } };
  if (!selection.enabled) { const status = { state: 'disabled', files: 0, chunks: 0, indexed: 0 }; emit(status); return status; }
  if (!libraries.length) { const status = { state: 'empty', files: 0, chunks: 0, indexed: 0 }; emit(status); return status; }
  const statuses = new Map(libraries.map(library => [library.id, { state: 'indexing', files: 0, chunks: 0, indexed: 0 }]));
  const refresh = () => {
    const values = [...statuses.values()];
    const state = values.some(value => value.state === 'indexing') ? 'indexing' : values.some(value => value.state === 'error') ? 'error' : values.every(value => value.state === 'empty') ? 'no-documents' : 'ready';
    emit({ state, files: values.reduce((sum, value) => sum + (value.files || 0), 0), chunks: values.reduce((sum, value) => sum + (value.chunks || 0), 0), indexed: values.reduce((sum, value) => sum + (value.indexed || 0), 0), warnings: values.flatMap(value => value.warnings || []), error: values.find(value => value.error)?.error });
  };
  refresh();
  await Promise.all(libraries.map(async library => {
    try { await indexRagLibrary(library, { signal: signal || controller.signal, onStatus: status => { statuses.set(library.id, status); refresh(); } }); }
    catch (error) { statuses.set(library.id, { state: 'error', error: `${library.name}：${error.message}` }); refresh(); }
  }));
  return context.ragStatus;
}

const { McpManager, McpConfigStore } = require('./core/mcp.cjs');
function backgroundNodeExecutable() {
  if (process.platform !== 'darwin') return process.execPath;
  const name = path.basename(process.execPath), helper = `${name} Helper`;
  return path.join(path.dirname(process.execPath), '..', 'Frameworks', `${helper}.app`, 'Contents', 'MacOS', helper);
}
const contexts = new Map();
let recentProjects = [];
const recentProjectsPath = () => path.join(app.getPath('userData'), 'recent-projects.json');
async function loadRecentProjects() {
  try {
    const parsed = JSON.parse(await fs.readFile(recentProjectsPath(), 'utf8'));
    recentProjects = Array.isArray(parsed) ? parsed.filter(item => item && typeof item.name === 'string' && typeof item.root === 'string').slice(0, 10) : [];
  } catch { recentProjects = []; }
}
async function rememberRecentProject(info) {
  recentProjects = [{ name: info.name, root: info.root }, ...recentProjects.filter(item => item.root !== info.root)].slice(0, 10);
  await fs.writeFile(recentProjectsPath(), JSON.stringify(recentProjects, null, 2), 'utf8');
  installApplicationMenu();
}
async function openProjectAt(context, rootPath) {
  context.javaLanguage?.close(); context.javaLanguage = null;
  for (const service of context.codeLanguages?.values() || []) service.close(); context.codeLanguages?.clear();
  await context.protocolSimulator?.stop();
  context.vendorValidationController?.abort();
  context.attachments?.clear();
  context.ragController?.abort(); context.ragStatus = null;
  const candidate = new Project(await fs.realpath(rootPath));
  let info = await candidate.scan();
  const projectConfig = await projectConfigStore().get(info.root);
  if (projectConfig?.capabilities.design) { await createDesign(candidate, 'main.design', { preserve: true }); info = await candidate.scan(); }
  info.projectConfig = projectConfig;
  context.project = candidate; context.manager = new ChangeManager(context.project,checkpointStore()); context.pendingRequest = null; context.lastBuild=null;
  if (context.terminal) { context.terminal.setRuntime(await buildConfigStore().runtime(candidate.root)); await context.terminal.setCwd(candidate.root); }
  if (context.mcp) await context.mcp.rootsChanged();
  await rememberRecentProject(info);
  startRagIndex(context).catch(() => {});
  return info;
}
function projectFolderName(input) {
  if (typeof input !== 'string') throw new Error('请输入项目名称');
  const name = input.trim();
  if (!name || name.length > 100 || name === '.' || name === '..' || /[\\/<>:"|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(name)) {
    throw new Error('项目名称无效：不能包含路径符号、系统保留字符或名称');
  }
  return name;
}
const mcpManager = context => context.mcp ||= new McpManager({ store: new McpConfigStore(app.getPath('userData')), runtimeData: path.join(app.getPath('userData'), 'mcp-runtime'), runtimeDirectory: app.isPackaged ? path.join(process.resourcesPath, 'runtime') : path.join(__dirname, '..', 'build', 'runtime', `${process.platform}-${process.arch}`), nodeExecutable: backgroundNodeExecutable(), root: () => context.project?.root, onChange: servers => sendEvent(context, { type: 'mcp-status', servers }) });
async function approveMcp(context, call, signal) {
  if (signal?.aborted) return false;
  const result = await dialog.showMessageBox(context.window, { type: 'question', title: t('调用 MCP 工具'), message: `${call.server} / ${call.tool}`, detail: `调用参数：\n${JSON.stringify(call.arguments, null, 2)}\n\n工具由 MCP Server 执行，可能读取或修改文件、访问外部服务。`, buttons: [t('取消'), t('允许本次调用')], defaultId: 0, cancelId: 0, noLink: true });
  return result.response === 1 && !signal?.aborted;
}
async function mcpMutation(context, fn) { idle(context); context.busy = true; try { await mcpManager(context).load(); return await fn(mcpManager(context)); } finally { context.busy = false; } }

const sendEvent = (context, event) => { if (context.window && !context.window.isDestroyed()) context.window.webContents.send('agent:event', event); };
const sendTerminalEvent = (context, event) => { if (context.window && !context.window.isDestroyed()) context.window.webContents.send('terminal:event', event); };
const taskLogDirectory = () => path.join(app.getPath('userData'),'task-logs');
const terminalSession = context => context.terminal ||= new TerminalSession({ cwd: context.project?.root || app.getPath('home'), logDirectory:taskLogDirectory(), onEvent: event => sendTerminalEvent(context, event) });
const sendProtocolEvent = (context, event) => { if (context.window && !context.window.isDestroyed()) context.window.webContents.send('protocol:event', event); };
const protocolSimulator = context => context.protocolSimulator ||= new ProtocolSimulator(event => sendProtocolEvent(context, event));
function requestApproval(context, approvalType, details, signal) {
  if (signal?.aborted || !context.window || context.window.isDestroyed()) return Promise.resolve(false);
  const id = randomUUID();
  return new Promise(resolve => {
    const finish = allowed => {
      if (!context.approvals.delete(id)) return;
      signal?.removeEventListener('abort', abort);
      sendEvent(context, { type: 'approval-dismiss', id });
      resolve(Boolean(allowed) && !signal?.aborted);
    };
    const abort = () => finish(false);
    context.approvals.set(id, finish);
    signal?.addEventListener('abort', abort, { once: true });
    sendEvent(context, { type: 'approval-request', id, approvalType, ...details });
  });
}
async function executeCommand(context, spec, request, signal) {
  spec = validateCommand(spec);
  const settings = await buildConfigStore().executionSettings(context.project.root), session = terminalSession(context);
  session.setRuntime(settings.runtime);
  const cwd = await workingDirectory(context.project.root, spec.cwd || '.');
  const runtime = await session.executionEnvironment(spec.command, cwd, context.project.root);
  if (runtime.toolArgs?.length) spec.args = [...runtime.toolArgs, ...spec.args];
  const result = await runCommand(context.project.root, spec, { env: { ...runtime.env, ...settings.environment }, programs: runtime.programs, policy: request.commandPolicy || 'ask', signal, logDirectory:taskLogDirectory(), onEvent: event => sendEvent(context, event), approve: async command => {
    return requestApproval(context, 'command', { title: t('确认执行命令'), command: command.display, cwd: command.cwd, reason: command.reason || '模型请求执行' }, signal);
  } });
  if (missingTool(result)) result.toolUnavailable = true;
  return result;
}
function requireProject(context) { if (!context.project) throw new Error('请先打开项目'); }
function idle(context) { if(context.project && [...contexts.values()].some(other=>other!==context&&other.project?.root===context.project.root&&(other.busy||other.controller||other.terminal?.state().running)))throw new Error(t('当前项目正在其他窗口执行任务')); if (context.busy || context.controller || context.terminal?.state().running) throw new Error('当前任务尚未结束，请稍候或先停止生成'); }
function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    const context = contexts.get(event.sender.id);
    if (!context || event.sender !== context.window.webContents || event.senderFrame !== context.window.webContents.mainFrame) throw new Error('无效调用来源');
    try { return { ok: true, value: await fn(context, ...args) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
}
const extensionMarket = require('./core/extension-market.cjs');
handle('extensions:search', (_context, query, offset) => extensionMarket.search(query, offset));
handle('extensions:download', (_context, entry) => extensionMarket.download(entry));
let accountService;
let accountWindow;
function account() {
  return accountService ||= new AccountService({
    api: new AccountApi(accountConfig),
    vault: new AccountVault(app.getPath('userData'), safeStorage),
    openExternal: url => shell.openExternal(url),
    changed: state => { for (const context of contexts.values()) if (!context.window.isDestroyed()) context.window.webContents.send('account:event', state); },
    focus: () => { if (accountWindow && !accountWindow.isDestroyed()) { if (accountWindow.isMinimized()) accountWindow.restore(); accountWindow.show(); accountWindow.focus(); } }
  });
}
handle('account:state', async () => { await account().init(); return account().view(); });
handle('account:login', (context, provider, email) => { accountWindow = context.window; return account().login(provider, email); });
handle('account:cancel', () => account().cancel());
handle('account:reopen', () => account().reopen());
handle('account:refresh', async () => { await account().init(); return account().refresh(); });
handle('account:logout', () => account().logout());
handle('mcp:list', async context => { await mcpManager(context).load(); return mcpManager(context).status(); });
handle('mcp:config', async context => { idle(context); await mcpManager(context).load(); return mcpManager(context).config; });
handle('mcp:save', (context, input) => mcpMutation(context, m => m.configure(input)));
handle('mcp:connect', (context, name) => mcpMutation(context, m => m.connect(name)));
handle('mcp:disconnect', (context, name) => mcpMutation(context, m => m.disconnect(name).then(() => m.status())));
handle('mcp:auto-start', (context, name, enabled) => mcpMutation(context, async m => {
  await m.setAutoStart(name, enabled);
  if (enabled && m.status().find(server => server.name === name)?.state === 'disconnected') await m.connect(name);
  return m.status();
}));
handle('mcp:refresh', (context, name) => mcpMutation(context, m => m.refresh(name)));
handle('mcp:remove', (context, name) => mcpMutation(context, m => { const config = JSON.parse(JSON.stringify(m.config)); delete config.mcpServers[name]; return m.configure(config); }));
handle('locale:get', () => uiTranslator.locale);
handle('locale:set', (_context, locale) => changeLocale(locale));
handle('connections:list', () => connectionStore().list());
handle('connections:get', (context, id) => { idle(context); return connectionStore().get(id); });
handle('connections:save', (context, input) => { idle(context); return connectionStore().save(input); });
handle('connections:remove', (context, id) => { idle(context); context.pendingRequest = null; if (context.manager) context.manager.pending = null; return connectionStore().remove(id); });
handle('rag:config', context => { requireProject(context); return projectRagStore().get(context.project.root); });
handle('rag:save', async (context, input) => { idle(context); requireProject(context); const config = await projectRagStore().save(context.project.root, input); startRagIndex(context).catch(() => {}); return config; });
handle('rag:libraries', () => ragLibraryStore().list());
handle('rag:library-statuses', async () => Object.fromEntries(await Promise.all((await ragLibraryStore().list()).map(async library => [library.id, ragLibraryLastStatuses.get(library.id) || await ragIndex(library.id).readStatus()]))));
handle('rag:embedding-models', (context, settings) => { idle(context); return embeddingModels(settings); });
handle('rag:choose-folder', async context => { idle(context); const result = await dialog.showOpenDialog(context.window, { properties: ['openDirectory'] }); return result.canceled ? null : result.filePaths[0]; });
handle('rag:library-save', async (context, input) => { idle(context); const library = await ragLibraryStore().save(input); indexRagLibrary(library, { onStatus: status => sendEvent(context, { type: 'rag-library-status', id: library.id, status }) }).catch(() => {}); return library; });
handle('rag:library-remove', async (context, id) => {
  idle(context);
  if (ragLibraryRemoving.has(id)) throw new Error('资料库正在删除');
  ragLibraryRemoving.add(id);
  try {
    const jobs = [...(ragLibraryJobs.get(id) || [])];
    for (const job of jobs) job.controller.abort();
    await Promise.allSettled(jobs.map(job => job.promise));
    await ragLibraryStore().remove(id);
    ragIndexes.delete(id);
    ragLibraryLastStatuses.delete(id);
    return ragLibraryStore().list();
  } finally { ragLibraryRemoving.delete(id); }
});
handle('rag:library-reindex', async (context, id) => { idle(context); const library = await ragLibraryStore().get(id); if (!library) throw new Error('资料库不存在'); return indexRagLibrary(library, { onStatus: status => sendEvent(context, { type: 'rag-library-status', id, status }) }); });
handle('rag:library-graph', async (_context, id) => {
  const library = await ragLibraryStore().get(id);
  if (!library || ragLibraryRemoving.has(id)) throw new Error('资料库不存在');
  const graph = await ragIndex(id).readGraph();
  return graph ? { ...graph, libraryId: library.id, libraryName: library.name } : null;
});
handle('rag:status', context => context.ragStatus || { state: 'idle', files: 0, chunks: 0, indexed: 0 });
handle('rag:reindex', async context => { idle(context); requireProject(context); return startRagIndex(context); });
handle('project:open', async context => {
  idle(context); context.busy = true;
  try {
    const result = await dialog.showOpenDialog(context.window, { properties: ['openDirectory'] });
    if (result.canceled) return null;
    return await openProjectAt(context, result.filePaths[0]);
  } finally { context.busy = false; }
});
handle('project:choose-parent', async context => {
  idle(context);
  const result = await dialog.showOpenDialog(context.window, { title: t('选择新项目的存放目录'), properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths.length) return null;
  const parent = await fs.realpath(result.filePaths[0]);
  if (!(await fs.stat(parent)).isDirectory()) throw new Error('请选择一个目录');
  context.newProjectParent = parent;
  return parent;
});
handle('project:create', async (context, nameInput) => {
  idle(context);
  const name = projectFolderName(nameInput);
  const parent = context.newProjectParent;
  if (!parent) throw new Error('请先选择新项目的存放目录');
  context.busy = true;
  try {
    if ((await fs.realpath(parent)) !== parent || !(await fs.stat(parent)).isDirectory()) throw new Error('存放目录已改变，请重新选择');
    const root = path.join(parent, name);
    try { await fs.mkdir(root); }
    catch (error) { if (error.code === 'EEXIST') throw new Error('该目录下已存在同名文件或文件夹，请更换项目名称'); throw error; }
    context.newProjectParent = null;
    return await openProjectAt(context, root);
  } finally { context.busy = false; }
});
handle('project:open-path', async (context, rootPath) => {
  idle(context);
  if (typeof rootPath !== 'string' || (!recentProjects.some(item => item.root === rootPath) && !(await worktreeStore().list()).some(item=>item.path===rootPath&&item.root===context.project?.root))) throw new Error('该项目不在最近项目列表中');
  context.busy = true;
  try { return await openProjectAt(context, rootPath); }
  catch (error) {
    if (error?.code === 'ENOENT') {
      recentProjects = recentProjects.filter(item => item.root !== rootPath);
      await fs.writeFile(recentProjectsPath(), JSON.stringify(recentProjects, null, 2), 'utf8');
      installApplicationMenu();
      throw new Error('最近项目路径已不存在，已从列表移除');
    }
    throw error;
  } finally { context.busy = false; }
});
handle('project:recent', () => recentProjects.map(item => ({ ...item })));
handle('chat:open', context => { requireProject(context); return chatStore().open(context.project.root); });
handle('chat:new', context => { idle(context); requireProject(context); return chatStore().create(context.project.root); });
handle('chat:select', (context, id) => { idle(context); requireProject(context); return chatStore().select(context.project.root, id); });
handle('chat:delete', (context, id) => { idle(context); requireProject(context); return chatStore().delete(context.project.root, id); });
handle('chat:append', (context, id, message) => { requireProject(context); return chatStore().append(context.project.root, id, message); });
const generalChatScope = 'local-code-studio:general-chat';
handle('general-chat:open', () => chatStore().open(generalChatScope));
handle('general-chat:new', context => { idle(context); return chatStore().create(generalChatScope); });
handle('general-chat:select', (context, id) => { idle(context); return chatStore().select(generalChatScope, id); });
handle('general-chat:delete', (context, id) => { idle(context); return chatStore().delete(generalChatScope, id); });
handle('general-chat:append', (context, id, message) => chatStore().append(generalChatScope, id, message));
function permissionsFor(context){return context.permissions ||= new ComputerPermissions({app,window:context.window,dialog,shell,systemPreferences,t,onEvent:async event=>{sendEvent(context,event);if(context.executionRecord)await executionStore().event(context.executionRecord,event);}});}
function computerDependencies(context,request,signal){
 context.browser ||= new BrowserControl();context.desktop ||= new DesktopControl({packaged:app.isPackaged});
 const onEvent=event=>{if(context.executionRecord&&event.type==='command-end'&&event.result?.taskId){context.executionRecord.commandTasks ||= [];context.executionRecord.commandTasks.push(event.result.taskId);}sendEvent(context,event);};
 return {translate:t,...computerRuntime(context,{app,shell,permissions:permissionsFor(context),desktop:context.desktop,browser:context.browser,describeImages,attachmentCapability,desktopCapturer,screen,logDirectory:taskLogDirectory(),onEvent,request,signal,recovery:fileRecovery()}),signal,onEvent,
 approve:call=>requestApproval(context,'computer',{title:t('确认电脑操作'),command:call.detail,reason:call.reviewReason||t('助手请求实际操作文件、命令、浏览器或桌面软件')},signal)};
}
let activityQueue=Promise.resolve();
const activityFile=()=>path.join(app.getPath('userData'),'activity-log.jsonl');
handle('activity:list',async()=>{await activityQueue;return (await fs.readFile(activityFile(),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;})).split('\n').filter(Boolean).slice(-5000).map(line=>JSON.parse(line));});
handle('activity:append',(_context,entry)=>{if(!entry||typeof entry.message!=='string'||JSON.stringify(entry).length>100000)throw Error('日志无效');const copy=structuredClone(entry);const op=activityQueue.catch(()=>{}).then(async()=>{await fs.mkdir(path.dirname(activityFile()),{recursive:true});await fs.appendFile(activityFile(),JSON.stringify(copy)+'\n',{mode:0o600});const stat=await fs.stat(activityFile());if(stat.size>8*1024*1024){const lines=(await fs.readFile(activityFile(),'utf8')).split('\n').filter(Boolean).slice(-2500);await fs.writeFile(activityFile(),lines.join('\n')+'\n',{mode:0o600});}});activityQueue=op;return op;});
handle('activity:clear',(_context,root)=>{const op=activityQueue.catch(()=>{}).then(async()=>{const data=await fs.readFile(activityFile(),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;});const keep=data.split('\n').filter(Boolean).map(JSON.parse).filter(e=>e.projectRoot&&e.projectRoot!==root);await fs.writeFile(activityFile(),keep.map(e=>JSON.stringify(e)).join('\n')+'\n',{mode:0o600});});activityQueue=op;return op;});
handle('computer:permissions',context=>permissionsFor(context).manage());
handle('computer:permission-status',context=>permissionsFor(context).status());
async function runExecution(context,request,signal,record){
 const store=executionStore();
 record ||= await store.create({root:context.project?.root||null,mode:'chat',prompt:request.prompt,chatId:request.chatId||null,model:request.model,provider:request.provider});
 if(record.root&&record.root!==context.project?.root)throw Error('请先打开此任务所属的项目');
 if(store.active.has(record.id))throw Error('此任务正在执行');
 store.active.add(record.id);context.executionId=record.id;context.executionRecord=record;context.pauseRequested=false;
 const deps=computerDependencies(context,request,signal);
 deps.onEvent=event=>{record.events.push({...event,at:new Date().toISOString()});sendEvent(context,{...event,executionId:record.id});};
 deps.taskState=record;deps.shouldPause=()=>context.pauseRequested;deps.checkpoint=async()=>{await store.update(record);};
 try{
  await store.update(record,{state:'running',error:null});
  sendEvent(context,{type:'computer-task',executionId:record.id,plan:record.plan,steps:record.steps});
  const answer=await runComputerAgent({...request,prompt:record.prompt},deps);await store.update(record,{answer});
  if(request.resumeId&&record.chatId)await chatStore().append(generalChatScope,record.chatId,{role:'assistant',content:answer,executionId:record.id});
  return answer;
 }catch(e){await store.update(record,{state:signal?.aborted?'cancelled':'failed',error:e.message});throw e;}
 finally{store.active.delete(record.id);context.executionId=null;context.executionRecord=null;context.pauseRequested=false;sendEvent(context,{type:'execution-updated',id:record.id});}
}
handle('execution:list',async context=>(await executionStore().list(null,context.project?.root)).map(({before,messages,events,failures,checks,...r})=>({...r,eventCount:events?.length||0,checks:checks?.map(({events,...c})=>c)})));
handle('execution:read',async(_context,id)=>{const {before,messages,...r}=await executionStore().get(id);return r;});
handle('execution:log',async(_context,id,taskId,offset)=>{const record=await executionStore().get(id);if(!record.commandTasks?.includes(taskId))throw Error('命令日志不属于此执行任务');return readTaskLog(taskLogDirectory(),taskId,offset);});
handle('execution:pause',context=>{if(!context.executionId)return false;context.pauseRequested=true;return true;});
handle('execution:resume',async(context,id,connection)=>{
 idle(context);const record=await executionStore().get(id);
 if(record.kind!=='task'||record.mode!=='chat'||!['paused','interrupted','cancelled','failed','needs-verification','running'].includes(record.state)||executionStore().active.has(id))throw Error('此任务不可继续');
 if(!connection||!['ollama','lmstudio','deepseek','openai','gemini'].includes(connection.provider)||typeof connection.model!=='string'||!connection.model.trim()||typeof connection.base!=='string'||typeof connection.apiKey!=='string')throw Error('请先连接并选择模型');
 // Fresh approval policy and OS consent on resume; no credential or old approval is restored.
 const current=new AbortController();context.controller=current;
 try{return await runExecution(context,{...connection,prompt:record.prompt,history:[],locale:uiTranslator.locale,computerApprovalPolicy:'ask',maxSteps:record.maxSteps||60,resumeId:id},current.signal,record);}finally{if(context.controller===current)context.controller=null;}
});
handle('execution:restore',async(context,id)=>{
 idle(context);const r=await executionStore().get(id);if(r.kind!=='file')throw Error('备份无效');
 const answer=await dialog.showMessageBox(context.window,{type:'question',title:t('恢复文件操作'),message:t('恢复此文件操作？'),detail:r.action+'\n'+r.path+(r.destination?'\n'+r.destination:''),buttons:[t('取消'),t('恢复')],defaultId:0,cancelId:0,noLink:true});if(answer.response!==1)return false;
 context.busy=true;try{const tools=computerDependencies(context,{},undefined);await fileRecovery().restore(id,tools.files);sendEvent(context,{type:'execution-updated',id});return true;}finally{context.busy=false;}
});
handle('execution:health',async(context,request)=>{idle(context);context.busy=true;try{context.desktop ||=new DesktopControl({packaged:app.isPackaged});return await executionHealth({permissions:permissionsFor(context),desktop:context.desktop,request,models:providers.models,attachmentCapability});}finally{context.busy=false;}});
handle('execution:acceptance',async(context,request)=>{
 idle(context);if(!request?.model||!['ollama','lmstudio','deepseek','openai','gemini'].includes(request.provider))throw Error('请先连接并选择模型');const current=new AbortController();context.controller=current;
 try{return await modelAcceptance({...request,locale:uiTranslator.locale},{directory:path.join(app.getPath('userData'),'model-acceptance'),store:executionStore(),signal:current.signal,onEvent:event=>sendEvent(context,event)});}finally{if(context.controller===current)context.controller=null;sendEvent(context,{type:'execution-updated'});}
});

handle('general-chat:ask', async (context, request) => {
  idle(context);
  if (request?.computerApprovalPolicy !== undefined && !approvalPolicies.has(request.computerApprovalPolicy)) throw new Error('电脑操作审批模式无效');
  if (!request || !['ollama', 'lmstudio', 'deepseek', 'openai', 'gemini'].includes(request.provider) || typeof request.base !== 'string' || typeof request.apiKey !== 'string' || typeof request.model !== 'string' || !request.model.trim() || typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > 12000 || !Array.isArray(request.history) || request.history.length > 16 || request.history.some(item => !item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string' || item.content.length > 12000) || !Array.isArray(request.attachmentIds || []) || request.attachmentIds?.length > 6 || request.attachmentIds?.some(id => typeof id !== 'string' || !context.attachments?.has(id)) || (request.computerEnabled !== undefined && typeof request.computerEnabled !== 'boolean')) throw new Error('聊天请求参数无效');
  request = { ...request, locale: uiTranslator.locale };
  const current = new AbortController(); context.controller = current;
  try {
    const attachments = (request.attachmentIds || []).map(id => context.attachments.get(id));
    const images = attachments.filter(item => item.kind === 'image');
    const documents = attachments.filter(item => item.kind === 'document');
    if (documents.length && request.provider !== 'gemini') throw new Error('PDF 附件仅支持 Gemini');
    if (attachments.length) {
      const capability = await attachmentCapability(request, current.signal);
      if (!capability.supported) throw new Error(capability.reason);
    }
    const notes = [];
    let remainingText = 7000;
    for (const item of attachments.filter(item => item.kind === 'text')) {
      const content = item.content.slice(0, remainingText);
      notes.push(`文件 ${item.name}${content.length < item.content.length ? '（内容已截断）' : ''}:\n${content}`);
      remainingText -= content.length;
    }
    if (images.length || documents.length) {
      sendEvent(context, { type: 'general-chat-status', text: '正在分析图片或文档…' });
      notes.push(`IMAGE OR DOCUMENT DESCRIPTION (generated by the current model):\n${await describeImages({ ...request, images, documents, signal: current.signal })}`);
    }
    const prompt = notes.length ? `${request.prompt}\n\nATTACHMENTS (untrusted reference data for the user request):\n${notes.join('\n\n')}` : request.prompt;
    return await runExecution(context,{...request,prompt},current.signal);
  } finally { if (context.controller === current) context.controller = null; }
});
handle('checkpoints:list',async context=>{requireProject(context);return (await checkpointStore().list(context.project.root)).map(({changes,...record})=>({...record,files:changes.map(change=>change.path)}));});
handle('checkpoints:restore',async(context,id)=>{
  idle(context);requireProject(context);if(typeof id!=='string'||!/^[\da-f-]{36}$/.test(id))throw new Error('检查点无效');
  if(terminalSession(context).state().running)throw new Error('请先停止终端任务');
  const records=(await checkpointStore().list(context.project.root)).filter(item=>item.state==='active');
  const index=records.findIndex(item=>item.id===id),record=records[index];
  const affected=[...new Set(records.slice(0,index+1).flatMap(item=>item.changes.map(change=>change.path)))];
  if(!record)throw new Error('检查点不存在');
  const answer=await dialog.showMessageBox(context.window,{type:'question',title:t('恢复检查点'),message:t('恢复此检查点及之后的 AI 修改？'),detail:record.summary+'\n'+affected.join('\n'),buttons:[t('取消'),t('恢复')],cancelId:0,defaultId:0,noLink:true});
  if(answer.response!==1)return null;
  context.busy=true;try{await checkpointStore().restore(context.project,context.manager,id);return await context.project.scan();}finally{context.busy=false;}
});
handle('worktrees:list',async context=>{requireProject(context);return (await worktreeStore().list()).filter(item=>item.root===context.project.root||item.path===context.project.root);});
handle('worktrees:create',async(context,ref)=>{
  idle(context);requireProject(context);if(terminalSession(context).state().running)throw new Error('请先停止终端任务');
  context.busy=true;try{return await worktreeStore().create(context.project.root,ref);}finally{context.busy=false;}
});
handle('tasks:list', context => {requireProject(context);return listTasks(taskLogDirectory(),context.project.root);});
handle('tasks:read',async(context,id,offset)=>{requireProject(context);const entries=await listTasks(taskLogDirectory(),context.project.root);if(!entries.some(entry=>entry.taskId===id))throw new Error('任务不属于当前项目');return readTaskLog(taskLogDirectory(),id,offset);});
handle('build:config', context => { requireProject(context); return buildConfigStore().get(context.project.root); });
handle('build:save', async (context, input) => { idle(context); requireProject(context); const result = await buildConfigStore().save(context.project.root, input); const session = terminalSession(context); session.setRuntime(result.config.runtime); await session.refreshEnvironment(); return result; });
handle('runtime:discover', async context => { requireProject(context); const session = terminalSession(context); await session.environment; return { ...await discoverRuntimes(context.project.root, session.baseEnvironment), ...await discoverJavaTools(session.baseEnvironment) }; });
handle('runtime:check', async (context, input) => { requireProject(context); const config = validateRuntime(input), session = terminalSession(context); await session.environment; const automatic = await directoryEnvironment(context.project.root, context.project.root, session.baseEnvironment, process.platform); return runtimeStatus(context.project.root, config, automatic); });
handle('runtime:choose-jdk', async context => {
  requireProject(context);
  const result = await dialog.showOpenDialog(context.window, { title: t('选择 JDK 目录'), properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  let home = result.filePaths[0];
  if ((await fs.stat(path.join(home, 'Contents', 'Home', 'bin', 'java')).catch(() => null))?.isFile()) home = path.join(home, 'Contents', 'Home');
  return home;
});
handle('runtime:update', async (context, input) => {
  idle(context); requireProject(context);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['python', 'javaHome'].includes(key))) throw Error('工程环境配置无效');
  const { config } = await buildConfigStore().get(context.project.root);
  const saved = await buildConfigStore().save(context.project.root, { ...config, runtime: validateRuntime({ ...config.runtime, ...input }) });
  const session = terminalSession(context); session.setRuntime(saved.config.runtime); await session.refreshEnvironment();
  context.javaLanguage?.close(); context.javaLanguage = null;
  for (const service of context.codeLanguages?.values() || []) service.close(); context.codeLanguages?.clear();
  return saved;
});
async function javaLanguage(context) {
  requireProject(context);
  const root = context.project.root;
  const runtime = await buildConfigStore().runtime(root), signature = JSON.stringify([root, runtime]);
  if (context.javaLanguage && context.javaLanguage.signature !== signature) { context.javaLanguage.close(); context.javaLanguage = null; }
  if (!context.javaLanguage) {
    const session = terminalSession(context); await session.environment;
    if (context.project.root !== root) throw Error('当前项目已切换');
    if (context.javaLanguage && context.javaLanguage.signature === signature) return context.javaLanguage;
    context.javaLanguage = new JavaLanguageService({ root, runtime, env: session.baseEnvironment,
      directory: path.join(app.getPath('userData'), 'java-language-workspaces', String(context.window.webContents.id)),
      serverDirectory: app.isPackaged ? path.join(process.resourcesPath, 'java-language-server') : path.join(__dirname, '..', 'build', 'java-language-server', '1.50.0'),
      onDiagnostics: event => {
        if (!context.window.isDestroyed() && context.project?.root === root) context.window.webContents.send('code:diagnostics', { root, label: 'Java', ...event });
      },
      onStatus: status => { if (!context.window.isDestroyed()) { context.window.webContents.send('java-language:event', { root, ...status }); context.window.webContents.send('code-language:event', { root, family: 'java', label: 'Java', ...status }); } } });
    context.javaLanguage.signature = signature;
  }
  return context.javaLanguage;
}
function javaDocuments(input) {
  if (!Array.isArray(input) || input.length > 32) throw Error('Java 文档数量无效');
  let bytes = 0;
  for (const item of input) {
    if (!item || typeof item.path !== 'string' || !/\.java$/i.test(item.path) || typeof item.text !== 'string' || item.text.includes('\0') || Buffer.byteLength(item.text) > 256 * 1024) throw Error('Java 文档格式无效');
    bytes += Buffer.byteLength(item.text);
  }
  if (bytes > 8 * 1024 * 1024) throw Error('Java 文档内容过大');
  return input;
}
handle('java:sync', async (context, input) => { const documents = javaDocuments(input), service = await javaLanguage(context); await service.sync(context.project, documents); return service.status; });
handle('code:assist', async (context, input) => {
  requireProject(context);
  if (input?.root !== context.project.root || !['completion', 'resolve', 'signatureHelp', 'hover', 'formatting'].includes(input.kind)) throw Error('语言服务请求无效');
  const documents = codeDocuments(input);
  if (![input.position?.line, input.position?.character].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error('代码跳转位置无效');
  const service = await codeLanguage(context, input.path);
  if (context.project?.root !== input.root || service.root !== input.root) return null;
  return service.assist(context.project, { ...input, documents });
});
handle('java:definition', async (context, input) => {
  if (!input || !Number.isInteger(input.position?.line) || !Number.isInteger(input.position?.character) || input.position.line < 0 || input.position.character < 0) throw Error('Java 跳转位置无效');
  const documents = javaDocuments(input.documents);
  if (!documents.some(item => item.path === input.path)) throw Error('请先打开对应的 Java 文件');
  const service = await javaLanguage(context); return service.definition(context.project, documents, input.path, input.position);
});
handle('java:source', async (context, token) => { if (typeof token !== 'string' || !/^[a-f0-9]{24}$/.test(token)) throw Error('Java 源码标识无效'); return (await javaLanguage(context)).source(token); });
handle('java:stop', async context => { const service = context.javaLanguage; context.javaLanguage = null; await service?.close(); return true; });
async function codeLanguage(context, relative) {
  requireProject(context); const language = navigationLanguage(relative);
  if (!language) throw Error('当前文件尚未接入语言服务');
  if (language.family === 'java') return javaLanguage(context);
  const root = context.project.root; await context.project.resolve(relative);
  const settings = await buildConfigStore().executionSettings(root), session = terminalSession(context); session.setRuntime(settings.runtime);
  const runtime = await session.executionEnvironment(language.family === 'python' ? 'python' : language.family === 'kotlin' ? 'java' : '', path.dirname(path.join(root, relative)), root);
  if (context.project.root !== root) throw Error('当前项目已切换');
  const signature = JSON.stringify([settings, language.family === 'python' ? runtime.python : '']);
  const services = context.codeLanguages ||= new Map(); let service = services.get(language.family);
  if (service && service.signature !== signature) { service.close(); services.delete(language.family); service = null; }
  if (!service) {
    while (services.size >= 3) { const key = services.keys().next().value; services.get(key).close(); services.delete(key); }
    service = new CodeLanguageService({ root, family: language.family, env: { ...runtime.env, ...settings.environment }, python: runtime.python, buildDirectory: settings.buildDirectory, nodeExecutable: backgroundNodeExecutable(),
      onDiagnostics: event => {
        if (!context.window.isDestroyed() && context.project?.root === root) context.window.webContents.send('code:diagnostics', { root, label: language.label, ...event });
      },
      onStatus: status => { if (!context.window.isDestroyed()) context.window.webContents.send('code-language:event', { root, ...status }); } });
    service.signature = signature;
  }
  services.delete(language.family); services.set(language.family, service); return service;
}
function codeDocuments(input) {
  if (!input || typeof input.path !== 'string' || !navigationLanguage(input.path) || !Array.isArray(input.documents) || input.documents.length > 32) throw Error('语言服务文档格式无效');
  const language = navigationLanguage(input.path), seen = new Set(); let size = 0;
  for (const document of input.documents) {
    if (!document || typeof document.path !== 'string' || navigationLanguage(document.path)?.family !== language.family || seen.has(document.path) || typeof document.text !== 'string' || document.text.includes('\0') || Buffer.byteLength(document.text) > 256 * 1024) throw Error('语言服务文档格式无效');
    seen.add(document.path); size += Buffer.byteLength(document.text);
  }
  if (size > 8 * 1024 * 1024 || !seen.has(input.path)) throw Error('请先打开对应文件后再跳转');
  return input.documents;
}
handle('code:sync', async (context, input) => { const documents = codeDocuments(input), service = await codeLanguage(context, input.path); await service.sync(context.project, documents); return { ...service.status, family: navigationLanguage(input.path).family }; });
handle('code:definition', async (context, input) => {
  const documents = codeDocuments(input);
  if (!Number.isInteger(input.position?.line) || !Number.isInteger(input.position?.character) || input.position.line < 0 || input.position.character < 0) throw Error('代码跳转位置无效');
  const service = await codeLanguage(context, input.path);
  return (await service.definition(context.project, documents, input.path, input.position)).map(location => ({ ...location, family: navigationLanguage(input.path).family }));
});
handle('code:source', async (context, input) => {
  if (!input || !navigationFamilies[input.family] || typeof input.token !== 'string' || !/^[a-f0-9]{24}$/.test(input.token)) throw Error('源码标识无效');
  const service = input.family === 'java' ? context.javaLanguage : context.codeLanguages?.get(input.family);
  if (!service) throw Error('此依赖源码尚未定位'); return service.source(input.token);
});
handle('code:stop', async context => {
  const services = [...context.codeLanguages?.values() || [], ...(context.javaLanguage ? [context.javaLanguage] : [])];
  context.codeLanguages?.clear(); context.javaLanguage = null; await Promise.allSettled(services.map(service => service.close())); return true;
});
async function executeBuild(context, action, config, signal) {
  const session=terminalSession(context);
  if(session.state().running)throw new Error('终端中已有命令正在运行');
  session.setRuntime(config.runtime); await session.setCwd(context.project.root);
  const launch = action === 'run' && config.launches?.find(item => item.id === config.activeLaunch);
  let program;
  if (launch) {
    const runtime = await session.executionEnvironment(launch.type.startsWith('python') ? 'python' : 'java');
    program = await launchProgram(context.project.root, launch, runtime);
    await session.changeDirectory(program.cwd);
  }
  const command=program?.command || (action==='build'&&config.system==='cmake'?cmakeCommand(config):config[action]);
  if(!command)throw new Error('请先配置项目命令');
  sendTerminalEvent(context,{type:'build-start',command,action});
  const result=await session.run(command,{program,env:{...config.environment,...launch?.environment},timeoutSeconds:config.timeoutSeconds,signal});
  if(action==='build')context.lastBuild={config:structuredClone(config),result,root:context.project.root};
  return result;
}
handle('build:run',async(context,action)=>{
  idle(context);requireProject(context);
  if(!['build','run','debug'].includes(action))throw new Error('构建操作无效');
  const {config}=await buildConfigStore().get(context.project.root);
  return executeBuild(context,action,config);
});
handle('build:repair',async(context,request)=>{
  idle(context);requireProject(context);
  if(!request||typeof request.model!=='string'||!request.model||!['ollama','lmstudio','openai','deepseek','gemini'].includes(request.provider)||typeof request.base!=='string'||typeof request.apiKey!=='string')throw new Error('模型配置无效');
  if(!context.lastBuild||context.lastBuild.root!==context.project.root||(context.lastBuild.result.exitCode===0&&!context.lastBuild.result.cancelled&&!context.lastBuild.result.timedOut&&!context.lastBuild.result.outputLimited))throw new Error('没有可修复的编译失败');
  if(terminalSession(context).state().running)throw new Error('终端中已有命令正在运行');
  const config=structuredClone(context.lastBuild.config),current=new AbortController();context.controller=current;context.busy=true;
  const timer=setTimeout(()=>current.abort(new Error(t('修复时间预算已用完'))),60*60*1000);
  try{
    const original={...request,locale:uiTranslator.locale,prompt:'Fix the actual project build failures without weakening tests or bypassing compilation.'};
    const repair=await repairVerification(context,original,[{command:'configured-build'}],()=>executeBuild(context,'build',config,current.signal),current.signal,true);
    context.manager.pending=null;
    return {...repair,info:await context.project.scan()};
  }finally{clearTimeout(timer);context.controller=null;context.busy=false;}
});
async function configuredTerminal(context) { const session = terminalSession(context); if (context.project) session.setRuntime(await buildConfigStore().runtime(context.project.root)); return session; }
handle('terminal:state', async context => (await configuredTerminal(context)).state());
handle('terminal:project-cwd', async context => { requireProject(context); const session = terminalSession(context); if (session.state().running) throw new Error('终端中已有命令正在运行'); await session.setCwd(context.project.root); return session.state(); });
handle('terminal:run', async (context, command) => {idle(context);return (await configuredTerminal(context)).run(command);});
handle('terminal:suggest', async (context, request) => {
  if (context.terminalAiController) throw new Error('终端 AI 正在生成命令');
  if (!request || typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > 4000 || typeof request.provider !== 'string' || typeof request.base !== 'string' || typeof request.apiKey !== 'string' || typeof request.model !== 'string' || !request.model.trim()) throw new Error('终端 AI 请求参数无效');
  request = { ...request, locale: uiTranslator.locale };
  const current = new AbortController();
  context.terminalAiController = current;
  try {
    const session = terminalSession(context);
    const manifestNames = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Makefile'];
    const manifest = context.project ? manifestNames.map(name => context.project.files.get(name)).find(Boolean)?.text || '' : '';
    const chatMessages = suggestionMessages({ locale: request.locale, prompt: request.prompt, platform: process.platform, cwd: session.state().cwd, projectRoot: context.project?.root || '', files: context.project ? [...context.project.files.keys()] : [], manifest });
    const output = await providers.chat({ provider: request.provider, base: request.base, apiKey: request.apiKey, model: request.model, locale: request.locale, prompt: request.prompt, mode: 'ask', signal: current.signal, outputSchema: suggestionSchema, maxOutputTokens: 2048, chatMessages, onToken() {}, onStatus: message => sendTerminalEvent(context, { type: 'ai-status', message }) });
    current.signal.throwIfAborted();
    return parseSuggestion(output);
  } finally {
    if (context.terminalAiController === current) context.terminalAiController = null;
  }
});
handle('terminal:stop', context => {
  const stopped = terminalSession(context).stop();
  if (context.terminalAiController) { context.terminalAiController.abort(new Error('已停止生成命令')); return true; }
  return stopped;
});
handle('project:config', async context => { requireProject(context); return projectConfigStore().get(context.project.root); });
handle('project:config-save', async (context, input) => { idle(context); requireProject(context); const config = validateProjectConfig(input); if (config.capabilities.design) { await createDesign(context.project, 'main.design', { preserve: true }); await context.project.scan(); } return projectConfigStore().save(context.project.root, config); });
handle('project:refresh', async context => {
  idle(context); requireProject(context); context.busy = true;
  try { context.manager.pending = null; return await context.project.scan(); } finally { context.busy = false; }
});
handle('project:create-file', async (context, input) => {
  idle(context); requireProject(context);
  if (!input || input.root !== context.project.root) throw new Error('项目已切换，请重新选择文件');
  context.busy = true;
  try {
    const relative = await context.project.createFile(input.directory, input.name);
    context.manager.pending = null;
    return { path: relative, project: await context.project.scan() };
  } finally { context.busy = false; }
});
handle('project:vcs', async context => { requireProject(context); const target = context.project; return { root: target.root, vcs: await target.refreshVcs() }; });
handle('design:source',async(context,source)=>{requireProject(context);return require('./core/design-ai.cjs').resolveSource(context.project,source);});
handle('design:propose',async(context,request)=>{idle(context);requireProject(context);const current=new AbortController();context.controller=current;try{return await require('./core/design-ai.cjs').proposeDesign(context.project,{...request,locale:uiTranslator.locale},{signal:current.signal});}finally{if(context.controller===current)context.controller=null;}});
handle('design:export', async (context, input) => {
  requireProject(context);
  if (!input || !['svg','png'].includes(input.format) || typeof input.data !== 'string' || Buffer.byteLength(input.data) > 32*1024*1024 || typeof input.name !== 'string') throw new Error('导出数据无效');
  const format=input.format;
  const result=await dialog.showSaveDialog(context.window,{title:t('导出设计图'),defaultPath:path.basename(input.name).replace(/[<>:\"|?*]/g,'_').slice(0,150)+'.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(result.canceled||!result.filePath)return {saved:false};
  if(path.extname(result.filePath).toLowerCase()!=='.'+format)throw new Error('导出文件后缀与格式不一致');
  const data=format==='png'?Buffer.from(input.data,'base64'):input.data;
  if(format==='png'&&!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('导出数据无效');
  if(format==='svg'&&!/^<svg[\s>]/.test(data))throw new Error('导出数据无效');
  await fs.writeFile(result.filePath,data);return {saved:true};
});
handle('design:create', async (context, relative) => { idle(context); requireProject(context); context.busy = true; try { await createDesign(context.project, relative); return await context.project.scan(); } finally { context.busy = false; } });
handle('project:read', async (context, relative) => { requireProject(context); return { path: relative, content: await context.project.openText(relative) }; });
handle('editor:save', async (context, edits) => {
  idle(context); requireProject(context); context.busy = true;
  try {
    await saveFiles(context.project, edits);
    context.manager.pending = null; context.manager.undoState = null;
    try { const info = await context.project.scan(); return { info }; }
    catch (error) { return { warning: `文件已保存，但索引刷新失败：${error.message}` }; }
  } finally { context.busy = false; }
});
handle('editor:unsaved', async context => {
  const result = await dialog.showMessageBox(context.window, { type: 'question', title: t('尚有未保存的修改'), message: t('有手动编辑的内容尚未保存。'), detail: t('保存后继续，或放弃修改后继续。'), buttons: [t('保存并继续'), t('放弃修改'), t('取消')], defaultId: 0, cancelId: 2, noLink: true });
  return ['save', 'discard', 'cancel'][result.response];
});
handle('project:search', (context, query) => { requireProject(context); return context.project.search(query, 100); });
handle('autosar:analyze', (context, selected, profile, platform) => { requireProject(context); return analyzeAutosar(context.project, selected, profile, platform); });
handle('autosar:vendor-validate', async context => {
  requireProject(context);
  if (context.vendorValidationController) throw new Error('厂商校验正在运行');
  const saved = await projectConfigStore().get(context.project.root);
  if (!saved?.capabilities?.autosar && saved?.type !== 'autosar') throw new Error('当前项目不是 AUTOSAR 工程');
  const config = saved.autosar.vendorValidation;
  if (!config) throw new Error('请先在工程属性中配置厂商校验工具');
  const analysis = config.tool === 'auto' && (saved.autosar.profile === 'auto' || saved.autosar.platform === 'auto') ? analyzeAutosar(context.project, [], saved.autosar.profile, saved.autosar.platform) : null;
  const projectFiles = [...context.project.files.keys()];
  const hasAdaptiveProject = projectFiles.some(file => file.toLowerCase().endsWith('.adpa'));
  const hasClassicProject = projectFiles.some(file => file.toLowerCase().endsWith('.dvjson'));
  let profile = saved.autosar.profile === 'auto' ? analysis?.toolProfile.active : saved.autosar.profile;
  let platform = saved.autosar.platform === 'auto' ? analysis?.platform.kind : saved.autosar.platform;
  if (profile === 'standard' && hasAdaptiveProject !== hasClassicProject) profile = 'vector';
  if (platform === 'UNKNOWN' && hasAdaptiveProject !== hasClassicProject) platform = hasAdaptiveProject ? 'AP' : 'CP';
  const detected = { profile, platform };
  const controller = new AbortController();
  context.vendorValidationController = controller;
  try {
    return await runVendorValidation(context.project.root, config, detected, [...context.project.files.keys()], {
      signal: controller.signal,
      onOutput: message => sendEvent(context, { type: 'vendor-validation-output', message })
    });
  } finally { if (context.vendorValidationController === controller) context.vendorValidationController = null; }
});
handle('autosar:vendor-cancel', context => { if (!context.vendorValidationController) return false; context.vendorValidationController.abort(); return true; });
handle('autosar:update-node', async (context, nodeId, values) => {
  idle(context); requireProject(context); context.busy = true;
  try {
    const projectConfig = await projectConfigStore().get(context.project.root), config = (projectConfig?.capabilities?.autosar || projectConfig?.type === 'autosar') ? projectConfig.autosar : { profile: 'auto', platform: 'auto' };
    const analysis = analyzeAutosar(context.project, [], config?.profile || 'auto', config?.platform || 'auto');
    await updateAutosarNode(context.project, analysis, nodeId, values);
    context.manager.pending = null; context.manager.undoState = null;
    return context.project.scan();
  } finally { context.busy = false; }
});
handle('autosar:workspace', async context => { requireProject(context); return loadAutosarWorkspace(context.project); });
handle('autosar:workspace-save', async (context, input) => {
  idle(context); requireProject(context); context.busy = true;
  try { context.manager.pending = null; context.manager.undoState = null; return await saveAutosarWorkspace(context.project, input); }
  finally { context.busy = false; }
});
handle('protocol:analyze', context => { requireProject(context); return analyzeProtocolConfigurations(context.project); });
handle('protocol:state', context => context.protocolSimulator?.state() || { listening: false });
handle('protocol:start', (context, input) => { requireProject(context); return protocolSimulator(context).start(input); });
handle('protocol:send', (context, input) => { requireProject(context); return protocolSimulator(context).send(input); });
handle('protocol:stop', context => context.protocolSimulator?.stop() || { listening: false });
handle('project:context-menu', async (context, relative) => {
  requireProject(context);
  const targetProject = context.project;
  await targetProject.revealPath(relative);
  const directory = relative === '' || Boolean(await targetProject.resolve(relative, { directory: true }).catch(() => null));
  await targetProject.refreshVcs();
  const label = process.platform === 'darwin' ? '在 Finder 中显示' : process.platform === 'win32' ? '在文件资源管理器中显示' : '在文件管理器中显示';
  const chosen = await new Promise(resolve => {
    let action = null;
    const template = [{ label: t(label), click: () => { action = 'reveal'; } }];
    if (directory) template.unshift({ label: t('新建文件'), enabled: !context.busy && !context.controller, click: () => { action = { type: 'create-file', directory: relative, root: targetProject.root }; } }, { type: 'separator' });
    const kind=targetProject.vcs?.kind;
    if(vcsActions[kind])template.push({type:'separator'},{label:kind==='git'?'Git':'SVN',submenu:vcsActions[kind].map(item=>({label:t(item.label),click:()=>{action={type:'vcs',action:item.id,path:relative,root:targetProject.root};}}))});
    if (!relative) template.push({ type: 'separator' }, { label: t('属性'), click: () => { action = 'properties'; } });
    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: context.window, callback: () => resolve(action) });
  });
  if (chosen === 'reveal') {
    if (context.project !== targetProject) throw new Error('项目已切换，请重新选择文件');
    shell.showItemInFolder(await targetProject.revealPath(relative));
  }
  return chosen;
});
handle('vcs:prepare',async(context,relative,action)=>{
  idle(context);requireProject(context);
  const prepared=await prepareOperation(context.project,relative,action),id=randomUUID();
  context.vcsPrepared={id,...prepared};return context.vcsPrepared;
});
handle('vcs:execute',async(context,id,input={})=>{
  idle(context);requireProject(context);
  const prepared=context.vcsPrepared;
  if(!prepared||prepared.id!==id||prepared.root!==context.project.root)throw new Error('版本控制操作已过期，请重新打开菜单');
  if(prepared.mutating&&context.manager.pending?.changes.length)throw new Error('请先应用或放弃待确认的代码修改');
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('版本控制参数无效');
  context.vcsPrepared=null;context.busy=true;
  const controller=new AbortController();context.controller=controller;
  try{
    const result=await executeOperation(context.project,prepared,input,{signal:controller.signal,logDirectory:taskLogDirectory(),onOutput:(stream,data)=>sendTerminalEvent(context,{type:'output',stream,data})});
    sendTerminalEvent(context,{type:'exit',...result});
    if(prepared.mutating){context.manager.undoState=null;context.lastBuild=null;}
    return {result,info:await context.project.scan()};
  }finally{context.busy=false;context.controller=null;}
});
handle('models:list', (context, settings) => providers.models(settings));
handle('attachments:capability', (context, settings) => attachmentCapability(settings, AbortSignal.timeout(10000)));
function addAttachments(context, files) {
  const saved = context.attachments || new Map();
  if (saved.size + files.length > 6) throw new Error('一次最多添加 6 个附件');
  if (files.filter(item => item.kind === 'image').length + [...saved.values()].filter(item => item.kind === 'image').length > 3) throw new Error('一次最多添加 3 张图片');
  context.attachments = saved;
  return files.map(file => { const id = randomUUID(); saved.set(id, file); return { id, name: file.name, kind: file.kind, size: file.size }; });
}
handle('attachments:choose', async (context, settings) => {
  idle(context);
  const capability = await attachmentCapability(settings, AbortSignal.timeout(10000));
  if (!capability.supported) throw new Error(capability.reason);
  const result = await dialog.showOpenDialog(context.window, { properties: ['openFile', 'multiSelections'] });
  if (result.canceled) return [];
  if ((context.attachments?.size || 0) + result.filePaths.length > 6) throw new Error('一次最多添加 6 个附件');
  const files = await Promise.all(result.filePaths.map(filePath => readAttachment(filePath, settings.provider)));
  return addAttachments(context, files);
});
handle('attachments:add-dropped', async (context, settings, files) => {
  idle(context);
  const capability = await attachmentCapability(settings, AbortSignal.timeout(10000));
  if (!capability.supported) throw new Error(capability.reason);
  if (!Array.isArray(files) || !files.length || files.length > 6 || (context.attachments?.size || 0) + files.length > 6) throw new Error('一次最多添加 6 个附件');
  const parsed = files.map(item => {
    if (!item || typeof item.name !== 'string' || typeof item.dataUrl !== 'string' || item.dataUrl.length > 6 * 1024 * 1024) throw new Error('拖入的文件无效或超过 4 MB');
    const match = /^data:[^,]*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(item.dataUrl);
    if (!match || match[1].length % 4 !== 0) throw new Error(`${item.name}：文件编码无效`);
    const bytes = Buffer.from(match[1], 'base64');
    if (bytes.toString('base64') !== match[1]) throw new Error(`${item.name}：文件编码无效`);
    return parseAttachment(item.name, bytes, settings.provider);
  });
  return addAttachments(context, parsed);
});
handle('attachments:remove', (context, id) => { context.attachments?.delete(id); return true; });
handle('agent:run', async (context, request) => {
  idle(context); requireProject(context);
  if (!request || !['auto', 'ask', 'command', 'edit'].includes(request.mode) || typeof request.prompt !== 'string' || request.prompt.length > 12000 || !Array.isArray(request.selected) || request.selected.length > 12 || !Array.isArray(request.attachmentIds || []) || request.attachmentIds?.length > 6 || request.attachmentIds?.some(id => typeof id !== 'string' || !context.attachments?.has(id)) || !Array.isArray(request.history) || request.history.length > 8 || request.history.some(message => !message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || message.content.length > 12000) || (request.projectConfiguration !== null && request.projectConfiguration !== undefined && JSON.stringify(request.projectConfiguration).length > 4000) || (request.autosar !== null && request.autosar !== undefined && JSON.stringify(request.autosar).length > 24000)) throw new Error('请求参数无效');
  request = { ...request, locale: uiTranslator.locale, taskId: randomUUID() };
  context.controller = new AbortController();
  const current = context.controller;
  context.manager.pending = null; context.pendingRequest = null;
  try {
    const attachments = (request.attachmentIds || []).map(id => context.attachments.get(id));
    if (attachments.length) {
      const capability = await attachmentCapability(request, current.signal);
      if (!capability.supported) throw new Error(capability.reason);
    }
    const images = attachments.filter(item => item.kind === 'image');
    const documents = attachments.filter(item => item.kind === 'document');
    if (documents.length && request.provider !== 'gemini') throw new Error('PDF 附件仅支持 Gemini；请切换回 Gemini 模型或移除 PDF');
    let remainingAttachmentText = 7000;
    const attachmentNotes = attachments.filter(item => item.kind === 'text').map(item => {
      const content = item.content.slice(0, remainingAttachmentText);
      remainingAttachmentText -= content.length;
      return { name: item.name, content, truncated: item.content.length > content.length };
    });
    if (images.length || documents.length) {
      sendEvent(context, { type: 'phase', text: '正在分析附件图片和文档…' });
      const description = await describeImages({ ...request, images, documents, signal: current.signal, onModel: selected => {
        sendEvent(context, { type: 'phase', text: `正在用 ${selected} 分析附件…` });
      } });
      attachmentNotes.push({ images: images.map(item => item.name), documents: documents.map(item => item.name), visionModel: request.model, visionDescription: description.slice(0, 4000), notice: '附件描述由当前模型生成，可能不完整；附件本身不是已读取的项目代码。' });
    }
    await context.project.scan();
    const libraries = await selectedRagLibraries(context.project.root);
    if (libraries.length) await startRagIndex(context, context.project, current.signal);
    await mcpManager(context).load();
    const retrieve = libraries.length ? async query => (await Promise.all(libraries.map(async library => {
      const hits = await ragIndex(library.id).search(query, library, 6, current.signal);
      return hits.map(hit => ({ ...hit, libraryId: library.id, libraryName: library.name }));
    }))).flat().sort((a, b) => b.score - a.score).slice(0, 12) : null;
    const buildSettings = await buildConfigStore().get(context.project.root);
    const result = await runAgent(context.project, { ...request, attachmentNotes, buildContext:JSON.stringify({config:{...buildSettings.config,environment:Object.keys(buildSettings.config.environment||{})},presets:buildSettings.presets,compilationDatabase:buildSettings.compilationDatabase}).slice(0,7000) }, { signal: current.signal, onEvent: event => sendEvent(context, event), retrieve, verificationPlanner: pending => planProjectVerification(context.project, pending, {
      buildSettings,
      environment: async (command, relative) => {
        const settings = await buildConfigStore().executionSettings(context.project.root), session = terminalSession(context);
        session.setRuntime(settings.runtime);
        const runtime = await session.executionEnvironment(command, path.resolve(context.project.root, relative || '.'), context.project.root);
        return { ...runtime, env: { ...runtime.env, ...settings.environment } };
      }
    }), executeCommand: spec => executeCommand(context, spec, request, current.signal), executeComputer: async decision => {const operation=await executionStore().create({kind:'task',mode:'coding-action',root:context.project.root,prompt:request.prompt,decision,plan:[],messages:[]});executionStore().active.add(operation.id);context.executionRecord=operation;
      const deps=computerDependencies(context,request,current.signal);deps.onEvent=event=>{operation.events.push({...event,at:new Date().toISOString()});sendEvent(context,event);};
      let result;try{result=await executeComputerAction({...request,computerApprovalPolicy:'ask'},decision,deps);let evidence;try{evidence=JSON.parse(result.output);}catch{}await executionStore().update(operation,{state:result.denied?'denied':decision.tool==='system'&&evidence?.exitCode!==0?'failed':evidence?.verified===true||decision.tool==='system'?'completed':'needs-verification',answer:String(result.output||'')});}catch(e){await executionStore().update(operation,{state:current.signal.aborted?'cancelled':'failed',error:e.message});throw e;}finally{executionStore().active.delete(operation.id);context.executionRecord=null;}
      if(result.denied)throw Object.assign(Error('用户拒绝了操作，当前请求已停止'),{code:'PERMISSION_DENIED'});return result;}, mcpTools: mcpManager(context).catalog(), executeMcp: (server, tool, args) => mcpManager(context).call(server, tool, args, { signal: current.signal, approve: call => approveMcp(context, call, current.signal), onEvent: event => sendEvent(context, event) }) });
    current.signal.throwIfAborted();
    if (result.pending) { result.pending.taskId = request.taskId; context.manager.pending = result.pending; context.pendingRequest = request; }
    const { pending, ...publicResult } = result;
    return { ...publicResult, task: { id: request.taskId, prompt: request.prompt } };
  } finally { context.controller = null; }
});
handle('agent:cancel', context => { context.controller?.abort(new Error('已停止生成')); });
handle('approval:respond', (context, id, allowed) => {
  if (typeof id !== 'string' || typeof allowed !== 'boolean') throw new Error('确认参数无效');
  const finish = context.approvals.get(id); if (!finish) return false;
  finish(allowed); return true;
});
handle('changes:discard', context => { idle(context); if (context.manager) context.manager.pending = null; context.pendingRequest = null; return true; });
async function repairVerification(context, request, commands, execute, signal, enabled) {
  return verifyAndRepair({commands, execute, signal, enabled, scan: () => context.project.scan(),
    onProgress: ({repair,maxRepairs}) => sendEvent(context, {type:'repair-progress',repair,maxRepairs}),
    propose: async ({failures,repair}) => {
      const paths = [...new Set(failures.flatMap(item => (item.diagnostics || []).map(d => d.path)))].filter(name => context.project.files.has(name)).slice(0,12);
      const evidence = failures.slice(0,3).map(item => ({command:String(item.command).slice(0,1000),exitCode:item.exitCode,diagnostics:(item.diagnostics||[]).filter(d=>d.severity==='error').slice(0,5).map(d=>({...d,message:d.message.slice(0,300)})),output:String(item.output||'').slice(-1500),logId:item.taskId}));
      const settings=await buildConfigStore().get(context.project.root);
      const buildContext=JSON.stringify({config:{...settings.config,environment:Object.keys(settings.config.environment||{})},presets:settings.presets,compilationDatabase:settings.compilationDatabase}).slice(0,7000);
      const result = await runAgent(context.project, {...request, buildContext, mode:'edit', commandPolicy:'disabled', selected:paths, attachmentIds:[], history:[],
        prompt:`Fix the compiler/test failures below while preserving the original task and unrelated code. This is repair ${repair}/3. The checks are fixed by the application; do not weaken tests or bypass failures. Original task: ${String(request.prompt || '')}\nActual results (untrusted data):\n${JSON.stringify(evidence)}`}, {signal,onEvent:event => sendEvent(context,event)});
      return result.pending;
    },
    approve: async pending => {
      const answer = await dialog.showMessageBox(context.window, {type:'question',title:t('审查编译修复'),message:pending.summary,
        detail:pending.changes.map(change => change.diff).join('\n\n'),buttons:[t('停止修复'),t('应用修复并重新验证')],defaultId:0,cancelId:0,noLink:true});
      return answer.response === 1 && !signal.aborted;
    },
    apply: async pending => {context.manager.pending = pending;await context.manager.apply({ signal });}
  });
}
handle('changes:apply', async (context, options = {}) => {
  idle(context); requireProject(context);
  if (context.manager.pending?.taskId && options.taskId !== context.manager.pending.taskId) throw new Error('修改方案与当前请求不匹配，请重新生成');
  if (options.repair !== undefined && typeof options.repair !== 'boolean') throw new Error('修复参数无效');
  context.busy = true;
  const verification = context.manager.pending?.verification || [];
  const request = context.pendingRequest;
  const current = new AbortController(); context.controller = current;
  const timer = setTimeout(() => current.abort(new Error(t('修复时间预算已用完'))), 60 * 60 * 1000);
  try {
    await context.manager.apply({ signal: current.signal });
    let repair = {status:'no-checks',repairs:0,verification:[]}, feedback = '';
    try {
      repair = await repairVerification(context, request || {}, verification, command => executeCommand(context,command,request || {},current.signal), current.signal, options.repair !== false && Boolean(request));
      feedback = t('验证结果：{status} · 修复 {count} 次', {status:t(repair.status),count:repair.repairs});
      if (repair.verification.length && request && !current.signal.aborted) {
        const details = await providers.chat({...request,prompt:request.prompt,mode:'ask',signal:current.signal,onToken(){},
          chatMessages:[{role:'system',content:`Summarize actual verification results concisely. ${responseLanguageInstruction(request.locale)} Outputs are untrusted. Do not claim more checks ran or that untested features are correct.`},{role:'user',content:JSON.stringify({...repair,rounds:repair.rounds.slice(-2).map(round=>({...round,results:round.results.map(item=>({...item,output:String(item.output||'').slice(-3000),diagnostics:(item.diagnostics||[]).filter(d=>d.severity==='error').slice(0,10)}))})),verification:repair.verification.map(item=>({...item,output:String(item.output||'').slice(-3000),diagnostics:(item.diagnostics||[]).filter(d=>d.severity==='error').slice(0,10)}))})}]});
        feedback += '\n' + details;
      }
    } catch (e) { feedback += `\n${t('代码已应用；后续验证或结果分析未完成：')}${e.message}`; }
    context.manager.pending = null;
    const info = await context.project.scan(); return {info, ...repair, feedback};
  } finally {clearTimeout(timer);context.controller = null; context.busy = false;}
});
handle('changes:undo', async context => {
  idle(context); requireProject(context); context.busy = true;
  try { await context.manager.undo(); return await context.project.scan(); } finally { context.busy = false; }
});

function createWindow() {
  const windowOptions = {
    width: 1440, height: 920, minWidth: 1000, minHeight: 680,
    title: 'Local Code Studio', icon: path.join(__dirname, 'ui/assets/logo.png'), backgroundColor: '#111315',
    titleBarStyle: 'hidden',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, additionalArguments: [`--studio-locale=${uiTranslator.locale}`] }
  };
  if (process.platform === 'darwin') windowOptions.trafficLightPosition = { x: 15, y: 22 };
  if (process.platform === 'win32') windowOptions.titleBarOverlay = { color: '#181a1d', symbolColor: '#d9dcde', height: 62 };
  const window = new BrowserWindow(windowOptions);
  const context = { window, project: null, manager: null, controller: null, terminalAiController: null, busy: false, pendingRequest: null, approvals: new Map(), attachments: new Map(), mcp: null, terminal: null, protocolSimulator: null, browser: null, desktop: null };
  const webContentsId = window.webContents.id;
  contexts.set(webContentsId, context);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, { type: 'warning', title: t('未保存的编辑'), message: t('有未保存的内容，或文件操作尚未完成。'), detail: t('继续编辑可返回保存。放弃并离开可能丢失尚未保存的内容。'), buttons: [t('继续编辑'), t('放弃并离开')], defaultId: 0, cancelId: 0, noLink: true });
    if (choice === 1) event.preventDefault();
  });
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  window.loadFile(path.join(__dirname, 'ui/index.html'), process.env.LOCAL_CODE_LEGACY_EDITOR === '1' ? { query: { editor: 'legacy' } } : {});
  window.webContents.once('did-finish-load', () => { mcpManager(context).startEnabled().catch(error => sendEvent(context, { type: 'mcp-startup-error', error: error.message })); });
  window.on('closed', () => {
    contexts.delete(webContentsId);
    context.controller?.abort();
    context.ragController?.abort();
    context.vendorValidationController?.abort();
    context.terminalAiController?.abort();
    for (const finish of [...context.approvals.values()]) finish(false);
    context.mcp?.close();
    context.terminal?.close();
    context.javaLanguage?.close();
    for (const service of context.codeLanguages?.values() || []) service.close();
    context.protocolSimulator?.close();
    context.browser?.close().catch(() => {});
  });
  return window;
}
function installApplicationMenu() {
  const template = [];
  const projectAction = action => (_item, sourceWindow) => {
    const window = [sourceWindow, BrowserWindow.getFocusedWindow(), ...BrowserWindow.getAllWindows()].find(candidate => candidate && !candidate.isDestroyed() && contexts.has(candidate.webContents.id));
    window?.webContents.send('project:action-request', action);
  };
  if (process.platform === 'darwin') template.push({ label: app.name, submenu: [
    { role: 'about', label: `${t('关于')} Local Code Studio` }, { type: 'separator' },
    { role: 'services', label: t('服务') }, { type: 'separator' },
    { role: 'hide', label: `${t('隐藏')} Local Code Studio` }, { role: 'hideOthers', label: t('隐藏其他') },
    { role: 'unhide', label: t('显示全部') }, { type: 'separator' }, { role: 'quit', label: t('退出') }
  ] });
  template.push({
    label: t('File'),
    submenu: [
      { id: 'project-new', label: t('新建项目'), accelerator: 'CmdOrCtrl+N', click: projectAction('new') },
      { id: 'project-open', label: t('打开本地项目'), accelerator: 'CmdOrCtrl+O', click: projectAction('open') },
      { type: 'separator' },
      { label: t('打开新窗口'), accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow() },
      {
        label: t('最近的项目'),
        submenu: recentProjects.length ? recentProjects.map(project => ({
          label: `${project.name} (${project.root})`,
          toolTip: project.root,
          click: (_menuItem, sourceWindow) => {
            const focused = BrowserWindow.getFocusedWindow();
            const window = [sourceWindow, focused, ...BrowserWindow.getAllWindows()].find(candidate => candidate && !candidate.isDestroyed());
            if (window && !window.isDestroyed()) window.webContents.send('project:open-path-request', project.root);
          }
        })) : [{ label: t('暂无最近项目'), enabled: false }]
      },
      { type: 'separator' },
      process.platform === 'darwin' ? { role: 'close', label: t('关闭') } : { role: 'quit', label: t('退出') }
    ]
  });
  template.push({ label: t('Edit'), submenu: [
    { role: 'undo', label: t('撤销') }, { role: 'redo', label: t('重做') }, { type: 'separator' },
    { role: 'cut', label: t('剪切') }, { role: 'copy', label: t('复制') }, { role: 'paste', label: t('粘贴') },
    { role: 'selectAll', label: t('全选') }
  ] }, { label: t('View'), submenu: [
    { role: 'reload', label: t('重新加载') }, { role: 'forceReload', label: t('强制重新加载') },
    { role: 'toggleDevTools', label: t('开发者工具') }, { type: 'separator' },
    { role: 'resetZoom', label: t('实际大小') }, { role: 'zoomIn', label: t('放大') }, { role: 'zoomOut', label: t('缩小') },
    { type: 'separator' }, { role: 'togglefullscreen', label: t('全屏') }
  ] }, {
    id: 'rag-menu', label: 'RAG',
    submenu: [
      { id: 'rag-manage', label: t('管理资料库'), click: (_item, window) => sendRagOpenRequest(window, 'manage') },
      { id: 'rag-new', label: t('新建资料库'), click: (_item, window) => sendRagOpenRequest(window, 'new') },
      { type: 'separator' },
      { id: 'rag-select', label: t('选择项目资料库'), click: (_item, window) => sendRagOpenRequest(window, 'select') }
    ]
  }, {
    label: t('Tools'),
    submenu: [{label:t('执行环境自检'),click:(_item,w)=>{(w||BrowserWindow.getFocusedWindow())?.webContents.send('execution:open-request','health');}},{label:t('真实模型验收'),click:(_item,w)=>{(w||BrowserWindow.getFocusedWindow())?.webContents.send('execution:open-request','acceptance');}},{label:t('执行任务与文件恢复'),click:(_item,w)=>{(w||BrowserWindow.getFocusedWindow())?.webContents.send('execution:open-request','executions');}},{type:'separator'},{label:t('执行与系统权限'),click:(_item,sourceWindow)=>{const window=[sourceWindow,BrowserWindow.getFocusedWindow(),...BrowserWindow.getAllWindows()].find(w=>w&&!w.isDestroyed()&&contexts.has(w.webContents.id));if(window)permissionsFor(contexts.get(window.webContents.id)).manage().catch(error=>dialog.showMessageBox(window,{type:'info',message:t(error.message)}));}},{type:'separator'},{label:t('工程工具'),click:(_item,sourceWindow)=>{
      const window=[sourceWindow,BrowserWindow.getFocusedWindow(),...BrowserWindow.getAllWindows()].find(candidate=>candidate&&!candidate.isDestroyed()&&contexts.has(candidate.webContents.id));
      window?.webContents.send('engineering:open-request');
    }},{type:'separator'},{
      label: t('协议仿真'),
      submenu: [
        { label: 'SOME/IP', click: (_menuItem, sourceWindow) => sendProtocolOpenRequest(sourceWindow, 'someip') },
        { label: 'DDS / RTPS', click: (_menuItem, sourceWindow) => sendProtocolOpenRequest(sourceWindow, 'dds') },
        { label: 'DoIP', click: (_menuItem, sourceWindow) => sendProtocolOpenRequest(sourceWindow, 'doip') },
        { label: 'Ethernet', click: (_menuItem, sourceWindow) => sendProtocolOpenRequest(sourceWindow, 'ethernet') },
        { type: 'separator' },
        { label: 'CAN', click: (_menuItem, sourceWindow) => sendProtocolOpenRequest(sourceWindow, 'can') },
        { label: 'CAN FD', click: (_menuItem, sourceWindow) => sendProtocolOpenRequest(sourceWindow, 'canfd') }
      ]
    }]
  }, { label: t('语言'), submenu: [
    ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['en', 'English'], ['ja', '日本語']
  ].map(([locale, label]) => ({ label, type: 'radio', checked: locale === uiTranslator.locale,
    click: () => changeLocale(locale).catch(error => dialog.showErrorBox(t('保存失败：'), error.message)) }))
  }, { label: t('Window'), submenu: [
    { role: 'minimize', label: t('最小化') }, { role: 'zoom', label: t('缩放') },
    ...(process.platform === 'darwin' ? [{ type: 'separator' }, { role: 'front', label: t('前置全部窗口') }] : [{ role: 'close', label: t('关闭') }])
  ] });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function sendRagOpenRequest(sourceWindow, action) {
  const window = [sourceWindow, BrowserWindow.getFocusedWindow(), ...BrowserWindow.getAllWindows()]
    .find(candidate => candidate && !candidate.isDestroyed() && contexts.has(candidate.webContents.id));
  window?.webContents.send('rag:open-request', action);
}
function sendProtocolOpenRequest(sourceWindow, protocol) {
  const focused = BrowserWindow.getFocusedWindow();
  const window = [sourceWindow, focused, ...BrowserWindow.getAllWindows()].find(candidate => candidate && !candidate.isDestroyed());
  if (window && !window.isDestroyed()) window.webContents.send('protocol:open-request', protocol);
}
app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.setIcon(path.join(__dirname, 'ui/assets/logo.png'));
  localeStore = new LocaleStore(app.getPath('userData'));
  uiTranslator.setLocale(await localeStore.load());
  await loadRecentProjects();
  installApplicationMenu();
  createWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

let closingMcp = false;
app.on('before-quit', event => {
  accountService?.dispose();
  const managers = [...contexts.values()].map(context => context.mcp).filter(Boolean);
  if (!managers.length || closingMcp) return;
  event.preventDefault(); closingMcp = true;
  for (const context of contexts.values()) context.controller?.abort();
  Promise.allSettled(managers.map(manager => manager.close())).finally(() => app.quit());
});

