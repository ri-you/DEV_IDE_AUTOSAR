/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const projectCapabilities = {
  design: ['架构设计', '使用 .design 文件绘制模块与连接关系'],
  autosar: ['AUTOSAR', 'ARXML 架构、数据字典与厂商校验'],
  adas: ['智能驾驶 / 仿真', 'ROS 2、场景与道路文件'],
  diagnostics: ['诊断工程', 'ODX / PDX 诊断资料'],
  calibration: ['标定与测量', 'A2L / MF4 资料'],
  aaos: ['车载 Android', 'AAOS / VHAL 配置'],
  ...Object.fromEntries(Object.entries(window.softwareModes).map(([id, mode]) => [id, [mode.label, mode.description]]))
};
const domainInputs = {
  adas: { rosRoot: 'project-adas-ros-root', scenarioRoot: 'project-adas-scenario-root', mapRoot: 'project-adas-map-root' },
  diagnostics: { odxRoot: 'project-diagnostics-odx-root' },
  calibration: { a2lRoot: 'project-calibration-a2l-root', measurementRoot: 'project-calibration-measurement-root' },
  aaos: { moduleRoot: 'project-aaos-module-root', vhalRoot: 'project-aaos-vhal-root' },
  ...Object.fromEntries(Object.entries(window.softwareModes).map(([id, mode]) => [id, Object.fromEntries(Object.keys(mode.fields).map(field => [field, `project-${id}-${field}`]))]))
};

// Share the mode catalog with configuration validation so every choice persists.
for (const [id, mode] of Object.entries(window.softwareModes)) {
  const row = document.createElement('div'); row.className = 'project-capability-choice'; row.dataset.capability = id;
  const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.setAttribute('aria-label', `启用 ${mode.label}`);
  const button = document.createElement('button'); button.type = 'button';
  const title = document.createElement('strong'); title.textContent = mode.label;
  const description = document.createElement('small'); description.textContent = mode.description;
  button.append(title, description); row.append(checkbox, button); $('project-software-choices').append(row);
  const panel = document.createElement('div'); panel.className = 'project-config-fields'; panel.dataset.projectPanel = id; panel.hidden = true;
  const note = document.createElement('div'); note.className = 'project-config-note';
  note.textContent = `${mode.description}。所选模式和目录会提供给 AI 助手作为项目上下文。目录留空表示整个工程；编译、运行与调试命令可在顶部构建设置中配置。`;
  panel.append(note);
  for (const [field, [labelText, placeholder]] of Object.entries(mode.fields)) {
    const label = document.createElement('label'); label.textContent = labelText;
    const input = document.createElement('input'); input.id = domainInputs[id][field]; input.placeholder = `留空表示整个工程；${placeholder}`; input.spellcheck = false;
    label.append(input); panel.append(label);
  }
  if (id === 'springboot') {
    const label = document.createElement('label'); label.textContent = '工程 JDK';
    const input = document.createElement('input'); input.id = 'project-jdk'; input.setAttribute('list', 'project-jdk-options'); input.placeholder = '自动识别，或填写 JDK 目录'; input.spellcheck = false;
    const options = document.createElement('datalist'); options.id = 'project-jdk-options'; label.append(input, options); panel.append(label);
    const actions = document.createElement('div'); actions.className = 'runtime-actions';
    for (const [key, title] of [['choose', '选择 JDK 目录'], ['discover', '查找本机 JDK'], ['check', '检查 JDK']]) {
      const button = document.createElement('button'); button.type = 'button'; button.id = `project-jdk-${key}`; button.textContent = title; actions.append(button);
    }
    const feedback = document.createElement('pre'); feedback.id = 'project-jdk-feedback'; feedback.dataset.i18nIgnore = ''; panel.append(actions, feedback);
  }
  $('project-software-panels').before(panel);
}

function renderProjectTypeSummary(value = info) {
  const summary = $('project-type-label');
  if (!value) { summary.hidden = true; return; }
  const config = value.projectConfig || {};
  const active = Object.keys(projectCapabilities).filter(id => config.capabilities?.[id] || (id === 'autosar' && config.type === 'autosar'));
  const label = active.length ? active.map(id => projectCapabilities[id][0]).join(' · ') : '通用工程';
  window.i18n.text(summary, active.length ? label : '通用');
  window.i18n.text(summary, label, {}, 'title');
  summary.hidden = false;
}

function projectConfigDraft(value) {
  const draft = structuredClone(value.projectConfig || { version: 2, type: 'general', capabilities: {}, autosar: { profile: 'auto', platform: 'auto' }, domains: {} });
  if (!draft.capabilities) draft.capabilities = { autosar: draft.type === 'autosar', design: draft.type === 'design' };
  for (const id of Object.keys(projectCapabilities)) draft.capabilities[id] = Boolean(draft.capabilities[id]);
  draft.autosar ||= { profile: 'auto', platform: 'auto' };
  draft.autosar.vendorValidation ||= { tool: 'auto', executable: '', projectFile: '', bswPackage: '', args: [] };
  draft.domains ||= {};
  return draft;
}

