/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const ragPhaseLabels = { scanning: '扫描资料目录', queued: '等待索引任务', preparing: '比对已有索引', model: '准备 Embedding 模型', chunking: '清洗与拆分文字', embedding: '正在向量化', writing: '写入向量数据库', graph: '正在生成关系图…', complete: '索引完成', reused: '已复用已有索引', error: '索引失败' };
let ragProgressTimer = null;
let ragStatusRenderTimer = null, ragLastStatusPaint = 0;
function ragDisplayPhase(status) {
  if (status.state === 'indexing') return ['scanning', 'queued', 'graph'].includes(status.phase) ? ragPhaseLabels[status.phase] : '正在建立索引';
  return ragPhaseLabels[status.phase] || (status.state === 'error' ? '索引失败' : '索引完成');
}
function ragProgressText(id, key, values = {}) {
  const element = $(id);
  if (element.textContent !== window.i18n.t(key, values)) window.i18n.text(element, key, values);
}
function renderRagProgress(status = ragLibraryStatuses.get(selectedRagLibraryId)) {
  clearTimeout(ragProgressTimer);
  const panel = $('rag-progress');
  const wasHidden = panel.hidden;
  panel.hidden = !selectedRagLibraryId || !status || !['indexing', 'ready', 'empty', 'error'].includes(status.state);
  if (panel.hidden) return;
  const live = status.state === 'indexing', now = Date.now();
  if (live && wasHidden) panel.scrollIntoView({ block: 'nearest' });
  ragProgressText('rag-progress-phase', ragDisplayPhase(status));
  const value = status.progress;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const bounded = Math.max(0, Math.min(100, value));
    if (!$('rag-progress-bar').hasAttribute('value') || $('rag-progress-bar').value !== bounded) $('rag-progress-bar').value = bounded;
    ragProgressText('rag-progress-percent', '文件处理 {percent}%', { percent: Math.floor(bounded) });
  } else { if ($('rag-progress-bar').hasAttribute('value')) $('rag-progress-bar').removeAttribute('value'); ragProgressText('rag-progress-percent', live ? '处理中…' : '已停止'); }
  const duration = value => value < 1000 ? `${Math.max(0, Math.round(value || 0))} ms` : `${(value / 1000).toFixed(2)} s`;
  const elapsed = live && status.startedAt ? now - status.startedAt : status.elapsedMs || 0;
  const embedding = (status.embeddingMs || 0) + (live && status.embeddingActiveAt ? Math.max(0, now - status.embeddingActiveAt) : 0);
  ragProgressText('rag-progress-files', '扫描到 {total} 个文件 · 本次处理 {done}/{changed} · 复用 {reused} · 移除 {removed}', { total: status.files || 0, done: status.indexed || 0, changed: status.changedFiles ?? '—', reused: status.reusedFiles ?? '—', removed: status.removedFiles ?? '—' });
  ragProgressText('rag-progress-chunks', '本次向量化 {embedded} 个片段 · 已写入 {written} · 库内片段 {total}', { embedded: status.embeddedChunks || 0, written: status.writtenChunks || 0, total: live ? status.cachedChunks === undefined ? '—' : status.cachedChunks + (status.writtenChunks || 0) : status.chunks || 0 });
  ragProgressText('rag-progress-model', 'Embedding：{provider} / {model} · {dimensions} 维', { provider: status.provider || '—', model: status.model || '—', dimensions: status.dimensions || '—' });
  ragProgressText('rag-progress-timing', '总耗时 {elapsed} · 模型准备 {prepare} · 向量化 {embedding} · 模型调用 {calls} 次', { elapsed: duration(elapsed), prepare: duration(status.modelPreparationMs || 0), embedding: duration(embedding), calls: status.embeddingCalls || 0 });
  $('rag-progress-parts').hidden = !(status.filePartsTotal > 1 || status.preparedChunks > 512 || status.splitFiles);
  if (!$('rag-progress-parts').hidden) {
    if (live && status.filePartsTotal > 1) ragProgressText('rag-progress-parts', '自动分段：当前 {current}/{total} 段', { current: status.filePartIndex || 0, total: status.filePartsTotal });
    else if (live && !status.filePartsTotal && status.preparedChunks > 512) ragProgressText('rag-progress-parts', '自动分段：已准备 {chunks} 个片段 / {parts} 段', { chunks: status.preparedChunks || 0, parts: status.preparedParts || 0 });
    else ragProgressText('rag-progress-parts', '自动分段：{files} 个大文件，共 {parts} 段', { files: status.splitFiles || 0, parts: status.autoParts || 0 });
  }
  if (status.currentFile && status.fileChunksTotal) ragProgressText('rag-progress-current', '当前文件：{path} · 片段 {done}/{total}', { path: status.currentFile, done: status.fileChunksDone || 0, total: status.fileChunksTotal });
  else ragProgressText('rag-progress-current', !live && !status.embeddingCalls && status.phase === 'reused' ? '文件未变化，未调用 Embedding；已复用现有向量。' : '当前文件：{path}', { path: status.currentFile || '—' });
  if (live && $('rag-manager-dialog').open) ragProgressTimer = setTimeout(() => renderRagProgress(), 250);
}

