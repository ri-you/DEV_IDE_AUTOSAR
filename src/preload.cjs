/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { contextBridge, ipcRenderer } = require('electron');
const invoke = async (channel, ...args) => {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('studio', {
  platform: process.platform,
  searchExtensions: (query, offset) => invoke('extensions:search', query, offset),
  downloadExtension: entry => invoke('extensions:download', entry),
  accountState: () => invoke('account:state'), accountLogin: (provider, email) => invoke('account:login', provider, email),
  accountCancel: () => invoke('account:cancel'), accountReopen: () => invoke('account:reopen'), accountRefresh: () => invoke('account:refresh'), accountLogout: () => invoke('account:logout'),
  onAccount: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('account:event', listener); return () => ipcRenderer.removeListener('account:event', listener); },
  onProjectAction: callback => { const listener = (_event, action) => callback(action); ipcRenderer.on('project:action-request', listener); return () => ipcRenderer.removeListener('project:action-request', listener); },
  activityList:()=>invoke('activity:list'),activityAppend:entry=>invoke('activity:append',entry),activityClear:root=>invoke('activity:clear',root),
  executionLog:(id,taskId,offset)=>invoke('execution:log',id,taskId,offset),executionList:()=>invoke('execution:list'),executionRead:id=>invoke('execution:read',id),executionPause:()=>invoke('execution:pause'),executionResume:(id,connection)=>invoke('execution:resume',id,connection),executionRestore:id=>invoke('execution:restore',id),executionHealth:request=>invoke('execution:health',request),executionAcceptance:request=>invoke('execution:acceptance',request),
  onOpenExecution:callback=>{const listener=(_event,view)=>callback(view);ipcRenderer.on('execution:open-request',listener);return()=>ipcRenderer.removeListener('execution:open-request',listener);},
  computerPermissions: () => invoke('computer:permissions'), computerPermissionStatus: () => invoke('computer:permission-status'),
  initialLocale: process.argv.find(value => value.startsWith('--studio-locale='))?.split('=')[1] || 'zh-CN',
  getLocale: () => invoke('locale:get'),
  setLocale: locale => invoke('locale:set', locale),
  onLocaleChanged: callback => { const listener = (_event, locale) => callback(locale); ipcRenderer.on('locale:changed', listener); return () => ipcRenderer.removeListener('locale:changed', listener); },
  mcpList: () => invoke('mcp:list'), mcpConfig: () => invoke('mcp:config'),
  mcpSave: config => invoke('mcp:save', config), mcpConnect: name => invoke('mcp:connect', name),
  mcpDisconnect: name => invoke('mcp:disconnect', name), mcpAutoStart: (name, enabled) => invoke('mcp:auto-start', name, enabled), mcpRefresh: name => invoke('mcp:refresh', name), mcpRemove: name => invoke('mcp:remove', name),
  connections: () => invoke('connections:list'),
  getConnection: id => invoke('connections:get', id),
  saveConnection: input => invoke('connections:save', input),
  deleteConnection: id => invoke('connections:remove', id),
  ragConfig: () => invoke('rag:config'), ragSave: config => invoke('rag:save', config), ragStatus: () => invoke('rag:status'), ragReindex: () => invoke('rag:reindex'),
  onOpenRag: callback => { const listener = (_event, action) => callback(action); ipcRenderer.on('rag:open-request', listener); return () => ipcRenderer.removeListener('rag:open-request', listener); },
  ragLibraryGraph: id => invoke('rag:library-graph', id),
  ragLibraryStatuses: () => invoke('rag:library-statuses'),
  ragLibraries: () => invoke('rag:libraries'), ragEmbeddingModels: settings => invoke('rag:embedding-models', settings), ragChooseFolder: () => invoke('rag:choose-folder'), ragLibrarySave: input => invoke('rag:library-save', input), ragLibraryRemove: id => invoke('rag:library-remove', id), ragLibraryReindex: id => invoke('rag:library-reindex', id),
  terminalState: () => invoke('terminal:state'), terminalProjectCwd: () => invoke('terminal:project-cwd'), terminalRun: command => invoke('terminal:run', command), terminalSuggest: request => invoke('terminal:suggest', request), terminalStop: () => invoke('terminal:stop'),
  runtimeDiscover: () => invoke('runtime:discover'), runtimeCheck: input => invoke('runtime:check', input),
  runtimeChooseJdk: () => invoke('runtime:choose-jdk'), runtimeUpdate: input => invoke('runtime:update', input),
  codeAssist: input => invoke('code:assist', input),
  onCodeDiagnostics: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('code:diagnostics', listener);
    return () => ipcRenderer.removeListener('code:diagnostics', listener);
  },
  javaSync: documents => invoke('java:sync', documents), javaDefinition: input => invoke('java:definition', input), javaSource: token => invoke('java:source', token),
  javaStop: () => invoke('java:stop'),
  codeSync: input => invoke('code:sync', input), codeDefinition: input => invoke('code:definition', input), codeSource: input => invoke('code:source', input), codeStop: () => invoke('code:stop'),
  onCodeLanguage: callback => { const listener = (_event, data) => callback(data); ipcRenderer.on('code-language:event', listener); return () => ipcRenderer.removeListener('code-language:event', listener); },
  onJavaLanguage: callback => { const listener = (_event, data) => callback(data); ipcRenderer.on('java-language:event', listener); return () => ipcRenderer.removeListener('java-language:event', listener); },
  open: () => invoke('project:open'), openPath: path => invoke('project:open-path', path), chooseProjectParent: () => invoke('project:choose-parent'), createProject: name => invoke('project:create', name), recent: () => invoke('project:recent'), refresh: () => invoke('project:refresh'),
  chatOpen: () => invoke('chat:open'), chatNew: () => invoke('chat:new'), chatSelect: id => invoke('chat:select', id), chatDelete: id => invoke('chat:delete', id), chatAppend: (id, message) => invoke('chat:append', id, message),
  generalChatOpen: () => invoke('general-chat:open'), generalChatNew: () => invoke('general-chat:new'), generalChatSelect: id => invoke('general-chat:select', id), generalChatDelete: id => invoke('general-chat:delete', id), generalChatAppend: (id, message) => invoke('general-chat:append', id, message), generalChatAsk: request => invoke('general-chat:ask', request),
  checkpointList: () => invoke('checkpoints:list'), checkpointRestore: id => invoke('checkpoints:restore',id), worktreeList: () => invoke('worktrees:list'), worktreeCreate: ref => invoke('worktrees:create',ref),
  taskList: () => invoke('tasks:list'), taskRead: (id,offset) => invoke('tasks:read',id,offset), buildRun: action => invoke('build:run',action), buildRepair: request => invoke('build:repair',request),
  buildConfig: () => invoke('build:config'), buildSave: input => invoke('build:save', input),
  designSource:source=>invoke('design:source',source),designPropose:request=>invoke('design:propose',request),
  designExport: input => invoke('design:export', input),
  designCreate: relative => invoke('design:create', relative),
  projectConfig: () => invoke('project:config'), projectConfigSave: input => invoke('project:config-save', input),
  vcsPrepare: (relative,action) => invoke('vcs:prepare',relative,action), vcsExecute: (id,input) => invoke('vcs:execute',id,input),
  vcs: () => invoke('project:vcs'),
  read: path => invoke('project:read', path), search: query => invoke('project:search', query),
  analyzeAutosar: (selected, profile, platform) => invoke('autosar:analyze', selected, profile, platform),
  validateAutosarVendor: () => invoke('autosar:vendor-validate'), cancelAutosarVendor: () => invoke('autosar:vendor-cancel'),
  updateAutosarNode: (nodeId, values) => invoke('autosar:update-node', nodeId, values),
  autosarWorkspace: () => invoke('autosar:workspace'), autosarWorkspaceSave: input => invoke('autosar:workspace-save', input),
  protocolAnalyze: () => invoke('protocol:analyze'), protocolState: () => invoke('protocol:state'), protocolStart: input => invoke('protocol:start', input), protocolSend: input => invoke('protocol:send', input), protocolStop: () => invoke('protocol:stop'),
  contextMenu: path => invoke('project:context-menu', path),
  createFile: input => invoke('project:create-file', input),
  save: edits => invoke('editor:save', edits), unsaved: () => invoke('editor:unsaved'),
  models: settings => invoke('models:list', settings), run: request => invoke('agent:run', request),
  attachmentCapability: settings => invoke('attachments:capability', settings),
  chooseAttachments: settings => invoke('attachments:choose', settings), addDroppedAttachments: (settings, files) => invoke('attachments:add-dropped', settings, files), removeAttachment: id => invoke('attachments:remove', id),
  cancel: () => invoke('agent:cancel'), respondApproval: (id, allowed) => invoke('approval:respond', id, allowed),
  apply: options => invoke('changes:apply', options), discardChanges: () => invoke('changes:discard'), undo: () => invoke('changes:undo'),
  onEvent: callback => { const listener = (_event, data) => callback(data); ipcRenderer.on('agent:event', listener); return () => ipcRenderer.removeListener('agent:event', listener); },
  onTerminal: callback => { const listener = (_event, data) => callback(data); ipcRenderer.on('terminal:event', listener); return () => ipcRenderer.removeListener('terminal:event', listener); },
  onProtocol: callback => { const listener = (_event, data) => callback(data); ipcRenderer.on('protocol:event', listener); return () => ipcRenderer.removeListener('protocol:event', listener); },
  onOpenEngineering: callback => { const listener = () => callback(); ipcRenderer.on('engineering:open-request',listener); return () => ipcRenderer.removeListener('engineering:open-request',listener); },
  onOpenProtocol: callback => { const listener = (_event, protocol) => callback(protocol); ipcRenderer.on('protocol:open-request', listener); return () => ipcRenderer.removeListener('protocol:open-request', listener); },
  onOpenPath: callback => { const listener = (_event, path) => callback(path); ipcRenderer.on('project:open-path-request', listener); return () => ipcRenderer.removeListener('project:open-path-request', listener); }
});
