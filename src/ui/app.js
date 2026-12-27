/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const $ = id => document.getElementById(id);
const api = window.studio;
document.body.dataset.platform = api.platform;
let info = null, currentFile = null, selected = [], running = false, writing = false, hasChanges = false, canUndo = false, activeMessage, toastTimer, fileRequest = 0, commandApprovalId = null, responseMode = 'auto';
let connecting = true, validating = false;
let chatHistory = [];
let pendingTask = null;
let chatSessions = [], activeChatId = null;
const chatDrafts = new Map();
let composerAttachments = [];
let attachmentCapability = null, attachmentCapabilityVersion = 0;
const commandViews = new Map();
const fileBuffers = new Map();
const editorBreakpoints = window.editorGutter.createStore(window.localStorage);
let openFiles = [];
const normalizeLines = text => text.replace(/\r\n?/g, '\n');
const bufferDirty = buffer => buffer && buffer.text !== normalizeLines(buffer.original);
const dirtyPaths = () => [...fileBuffers].filter(([, buffer]) => bufferDirty(buffer)).map(([path]) => path);
const defaults = { ollama: 'http://127.0.0.1:11434', lmstudio: 'http://127.0.0.1:1234/v1', deepseek: 'https://api.deepseek.com/v1', openai: 'https://api.openai.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta' };
const serviceNames = { ollama: 'Ollama', lmstudio: 'LM Studio', deepseek: 'DeepSeek', openai: 'OpenAI', gemini: 'Gemini' };
const sessionKeys = new Map();
let activeProvider = null;
let savedConnections = [], selectedConnection = null;
let connectedModel = '', connectedSettings = null;
let connectionSnapshot = null, draftKeys = new Map(), draftProvider = null;
const activeModelConnection = () => connectedSettings && connectedModel ? { ...connectedSettings, model: connectedModel } : null;
window.activeModelConnection = activeModelConnection;
let editorFindQuery = '', editorFindMatches = [], editorFindIndex = -1;
const cloudProvider = () => ['deepseek', 'openai', 'gemini'].includes($('provider').value);
const serviceName = () => serviceNames[$('provider').value];
const settingKey = key => `${$('provider').value}:${key}`;
const connectionSettings = () => ({ provider: $('provider').value, base: $('endpoint').value, apiKey: $('provider').value !== 'ollama' ? $('api-key').value : '', commandPolicy: $('command-policy').value });
const builtinRagModel = 'Xenova/bge-small-zh-v1.5';
const ragDefaults = { builtin: '', ollama: defaults.ollama, lmstudio: defaults.lmstudio, openai: defaults.openai, gemini: defaults.gemini };
let ragConfig = null;
let ragLoadVersion = 0;
let lastRagLogState = '';
let ragLibraries = [], selectedRagLibraryId = null, ragProjectSelected = new Set();
const ragLibraryStatuses = new Map();
function renderRagFields() {
  const builtin = $('rag-provider').value === 'builtin';
  $('rag-endpoint-field').hidden = builtin;
  $('rag-api-key-field').hidden = builtin;
  $('rag-model-select').hidden = builtin;
  $('rag-model-refresh').hidden = builtin;
  if (builtin) $('rag-model').hidden = false;
  $('rag-model').readOnly = builtin;
  if (builtin) { $('rag-model').value = builtinRagModel; $('rag-endpoint').value = ''; $('rag-api-key').value = ''; $('rag-model-status').textContent = '已自动选择内置离线 Embedding 模型'; }
}
function renderRagStatus(status) {
  const labels = { disabled: 'RAG 未启用', empty: 'RAG 未选择资料库', 'no-documents': 'RAG 目录中没有可索引的文本', idle: 'RAG 等待索引', indexing: `RAG 正在索引 · ${status.indexed || 0}/${status.files || 0} 文件`, ready: `RAG 已就绪 · ${status.chunks || 0} 片段`, error: `RAG 索引失败：${status.error || '未知错误'}` };
  const label = labels[status.state] || 'RAG 等待索引';
  $('rag-info').textContent = label; $('rag-info').title = `${label} · 点击打开工程属性`;
  $('rag-settings-status').textContent = label;
  $('rag-reindex').disabled = !info || !ragConfig?.enabled || !ragProjectSelected.size || status.state === 'indexing';
  if (status.state && status.state !== lastRagLogState && !['disabled', 'idle', 'empty'].includes(status.state)) window.appLog('rag', status.state === 'error' ? 'error' : status.state === 'ready' ? 'success' : 'info', label);
  lastRagLogState = status.state;
  window.renderRagSelectionSummary?.();
}
function ragDraft() {
  return { enabled: $('rag-enabled').checked, libraryIds: [...ragProjectSelected] };
}
function renderRagProjectLibraries() {
  const container = $('rag-project-libraries'); container.replaceChildren();
  window.renderRagSelectionSummary?.();
  if (!ragLibraries.length) { container.textContent = '尚无资料库。先在「RAG → 管理资料库」新建并导入。'; return; }
  for (const library of ragLibraries) {
    const label = document.createElement('label'); label.className = 'rag-project-library';
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = ragProjectSelected.has(library.id);
    input.onchange = () => { if (input.checked) ragProjectSelected.add(library.id); else ragProjectSelected.delete(library.id); renderRagStatus({ state: ragProjectSelected.size ? 'idle' : 'empty' }); };
    const text = document.createElement('span'); text.textContent = library.name;
    const folder = document.createElement('small'); folder.textContent = library.folder;
    label.append(input, text, folder); container.append(label);
  }
}
async function loadRagForProject() {
  const version = ++ragLoadVersion;
  const [config, libraries] = await Promise.all([api.ragConfig(), api.ragLibraries()]);
  if (version !== ragLoadVersion) return;
  ragConfig = config; ragLibraries = libraries; ragProjectSelected = new Set(config.libraryIds.filter(id => libraries.some(library => library.id === id)));
  $('rag-enabled').checked = config.enabled; renderRagProjectLibraries();
  const status = await api.ragStatus();
  if (version === ragLoadVersion) renderRagStatus(status);
}
async function saveRagForProject() {
  const draft = ragDraft();
  if (ragConfig && draft.enabled === ragConfig.enabled && JSON.stringify(draft.libraryIds) === JSON.stringify(ragConfig.libraryIds)) return;
  ragConfig = await api.ragSave(draft);
  renderRagStatus({ state: draft.enabled ? draft.libraryIds.length ? 'indexing' : 'empty' : 'disabled', files: 0, indexed: 0 });
}
function initializeRag() {
  $('rag-provider').value = 'builtin'; renderRagFields();
  renderRagStatus({ state: 'disabled' });
}
function setConnectionState(state, text) {
  const labels = { connected: '已连接', connecting: '正在连接', disconnected: '未连接' };
  $('provider-badge').dataset.state = state;
  $('provider-badge').setAttribute('aria-label', `${serviceName()}，${labels[state]}`);
  $('provider-badge').title = `${serviceName()} · ${labels[state]}`;
  $('connection').textContent = text;
}
function renderCommittedConnection() {
  const provider = connectedSettings?.provider || $('provider').value;
  const name = serviceNames[provider];
  $('provider-badge').textContent = name.toUpperCase();
  $('provider-badge').dataset.state = connectedModel ? 'connected' : 'disconnected';
  $('provider-badge').setAttribute('aria-label', `${name}，${connectedModel ? '已连接' : '未连接'}`);
  $('provider-badge').title = `${name} · ${connectedModel ? '已连接' : '未连接'}`;
  $('connection').textContent = connectedModel ? `${name} · 当前使用 ${connectedModel}` : `${name} 未连接`;
}
function showProviderDraft(provider) {
  $('provider').value = provider;
  $('endpoint').value = localStorage.getItem(`${provider}:endpoint`) || defaults[provider];
  $('api-key').value = draftKeys.get(provider) || sessionKeys.get(provider) || '';
  $('token-field').hidden = provider === 'ollama';
  $('api-key').placeholder = ['deepseek', 'openai', 'gemini'].includes(provider) ? '必填，连接成功后保存' : '可选，连接成功后保存';
  $('connection-hint').textContent = ['deepseek', 'openai', 'gemini'].includes(provider) ? `填写 ${serviceNames[provider]} API Key 后连接并选择文本编程模型。连接成功后自动记住地址和密钥；地址框右侧下拉可选择历史地址。` : provider === 'lmstudio' ? '先在 LM Studio 的 Developer 页面启动服务并加载编程模型；若开启认证，请填写 API Token。' : '请先在本机启动 Ollama，并下载编程模型。';
}
function loadProvider() {
  if (activeProvider) sessionKeys.set(activeProvider, $('api-key').value);
  if (activeProvider && activeProvider !== $('provider').value) clearChanges();
  const name = $('provider').value;
  activeProvider = name;
  $('api-key').value = sessionKeys.get(name) || '';
  $('endpoint').value = localStorage.getItem(settingKey('endpoint')) || (name === 'ollama' ? localStorage.getItem('endpoint') : null) || defaults[name];
  $('endpoint').readOnly = false;
  $('token-field').hidden = name === 'ollama';
  $('api-key').placeholder = cloudProvider() ? '必填，连接成功后保存' : '可选，连接成功后保存';
  $('provider-badge').textContent = serviceName().toUpperCase();
  $('connection-hint').textContent = cloudProvider() ? `填写 ${serviceName()} API Key 后连接并选择文本编程模型。连接成功后自动记住地址和密钥；地址框右侧下拉可选择历史地址。` : name === 'lmstudio' ? '先在 LM Studio 的 Developer 页面启动服务并加载编程模型；若开启认证，请填写 API Token。' : '请先在本机启动 Ollama，并下载编程模型。';
  invalidateConnection();
}
function invalidateConnection() {
  attachmentCapability = null; attachmentCapabilityVersion++;
  connectedModel = ''; connectedSettings = null;
  $('model').replaceChildren();
  setConnectionState('disconnected', `${serviceName()} 未连接`);
  controls();
}
function notify(text, error = false) {
  const toast = $('toast');
  // A dialog is in Chromium's top layer, above every ordinary z-index. Reopen
  // the manual popover so each notification appears above the current dialog.
  if (toast.matches(':popover-open')) toast.hidePopover();
  toast.textContent = text; toast.classList.toggle('error', error); toast.hidden = false;
  toast.showPopover();
  window.appLog('system', error ? 'error' : 'info', text);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidePopover(); toast.hidden = true; }, error ? 12000 : 5000);
}
function controls() {
  $('project-empty-actions').hidden = Boolean(info);
  $('empty-project-open').disabled = running || writing || connecting;
  $('empty-project-new').disabled = running || writing || connecting;
  window.refreshRagPickerControls?.();
  $('send').disabled = !info || !connectedModel || running || writing || connecting;
  $('attach').disabled = !info || running || writing || connecting || !attachmentCapability?.supported;
  $('attach').title = attachmentCapability?.reason || (attachmentCapability ? '添加图片或文本、代码文件' : '连接并选择支持多模态的模型后可添加附件');
  $('stop').hidden = !running && !validating; $('send').hidden = running;
  for (const id of ['connect', 'model', 'endpoint', 'provider', 'api-key', 'command-policy', 'connection-toggle', 'mcp-toggle']) $(id).disabled = running || writing || connecting;
  $('chat-new').disabled = !info || running || writing || hasChanges;
  $('chat-history-toggle').disabled = !info || running || writing || hasChanges;
  $('refresh').disabled = !info || running || writing;
  $('undo').disabled = !canUndo || running || writing || dirtyPaths().length > 0;
  $('apply').disabled = !hasChanges || running || writing || dirtyPaths().length > 0;
  $('review-changes').disabled = !hasChanges || writing;
  $('discard-changes').disabled = !hasChanges || running || writing;
  $('save-file').disabled = !bufferDirty(fileBuffers.get(currentFile)) || running || writing;
  $('find-file').disabled = !currentFile || running || writing;
  $('code-input').readOnly = running || writing;
  window.codeEditor?.lock(running || writing);
  $('pin').disabled = running || writing;
  for (const button of $('editor-tabs').querySelectorAll('button')) button.disabled = running || writing;
  $('search').disabled = !info;
  $('autosar-mode').disabled = !info || !info.files.some(file => file.path.toLowerCase().endsWith('.arxml')) || running || writing;
  for (const button of $('connection-menu').querySelectorAll('button')) button.disabled = running || writing || connecting;
  window.updateBuildControls?.();
  window.designEditor?.setDisabled(running || writing);
}
async function refreshAttachmentCapability() {
  const version = ++attachmentCapabilityVersion;
  attachmentCapability = null; controls();
  const connection = activeModelConnection();
  if (!connection || $('provider-badge').dataset.state !== 'connected') return;
  try {
    const capability = await api.attachmentCapability(connection);
    if (version !== attachmentCapabilityVersion) return;
    attachmentCapability = capability;
  } catch (error) {
    if (version !== attachmentCapabilityVersion) return;
    attachmentCapability = { supported: false, reason: `无法确认当前模型是否支持附件：${error.message}` };
  }
  controls();
}
function updateProject(value) {
  if (value?.root === info?.root && !Object.hasOwn(value, 'projectConfig')) value = { ...value, projectConfig: info.projectConfig };
  info = value;
  window.i18n.release($('project-name')); $('project-name').textContent = value.name; $('project-name').title = value.root;
  $('index-info').textContent = `${value.files.length} 个文件 · ${(value.bytes / 1024 / 1024).toFixed(1)} MB${value.capped ? ' · 已达索引上限' : ''}`;
  selected = selected.filter(p => value.files.some(f => f.path === p));
  if (typeof renderProjectTypeSummary === 'function') renderProjectTypeSummary(value);
  if (typeof updateAutosarAvailability === 'function') updateAutosarAvailability(value);
  renderFiles(); renderContext(); controls();
  window.dispatchEvent(new CustomEvent('project-updated', { detail: { root: value.root } }));
  api.ragStatus().then(renderRagStatus).catch(() => {});
}
let expandedFolders = new Set(), searchCollapsed = new Set(), rootExpanded = true;
let treeSearchVersion = 0, lastTreeQuery = '';
async function showContextMenu(event, relative) {
  event.preventDefault(); event.stopPropagation();
  event.currentTarget.focus();
  try { const choice=await api.contextMenu(relative);if(choice === 'properties' && typeof openProjectProperties === 'function') await openProjectProperties();else if(choice?.type==='create-file' && info?.root===choice.root)showNewFileDialog(choice);else if(choice?.type==='vcs' && info?.root===choice.root)await window.openVcsOperation(choice.path,choice.action); }
  catch (e) { notify(e.message, true); }
}
let newFileTarget = null;
function showNewFileDialog(target) {
  if (running || writing || document.querySelector('dialog[open]')) return;
  newFileTarget = target;
  $('new-file-form').reset(); $('new-file-error').hidden = true;
  $('new-file-directory').textContent = target.directory ? `${info.root}/${target.directory}` : info.root;
  $('new-file-dialog').showModal(); $('new-file-name').focus();
}
$('new-file-cancel').onclick = () => $('new-file-dialog').close();
$('new-file-dialog').addEventListener('cancel', event => { if (writing) event.preventDefault(); });
$('new-file-form').onsubmit = async event => {
  event.preventDefault();
  if (running || writing || !newFileTarget) return;
  writing = true; controls();
  $('new-file-confirm').disabled = true; $('new-file-cancel').disabled = true; $('new-file-error').hidden = true;
  try {
    const result = await api.createFile({ ...newFileTarget, name: $('new-file-name').value });
    updateProject(result.project);
    $('search').value = ''; searchCollapsed.clear(); rootExpanded = true;
    let directory = newFileTarget.directory;
    while (directory) { expandedFolders.add(directory); directory = directory.includes('/') ? directory.slice(0, directory.lastIndexOf('/')) : ''; }
    $('new-file-dialog').close(); await openFile(result.path, true);
  } catch (error) { $('new-file-error').textContent = error.message; $('new-file-error').hidden = false; $('new-file-name').focus(); }
  finally { writing = false; controls(); $('new-file-confirm').disabled = false; $('new-file-cancel').disabled = false; }
};
function renderFiles() {
  const version = ++treeSearchVersion;
  if (!info) return;
  const query = $('search').value.toLowerCase().trim();
  if (query !== lastTreeQuery) { searchCollapsed.clear(); if (query) rootExpanded = true; lastTreeQuery = query; }
  const available = new Map(info.files.map(f => [f.path, f]));
  for (const path of info.textFiles || []) if (!available.has(path)) available.set(path, { path, symbols: [] });
  for (const entry of info.vcs?.entries || []) if (!available.has(entry.path)) available.set(entry.path, { ...entry, symbols: [] });
  const files = [...available.values()].filter(f => !query || f.path.toLowerCase().includes(query) || f.symbols.some(s => s.name.toLowerCase().includes(query)));
  drawTree(files, query);
  if (query) api.search(query).then(results => {
    if (version !== treeSearchVersion) return;
    const merged = new Map(files.map(f => [f.path, f]));
    for (const file of results) merged.set(file.path, file);
    drawTree([...merged.values()], query);
  }).catch(e => { if (version === treeSearchVersion) notify(e.message, true); });
}
function drawTree(files, query) {
  const focusedPath = $('file-tree').contains(document.activeElement) ? document.activeElement.dataset.path : null;
  const scrollTop = $('file-tree').scrollTop;
  $('file-tree').replaceChildren();
  $('project-name').textContent = `${rootExpanded ? '▾' : '▸'} ${info.name}`;
  $('vcs-info').textContent = info.vcs?.error || (info.vcs?.kind ? `${info.vcs.kind.toUpperCase()} · ${info.vcs.entries.length ? info.vcs.entries.length + ' 处变更' : '工作区干净'}` : '未检测到 Git / SVN');
  $('vcs-info').title = $('vcs-info').textContent;
  $('project-name').setAttribute('aria-expanded', String(rootExpanded));
  $('collapse-tree').disabled = false;
  if (!rootExpanded) return;
  const root = { children: new Map() };
  const statuses = new Map();
  for (const entry of info.vcs?.entries || []) {
    let relative = entry.path;
    while (relative) {
      if (!statuses.has(relative)) statuses.set(relative, []);
      statuses.get(relative).push(entry);
      relative = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '';
    }
  }
  for (const file of files) {
    let parent = root, relative = '';
    const parts = file.path.split('/');
    parts.forEach((name, index) => {
      relative = relative ? `${relative}/${name}` : name;
      if (!parent.children.has(name)) parent.children.set(name, { name, path: relative, folder: index < parts.length - 1 || !!file.directory, children: new Map() });
      parent = parent.children.get(name);
      if (index < parts.length - 1 || file.directory) parent.folder = true;
    });
  }
  const focused = new Map();
  const folderOpen = node => query ? !searchCollapsed.has(node.path) : expandedFolders.has(node.path);
  const toggle = node => {
    const set = query ? searchCollapsed : expandedFolders;
    if (set.has(node.path)) set.delete(node.path); else set.add(node.path);
    drawTree(files, query);
  };
  function branch(parent, depth) {
    const list = document.createElement('ul'); list.className = 'tree-group'; list.setAttribute('role', depth === 1 ? 'tree' : 'group');
    if (depth === 1) list.setAttribute('aria-label', '项目文件');
    const nodes = [...parent.children.values()].sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
    for (const node of nodes) {
      const item = document.createElement('li'); item.setAttribute('role', 'none');
      const row = document.createElement('button');
      row.className = `tree-row ${node.folder ? 'tree-folder' : 'file'}${currentFile === node.path ? ' active' : ''}${bufferDirty(fileBuffers.get(node.path)) ? ' dirty' : ''}`;
      row.dataset.path = node.path; row.title = node.path; row.setAttribute('role', 'treeitem'); row.setAttribute('aria-level', String(depth));
      row.setAttribute('aria-label', node.name); row.setAttribute('aria-selected', String(currentFile === node.path));
      if (node.folder) row.setAttribute('aria-expanded', String(folderOpen(node)));
      const chevron = document.createElement('span'); chevron.className = 'tree-chevron'; chevron.textContent = node.folder ? folderOpen(node) ? '▾' : '▸' : '';
      const icon = document.createElement('span'); icon.className = node.folder ? 'tree-icon folder-icon' : 'tree-icon file-icon'; icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span'); label.className = 'tree-label'; label.textContent = node.name;
      row.append(chevron, icon, label);
      const changes = statuses.get(node.path) || [];
      const deleted = changes.some(e => e.path === node.path && e.deleted);
      if (changes.length) {
        const badge = document.createElement('span'); badge.className = 'vcs-badge';
        badge.textContent = [...new Set(changes.map(e => e.status))].sort().join(' ');
        badge.dataset.status = changes.some(e => e.status === 'C') ? 'C' : changes[0].status;
        badge.title = changes.slice(0, 30).map(e => `${e.path}: ${e.detail}`).join('\n');
        row.title += '\n' + badge.title; row.setAttribute('aria-label', `${node.name} ${badge.textContent}`);
        row.append(badge);
      }
      row.classList.toggle('deleted', deleted);
      row.onclick = () => node.folder ? toggle(node) : deleted ? notify('该文件已删除，右键可定位到父目录') : openFile(node.path);
      row.oncontextmenu = event => showContextMenu(event, node.path);
      row.onkeydown = event => {
        const rows = [...$('file-tree').querySelectorAll('.tree-row')], index = rows.indexOf(row);
        let target;
        if (event.key === 'ArrowDown') target = rows[index + 1];
        else if (event.key === 'ArrowUp') target = rows[index - 1];
        else if (event.key === 'Home') target = rows[0];
        else if (event.key === 'End') target = rows.at(-1);
        else if (event.key === 'ArrowRight' && node.folder) { if (!folderOpen(node)) toggle(node); else target = rows[index + 1]; }
        else if (event.key === 'ArrowLeft') {
          if (node.folder && folderOpen(node)) toggle(node);
          else target = focused.get(node.path.slice(0, node.path.lastIndexOf('/')));
        } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) return showContextMenu(event, node.path);
        else return;
        event.preventDefault(); target?.focus();
      };
      focused.set(node.path, row); item.append(row);
      if (node.folder && folderOpen(node)) item.append(branch(node, depth + 1));
      list.append(item);
    }
    return list;
  }
  $('file-tree').append(branch(root, 1));
  if (!files.length) { const empty = document.createElement('div'); empty.className = 'sidebar-empty'; empty.textContent = query ? '没有匹配的文件' : '没有可索引的代码文件'; $('file-tree').append(empty); }
  if (focusedPath) focused.get(focusedPath)?.focus({ preventScroll: true });
  $('file-tree').scrollTop = scrollTop;
}
function editorStatus() {
  const buffer = fileBuffers.get(currentFile);
  $('dirty-status').textContent = bufferDirty(buffer) ? '未保存 ●' : '';
  if (currentFile) { window.i18n.release($('file-path')); $('file-path').textContent = `${currentFile}${bufferDirty(buffer) ? ' ●' : ''}`; } else window.i18n.text($('file-path'), '未打开文件');
  $('design-editor').hidden = !currentFile || !window.designModel.isDesign(currentFile);
  if (!currentFile) window.designEditor.close();
  if (currentFile && window.designModel.isDesign(currentFile) && $('code').hidden) { renderEditorTabs(); controls(); return; }
  const language = window.syntaxHighlight.detectLanguage(currentFile || '');
  if (window.codeEditor?.render(currentFile, buffer, language)) {
    $('code').dataset.language = language;
    refreshEditorFind(false, false);
    renderEditorTabs();
    controls();
    return;
  }
  const highlighted = window.syntaxHighlight.render($('code-input').value, currentFile || '');
  renderEditorGutter(highlighted.language);
  $('code-highlight').innerHTML = highlighted.html;
  refreshEditorFind(false, false);
  $('code').dataset.language = highlighted.language;
  renderEditorTabs();
  controls();
}
function renderEditorGutter(language) {
  const gutter = $('line-numbers'), count = window.editorGutter.lineCount($('code-input').value);
  const supported = Boolean(currentFile && info && window.editorGutter.supportsBreakpoints(language));
  const lines = new Set(supported ? editorBreakpoints.get(info.root, currentFile) : []);
  const fragment = document.createDocumentFragment();
  for (let line = 1; line <= count; line++) {
    const row = document.createElement('div'); row.className = 'editor-gutter-row'; row.dataset.line = String(line);
    if (supported) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'editor-breakpoint'; button.dataset.line = String(line);
      button.classList.toggle('active', lines.has(line)); button.setAttribute('aria-pressed', String(lines.has(line)));
      button.title = `${lines.has(line) ? '取消' : '设置'}第 ${line} 行断点`;
      button.setAttribute('aria-label', button.title); row.append(button);
    } else { const spacer = document.createElement('span'); spacer.className = 'editor-breakpoint-space'; row.append(spacer); }
    const number = document.createElement('span'); number.className = 'editor-line-number'; number.textContent = String(line); row.append(number); fragment.append(row);
  }
  gutter.style.width = `${Math.max(72, 40 + String(count).length * 8)}px`;
  gutter.replaceChildren(fragment); syncEditorScroll();
}
function syncEditorScroll() {
  const input = $('code-input');
  // Reserve the same bottom space as a horizontal textarea scrollbar.
  $('line-numbers').style.paddingBottom = `${16 + input.offsetHeight - input.clientHeight}px`;
  $('line-numbers').scrollTop = input.scrollTop;
  $('code-highlight').scrollTop = input.scrollTop;
  $('code-highlight').scrollLeft = input.scrollLeft;
}
$('line-numbers').addEventListener('wheel', event => {
  if (!event.deltaY || event.ctrlKey) return;
  event.preventDefault();
  $('code-input').scrollTop += event.deltaY * (event.deltaMode === 1 ? 22 : event.deltaMode === 2 ? $('code-input').clientHeight : 1);
  syncEditorScroll();
}, { passive: false });
$('line-numbers').onclick = event => {
  const button = event.target.closest('.editor-breakpoint');
  if (!button || !currentFile || !info) return;
  editorBreakpoints.toggle(info.root, currentFile, Number(button.dataset.line));
  renderEditorGutter($('code').dataset.language);
  $('line-numbers').querySelector(`button[data-line="${button.dataset.line}"]`)?.focus({ preventScroll: true });
};
function renderEditorTabs() {
  const container = $('editor-tabs'); container.replaceChildren(); container.hidden = !openFiles.length;
  for (const path of openFiles) {
    const tab = document.createElement('div'); tab.className = `editor-tab${path === currentFile ? ' active' : ''}`; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(path === currentFile)); tab.title = path;
    const name = document.createElement('button'); name.type = 'button'; name.className = 'editor-tab-name'; name.textContent = path.split('/').at(-1); name.title = path; name.disabled = running || writing; name.onclick = () => openFile(path, true);
    if (bufferDirty(fileBuffers.get(path))) { const dirty = document.createElement('span'); dirty.className = 'editor-tab-dirty'; dirty.textContent = '●'; dirty.title = '未保存'; tab.append(name, dirty); } else tab.append(name);
    const close = document.createElement('button'); close.type = 'button'; close.className = 'editor-tab-close'; close.textContent = '×'; window.i18n.text(close, '关闭 {name}', { name: path }, 'title'); window.i18n.text(close, '关闭 {name}', { name: path }, 'aria-label'); close.disabled = running || writing; close.onclick = event => { event.stopPropagation(); closeEditorFile(path); }; tab.append(close); container.append(tab);
  }
  container.querySelector('.editor-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function showEmptyEditor() {
  currentFile = null; window.codeNavigation?.opened(); resetEditorFind(); $('code').hidden = true; $('file-tools').hidden = true; $('editor-tabs').hidden = true; $('welcome').hidden = false; window.i18n.text($('file-path'), '未打开文件'); editorStatus(); renderFiles(); renderContext();
}
async function closeEditorFile(path) {
  const buffer = fileBuffers.get(path);
  if (bufferDirty(buffer)) {
    writing = true; controls(); let choice;
    try { choice = await api.unsaved(); } catch (error) { notify(error.message, true); return; } finally { writing = false; controls(); }
    if (choice === 'save') { if (!(await saveBuffers([path]))) return; }
    else if (choice !== 'discard') return;
    else editorBreakpoints.update(info.root, path, buffer.text, normalizeLines(buffer.original));
  }
  const index = openFiles.indexOf(path); openFiles = openFiles.filter(item => item !== path); fileBuffers.delete(path); window.codeEditor?.prune();
  if (currentFile !== path) { renderEditorTabs(); renderFiles(); return; }
  const next = openFiles[Math.min(index, openFiles.length - 1)];
  if (next) await openFile(next, true); else showEmptyEditor();
}
function editorFindOffsets(text, query) {
  if (!query) return [];
  const haystack = text.toLocaleLowerCase(), needle = query.toLocaleLowerCase(), matches = [];
  let offset = 0;
  while ((offset = haystack.indexOf(needle, offset)) >= 0) { matches.push({ start: offset, end: offset + query.length }); offset += Math.max(1, query.length); }
  return matches;
}
function paintEditorFindMatches() {
  const root = $('code-highlight');
  if (!editorFindMatches.length) return;
  const textNodes = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  let sourceOffset = 0;
  for (const textNode of textNodes) {
    const text = textNode.nodeValue, nodeStart = sourceOffset, nodeEnd = nodeStart + text.length; sourceOffset = nodeEnd;
    const intersections = editorFindMatches.map((match, index) => ({ match, index })).filter(({ match }) => match.start < nodeEnd && match.end > nodeStart);
    if (!intersections.length) continue;
    const fragment = document.createDocumentFragment(); let cursor = 0;
    for (const { match, index } of intersections) {
      const start = Math.max(0, match.start - nodeStart), end = Math.min(text.length, match.end - nodeStart);
      if (start > cursor) fragment.append(document.createTextNode(text.slice(cursor, start)));
      const mark = document.createElement('mark'); mark.className = `editor-find-match${index === editorFindIndex ? ' active' : ''}`; mark.dataset.matchIndex = String(index); mark.textContent = text.slice(start, end); fragment.append(mark); cursor = end;
    }
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
    textNode.replaceWith(fragment);
  }
}
function revealEditorFindMatch() {
  if (window.codeEditor?.visible) return window.codeEditor?.find(editorFindMatches, editorFindIndex, true);
  const match = editorFindMatches[editorFindIndex]; if (!match) return;
  const input = $('code-input'), before = input.value.slice(0, match.start), line = (before.match(/\n/g) || []).length, lastBreak = before.lastIndexOf('\n'), column = match.start - lastBreak - 1;
  input.scrollTop = Math.max(0, 16 + line * 22 - input.clientHeight / 2);
  input.scrollLeft = Math.max(0, column * 7.25 - input.clientWidth / 2);
  syncEditorScroll();
}
function refreshEditorFind(resetIndex = false, reveal = false) {
  const query = $('editor-find-input').value;
  if (query !== editorFindQuery || resetIndex) editorFindIndex = query ? 0 : -1;
  editorFindQuery = query; editorFindMatches = editorFindOffsets($('code-input').value, query);
  if (!editorFindMatches.length) editorFindIndex = -1; else editorFindIndex = Math.min(Math.max(0, editorFindIndex), editorFindMatches.length - 1);
  $('editor-find-count').textContent = editorFindMatches.length ? `${editorFindIndex + 1} / ${editorFindMatches.length}` : query ? '无结果' : '输入内容';
  $('editor-find').classList.toggle('no-results', Boolean(query) && !editorFindMatches.length);
  $('editor-find-prev').disabled = $('editor-find-next').disabled = !editorFindMatches.length;
  if (window.codeEditor?.visible) window.codeEditor?.find(editorFindMatches, editorFindIndex, reveal);
  else { paintEditorFindMatches(); if (reveal) revealEditorFindMatch(); }
}
function moveEditorFind(step) {
  if (!editorFindMatches.length) return;
  editorFindIndex = (editorFindIndex + step + editorFindMatches.length) % editorFindMatches.length;
  editorStatus(); revealEditorFindMatch();
}
function openEditorFind() { if (window.designModel.isDesign(currentFile)) { window.designEditor.showSource(); } if (!currentFile) return; $('editor-find').hidden = false; $('editor-find-input').focus(); $('editor-find-input').select(); editorStatus(); revealEditorFindMatch(); }
function resetEditorFind() { $('editor-find').hidden = true; $('editor-find-input').value = ''; editorFindQuery = ''; editorFindMatches = []; editorFindIndex = -1; }
function closeEditorFind() { resetEditorFind(); editorStatus(); window.codeEditor.focus(); }
async function openFile(path, internal = false) {
  if (writing && !internal) return;
  const request = ++fileRequest;
  try {
    let buffer = fileBuffers.get(path);
    if (!bufferDirty(buffer)) {
      const file = await api.read(path);
      if (request !== fileRequest) return;
      if (bufferDirty(buffer)) return;
      if (buffer) editorBreakpoints.update(info.root, path, buffer.text, normalizeLines(file.content));
      if (buffer?.original !== file.content) buffer = { original: file.content, text: normalizeLines(file.content), eol: file.content.includes('\r\n') ? '\r\n' : '\n' };
      fileBuffers.set(path, buffer);
    }
    currentFile = path;
    if (!openFiles.includes(path)) openFiles.push(path);
    $('welcome').hidden = true; $('code').hidden = false; $('file-tools').hidden = false;
    const symbols = info.files.find(f => f.path === path)?.symbols || [];
    if (symbols.length) { window.i18n.release($('file-meta')); $('file-meta').textContent = symbols.map(s => `${s.name}:${s.line}`).join('  ·  '); } else window.i18n.text($('file-meta'), '{count} 行 · UTF-8', { count: buffer.text.split('\n').length });
    $('file-meta').title = $('file-meta').textContent;
    $('code-input').value = buffer.text; $('code-input').scrollTop = 0; $('code-input').scrollLeft = 0; $('line-numbers').scrollTop = 0; $('code-highlight').scrollTop = 0; $('code-highlight').scrollLeft = 0;
    if (window.designModel.isDesign(path)) { resetEditorFind(); window.designEditor.open(path, buffer.text, text => { const target = fileBuffers.get(path); if (!target || currentFile !== path || running || writing) return; target.text = text; $('code-input').value = text; editorStatus(); renderFiles(); }); } else { window.designEditor.close(); }
    if (!window.designModel.isDesign(path)) $('code').hidden = false;
    editorStatus(); renderFiles(); renderContext(); switchTab('code');
    window.codeNavigation?.opened();
    if (!internal) window.appLog('project', 'info', window.logText("打开文件 · {p0}", { p0: path }));
  } catch (e) { notify(e.message, true); }
}
async function saveBuffers(paths) {
  if (running || writing || !paths.length) return false;
  const edits = paths.map(path => { const buffer = fileBuffers.get(path); return { path, original: buffer.original, content: buffer.text.replace(/\n/g, buffer.eol) }; });
  writing = true; controls();
  try {
    const result = await api.save(edits);
    for (const edit of edits) fileBuffers.get(edit.path).original = edit.content;
    canUndo = false; clearChanges();
    if (result.info) updateProject(result.info);
    if ($('autosar-mode').checked && edits.some(edit => edit.path.toLowerCase().endsWith('.arxml'))) await refreshAutosar();
    editorStatus(); renderFiles();
    $('workspace-status').textContent = `已保存 ${edits.length} 个文件`;
    window.appLog('edit', result.warning ? 'warning' : 'success', window.logText("手动保存 {p0} 个文件 · {p1}", { p0: edits.length, p1: edits.map(edit => edit.path).join('、') }));
    notify(result.warning || '文件已保存', Boolean(result.warning));
    return true;
  } catch (e) { window.appLog('edit', 'error', window.logText("保存失败：{p0}", { p0: e.message })); notify(`保存失败，编辑内容已保留：${e.message}`, true); return false; }
  finally { writing = false; controls(); }
}
async function resolveDrafts() {
  const paths = dirtyPaths();
  if (!paths.length) return true;
  writing = true; controls();
  let choice;
  try { choice = await api.unsaved(); }
  catch (e) { notify(e.message, true); return false; }
  finally { writing = false; controls(); }
  if (choice === 'save') return saveBuffers(paths);
  if (choice !== 'discard') return false;
  for (const path of paths) {
    const buffer = fileBuffers.get(path); editorBreakpoints.update(info.root, path, buffer.text, normalizeLines(buffer.original)); fileBuffers.delete(path); window.codeEditor?.prune();
  }
  if (currentFile) await openFile(currentFile, true);
  editorStatus(); renderFiles(); return true;
}
$('code-input').oninput = () => {
  const buffer = fileBuffers.get(currentFile); if (!buffer) return;
  const wasDirty = bufferDirty(buffer);
  editorBreakpoints.update(info.root, currentFile, buffer.text, $('code-input').value);
  buffer.text = $('code-input').value;
  if (window.designModel.isDesign(currentFile)) window.designEditor.updateSource(buffer.text);
  editorStatus(); if (wasDirty !== bufferDirty(buffer)) renderFiles();
};
$('code-input').onscroll = syncEditorScroll;
new ResizeObserver(syncEditorScroll).observe($('code-input'));
$('save-file').onclick = () => saveBuffers([currentFile]);
$('find-file').onclick = openEditorFind;
$('editor-find-input').oninput = () => { editorStatus(); revealEditorFindMatch(); };
$('editor-find-input').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); moveEditorFind(event.shiftKey ? -1 : 1); } else if (event.key === 'Escape') { event.preventDefault(); closeEditorFind(); } };
$('editor-find-prev').onclick = () => moveEditorFind(-1); $('editor-find-next').onclick = () => moveEditorFind(1); $('editor-find-close').onclick = closeEditorFind;
window.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); if (window.appLogs.activeTab === 'logs' && !$('terminal-panel').hidden && !document.querySelector('main').classList.contains('layout-bottom-hidden')) { $('app-log-search').focus(); $('app-log-search').select(); } else openEditorFind(); return; }
  if (event.key === 'Escape' && !$('editor-find').hidden) { event.preventDefault(); closeEditorFind(); return; }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    const paths = event.shiftKey ? dirtyPaths() : bufferDirty(fileBuffers.get(currentFile)) ? [currentFile] : [];
    if (paths.length) saveBuffers(paths);
  }
});
window.addEventListener('beforeunload', event => {
  if (dirtyPaths().length || writing) { event.preventDefault(); event.returnValue = ''; }
});
function switchTab(tab) { for (const name of ['code', 'diff', 'autosar', 'protocol']) { $(`${name}-panel`).hidden = name !== tab; $(`${name}-tab`).classList.toggle('active', name === tab); } }
function renderContext() {
  $('context').replaceChildren(); $('context').hidden = !selected.length;
  for (const path of selected) { const chip = document.createElement('button'); chip.textContent = `${path} ×`; chip.title = '从上下文移除'; chip.disabled = running || writing; chip.onclick = () => { selected = selected.filter(p => p !== path); renderContext(); }; $('context').append(chip); }
  $('pin').textContent = selected.includes(currentFile) ? '✓ 已加入上下文' : '＋ 加入上下文';
}
function message(role, text, { showActivity = role === 'assistant', uiKey = null, uiValues = {} } = {}) {
  const node = document.createElement('div'); node.className = `message ${role}`;
  const label = document.createElement('div'); label.className = 'message-label'; label.textContent = role === 'user' ? '你' : 'Local Code';
  const body = document.createElement('div'); body.className = 'message-body';
  if (uiKey) window.i18n.text(body, uiKey, uiValues); else body.textContent = text;
  const context = document.createElement('div'); context.className = 'message-context'; const activity = document.createElement('details'); activity.className = 'message-activity'; activity.hidden = !showActivity;
  const activityTitle = document.createElement('summary'); activityTitle.textContent = '正在处理…';
  activity.append(activityTitle, context); node.append(label, activity, body); $('messages').append(node); scroll(); return { node, body, context, activity, activityTitle };
}
function scroll() { $('messages').scrollTop = $('messages').scrollHeight; }
function closeChatHistory() {
  $('chat-history-menu').hidden = true;
  $('chat-history-toggle').setAttribute('aria-expanded', 'false');
}
function confirmChatDeletion(title) {
  const dialog = $('chat-delete-dialog');
  window.i18n.text($('chat-delete-description'), '确定删除“{name}”吗？这条聊天记录将从本机移除，无法恢复。', { name: title });
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), { once: true });
    dialog.showModal();
  });
}
window.confirmChatDeletion = confirmChatDeletion;
function renderChatHistory() {
  const list = $('chat-history-menu'); list.replaceChildren();
  for (const chat of chatSessions) {
    const row = document.createElement('div'); row.className = 'chat-history-row';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'chat-history-item';
    button.classList.toggle('active', chat.id === activeChatId);
    button.setAttribute('aria-current', chat.id === activeChatId ? 'true' : 'false');
    const title = document.createElement('strong'); title.textContent = chat.title;
    const date = document.createElement('small'); date.textContent = new Date(chat.updatedAt).toLocaleString(window.i18n.locale);
    button.append(title, date); button.title = chat.title;
    button.onclick = () => selectChat(chat.id);
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'chat-delete-button'; window.i18n.text(remove, '删除 {name}', { name: chat.title }, 'title'); window.i18n.text(remove, '删除 {name}', { name: chat.title }, 'aria-label');
    remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 4h4m-8 3 1 13h10l1-13M10 11v6m4-6v6"/></svg>';
    remove.onclick = () => deleteChat(chat.id, chat.title);
    row.append(button, remove); list.append(row);
  }
}
function updateChatSummaries(view) {
  chatSessions = view.chats;
  activeChatId = view.activeId;
  renderChatHistory();
}
function showChat(view) {
  updateChatSummaries(view);
  closeChatHistory();
  commandViews.clear();
  activeMessage = null;
  chatHistory = view.current.messages.map(({ role, content, kind, taskState }) => ({ role, content, kind, taskState })).slice(-8);
  $('messages').replaceChildren();
  if (!view.current.messages.length) message('assistant', '', { showActivity: false, uiKey: '已打开 {name}。描述你希望我分析或修改的内容。', uiValues: { name: info.name } });
  else for (const item of view.current.messages) {
    const card = message(item.role, item.content, { showActivity: false });
    if (item.kind === 'error') card.body.classList.add('error');
  }
  $('prompt').value = chatDrafts.get(activeChatId) || '';
  scroll();
}
async function selectChat(id) {
  if (!info || running || writing || hasChanges || id === activeChatId) { closeChatHistory(); return; }
  chatDrafts.set(activeChatId, $('prompt').value);
  writing = true; controls();
  try { showChat(await api.chatSelect(id)); }
  catch (error) { notify(error.message, true); }
  finally { writing = false; controls(); }
}
async function deleteChat(id, title) {
  if (!info || running || writing || hasChanges || !(await confirmChatDeletion(title))) return;
  chatDrafts.set(activeChatId, $('prompt').value);
  writing = true; controls();
  try { showChat(await api.chatDelete(id)); chatDrafts.delete(id); }
  catch (error) { notify(error.message, true); }
  finally { writing = false; controls(); }
}
$('chat-new').onclick = async () => {
  if (!info || running || writing || hasChanges) return;
  chatDrafts.set(activeChatId, $('prompt').value);
  writing = true; controls();
  try { showChat(await api.chatNew()); $('prompt').focus(); }
  catch (error) { notify(error.message, true); }
  finally { writing = false; controls(); }
};
$('chat-history-toggle').onclick = () => {
  if ($('chat-history-toggle').disabled) return;
  const expanded = $('chat-history-menu').hidden;
  $('chat-history-menu').hidden = !expanded;
  $('chat-history-toggle').setAttribute('aria-expanded', String(expanded));
};
document.addEventListener('click', event => { if (!event.target.closest('.chat-actions')) closeChatHistory(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeChatHistory(); });
function renderComposerAttachments() {
  const container = $('attachments'); container.replaceChildren(); container.hidden = !composerAttachments.length;
  for (const item of composerAttachments) {
    const chip = document.createElement('div'); chip.className = 'attachment-chip';
    const name = document.createElement('span'); name.textContent = `${item.kind === 'image' ? '🖼' : '📄'} ${item.name}`; name.title = item.name;
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; window.i18n.text(remove, '移除 {name}', { name: item.name }, 'title'); window.i18n.text(remove, '移除 {name}', { name: item.name }, 'aria-label'); remove.disabled = running;
    remove.onclick = async () => { try { await api.removeAttachment(item.id); composerAttachments = composerAttachments.filter(file => file.id !== item.id); renderComposerAttachments(); } catch (error) { notify(error.message, true); } };
    chip.append(name, remove); container.append(chip);
  }
}
function clearChanges() { pendingTask = null; hasChanges = false; $('diff-content').replaceChildren(); $('diff-empty').hidden = false; $('diff-actions').hidden = true; $('change-approval').hidden = true; $('change-count').textContent = '0'; controls(); }
async function appendCodingNotice(content, taskState) {
  const item = { role: 'assistant', content, kind: 'notice', taskState };
  chatHistory.push(item); chatHistory = chatHistory.slice(-8);
  if (activeChatId) updateChatSummaries(await api.chatAppend(activeChatId, item));
}
async function send() {
  if (running || writing || connecting || !info || !connectedModel || (!$('prompt').value.trim() && !composerAttachments.length)) return;
  if (!activeChatId) return notify('聊天记录尚未就绪，请重新打开项目', true);
  if (composerAttachments.length && !attachmentCapability?.supported) return notify(attachmentCapability?.reason || '当前模型不支持附件', true);
  if (!(await resolveDrafts())) return;
  const prompt = $('prompt').value.trim() || window.i18n.t('请分析我添加的附件，并结合当前项目回答。');
  if (prompt.length > 12000) return notify('需求过长，请控制在 12000 字符以内', true);
  window.appLog('assistant', 'info', window.logText("开始处理 · {p0} / {p1}{p2}", { p0: connectedSettings.provider, p1: connectedModel, p2: composerAttachments.length ? window.logText(' · {count} 个附件', {count: composerAttachments.length}) : '' }));
  const intro = $('messages').querySelector('.intro'); if (intro) intro.remove();
  let history;
  const sentAttachments = [...composerAttachments];
  const userText = `${prompt}${sentAttachments.length ? `\n\n附件：${sentAttachments.map(item => item.name).join('、')}` : ''}`;
  running = true; controls();
  try {
    if (hasChanges) await appendCodingNotice('上一轮待确认的修改尚未应用，已被当前需求取代。', 'superseded');
    history = chatHistory.slice(-8).map(item => ({ ...item, content: item.content.length > 12000 ? item.content.slice(0,7800) + '\n[历史消息已截断]\n' + item.content.slice(-4000) : item.content, truncated: item.content.length > 12000 }));
    updateChatSummaries(await api.chatAppend(activeChatId, { role: 'user', content: userText }));
  }
  catch (error) { running = false; controls(); return notify(`聊天记录保存失败：${error.message}`, true); }
  message('user', userText); chatHistory.push({ role: 'user', content: userText }); activeMessage = message('assistant', ''); window.i18n.text(activeMessage.body, '正在检索项目代码…');
  renderComposerAttachments(); clearChanges(); renderContext(); $('prompt').value = ''; chatDrafts.delete(activeChatId); $('workspace-status').textContent = '正在生成…';
  let received = 0; responseMode = 'auto';
  activeMessage.reset = text => { received = 0; window.i18n.text(activeMessage.body, text); };
  activeMessage.steps = [];
  activeMessage.completed = false;
  activeMessage.activity.classList.add('busy');
  activeMessage.token = token => { if (!received) { window.i18n.release(activeMessage.body); activeMessage.body.textContent = ''; } received += token.length; if (responseMode !== 'edit') activeMessage.body.textContent += token; else window.i18n.text(activeMessage.body, `正在生成修改… 已接收 ${received.toLocaleString(window.i18n.locale)} 字符`); scroll(); };
  try {
    const runPromise = api.run({ ...activeModelConnection(), prompt, history, selected: [...selected], attachmentIds: sentAttachments.map(item => item.id), mode: 'auto', projectConfiguration: info?.projectConfig || null, autosar: typeof autosarRequestContext === 'function' ? autosarRequestContext() : null });
    composerAttachments = composerAttachments.filter(item => !sentAttachments.some(sent => sent.id === item.id)); renderComposerAttachments();
    const result = await runPromise;
    activeMessage.completed = true;
    window.i18n.release(activeMessage.body); activeMessage.body.textContent = result.text;
    chatHistory.push({ role: 'assistant', content: result.text, kind: 'normal', taskState: result.changes?.length ? 'proposed' : 'completed' }); chatHistory = chatHistory.slice(-8);
    try { updateChatSummaries(await api.chatAppend(activeChatId, { role: 'assistant', content: result.text, taskState: result.changes?.length ? 'proposed' : 'completed' })); }
    catch (error) { notify(`聊天记录保存失败：${error.message}`, true); }
    activeMessage.activityTitle.textContent = result.changes?.length ? '处理完成 · 修改待应用' : '处理完成';
    window.appLog('assistant', 'success', result.changes?.length ? window.logText('处理完成，生成 {count} 个待确认的文件修改', { count: result.changes.length }) : '处理完成');
    if (result.changes?.length) {
      pendingTask = result.task;
      const basis = document.createElement('details'), title = document.createElement('summary'), full = document.createElement('pre');
      basis.className = 'task-basis'; full.className = 'planned-checks'; full.dataset.i18nIgnore = '';
      const exact = result.task?.prompt || prompt;
      window.i18n.text(title, '当前修改依据：{request}', {request:exact.length > 160 ? exact.slice(0,160) + '…' : exact});
      full.textContent = exact; basis.append(title, full); $('diff-content').append(basis);
      if (result.validation?.coverage?.length) {
        const report = document.createElement('pre'); report.className = 'planned-checks';
        const names = { 'syntax-checked': '语法已检查', partial: '部分检查', unavailable: '未覆盖', 'not-code': '非代码文本', failed: '检查失败' };
        report.textContent = window.i18n.t('修改预检范围') + '\n' + result.validation.coverage.map(item => `${item.path} · ${item.language} · ${window.i18n.t(names[item.status] || '未覆盖')}${item.reason ? ' · ' + item.reason : ''}`).join('\n') + '\n' + window.i18n.t('语法预检不代表编译、类型检查或运行测试通过。');
        for (const item of result.validation.postApplyWarnings || []) report.textContent += `\n${item.path} · ${window.i18n.t('未安排工程检查')} · ${item.reason}`;
        const details = document.createElement('details'), heading = document.createElement('summary');
        details.className = 'diff-validation'; window.i18n.text(heading, '修改预检范围'); details.append(heading, report); $('diff-content').append(details);
      }
      window.renderDiffFiles($('diff-content'), result.changes);
      if (result.verification?.length) {
        const plan = document.createElement('pre'); plan.className = 'planned-checks';
        plan.textContent = '应用修改后自动验证：\n' + result.verification.map(c => `${c.cwd || '.'} > ${c.command} ${c.args.map(a => JSON.stringify(a)).join(' ')}`).join('\n');
        $('diff-content').append(plan);
      }
      hasChanges = true; $('change-count').textContent = result.changes.length; $('diff-empty').hidden = true; $('diff-actions').hidden = false;
      $('change-approval-detail').textContent = `模型生成了 ${result.changes.length} 个文件修改。请先查看差异，再决定是否应用到项目。`;
      $('change-approval').hidden = false; switchTab('diff');
      $('workspace-status').textContent = '修改已生成，等待检查';
    } else $('workspace-status').textContent = '完成';
  } catch (e) { chatHistory.push({role:'assistant',content:e.message,kind:'error',taskState:'failed'}); chatHistory=chatHistory.slice(-8); activeMessage.completed = true; $('prompt').value = prompt; activeMessage.activityTitle.textContent = '已停止'; window.i18n.text(activeMessage.body, e.message); activeMessage.body.classList.add('error'); $('workspace-status').textContent = '任务已停止'; window.appLog('assistant', 'error', e.message); try { updateChatSummaries(await api.chatAppend(activeChatId, { role: 'assistant', content: e.message, kind: 'error', taskState: 'failed' })); } catch (error) { notify(`聊天记录保存失败：${error.message}`, true); } }
  finally { await Promise.all(sentAttachments.map(item => api.removeAttachment(item.id).catch(() => {}))); activeMessage.activity.classList.remove('busy'); running = false; renderComposerAttachments(); controls(); renderContext(); scroll(); }
}
function closeConnections() { $('connection-menu').hidden = true; $('connection-toggle').setAttribute('aria-expanded', 'false'); }
function renderConnections() {
  const addresses = savedConnections.filter(r => r.provider === $('provider').value);
  const menu = $('connection-menu'); menu.replaceChildren();
  if (!addresses.length) { const empty = document.createElement('div'); empty.className = 'connection-empty'; empty.textContent = '暂无历史地址，连接成功后自动保存'; menu.append(empty); }
  for (const record of addresses) {
    const row = document.createElement('div'); row.className = 'connection-record'; row.dataset.id = record.id;
    const choose = document.createElement('button'); choose.className = 'connection-choice'; choose.title = record.base;
    const title = document.createElement('strong'); title.textContent = `${record.id === selectedConnection ? '✓ ' : ''}${record.base}`;
    const detail = document.createElement('small'); detail.textContent = record.hasToken ? '已保存 Token' : '已保存地址';
    choose.append(title, detail); choose.onclick = () => selectConnection(record.id);
    const remove = document.createElement('button'); remove.className = 'connection-delete'; remove.textContent = '删除'; remove.setAttribute('aria-label', `删除地址 ${record.base}`);
    remove.onclick = () => deleteConnection(record.id);
    row.append(choose, remove); menu.append(row);
  }
  controls();
}
function applyConnection(record, { startup = false } = {}) {
  if (startup) { $('provider').value = record.provider; loadProvider(); }
  else showProviderDraft(record.provider);
  selectedConnection = record.id;
  $('endpoint').value = record.base; $('api-key').value = record.apiKey;
  draftKeys.set(record.provider, record.apiKey);
  if (startup) sessionKeys.set(record.provider, record.apiKey);
  renderConnections();
}
async function selectConnection(id) {
  if (running || writing || connecting) return;
  connecting = true; controls();
  try { applyConnection(await api.getConnection(id)); closeConnections(); $('connect').focus(); }
  catch (e) { notify(e.message, true); }
  finally { connecting = false; controls(); }
}
async function rememberConnection(settings, model) {
  const data = await api.saveConnection({ ...settings, model });
  savedConnections = data.records; selectedConnection = data.id; renderConnections();
}
async function deleteConnection(id) {
  if (running || writing || connecting) return;
  connecting = true; controls();
  try {
    const record = savedConnections.find(r => r.id === id);
    const data = await api.deleteConnection(id); savedConnections = data.records;
    sessionKeys.delete(record?.provider);
    if (selectedConnection === id) {
      selectedConnection = null; $('api-key').value = '';
      $('endpoint').value = defaults[$('provider').value];
      localStorage.removeItem(settingKey('endpoint')); invalidateConnection();
    }
    clearChanges(); renderConnections(); notify('服务地址已删除');
  } catch (e) { notify(e.message, true); }
  finally { connecting = false; controls(); }
}
$('connection-toggle').onclick = () => { const opening = $('connection-menu').hidden; $('connection-menu').hidden = !opening; $('connection-toggle').setAttribute('aria-expanded', String(opening)); if (opening) $('connection-menu').querySelector('button')?.focus(); };
document.addEventListener('click', event => { if (!$('connection-picker').contains(event.target)) closeConnections(); });
$('connection-picker').addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeConnections(); $('connection-toggle').focus(); }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && !$('connection-menu').hidden) {
    event.preventDefault(); const buttons = [...$('connection-menu').querySelectorAll('button')], index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  }
});
async function connect(persist = true, { startup = false } = {}) {
  if (connecting || running || writing) return;
  const settings = connectionSettings();
  const name = serviceName();
  window.appLog('model', 'info', window.logText("{p0} {p1} · {p2}", { p0: window.logText(startup ? '自动连接' : '连接'), p1: name, p2: settings.base }));
  const previous = activeModelConnection();
  const sameConnection = previous && previous.provider === settings.provider && previous.base === settings.base && previous.apiKey === settings.apiKey;
  const draftModel = sameConnection || !previous ? $('model').value : '';
  const preferred = draftModel || savedConnections.find(r => r.id === selectedConnection)?.model || localStorage.getItem(settingKey('model')) || (settings.provider === 'ollama' ? localStorage.getItem('model') : null);
  connecting = true; controls();
  setConnectionState('connecting', `正在连接 ${name}…`);
  try {
    const names = await api.models(settings);
    if (draftModel && !names.includes(draftModel)) throw new Error(`模型“${draftModel}”已不在服务列表中，请重新选择`);
    const nextModel = names.includes(preferred) ? preferred : names[0] || '';
    if (persist) await rememberConnection(settings, nextModel);
    $('model').replaceChildren();
    for (const name of names) { const option = document.createElement('option'); option.value = name; option.textContent = name; $('model').append(option); }
    $('model').value = nextModel;
    connectedSettings = { ...settings }; connectedModel = nextModel;
    activeProvider = settings.provider;
    sessionKeys.set(settings.provider, settings.apiKey);
    localStorage.setItem(settingKey('endpoint'), settings.base);
    localStorage.setItem('provider', settings.provider);
    localStorage.setItem('command-policy', settings.commandPolicy);
    if (nextModel) localStorage.setItem(settingKey('model'), nextModel);
    clearTimeout(toastTimer); $('toast').hidden = true;
    $('provider-badge').textContent = name.toUpperCase();
    setConnectionState('connected', names.length ? `${name} · ${names.length} 个模型` : `${name} 已连接 · 无可用模型`);
    window.appLog('model', 'success', window.logText("{p0} 已连接 · {p1}", { p0: name, p1: nextModel || window.logText('无可用模型') }));
    if (names.length) closeConnectionSettings(true);
    else connectionSnapshot = null;
    if (!names.length) notify(cloudProvider() ? `${name} 已连接，但没有可用的文本对话模型，请检查账户模型权限。` : `${name} 已连接，但没有可用模型。请先下载或加载编程模型。`);
  } catch (e) {
    renderCommittedConnection();
    window.appLog('model', 'error', window.logText("{p0} 连接失败：{p1}", { p0: name, p1: e.message }));
    if (!startup && !previous) openConnectionSettings();
    notify(`${startup ? '自动连接失败' : `无法连接 ${name}`}：${e.message}`, true);
  }
  finally { connecting = false; controls(); refreshAttachmentCapability(); }
}
async function renderRecent() {
  let recent = [];
  try { recent = await api.recent(); } catch {}
  let container = $('recent-projects');
  if (recent.length && !container) {
    container = document.createElement('div'); container.id = 'recent-projects'; container.style.marginTop = '20px';
    container.innerHTML = '<h3>最近项目</h3>'; $('welcome').appendChild(container);
  }
  if (container) {
    const list = document.createElement('div'); list.className = 'recent-list';
    recent.forEach(p => {
      const btn = document.createElement('button'); btn.title = p.root; btn.className = 'recent-item';
      const name = document.createElement('strong'); name.className = 'recent-name'; name.textContent = p.name;
      const projectPath = document.createElement('small'); projectPath.className = 'recent-path'; projectPath.textContent = p.root;
      btn.append(name, projectPath);
      btn.onclick = () => openProjectPath(p.root);
      list.appendChild(btn);
    });
    const existing = container.querySelector('.recent-list'); if (existing) existing.remove();
    container.appendChild(list);
  }
}
async function showProject(value) {
  window.appLog('project', 'success', window.logText("已加载 {p0} · {p1} · {p2} 个文件", { p0: value.name, p1: value.root, p2: value.files.length }));
  ragConfig = null;
  composerAttachments = []; renderComposerAttachments();
  chatHistory = []; chatSessions = []; activeChatId = null; chatDrafts.clear(); closeChatHistory();
  currentFile = null; openFiles = []; selected = []; canUndo = false; fileRequest++; fileBuffers.clear(); resetEditorFind(); editorStatus();
  expandedFolders.clear(); searchCollapsed.clear(); rootExpanded = true; lastTreeQuery = '';
  $('search').value = ''; $('code').hidden = true; $('file-tools').hidden = true; $('welcome').hidden = false; window.i18n.text($('file-path'), '未打开文件');
  $('messages').replaceChildren();
  clearChanges(); updateProject(value); switchTab('code'); $('workspace-status').textContent = '索引完成'; renderRecent();
  try { showChat(await api.chatOpen()); }
  catch (error) { message('assistant', '', { showActivity: false, uiKey: '已打开 {name}，但聊天记录读取失败：{error}', uiValues: { name: value.name, error: error.message } }); notify(error.message, true); }
  loadRagForProject().catch(error => renderRagStatus({ state: 'error', error: error.message }));
  if (typeof loadAutosarProject === 'function') loadAutosarProject();
  if (value.projectConfig?.capabilities.design && value.files.some(f => f.path === 'main.design')) await openFile('main.design', true);
}
async function openProjectPath(root) {
  if (running || writing || connecting || !(await resolveDrafts())) return;
  writing = true; controls();
  window.appLog('project', 'info', root ? window.logText('正在打开 {p0}', {p0:root}) : '正在选择并打开项目');
  try {
    let value = root ? await api.openPath(root) : await api.open(); if (!value) return;
    if (typeof ensureProjectConfiguration === 'function') value = await ensureProjectConfiguration(value);
    if (value) await showProject(value);
  } catch (e) { window.appLog('project', 'error', e.message); notify(e.message, true); } finally { writing = false; controls(); }
}
const newProjectDialog = $('new-project-dialog');
async function openNewProject() {
  if (newProjectDialog.open || running || writing || connecting || !(await resolveDrafts())) return;
  $('new-project-form').reset();
  $('new-project-error').hidden = true;
  newProjectDialog.showModal();
  $('new-project-name').focus();
}
$('empty-project-open').onclick = () => openProjectPath();
$('empty-project-new').onclick = () => openNewProject();
api.onProjectAction(action => {
  if (document.querySelector('dialog[open]')) return;
  if (action === 'new') openNewProject();
  else if (action === 'open') openProjectPath();
});
$('new-project-cancel').onclick = () => newProjectDialog.close();
$('new-project-choose-parent').onclick = async () => {
  $('new-project-choose-parent').disabled = true;
  try {
    const parent = await api.chooseProjectParent();
    if (parent) $('new-project-parent').value = parent;
    $('new-project-error').hidden = true;
  } catch (error) {
    $('new-project-error').textContent = error.message;
    $('new-project-error').hidden = false;
  } finally { $('new-project-choose-parent').disabled = false; }
};
$('new-project-form').onsubmit = async event => {
  event.preventDefault();
  if (!$('new-project-parent').value) {
    $('new-project-error').textContent = '请先选择新项目的存放目录';
    $('new-project-error').hidden = false;
    return;
  }
  writing = true; controls();
  $('new-project-create').disabled = true;
  $('new-project-cancel').disabled = true;
  $('new-project-error').hidden = true;
  try {
    let value = await api.createProject($('new-project-name').value);
    newProjectDialog.close();
    window.appLog('project', 'success', window.logText("已创建项目 {p0}", { p0: value.root }));
    if (typeof ensureProjectConfiguration === 'function') value = await ensureProjectConfiguration(value);
    if (value) await showProject(value);
  } catch (error) {
    window.appLog('project', 'error', error.message);
    if (newProjectDialog.open) {
      $('new-project-error').textContent = error.message;
      $('new-project-error').hidden = false;
    } else notify(error.message, true);
  } finally {
    writing = false; controls();
    $('new-project-create').disabled = false;
    $('new-project-cancel').disabled = false;
  }
};
api.onOpenPath(root => openProjectPath(root));
$('refresh').onclick = async () => { writing = true; controls(); try { updateProject(await api.refresh()); clearChanges(); if (currentFile) await openFile(currentFile, true); if ($('autosar-mode').checked) await refreshAutosar(); notify('索引已刷新'); } catch (e) { notify(e.message, true); } finally { writing = false; controls(); } };
$('search').oninput = renderFiles;
$('project-name').onclick = () => { if (info) { rootExpanded = !rootExpanded; renderFiles(); } };
$('project-name').oncontextmenu = event => { if (info) showContextMenu(event, ''); };
$('collapse-tree').onclick = () => { expandedFolders.clear(); searchCollapsed.clear(); rootExpanded = false; renderFiles(); $('project-name').focus(); };
$('pin').onclick = () => { if (!currentFile) return; if (selected.includes(currentFile)) selected = selected.filter(p => p !== currentFile); else if (selected.length < 12) selected.push(currentFile); else return notify('最多选择 12 个文件'); renderContext(); };
function openConnectionSettings() {
  closeConnections();
  if (!$('settings').open) {
    connectionSnapshot = { provider: $('provider').value, base: $('endpoint').value, apiKey: $('api-key').value, commandPolicy: $('command-policy').value, selectedConnection, activeProvider };
    draftKeys = new Map(); draftProvider = $('provider').value;
    $('settings').showModal();
  }
}
function restoreConnectionDraft() {
  if (!connectionSnapshot) return;
  const snapshot = connectionSnapshot; connectionSnapshot = null;
  showProviderDraft(snapshot.provider);
  $('endpoint').value = snapshot.base;
  $('api-key').value = snapshot.apiKey;
  $('command-policy').value = snapshot.commandPolicy;
  selectedConnection = snapshot.selectedConnection;
  activeProvider = snapshot.activeProvider;
  draftProvider = null; draftKeys.clear();
  renderCommittedConnection(); renderConnections();
}
function closeConnectionSettings(committed = false) {
  closeConnections();
  if (committed) connectionSnapshot = null;
  else restoreConnectionDraft();
  if ($('settings').open) $('settings').close();
}
$('settings-toggle').onclick = () => $('settings').open ? closeConnectionSettings() : openConnectionSettings();
$('settings-close').onclick = () => closeConnectionSettings();
$('settings').addEventListener('click', event => { if (event.target === $('settings')) closeConnectionSettings(); });
$('settings').addEventListener('close', () => { restoreConnectionDraft(); closeConnections(); });
$('rag-provider').onchange = () => { $('rag-endpoint').value = ragDefaults[$('rag-provider').value]; $('rag-model').value = $('rag-provider').value === 'builtin' ? builtinRagModel : ''; $('rag-api-key').value = ''; $('rag-model').placeholder = { ollama: 'nomic-embed-text', lmstudio: '已加载的 Embedding 模型 ID', openai: 'text-embedding-3-small', gemini: 'gemini-embedding-001' }[$('rag-provider').value] || ''; renderRagFields(); queueRagModelRefresh(); };
$('rag-reindex').onclick = async () => { $('rag-reindex').disabled = true; try { await api.ragReindex(); notify('RAG 索引已更新'); } catch (error) { notify(error.message, true); } finally { api.ragStatus().then(renderRagStatus).catch(() => {}); } };
$('connect').onclick = () => connect();
$('model').onchange = async () => {
  if (!connectedSettings || !$('model').value) return;
  connectedModel = $('model').value;
  localStorage.setItem(settingKey('model'), connectedModel);
  renderCommittedConnection(); controls(); refreshAttachmentCapability();
  try { await rememberConnection(connectedSettings, connectedModel); }
  catch (error) { notify(`模型选择已生效，但保存失败：${error.message}`, true); }
};
$('provider').onchange = () => { if (draftProvider) draftKeys.set(draftProvider, $('api-key').value); draftProvider = $('provider').value; selectedConnection = null; closeConnections(); showProviderDraft(draftProvider); renderConnections(); };
$('endpoint').oninput = () => { selectedConnection = null; renderConnections(); };
$('api-key').oninput = () => { selectedConnection = null; draftKeys.set($('provider').value, $('api-key').value); renderConnections(); };
$('command-policy').value = localStorage.getItem('command-policy') === 'disabled' ? 'disabled' : 'ask';
$('code-tab').onclick = () => switchTab('code'); $('diff-tab').onclick = () => switchTab('diff'); $('autosar-tab').onclick = () => switchTab('autosar'); $('protocol-tab').onclick = () => switchTab('protocol');
$('send').onclick = send; $('stop').onclick = () => api.cancel().catch(e => notify(e.message, true));
$('prompt').onkeydown = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); } };
$('attach').onclick = async () => {
  if (!info || running || writing || connecting) return;
  try { const added = await api.chooseAttachments(activeModelConnection()); composerAttachments.push(...added); renderComposerAttachments(); }
  catch (error) { notify(error.message, true); }
};
function droppedDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`${file.name}：读取失败`));
    reader.readAsDataURL(file);
  });
}
const composer = document.querySelector('.composer');
composer.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types?.includes('Files')) return;
  event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; composer.classList.add('drag-over');
});
composer.addEventListener('dragleave', event => { if (!composer.contains(event.relatedTarget)) composer.classList.remove('drag-over'); });
composer.addEventListener('drop', async event => {
  composer.classList.remove('drag-over');
  if (!event.dataTransfer?.files?.length) return;
  event.preventDefault();
  if (!info || running || writing || connecting || !attachmentCapability?.supported) return notify(attachmentCapability?.reason || '请先连接支持多模态的模型', true);
  const files = [...event.dataTransfer.files];
  if (files.length + composerAttachments.length > 6) return notify('一次最多添加 6 个附件', true);
  if (files.some(file => file.size > 4 * 1024 * 1024)) return notify('单个附件不能超过 4 MB', true);
  try {
    const input = await Promise.all(files.map(async file => ({ name: file.name, dataUrl: await droppedDataUrl(file) })));
    const added = await api.addDroppedAttachments(activeModelConnection(), input);
    composerAttachments.push(...added); renderComposerAttachments();
  } catch (error) { notify(error.message, true); }
});
document.querySelectorAll('.suggestion').forEach(button => button.onclick = () => { $('prompt').value = button.dataset.prompt; $('prompt').focus(); });
$('review-changes').onclick = () => switchTab('diff');
$('discard-changes').onclick = async () => {
  if (!hasChanges || running || writing) return;
  writing = true; controls();
  try { await api.discardChanges(); clearChanges(); await appendCodingNotice('上一轮待确认的修改已放弃。', 'discarded'); switchTab('code'); $('workspace-status').textContent = '已放弃代码修改'; window.appLog('edit', 'info', '已放弃待应用的代码修改'); notify('已放弃待应用修改'); }
  catch (e) { notify(e.message, true); }
  finally { writing = false; controls(); }
};
$('apply').onclick = async () => {
  if (running || writing || dirtyPaths().length) return;
  writing = true; validating = true; controls(); renderContext();
  window.appLog('edit', 'info', window.logText("正在应用 {p0} 个文件修改", { p0: $('change-count').textContent }));
  try {
    const result = await api.apply({repair: $('repair-after-apply').checked, taskId: pendingTask?.id}); updateProject(result.info); canUndo = true; clearChanges();
    $('workspace-status').textContent = '修改已写入';
    message('assistant', `修改已应用到项目。${result.feedback || '未安排自动验证命令，请自行运行项目测试。'}`, { showActivity: false });
    if (activeChatId) try { await appendCodingNotice(`修改已应用到项目。${result.feedback || '未安排自动验证命令，请自行运行项目测试。'}`, 'applied'); } catch (error) { notify(`聊天记录保存失败：${error.message}`, true); }
    window.appLog('edit', 'success', window.logText("代码修改已写入项目{p0}", { p0: result.feedback ? ` · ${result.feedback}` : '' }));
    notify('修改已应用'); if (currentFile) await openFile(currentFile, true);
  } catch (e) { window.appLog('edit', 'error', e.message); notify(e.message, true); }
  finally { writing = false; validating = false; controls(); renderContext(); }
};
$('command-allow').onclick = () => respondToCommand(true);
$('command-deny').onclick = () => respondToCommand(false);
async function respondToCommand(allowed) {
  if (!commandApprovalId) return;
  const id = commandApprovalId;
  window.appLog('command', allowed ? 'info' : 'warning', allowed ? '用户允许执行命令' : '用户拒绝执行命令');
  $('command-allow').disabled = true; $('command-deny').disabled = true;
  try { await api.respondApproval(id, allowed); }
  catch (e) { notify(e.message, true); }
}
$('undo').onclick = async () => { if (running || writing || dirtyPaths().length) return; writing = true; controls(); renderContext(); try { updateProject(await api.undo()); canUndo = false; clearChanges(); $('workspace-status').textContent = '修改已撤销'; notify('已撤销最近一次修改'); if (currentFile && info.files.some(f => f.path === currentFile)) await openFile(currentFile, true); else { currentFile = null; $('code').hidden = true; $('file-tools').hidden = true; $('welcome').hidden = false; window.i18n.text($('file-path'), '未打开文件'); } } catch (e) { notify(e.message, true); } finally { writing = false; controls(); renderContext(); } };
function renderCommand(event) {
  let view = commandViews.get(event.id);
  if (!view) {
    const details = document.createElement('details'); details.className = 'command-card'; details.open = true;
    const title = document.createElement('summary'), meta = document.createElement('div'), output = document.createElement('pre');
    meta.className = 'command-meta'; details.append(title, meta, output); $('messages').append(details);
    view = { details, title, meta, output }; commandViews.set(event.id, view);
  }
  if (event.type === 'command-start') {
    view.command = event.command; view.title.textContent = `${event.awaitingApproval ? '等待确认' : '执行中'} · ${event.command}`;
    view.meta.textContent = `${event.cwd}\n${event.reason || ''}`;
    window.appLog('command', 'info', window.logText("{p0} · {p1}", { p0: window.logText(event.awaitingApproval ? '等待确认' : '开始执行'), p1: event.command }));
  }
  if (event.type === 'command-output') view.output.textContent = (view.output.textContent + event.text).slice(-30000);
  if (event.type === 'command-end') {
    const r = event.result;
    const state = r.skipped ? '已跳过' : r.cancelled ? '已停止' : r.timedOut ? '已超时' : r.outputLimited ? '输出超限，已停止' : r.exitCode === 0 ? '完成 · 退出码 0' : `失败 · 退出码 ${r.exitCode ?? '不可用'}`;
    view.title.textContent = `${state} · ${view.command || r.command}`;
    view.output.textContent = `${r.truncated ? '[仅保留末尾输出]\n' : ''}${r.output || '(无输出)'}`;
    window.appLog('command', r.exitCode === 0 ? 'success' : r.skipped || r.cancelled ? 'warning' : 'error', window.logText("{p0} · {p1}{p2}", { p0: window.logText(state), p1: view.command || r.command, p2: r.exitCode !== 0 && r.output ? ` · ${r.output.slice(-450)}` : '' }));
  }
  scroll();
}
api.onEvent(event => {
  if (event.type === 'model-call') {
    window.appLog('assistant', 'info', window.logText('模型调用 {call} · {phase} · {seconds} 秒', {call:event.call,phase:window.logText(event.phase === 'locate' ? '代码定位' : '生成修改'),seconds:(event.durationMs/1000).toFixed(1)}));
    if (event.usage && Number.isFinite(event.usage.prompt_eval_count) && Number.isFinite(event.usage.eval_count)) window.appLog('assistant','info',window.logText('输入 {input} token · 生成 {output} token · 模型加载 {seconds} 秒',{input:event.usage.prompt_eval_count,output:event.usage.eval_count,seconds:((event.usage.load_duration||0)/1e9).toFixed(1)}));
    return;
  }
  if (event.type === 'change-validation') {
    window.appLog('assistant', 'info', window.logText('修改预检完成 · 检查 {count} 个文件 · 应用后命令 {checks} 条', {count:event.checked,checks:event.plannedChecks}));
    for (const item of [...event.incomplete || [], ...event.postApplyWarnings || []]) window.appLog('assistant', 'warning', { raw: `${item.path} · ${item.language || ''} · ${item.reason}` });
    return;
  }
  if (event.type === 'repair-progress') { window.appLog('build','info',window.logText('自动修复 · 第 {count}/{max} 轮',{count:event.repair,max:event.maxRepairs})); return; }
  if (event.type === 'rag-status') { renderRagStatus(event.status); return; }
  if (event.type === 'rag-library-status') { onRagLibraryStatus(event); return; }
  if (event.type === 'resolved-mode') { responseMode = event.mode; return; }
  if (event.type === 'approval-request' && (event.approvalType === 'command' || event.approvalType === 'computer' && running)) {
    window.appLog('command', 'warning', window.logText("命令等待用户确认 · {p0}", { p0: event.command || '' }));
    commandApprovalId = event.id;
    $('command-approval-title').textContent = event.title || '确认执行命令';
    $('command-approval-command').textContent = event.command || '';
    $('command-approval-detail').textContent = event.approvalType==='computer'?(event.reason||''):`工作目录：${event.cwd || '.'}\n用途：${event.reason || '模型请求执行'}\n命令会以当前用户权限运行。`;
    $('command-allow').disabled = false; $('command-deny').disabled = false; $('command-approval').hidden = false;
    $('command-approval').scrollIntoView({ block: 'nearest' }); return;
  }
  if (event.type === 'approval-dismiss') {
    if (event.id === commandApprovalId) { commandApprovalId = null; $('command-approval').hidden = true; }
    return;
  }
  if(event.type==='computer-tool-result'){window.appLog('assistant',event.isError?'error':'info',{raw:event.detail+'\n'+event.result},{global:!running});if(running&&activeMessage){const details=document.createElement('details'),summary=document.createElement('summary'),output=document.createElement('pre');summary.textContent=event.detail;output.textContent=event.result;details.className='general-computer-step';details.append(summary,output);activeMessage.body.parentElement.append(details);}return;}
  if (event.type === 'mcp-start') {
    window.appLog('mcp', 'info', window.logText("调用 {p0} / {p1}{p2}", { p0: event.server, p1: event.tool, p2: window.logText(event.awaitingApproval ? ' · 等待确认' : '') }));
    renderCommand({ type: 'command-start', id: event.id, command: `MCP ${event.server} / ${event.tool}`, cwd: 'MCP 工具调用', awaitingApproval: event.awaitingApproval }); return;
  }
  if (event.type === 'mcp-end') {
    const view = commandViews.get(event.id), result = event.result;
    window.appLog('mcp', result.isError ? 'error' : result.skipped || result.cancelled ? 'warning' : 'success', window.logText("{p0} / {p1} · {p2}", { p0: event.server, p1: event.tool, p2: window.logText(result.skipped ? '已跳过' : result.cancelled ? '已停止' : result.isError ? '失败' : '完成') }));
    if (view) { view.title.textContent = `${result.skipped ? '已跳过' : result.cancelled ? '已停止' : result.isError ? '失败' : '完成'} · MCP ${event.server} / ${event.tool}`; view.output.textContent = `${result.truncated ? '[输出已截断]\n' : ''}${result.output || '(无文本输出)'}`; scroll(); } return;
  }
  if(event.type === 'command-end')window.dispatchEvent(new CustomEvent('task-complete',{detail:event.result}));
  if (event.type.startsWith('command-')) { renderCommand(event); return; }
  if (!running || !activeMessage || activeMessage.completed) return;
  if (event.type === 'progress') {
    activeMessage.steps.push(event.text);
    activeMessage.context.textContent = activeMessage.steps.slice(-12).join('\n');
    activeMessage.activityTitle.textContent = window.i18n.t('正在定位 · {detail}', {detail:event.text.slice(0,70)});
    $('workspace-status').textContent = '正在自动定位代码…'; scroll();
  }
  if (event.type === 'context') activeMessage.context.textContent = `${activeMessage.steps.slice(-8).join('\n')}\n当前读取：${event.paths.join('、') || '无'}`;
  if (event.type === 'phase') { activeMessage.activityTitle.textContent = event.text; activeMessage.reset(event.text); $('workspace-status').textContent = event.text; window.appLog('assistant', 'info', event.text); }
  if (event.type === 'token-reset') { activeMessage.reset(event.text); $('workspace-status').textContent = event.text; }
  if (event.type === 'token') activeMessage.token?.(event.token);
});
async function initializeConnections() {
  $('provider').value = Object.hasOwn(defaults, localStorage.getItem('provider')) ? localStorage.getItem('provider') : 'ollama';
  loadProvider();
  let restored = false;
  try {
    const data = await api.connections(); savedConnections = data.records;
    const last = savedConnections.find(r => r.id === data.activeId && r.provider === $('provider').value) || savedConnections.find(r => r.provider === $('provider').value);
    if (last) applyConnection(await api.getConnection(last.id), { startup: true });
    renderConnections(); restored = true;
  } catch (e) { notify(e.message, true); }
  finally { connecting = false; controls(); }
  if (restored && (selectedConnection || !cloudProvider())) await connect(false, { startup: true });
  renderRecent();
}
initializeConnections();
initializeRag();