function renderCapabilityEvidence(value) {
  for (const [id, [label]] of Object.entries(projectCapabilities)) {
    const evidence = value.capabilityEvidence?.[id], row = document.querySelector(`.project-capability-choice[data-capability="${id}"]`);
    let badge = row.querySelector('.project-capability-evidence');
    if (!badge) { badge = document.createElement('em'); badge.className = 'project-capability-evidence'; row.append(badge); }
    window.i18n.text(badge, evidence?.count ? '识别到 {count} 项' : window.softwareModes[id] ? '可自由选择' : '未发现资料', { count: evidence?.count });
    badge.title = evidence?.examples?.join('\n') || '';
    const detected = document.querySelector(`[data-detected="${id}"]`);
    if (detected) window.i18n.text(detected, evidence?.count ? '识别到 {count} 项：{files}{more}' : '尚未识别到{label}资料；添加文件后可刷新项目索引。', { count: evidence?.count, files: evidence?.examples?.join('、') || '', more: evidence?.count > evidence?.examples?.length ? window.i18n.t(' 等') : '', label: window.i18n.t(label) });
  }
}

async function chooseProjectConfiguration(value, required = false) {
  const dialog = $('project-config-dialog'), draft = projectConfigDraft(value);
  await loadRagForProject();
  const buildSettings = await api.buildConfig(), originalJdk = buildSettings.config.runtime?.javaHome || '';
  $('project-jdk').value = originalJdk; $('project-jdk-feedback').textContent = '';
  $('project-jdk-choose').onclick = async () => {
    try { const home = await api.runtimeChooseJdk(); if (home) { $('project-jdk').value = home; $('project-jdk-check').click(); } }
    catch (error) { $('project-jdk-feedback').textContent = error.message; }
  };
  $('project-jdk-discover').onclick = async () => {
    $('project-jdk-discover').disabled = true;
    try {
      const result = await api.runtimeDiscover(); $('project-jdk-options').replaceChildren();
      for (const item of result.java) { const option = document.createElement('option'); option.value = item.path; $('project-jdk-options').append(option); }
      $('project-jdk-feedback').textContent = window.i18n.t('找到 {count} 个 JDK', { count: result.java.length });
    } catch (error) { $('project-jdk-feedback').textContent = error.message; }
    finally { $('project-jdk-discover').disabled = false; }
  };
  $('project-jdk-check').onclick = async () => {
    $('project-jdk-check').disabled = true;
    try {
      const result = await api.runtimeCheck({ ...buildSettings.config.runtime, javaHome: $('project-jdk').value.trim() });
      const java = result.java;
      $('project-jdk-feedback').textContent = [java ? `Java ${java.version || ''}\n${java.path}${java.error ? '\n' + window.i18n.t(java.error) : ''}` : window.i18n.t('未找到可用 JDK'), ...(result.warnings || []).filter(message => /Java|JDK/.test(message)).map(message => window.i18n.t(message))].join('\n');
    } catch (error) { $('project-jdk-feedback').textContent = error.message; }
    finally { $('project-jdk-check').disabled = false; }
  };
  $('project-config-path').textContent = `${value.name} · ${value.root}`;
  renderCapabilityEvidence(value);
  $('project-autosar-profile').value = draft.autosar.profile;
  $('project-autosar-platform').value = draft.autosar.platform;
  const vendor = draft.autosar.vendorValidation;
  const classicProject = value.files.find(file => file.path.toLowerCase().endsWith('.dvjson'))?.path || '';
  const adaptiveProject = value.files.find(file => file.path.toLowerCase().endsWith('.adpa'))?.path || '';
  $('project-vendor-tool').value = vendor.tool || 'auto';
  $('project-vendor-executable').value = vendor.executable || '';
  $('project-vendor-project').value = vendor.projectFile || (adaptiveProject && !classicProject ? adaptiveProject : classicProject && !adaptiveProject ? classicProject : '');
  $('project-vendor-bsw').value = vendor.bswPackage || '';
  $('project-vendor-args').value = (vendor.args || []).join('\n');
  const updateVendorFields = () => {
    const platform = $('project-autosar-platform').value, profile = $('project-autosar-profile').value;
    const tool = $('project-vendor-tool').value === 'auto' ? profile === 'vector' ? platform === 'AP' ? 'vector-adaptive' : platform === 'CP' ? 'vector' : 'auto' : profile === 'eb' ? platform === 'AP' ? 'eb-corbos' : platform === 'CP' ? 'eb-tresos' : 'auto' : 'auto' : $('project-vendor-tool').value;
    $('project-vendor-bsw-label').hidden = tool !== 'vector' && tool !== 'vector-adaptive';
    $('project-vendor-args-label').hidden = tool === 'vector' || tool === 'vector-adaptive';
    $('project-vendor-project').placeholder = tool === 'vector-adaptive' ? 'Vector AP：.adpa 工程文件' : tool === 'vector' ? 'Vector CP：.dvjson 工程文件' : '厂商工程文件或目录，可填项目内相对路径';
    const projectInput = $('project-vendor-project');
    if (!projectInput.value || projectInput.value === classicProject || projectInput.value === adaptiveProject) projectInput.value = tool === 'vector-adaptive' ? adaptiveProject : tool === 'vector' ? classicProject : projectInput.value;
  };
  $('project-vendor-tool').onchange = updateVendorFields;
  $('project-autosar-profile').onchange = updateVendorFields;
  $('project-autosar-platform').onchange = updateVendorFields;
  updateVendorFields();
  for (const [id, fields] of Object.entries(domainInputs)) for (const [field, inputId] of Object.entries(fields)) $(inputId).value = draft.domains[id]?.[field] || '';
  $('project-config-cancel').hidden = required;
  $('project-config-feedback').textContent = required ? '按需选择开发模式，也可以全部不选，直接保存。' : '';
  const selectPanel = id => {
    for (const row of dialog.querySelectorAll('.project-capability-choice')) row.classList.toggle('active', row.dataset.capability === id);
    for (const panel of dialog.querySelectorAll('[data-project-panel]')) panel.hidden = panel.dataset.projectPanel !== id;
    $('project-config-kind-title').textContent = projectCapabilities[id]?.[0] || '通用代码工程';
    $('project-config-kind-description').textContent = projectCapabilities[id]?.[1] || '代码索引、编辑、AI 助手与命令执行始终可用。';
  };
  dialog.querySelector('.project-base-capability').onclick = () => selectPanel('general');
  for (const row of dialog.querySelectorAll('.project-capability-choice')) {
    const id = row.dataset.capability, checkbox = row.querySelector('input');
    checkbox.checked = draft.capabilities[id];
    row.classList.toggle('enabled', checkbox.checked);
    checkbox.onchange = () => { draft.capabilities[id] = checkbox.checked; row.classList.toggle('enabled', checkbox.checked); selectPanel(id); };
    row.querySelector('button').onclick = () => selectPanel(id);
  }
  const initial = Object.keys(projectCapabilities).find(id => draft.capabilities[id]) || 'general';
  selectPanel(initial);
  dialog.showModal();
  (initial === 'general' ? dialog.querySelector('.project-base-capability') : dialog.querySelector(`.project-capability-choice[data-capability="${initial}"] button`))?.focus();
  return new Promise(resolve => {
    const finish = result => { dialog.oncancel = null; dialog.close(); resolve(result); };
    dialog.oncancel = event => { event.preventDefault(); if (!required) finish(null); };
    $('project-config-cancel').onclick = () => finish(null);
    $('project-config-save').onclick = async () => {
      draft.capabilities = Object.fromEntries(Object.keys(projectCapabilities).map(id => [id, dialog.querySelector(`.project-capability-choice[data-capability="${id}"] input`).checked]));
      draft.type = draft.capabilities.design ? 'design' : draft.capabilities.autosar ? 'autosar' : 'general';
      draft.autosar.profile = $('project-autosar-profile').value;
      draft.autosar.platform = $('project-autosar-platform').value;
      draft.autosar.vendorValidation = { tool: $('project-vendor-tool').value, executable: $('project-vendor-executable').value, projectFile: $('project-vendor-project').value, bswPackage: $('project-vendor-bsw').value, args: $('project-vendor-args').value.split('\n').map(value => value.trim()).filter(Boolean) };
      draft.domains = Object.fromEntries(Object.entries(domainInputs).map(([id, fields]) => [id, Object.fromEntries(Object.entries(fields).map(([field, inputId]) => [field, $(inputId).value]))]));
      $('project-config-save').disabled = true; $('project-config-feedback').textContent = '正在保存工程属性…';
      try {
        if ($('project-jdk').value.trim() !== originalJdk) { await api.runtimeUpdate({ javaHome: $('project-jdk').value.trim() }); window.dispatchEvent(new Event('project-runtime-changed')); }
        await saveRagForProject(); const saved = await api.projectConfigSave(draft); window.appLog('project', 'success', window.logText("工程属性已保存 · {p0} 项领域能力", { p0: Object.values(saved.capabilities).filter(Boolean).length })); finish(saved);
      }
      catch (error) { $('project-config-feedback').textContent = error.message; window.appLog('project', 'error', error.message); }
      finally { $('project-config-save').disabled = false; }
    };
  });
}

async function ensureProjectConfiguration(value) { if (!value.projectConfig) { const config = await chooseProjectConfiguration(value, true); value = { ...await api.refresh(), projectConfig: config }; } return value; }
async function openProjectProperties() {
  if (!info || running || writing) return;
  const config = await chooseProjectConfiguration(info, false);
  if (!config) return;
  updateProject({ ...await api.refresh(), projectConfig: config });
  if (config.capabilities.design && info.files.some(f => f.path === 'main.design')) await openFile('main.design', true);
  if (typeof loadAutosarProject === 'function') loadAutosarProject();
  notify('工程属性已保存');
}
$('project-type-label').oncontextmenu = event => { if(info)showContextMenu(event, ''); };
$('rag-info').onclick = openProjectProperties;
window.addEventListener('language-changed', () => renderProjectTypeSummary());