function ragLibraryStatusText(status) {
  if (!status) return '已保存';
  if (status.state === 'indexing' && status.phase === 'scanning') return `${ragPhaseLabels.scanning} · ${status.files || 0} 文件`;
  if (status.state === 'indexing') return `${ragDisplayPhase(status)} · ${status.indexed || 0}/${status.changedFiles ?? status.files ?? 0} 文件`;
  const warning = status.warnings?.length ? ` · ${status.warnings.length} 个文件未导入：${status.warnings[0]}` : '';
  if (status.state === 'ready') return `${status.phase === 'reused' ? '索引已复用 ·' : '已就绪 ·'} ${status.files || 0} 文件 / ${status.chunks || 0} 片段${warning}`;
  if (status.state === 'empty') return `目录中没有可索引的文本文件${warning}`;
  if (status.state === 'error') return `索引失败：${status.error || '未知错误'}`;
  return '等待建立索引';
}

let ragModelRefreshTimer = null, ragModelRefreshVersion = 0;
function queueRagModelRefresh(delay = 0) {
  clearTimeout(ragModelRefreshTimer);
  const version = ++ragModelRefreshVersion;
  const provider = $('rag-provider').value;
  const list = $('rag-model-select'); list.replaceChildren();
  const manual = document.createElement('option'); manual.value = ''; manual.textContent = '手动输入模型 ID'; list.append(manual);
  list.value = ''; $('rag-model').hidden = false;
  if (provider === 'builtin') { list.hidden = true; $('rag-model-refresh').hidden = true; $('rag-model-status').textContent = '已自动选择内置离线 Embedding 模型'; $('rag-model-refresh').disabled = true; return; }
  list.hidden = false;
  $('rag-model-refresh').hidden = false;
  $('rag-model-refresh').disabled = false;
  if (['openai', 'gemini'].includes(provider) && !$('rag-api-key').value.trim()) { $('rag-model-status').textContent = '填写 API Key 后自动获取模型；也可手动输入。'; return; }
  $('rag-model-status').textContent = '正在获取 Embedding 模型…';
  ragModelRefreshTimer = setTimeout(async () => {
    try {
      const models = await api.ragEmbeddingModels({ provider, base: $('rag-endpoint').value, apiKey: $('rag-api-key').value });
      if (version !== ragModelRefreshVersion) return;
      for (const model of models) { const option = document.createElement('option'); option.value = model; option.textContent = model; list.append(option); }
      const selected = $('rag-model').value;
      if (models.includes(selected) || !selected && models.length) { list.value = selected || models[0]; $('rag-model').value = list.value; $('rag-model').hidden = true; }
      $('rag-model-status').textContent = models.length ? `找到 ${models.length} 个 Embedding 模型；下拉选择或切换到手动输入。` : '未找到可确认的 Embedding 模型；可手动输入模型 ID。';
    } catch (error) {
      if (version !== ragModelRefreshVersion) return;
      $('rag-model-status').textContent = `获取模型失败：${error.message}。可手动输入模型 ID。`;
    }
  }, delay);
}