let vcsLoading = false;
async function refreshVcsStatus() {
  if (!info || running || writing || vcsLoading || document.hidden) return;
  const snapshot = info; vcsLoading = true;
  try {
    const result = await api.vcs();
    if (info === snapshot && result.root === info.root && JSON.stringify(info.vcs) !== JSON.stringify(result.vcs)) {
      info.vcs = result.vcs; renderFiles();
    }
  } catch (e) { if (info === snapshot) $('vcs-info').textContent = e.message; }
  finally { vcsLoading = false; }
}
setInterval(refreshVcsStatus, 5000);
window.addEventListener('focus', refreshVcsStatus);
document.addEventListener('visibilitychange', refreshVcsStatus);

window.addEventListener('design-open-source',async event=>{const target=event.detail;if(running||writing)return;if(target.directory){$('search').value=target.path;$('search').dispatchEvent(new Event('input'));$('search').focus();return;}await openFile(target.path,true);if(currentFile!==target.path)return;const code=$('code-input'),lines=code.value.split('\n'),line=Math.min(lines.length,target.line),offset=lines.slice(0,line-1).reduce((n,s)=>n+s.length+1,0);code.focus();code.setSelectionRange(offset,offset);window.codeEditor.select(offset);code.scrollTop=Math.max(0,(line-4)*parseFloat(getComputedStyle(code).lineHeight));});