function renderRagLibraryList() {
  const list = $('rag-library-list');
  if (!ragLibraries.length) { if (list.textContent !== window.i18n.t('暂无资料库')) list.textContent = '暂无资料库'; return; }
  const existing = new Map([...list.querySelectorAll('.rag-library-item')].map(button => [button.dataset.libraryId, button]));
  if (!existing.size) list.replaceChildren();
  const ids = new Set(ragLibraries.map(library => library.id));
  for (const [id, button] of existing) if (!ids.has(id)) button.remove();
  ragLibraries.forEach((library, index) => {
    let button = existing.get(library.id);
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.dataset.libraryId = library.id;
      const name = document.createElement('strong'), folder = document.createElement('small');
      button.append(name, folder);
      button.onclick = () => selectRagLibrary(library.id);
    }
    button.className = `rag-library-item${selectedRagLibraryId === library.id ? ' active' : ''}`;
    const name = button.querySelector('strong'), folder = button.querySelector('small');
    if (name.textContent !== library.name) name.textContent = library.name;
    if (folder.textContent !== library.folder) folder.textContent = library.folder;
    button.title = library.folder;
    if (list.children[index] !== button) list.insertBefore(button, list.children[index] || null);
  });
}

function selectRagLibrary(id = null) {
  selectedRagLibraryId = id;
  const library = ragLibraries.find(item => item.id === id);
  $('rag-library-folder').value = library?.folder || '';
  $('rag-library-name').value = library?.name || '';
  $('rag-provider').value = library?.provider || 'builtin';
  $('rag-endpoint').value = library?.base || '';
  $('rag-model').value = library?.model || builtinRagModel;
  $('rag-api-key').value = library?.apiKey || '';
  renderRagFields();
  queueRagModelRefresh();
  $('rag-library-delete').hidden = !library;
  $('rag-library-reindex').hidden = !library;
  $('rag-library-graph').hidden = !library;
  $('rag-library-graph').disabled = ragLibraryStatuses.get(id)?.state === 'indexing';
  $('rag-library-save').disabled = $('rag-library-reindex').disabled = ragLibraryStatuses.get(id)?.state === 'indexing';
  $('rag-library-save').textContent = library ? '保存资料库' : '导入并建立索引';
  $('rag-library-status').textContent = library ? ragLibraryStatusText(ragLibraryStatuses.get(id)) : '选择目录创建可跨项目使用的资料库';
  renderRagLibraryList();
  renderRagProgress();
}

async function loadRagLibraries() {
  const [libraries, statuses] = await Promise.all([api.ragLibraries(), api.ragLibraryStatuses()]);
  ragLibraries = libraries;
  for (const [id, status] of Object.entries(statuses)) {
    const previous = ragLibraryStatuses.get(id);
    if (!previous || (status.updatedAt || 0) >= (previous.updatedAt || 0)) ragLibraryStatuses.set(id, status);
  }
  if (selectedRagLibraryId && !ragLibraries.some(item => item.id === selectedRagLibraryId)) selectedRagLibraryId = null;
  if (selectedRagLibraryId) selectRagLibrary(selectedRagLibraryId);
  else renderRagLibraryList();
  renderRagProjectLibraries();
}

function onRagLibraryStatus(event) {
  const previous = ragLibraryStatuses.get(event.id);
  if (previous?.runVersion && event.status.runVersion && previous.runVersion > event.status.runVersion) return;
  ragLibraryStatuses.set(event.id, event.status);
  window.onRagGraphStatus?.(event);
  // Keep every real counter immediately, but paint batch updates at most 5 Hz.
  // Completion/failure bypass throttling so the UI never stays in a running state.
  if (event.status.state !== 'indexing' || Date.now() - ragLastStatusPaint >= 200) paintRagStatuses();
  else if (!ragStatusRenderTimer) ragStatusRenderTimer = setTimeout(paintRagStatuses, 200 - (Date.now() - ragLastStatusPaint));
}
function paintRagStatuses() {
  clearTimeout(ragStatusRenderTimer); ragStatusRenderTimer = null; ragLastStatusPaint = Date.now();
  const status = ragLibraryStatuses.get(selectedRagLibraryId);
  if (status) {
    const label = ragLibraryStatusText(status) + (status.graphError ? ` · ${status.graphError}` : '');
    ragProgressText('rag-library-status', label);
    $('rag-library-graph').disabled = status.state === 'indexing';
    $('rag-library-save').disabled = $('rag-library-reindex').disabled = status.state === 'indexing';
    renderRagProgress();
  }
  renderRagLibraryList();
}

const ragManager = $('rag-manager-dialog');
let ragManagerLoadVersion = 0;
async function openRagManager(create = false) {
  if (running || writing) return;
  const version = ++ragManagerLoadVersion;
  if ($('settings').open) closeConnectionSettings();
  if ($('rag-picker-dialog').open) $('rag-picker-dialog').close();
  if (!ragManager.open) ragManager.showModal();
  try {
    await loadRagLibraries();
    if (version !== ragManagerLoadVersion || !ragManager.open) return;
    const id = create ? null : selectedRagLibraryId || ragLibraries[0]?.id || null;
    selectRagLibrary(id);
    if (create || !id) $('rag-library-name').focus();
  } catch (error) { $('rag-library-status').textContent = error.message; notify(error.message, true); }
}
$('rag-manager-close').onclick = () => ragManager.close();
ragManager.addEventListener('close', () => { ragManagerLoadVersion++; clearTimeout(ragProgressTimer); });

$('rag-library-new').onclick = () => selectRagLibrary();
$('rag-model-select').onchange = () => {
  const model = $('rag-model-select').value;
  $('rag-model').hidden = Boolean(model);
  $('rag-model').value = model;
  if (!model) $('rag-model').focus();
};
$('rag-model-refresh').onclick = () => queueRagModelRefresh();
$('rag-endpoint').oninput = () => queueRagModelRefresh(700);
$('rag-api-key').oninput = () => queueRagModelRefresh(700);
$('rag-folder-choose').onclick = async () => {
  try {
    const folder = await api.ragChooseFolder();
    if (!folder) return;
    $('rag-library-folder').value = folder;
    if (!selectedRagLibraryId || !$('rag-library-name').value.trim()) $('rag-library-name').value = folder.split(/[\\/]/).filter(Boolean).at(-1) || folder;
  } catch (error) { notify(error.message, true); }
};
$('rag-library-save').onclick = async () => {
  const button = $('rag-library-save'); button.disabled = true;
  try {
    const library = await api.ragLibrarySave({ id: selectedRagLibraryId, folder: $('rag-library-folder').value, name: $('rag-library-name').value, provider: $('rag-provider').value, base: $('rag-endpoint').value, model: $('rag-model').value, apiKey: $('rag-api-key').value });
    ragLibraries = await api.ragLibraries(); selectRagLibrary(library.id); renderRagProjectLibraries();
    const status = ragLibraryStatuses.get(library.id);
    $('rag-library-status').textContent = ragLibraryStatusText(status);
    notify(status?.state === 'ready' ? '资料库索引已完成' : 'RAG 资料库已保存，正在建立索引');
  } catch (error) { $('rag-library-status').textContent = error.message; notify(error.message, true); }
  finally { button.disabled = ragLibraryStatuses.get(selectedRagLibraryId)?.state === 'indexing'; }
};

// A project can use several independent libraries. Editing a library and
// choosing libraries for retrieval are intentionally separate operations.
let ragPickerSelected = new Set();
const ragPicker = $('rag-picker-dialog');
window.renderRagSelectionSummary = () => {
  const count = ragConfig?.enabled ? ragLibraries.filter(library => ragConfig.libraryIds.includes(library.id)).length : 0;
  window.i18n.text($('rag-picker-toggle'), count ? 'RAG 资料库 · {count}' : 'RAG 资料库 · 未使用', { count });
  window.refreshRagPickerControls?.();
};
window.refreshRagPickerControls = () => {
  $('rag-picker-toggle').disabled = !info || !ragConfig || running || writing;
};
function renderRagPicker() {
  const container = $('rag-picker-libraries'); container.replaceChildren();
  window.i18n.text($('rag-picker-count'), '已勾选 {count} 个资料库', { count: ragPickerSelected.size });
  if (!ragLibraries.length) { container.textContent = '暂无资料库，请先新建并导入资料。'; return; }
  for (const library of ragLibraries) {
    const label = document.createElement('label'); label.className = 'rag-project-library';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.value = library.id;
    checkbox.checked = ragPickerSelected.has(library.id);
    checkbox.onchange = () => {
      if (checkbox.checked) ragPickerSelected.add(library.id); else ragPickerSelected.delete(library.id);
      window.i18n.text($('rag-picker-count'), '已勾选 {count} 个资料库', { count: ragPickerSelected.size });
    };
    const name = document.createElement('span'); name.textContent = library.name;
    const folder = document.createElement('small'); folder.textContent = library.folder;
    label.append(checkbox, name, folder); container.append(label);
  }
}
async function openRagPicker() {
  if (!info) return notify('请先打开项目', true);
  if (running || writing) return;
  const button = $('rag-picker-toggle'); button.disabled = true;
  try {
    if (ragManager.open) ragManager.close();
    if ($('settings').open) closeConnectionSettings();
    await loadRagForProject();
    ragPickerSelected = new Set(ragConfig.enabled ? ragConfig.libraryIds.filter(id => ragLibraries.some(library => library.id === id)) : []);
    renderRagPicker(); if (!ragPicker.open) ragPicker.showModal();
  } catch (error) { notify(error.message, true); }
  finally { window.refreshRagPickerControls(); }
}
$('rag-picker-toggle').onclick = openRagPicker;
$('rag-picker-clear').onclick = () => { ragPickerSelected.clear(); renderRagPicker(); };
$('rag-picker-close').onclick = () => { if (!writing) ragPicker.close(); };
ragPicker.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
$('rag-picker-manage').onclick = () => {
  if (writing) return;
  openRagManager();
};
$('rag-picker-apply').onclick = async () => {
  if (!info || running || writing) return;
  const previous = new Set(ragProjectSelected), enabled = $('rag-enabled').checked;
  writing = true; controls();
  for (const input of ragPicker.querySelectorAll('input,button')) input.disabled = true;
  try {
    ragProjectSelected = new Set(ragPickerSelected);
    $('rag-enabled').checked = ragProjectSelected.size > 0;
    await saveRagForProject();
    renderRagProjectLibraries(); ragPicker.close();
    notify('RAG 资料库选择已保存');
  } catch (error) {
    ragProjectSelected = previous; $('rag-enabled').checked = enabled;
    renderRagProjectLibraries(); notify(error.message, true);
  } finally {
    for (const input of ragPicker.querySelectorAll('input,button')) input.disabled = false;
    writing = false; controls();
  }
};
window.renderRagSelectionSummary(); window.refreshRagPickerControls();
api.onOpenRag(action => {
  if (action === 'select') openRagPicker();
  else if (action === 'manage' || action === 'new') openRagManager(action === 'new');
});
$('rag-library-delete').onclick = async () => {
  if (!selectedRagLibraryId) return;
  const button = $('rag-library-delete'); button.disabled = true;
  try {
    ragLibraries = await api.ragLibraryRemove(selectedRagLibraryId);
    ragLibraryStatuses.delete(selectedRagLibraryId); selectRagLibrary();
    if (info) { await loadRagForProject(); api.ragReindex().catch(() => {}); }
    notify('资料库及其向量索引已删除');
  } catch (error) { notify(error.message, true); }
  finally { button.disabled = false; }
};
$('rag-library-reindex').onclick = async () => {
  if (!selectedRagLibraryId) return;
  const button = $('rag-library-reindex'); button.disabled = true;
  try { await api.ragLibraryReindex(selectedRagLibraryId); notify('资料库索引已更新'); }
  catch (error) { $('rag-library-status').textContent = error.message; notify(error.message, true); }
  finally { button.disabled = false; }
};
