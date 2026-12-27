/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const svgNamespace = 'http://www.w3.org/2000/svg';
let autosarData = null, autosarSelected = null, autosarLoading = false, autosarWorkspace = { version: 1, profile: 'auto', entries: [] };
let vendorValidation = null, vendorValidationRunning = false;
let autosarView = { x: 0, y: 0, width: 1280, height: 700, contentWidth: 1280, contentHeight: 700 };
let autosarNodeBaseline = '';
const svgElement = (name, attributes = {}) => {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
};
function autosarFiles(value = info) { return value?.files.filter(file => file.path.toLowerCase().endsWith('.arxml')).map(file => file.path) || []; }
function autosarProjectConfig(value = info) { return (value?.projectConfig?.capabilities?.autosar || value?.projectConfig?.type === 'autosar') ? value.projectConfig.autosar : null; }
function autosarRequestContext() {
  if (!$('autosar-mode').checked || !autosarData) return null;
  return { enabled: true, profile: autosarData.toolProfile, files: autosarData.files.slice(0, 100), stats: autosarData.stats, selected: autosarSelected ? { type: autosarSelected.type, kind: autosarSelected.kind, label: autosarSelected.label, source: autosarSelected.source, line: autosarSelected.line, details: autosarSelected.details } : null };
}
function updateAutosarAvailability(value) {
  const files = autosarFiles(value), enabled = Boolean(autosarProjectConfig(value));
  $('autosar-count').textContent = files.length ? `${files.length} ARXML` : '';
  $('autosar-mode').checked = enabled; $('autosar-mode').disabled = true; $('autosar-tab').hidden = !enabled;
  if (typeof updateProtocolAvailability === 'function') updateProtocolAvailability(enabled);
  if (!enabled) {
    if (!$('autosar-panel').hidden) switchTab('code');
  }
}
function loadAutosarProject() {
  const config = autosarProjectConfig();
  $('autosar-mode').checked = Boolean(config);
  $('autosar-tab').hidden = !$('autosar-mode').checked;
  if (typeof loadProtocolProject === 'function') loadProtocolProject();
  if ($('autosar-mode').checked) { refreshAutosar(); switchTab('autosar'); }
}
function setAutosarView() { $('autosar-graph').setAttribute('viewBox', `${autosarView.x} ${autosarView.y} ${autosarView.width} ${autosarView.height}`); }
function fitAutosarGraph() {
  autosarView = { x: 0, y: 0, width: Math.max(480, autosarView.contentWidth), height: Math.max(360, autosarView.contentHeight), contentWidth: autosarView.contentWidth, contentHeight: autosarView.contentHeight };
  setAutosarView();
}
function zoomAutosarGraph(factor, ratioX = .5, ratioY = .5) {
  const width = Math.min(3000, Math.max(320, autosarView.width * factor));
  const height = Math.min(5000, Math.max(240, autosarView.height * factor));
  autosarView.x += (autosarView.width - width) * ratioX;
  autosarView.y += (autosarView.height - height) * ratioY;
  autosarView.width = width; autosarView.height = height; setAutosarView();
}
function hideAutosarDetails() {
  autosarSelected = null;
  for (const item of $('autosar-graph').querySelectorAll('.autosar-node')) item.classList.remove('selected');
  $('autosar-details').hidden = true;
  $('autosar-details').closest('.autosar-content').classList.add('details-hidden');
}
function autosarNodeValues() {
  return Object.fromEntries([...$('autosar-fields').querySelectorAll('[data-autosar-field]')].map(control => [control.dataset.autosarField, control.value]));
}
function updateAutosarNodeSaveState() {
  const button = $('autosar-save-node');
  for (const select of $('autosar-fields').querySelectorAll('.autosar-reference-select')) {
    const unresolved = select.selectedOptions[0]?.classList.contains('unresolved') || false, caption = select.closest('.autosar-edit-field')?.querySelector('span');
    select.classList.toggle('unresolved', unresolved);
    select.title = unresolved ? `当前工程中未找到引用：${select.value}` : '从当前工程已解析的 AUTOSAR 元素中选择引用';
    if (caption?.dataset.referenceLabel) caption.textContent = `${caption.dataset.referenceLabel} · 引用${unresolved ? ' · 未找到' : ''}`;
  }
  button.disabled = !autosarSelected?.edit || JSON.stringify(autosarNodeValues()) === autosarNodeBaseline;
}
function showAutosarDetails(node) {
  autosarSelected = node;
  $('autosar-details').hidden = false;
  $('autosar-details').closest('.autosar-content').classList.remove('details-hidden');
  for (const item of $('autosar-graph').querySelectorAll('.autosar-node')) item.classList.toggle('selected', item.dataset.id === node.id);
  $('autosar-details').querySelector('h3').textContent = node.label;
  $('autosar-details').querySelector('p').textContent = ({ swc: 'Software Component', port: 'Port Prototype', interface: 'Port / Service Interface', dataElement: 'Data Element / Operation', dataType: 'Data Dictionary Type' })[node.type] || node.type;
  const sourceMeta = $('autosar-source-meta'), sourceText = node.source ? `${node.source}:${node.line}` : '';
  sourceMeta.textContent = sourceText ? `source · ${sourceText}` : '';
  sourceMeta.title = sourceText;
  sourceMeta.hidden = !sourceText;
  $('autosar-fields').replaceChildren();
  const editable = new Map((node.edit?.fields || []).map(field => [field.key, field]));
  const fields = { type: node.kind, ...node.details };
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    const field = editable.get(key), row = document.createElement('div');
    row.className = field ? 'autosar-edit-field' : 'autosar-readonly-field';
    const caption = document.createElement('span'); caption.textContent = field?.input === 'reference' ? `${field.label} · 引用${field.unresolved ? ' · 未找到' : ''}` : field?.label || key; if (field?.input === 'reference') caption.dataset.referenceLabel = field.label;
    if (field?.input === 'reference') {
      const select = document.createElement('select'); select.dataset.autosarField = key; select.className = 'autosar-reference-select'; select.title = '从当前工程已解析的 AUTOSAR 元素中选择引用';
      const options = field.options?.length ? field.options : [{ value: String(value), label: String(value).split('/').filter(Boolean).at(-1) || String(value), kind: '' }];
      for (const reference of options) { const option = document.createElement('option'); option.value = reference.value; option.textContent = `${reference.unresolved ? '⚠ 未找到 · ' : ''}${reference.label}${reference.kind ? ` · ${reference.kind}` : ''} · ${reference.value}`; option.classList.toggle('unresolved', Boolean(reference.unresolved)); select.append(option); }
      select.classList.toggle('unresolved', Boolean(field.unresolved)); if (field.unresolved) select.title = `当前工程中未找到引用：${value}`;
      select.value = value; row.append(caption, select);
    } else if (field?.input === 'select') {
      const select = document.createElement('select'); select.dataset.autosarField = key; select.className = 'autosar-value-select'; select.title = '从 AUTOSAR 标准值中选择';
      for (const choice of field.choices || []) { const option = document.createElement('option'); option.value = choice; option.textContent = choice; select.append(option); }
      select.value = value; row.append(caption, select);
    } else if (field) {
      const input = document.createElement('input'); input.dataset.autosarField = key; input.value = value; input.type = field.input === 'number' ? 'number' : 'text'; input.autocomplete = 'off'; input.spellcheck = false; row.append(caption, input);
    } else {
      const description = document.createElement('code'); description.textContent = value; if (node.unresolved && String(value).startsWith('/')) row.classList.add('autosar-unresolved-reference'); row.append(caption, description);
    }
    if (node.source) { const locate = document.createElement('button'); locate.type = 'button'; locate.className = 'autosar-field-locate'; locate.textContent = '定位'; locate.title = `打开 ${node.source}:${field?.line || node.line}`; locate.dataset.source = node.source; locate.dataset.line = String(field?.line || node.line); locate.onclick = event => { event.preventDefault(); event.stopPropagation(); openAutosarSourceAt(node.source, field?.line || node.line); }; row.append(locate); }
    $('autosar-fields').append(row);
  }
  $('autosar-save-node').hidden = !editable.size;
  autosarNodeBaseline = JSON.stringify(autosarNodeValues());
  updateAutosarNodeSaveState();
  $('autosar-open-source').hidden = !node.source;
}
function renderAutosarGraph(data) {
  const svg = $('autosar-graph'); svg.replaceChildren(); autosarSelected = null;
  const byId = new Map(data.nodes.map(node => [node.id, node])), outgoing = new Map();
  for (const edge of data.edges) { if (!outgoing.has(edge.from)) outgoing.set(edge.from, []); outgoing.get(edge.from).push(edge); }
  const targets = (id, type) => (outgoing.get(id) || []).filter(edge => edge.type === type).map(edge => byId.get(edge.to)).filter(Boolean);
  const portModel = port => {
    const interfaceNode = targets(port.id, 'interface')[0] || null, members = interfaceNode ? targets(interfaceNode.id, 'member') : [];
    const rows = members.map(member => ({ member, dataTypes: targets(member.id, 'data-type') }));
    if (!rows.length && interfaceNode) for (const dataType of targets(interfaceNode.id, 'data-type')) rows.push({ member: null, dataTypes: [dataType] });
    return { port, interfaceNode, rows, height: 58 + rows.length * 19 };
  };
  const swcs = data.nodes.filter(node => node.type === 'swc').sort((a, b) => a.label.localeCompare(b.label, 'zh-CN', { numeric: true }));
  const models = swcs.map(swc => ({ swc, ports: targets(swc.id, 'owns').map(portModel) }));
  const columnCount = Math.min(2, Math.max(1, models.length)), columnWidth = 560, cardWidth = 500, portWidth = 220, columnHeights = Array(columnCount).fill(30), positions = new Map();
  for (const model of models) {
    const column = columnHeights.indexOf(Math.min(...columnHeights)), x = 30 + column * columnWidth, y = columnHeights[column];
    const sideHeights = { left: 58, right: 58 };
    for (const item of model.ports) {
      const direction = item.port.details.direction;
      const side = direction === 'required' ? 'left' : direction === 'provided' ? 'right' : sideHeights.left <= sideHeights.right ? 'left' : 'right';
      const localX = side === 'left' ? 0 : cardWidth - portWidth, localY = sideHeights[side];
      item.layout = { x: localX, y: localY, width: portWidth, height: item.height, side };
      positions.set(item.port.id, { x: x + localX, y: y + localY, width: portWidth, height: item.height, side });
      sideHeights[side] += item.height + 10;
    }
    model.layout = { x, y, width: cardWidth, height: Math.max(100, sideHeights.left, sideHeights.right) + 10 };
    columnHeights[column] += model.layout.height + 24;
  }
  autosarView.contentWidth = 60 + columnCount * columnWidth;
  autosarView.contentHeight = Math.max(400, ...columnHeights);
  const defs = svgElement('defs'), marker = svgElement('marker', { id: 'autosar-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
  marker.append(svgElement('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#718178' })); defs.append(marker); svg.append(defs);
  for (const edge of data.edges.filter(item => item.type === 'connector')) {
    const from = positions.get(edge.from), to = positions.get(edge.to); if (!from || !to) continue;
    const x1 = from.side === 'right' ? from.x + from.width : from.x, y1 = from.y + from.height / 2, x2 = to.side === 'right' ? to.x + to.width : to.x, y2 = to.y + to.height / 2;
    const fromDirection = from.side === 'right' ? 1 : -1, toDirection = to.side === 'right' ? 1 : -1, bend = Math.max(45, Math.min(140, Math.abs(x2 - x1) * .35));
    const edgePath = svgElement('path', { d: `M ${x1} ${y1} C ${x1 + bend * fromDirection} ${y1}, ${x2 + bend * toDirection} ${y2}, ${x2} ${y2}`, class: 'autosar-edge connector', 'marker-end': 'url(#autosar-arrow)' });
    const title = svgElement('title'); title.textContent = edge.label || edge.type; edgePath.append(title); svg.append(edgePath);
  }
  const elide = (value, length) => String(value || '').length > length ? `${String(value).slice(0, length - 1)}…` : String(value || '');
  const interactive = (group, node) => {
    group.dataset.id = node.id; group.setAttribute('tabindex', '0'); group.setAttribute('role', 'button');
    const title = svgElement('title'); title.textContent = `${node.label}\n${node.kind}\n${node.source}:${node.line}`; group.append(title);
    group.onclick = event => { event.stopPropagation(); showAutosarDetails(node); };
    group.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); showAutosarDetails(node); } };
  };
  for (const model of models) {
    const { x, y, width, height } = model.layout, card = svgElement('g', { class: 'autosar-swc-card', transform: `translate(${x} ${y})` }); card.dataset.swcId = model.swc.id;
    card.append(svgElement('rect', { class: 'autosar-swc-frame', width, height, rx: 12 }));
    const header = svgElement('g', { class: 'autosar-node swc autosar-swc-header' });
    header.append(svgElement('rect', { width, height: 46, rx: 12 }));
    const swcLabel = svgElement('text', { x: 16, y: 20 }); swcLabel.textContent = elide(model.swc.label, 38);
    const swcKind = svgElement('text', { x: 16, y: 35, class: 'node-kind' }); swcKind.textContent = model.swc.details.category || model.swc.kind;
    header.append(swcLabel, swcKind); interactive(header, model.swc); card.append(header);
    if (!model.ports.length) { const empty = svgElement('text', { x: 20, y: 76, class: 'autosar-port-empty' }); empty.textContent = '没有解析到 Port'; card.append(empty); }
    for (const item of model.ports) {
      const portLayout = item.layout, port = svgElement('g', { class: `autosar-node port autosar-port-card ${portLayout.side}`, transform: `translate(${portLayout.x} ${portLayout.y})` }); port.dataset.parentSwc = model.swc.id; port.dataset.side = portLayout.side;
      port.append(svgElement('rect', { width: portLayout.width, height: item.height, rx: 8 }));
      const gateY = item.height / 2;
      const gate = portLayout.side === 'left'
        ? svgElement('path', { class: 'autosar-port-gate', d: `M -9 ${gateY} L 2 ${gateY - 6} L 2 ${gateY + 6} Z` })
        : svgElement('path', { class: 'autosar-port-gate', d: `M ${portLayout.width + 9} ${gateY} L ${portLayout.width - 2} ${gateY - 6} L ${portLayout.width - 2} ${gateY + 6} Z` });
      port.append(gate);
      const portLabel = svgElement('text', { x: 12, y: 19 }); portLabel.textContent = elide(item.port.label, 21);
      const direction = svgElement('text', { x: portLayout.width - 12, y: 19, class: 'autosar-port-direction' }); direction.setAttribute('text-anchor', 'end'); direction.textContent = item.port.details.abbreviation || item.port.details.direction || 'PORT';
      port.append(portLabel, direction); interactive(port, item.port);
      if (item.interfaceNode) {
        const interfaceGroup = svgElement('g', { class: `autosar-node interface autosar-nested-node autosar-port-interface${item.interfaceNode.unresolved ? ' unresolved' : ''}` });
        const interfaceText = svgElement('text', { x: 12, y: 39 }); interfaceText.textContent = `Interface · ${elide(item.interfaceNode.label, 17)}`; interfaceGroup.append(interfaceText); interactive(interfaceGroup, item.interfaceNode); port.append(interfaceGroup);
      } else { const missing = svgElement('text', { x: 12, y: 39, class: 'autosar-port-empty' }); missing.textContent = '未关联 Interface'; port.append(missing); }
      item.rows.forEach((row, index) => {
        const rowY = 58 + index * 19;
        if (row.member) {
          const memberGroup = svgElement('g', { class: 'autosar-node dataElement autosar-nested-node autosar-port-member' });
          const memberText = svgElement('text', { x: 18, y: rowY }); memberText.textContent = elide(row.member.label, 10); memberGroup.append(memberText); interactive(memberGroup, row.member); port.append(memberGroup);
        }
        const typeNode = row.dataTypes[0];
        if (typeNode) {
          const typeGroup = svgElement('g', { class: `autosar-node dataType autosar-nested-node autosar-port-type${typeNode.unresolved ? ' unresolved' : ''}` });
          const typeText = svgElement('text', { x: 112, y: rowY }); typeText.textContent = `${row.member ? '→ ' : 'Type · '}${elide(typeNode.label, 10)}`; typeGroup.append(typeText); interactive(typeGroup, typeNode); port.append(typeGroup);
        }
      });
      card.append(port);
    }
    svg.append(card);
  }
  $('autosar-empty').textContent = swcs.length ? '' : '项目中没有可显示的 SWC。'; $('autosar-empty').hidden = Boolean(swcs.length); fitAutosarGraph();
}
function renderAutosarValidation() {
  const report = autosarData?.validation;
  const button = $('autosar-validation-open');
  if (!report) { button.textContent = '工程检查'; button.disabled = true; $('autosar-validation-summary').textContent = '等待检查'; $('autosar-validation-list').replaceChildren(); return; }
  button.disabled = false;
  button.textContent = `工程检查 ${report.counts.errors} 错误 · ${report.counts.warnings} 警告`;
  button.classList.toggle('has-errors', report.counts.errors > 0);
  const allIssues = [...report.issues.map(item => ({ ...item, source: 'builtin' })), ...(vendorValidation?.issues || [])];
  $('autosar-validation-summary').textContent = `${report.files} 个 ARXML · ${allIssues.filter(item => item.severity === 'error').length} 个错误 · ${allIssues.filter(item => item.severity === 'warning').length} 个警告${report.schema.length ? ` · ${report.schema.join('、')}` : ''}`;
  $('autosar-validation-scope').textContent = report.scope;
  const fileSelect = $('autosar-validation-file'), previous = fileSelect.value;
  fileSelect.replaceChildren();
  const all = document.createElement('option'); all.value = ''; all.textContent = '全部文件'; fileSelect.append(all);
  for (const file of new Set([...autosarFiles(), ...allIssues.map(item => item.file).filter(Boolean)])) { const option = document.createElement('option'); option.value = file; option.textContent = file; fileSelect.append(option); }
  if ([...fileSelect.options].some(option => option.value === previous)) fileSelect.value = previous;
  const severity = $('autosar-validation-severity').value, source = $('autosar-validation-source').value, selectedFile = fileSelect.value, list = $('autosar-validation-list');
  list.replaceChildren();
  const problems = allIssues.filter(item => (severity === 'all' || item.severity === severity) && (source === 'all' || (source === 'vendor' ? item.source !== 'builtin' : item.source === 'builtin')) && (!selectedFile || item.file === selectedFile));
  if (!problems.length) { const empty = document.createElement('p'); empty.className = 'autosar-validation-empty'; empty.textContent = allIssues.length ? '当前筛选没有问题。' : '当前检查范围内没有发现问题。'; list.append(empty); return; }
  for (const problem of problems) {
    const row = document.createElement('button'); row.type = 'button'; row.className = `autosar-validation-issue ${problem.severity}`; row.setAttribute('role', 'listitem');
    const heading = document.createElement('strong'); heading.textContent = `${problem.source === 'builtin' ? '内置检查' : vendorValidation?.label || '厂商工具'} · ${problem.severity === 'error' ? '错误' : '警告'} · ${problem.code}`;
    const message = document.createElement('span'); message.textContent = problem.message;
    const location = document.createElement('small'); location.textContent = problem.file ? `${problem.file}:${problem.line || 1}  ↗` : '厂商日志未提供可确认的 ARXML 位置';
    row.append(heading, message, location);
    row.disabled = !problem.file;
    row.onclick = async () => { if (!problem.file) return; $('autosar-validation-dialog').close(); try { await openAutosarSourceAt(problem.file, problem.line); } catch (error) { notify(`无法打开 ${problem.file}：${error.message}`, true); } };
    list.append(row);
  }
}
async function refreshAutosar() {
  if (!info || !$('autosar-mode').checked || autosarLoading) return;
  autosarLoading = true; $('autosar-stats').textContent = '正在解析 ARXML…'; $('autosar-refresh').disabled = true;
  window.appLog('autosar', 'info', '正在解析 ARXML 与检查工程配置');
  try {
    vendorValidation = null;
    const selected = $('autosar-file').value ? [$('autosar-file').value] : [];
    const projectAutosar = autosarProjectConfig();
    autosarData = await api.analyzeAutosar(selected, projectAutosar?.profile || 'auto', projectAutosar?.platform || 'auto');
    const previous = $('autosar-file').value; $('autosar-file').replaceChildren();
    const all = document.createElement('option'); all.value = ''; all.textContent = `全部文件（${autosarData.files.length}）`; $('autosar-file').append(all);
    for (const file of autosarFiles()) { const option = document.createElement('option'); option.value = file; option.textContent = file; $('autosar-file').append(option); }
    if ([...$('autosar-file').options].some(option => option.value === previous)) $('autosar-file').value = previous;
    const stats = autosarData.stats; $('autosar-stats').textContent = `${stats.swcs} SWC · ${stats.ports} Port · ${stats.interfaces} Interface · ${stats.dataTypes} Type · ${stats.connectors} Connector`;
    const tool = autosarData.toolProfile, detectedLabels = { standard: '标准 AUTOSAR', vector: autosarData.platform.kind === 'AP' ? 'Vector DaVinci Developer Adaptive' : 'Vector DaVinci Configurator', eb: autosarData.platform.kind === 'AP' ? 'EB corbos' : 'EB tresos', mixed: 'Vector + EB 混合' };
    $('autosar-tool-profile').textContent = tool.label; $('autosar-tool-profile').className = `autosar-tool-profile ${tool.active}`;
    const evidence = [...tool.evidence.vector, ...tool.evidence.eb].map(item => `${item.path}: ${item.marker}`).join('\n');
    $('autosar-tool-profile').title = `实际配置：${tool.label}\n检测结果：${detectedLabels[tool.detected]}（${tool.confidence}）${evidence ? `\n${evidence}` : '\n未检测到厂商专属标记'}`;
    const platform = autosarData.platform; $('autosar-platform').textContent = platform.label; $('autosar-platform').className = `autosar-platform ${platform.kind.toLowerCase()}`;
    $('autosar-platform').title = platform.files.map(file => `${file.path}: ${file.kind} (${[...file.evidence.CP, ...file.evidence.AP].join(', ') || '无平台特征'})`).join('\n');
    renderAutosarValidation();
    window.appLog('autosar', autosarData.validation.counts.errors ? 'warning' : 'success', window.logText("已解析 {p0} 个 ARXML · {p1} 个错误 · {p2} 个警告", { p0: autosarData.validation.files, p1: autosarData.validation.counts.errors, p2: autosarData.validation.counts.warnings }));
    $('autosar-warnings').replaceChildren();
    for (const warning of autosarData.warnings) { const item = document.createElement('div'); item.className = 'autosar-warning'; item.textContent = warning; $('autosar-warnings').append(item); }
    renderAutosarGraph(autosarData);
  } catch (error) { $('autosar-stats').textContent = '解析失败'; window.appLog('autosar', 'error', error.message); notify(`AUTOSAR 解析失败：${error.message}`, true); }
  finally { autosarLoading = false; $('autosar-refresh').disabled = false; }
}
$('autosar-validation-open').onclick = () => { renderAutosarValidation(); $('autosar-validation-dialog').showModal(); };
$('autosar-validation-close').onclick = () => $('autosar-validation-dialog').close();
$('autosar-vendor-run').onclick = async () => {
  if (vendorValidationRunning) return;
  vendorValidationRunning = true; vendorValidation = null;
  $('autosar-vendor-run').disabled = true; $('autosar-vendor-cancel').hidden = false;
  $('autosar-vendor-status').textContent = '厂商工具正在校验…'; $('autosar-vendor-log').textContent = '';
  window.appLog('autosar', 'info', '开始运行厂商工具校验');
  try {
    const result = await api.validateAutosarVendor();
    vendorValidation = result;
    $('autosar-vendor-log').textContent = `${result.command.join(' ')}\n\n${result.output}${result.truncated ? '\n\n[日志过长，已截断]' : ''}`;
    const errors = result.issues.filter(item => item.severity === 'error').length;
    $('autosar-vendor-status').textContent = `${result.label} · 退出码 ${result.exitCode ?? '不可用'} · ${errors} 个可识别错误${result.truncated ? ' · 日志已截断' : ''}`;
    window.appLog('autosar', result.exitCode === 0 && !errors ? 'success' : 'warning', $('autosar-vendor-status').textContent);
  } catch (error) {
    $('autosar-vendor-status').textContent = error.name === 'AbortError' ? '厂商校验已停止' : `厂商校验失败：${error.message}`;
    window.appLog('autosar', error.name === 'AbortError' ? 'warning' : 'error', $('autosar-vendor-status').textContent);
  } finally { vendorValidationRunning = false; $('autosar-vendor-run').disabled = false; $('autosar-vendor-cancel').hidden = true; renderAutosarValidation(); }
};
$('autosar-vendor-cancel').onclick = () => api.cancelAutosarVendor();
api.onEvent(event => { if (event.type === 'vendor-validation-output') $('autosar-vendor-log').textContent = ($('autosar-vendor-log').textContent + event.message).slice(-100000); });
$('autosar-validation-source').onchange = renderAutosarValidation;
$('autosar-validation-severity').onchange = renderAutosarValidation;
$('autosar-validation-file').onchange = renderAutosarValidation;
$('autosar-file').onchange = refreshAutosar; $('autosar-refresh').onclick = refreshAutosar; $('autosar-fit').onclick = fitAutosarGraph; $('autosar-zoom-in').onclick = () => zoomAutosarGraph(.82); $('autosar-zoom-out').onclick = () => zoomAutosarGraph(1.22);
$('autosar-fields').oninput = updateAutosarNodeSaveState;
$('autosar-fields').onchange = updateAutosarNodeSaveState;
$('autosar-node-form').onsubmit = async event => {
  event.preventDefault();
  const node = autosarSelected;
  if (!node?.edit || autosarLoading) return;
  const currentValues = autosarNodeValues(), baseline = JSON.parse(autosarNodeBaseline || '{}');
  const values = Object.fromEntries(Object.entries(currentValues).filter(([key, value]) => value !== baseline[key]));
  const button = $('autosar-save-node'), previousLabel = button.textContent; button.disabled = true; button.textContent = '保存中…';
  try {
    updateProject(await api.updateAutosarNode(node.id, values));
    window.appLog('autosar', 'success', window.logText("已更新 {p0} · {p1}", { p0: node.label, p1: node.source }));
    await refreshAutosar();
    const updated = autosarData?.nodes.find(item => item.id === node.id);
    if (updated) showAutosarDetails(updated);
    notify('ARXML 配置已保存并重新解析');
  } catch (error) { notify(`ARXML 保存失败：${error.message}`, true); }
  finally { button.textContent = previousLabel; updateAutosarNodeSaveState(); }
};
async function openAutosarSourceAt(source, line) {
  if (!source) return;
  await openFile(source); switchTab('code');
  const input = $('code-input'), lines = input.value.split('\n'), targetLine = Math.max(1, Math.min(Number(line) || 1, lines.length));
  const start = lines.slice(0, targetLine - 1).reduce((offset, value) => offset + value.length + 1, 0), end = start + lines[targetLine - 1].length;
  input.focus(); input.setSelectionRange(start, end); window.codeEditor.select(start, end); input.scrollTop = Math.max(0, (targetLine - 3) * 22);
  $('line-numbers').scrollTop = input.scrollTop; $('code-highlight').scrollTop = input.scrollTop;
}
$('autosar-open-source').onclick = () => { if (autosarSelected?.source) openAutosarSourceAt(autosarSelected.source, autosarSelected.line); };
let autosarDrag = null;
let autosarIgnoreCanvasClick = false;
$('autosar-graph').onpointerdown = event => { if (event.target.closest('.autosar-node')) return; autosarDrag = { x: event.clientX, y: event.clientY, viewX: autosarView.x, viewY: autosarView.y, moved: false }; $('autosar-graph').classList.add('dragging'); $('autosar-graph').setPointerCapture(event.pointerId); };
$('autosar-graph').onpointermove = event => { if (!autosarDrag) return; const dx = event.clientX - autosarDrag.x, dy = event.clientY - autosarDrag.y, rect = $('autosar-graph').getBoundingClientRect(); if (Math.hypot(dx, dy) > 4) autosarDrag.moved = true; autosarView.x = autosarDrag.viewX - dx * autosarView.width / rect.width; autosarView.y = autosarDrag.viewY - dy * autosarView.height / rect.height; setAutosarView(); };
$('autosar-graph').onpointerup = () => { if (autosarDrag?.moved) { autosarIgnoreCanvasClick = true; setTimeout(() => { autosarIgnoreCanvasClick = false; }, 0); } autosarDrag = null; $('autosar-graph').classList.remove('dragging'); };
$('autosar-graph').onclick = event => { if (!autosarIgnoreCanvasClick && !event.target.closest('.autosar-node')) hideAutosarDetails(); };
$('autosar-graph').onwheel = event => {
  event.preventDefault(); const rect = $('autosar-graph').getBoundingClientRect(), ratioX = (event.clientX - rect.left) / rect.width, ratioY = (event.clientY - rect.top) / rect.height, factor = event.deltaY < 0 ? .82 : 1.22;
  zoomAutosarGraph(factor, ratioX, ratioY);
};

const autosarVariants = {
  swc: [['application', 'Application SWC'], ['composition', 'Composition SWC'], ['service', 'Service SWC'], ['ecu-abstraction', 'ECU Abstraction SWC'], ['complex-device-driver', 'Complex Device Driver'], ['sensor-actuator', 'Sensor Actuator SWC'], ['adaptive-application', 'Adaptive Application SWC']],
  'application-data-type': [['primitive', 'Primitive'], ['record', 'Record'], ['array', 'Array']],
  'implementation-data-type': [['value', 'Value'], ['structure', 'Structure'], ['array', 'Array']],
  interface: [['sender-receiver', 'Sender Receiver'], ['client-server', 'Client Server'], ['mode-switch', 'Mode Switch'], ['parameter', 'Parameter'], ['trigger', 'Trigger'], ['nv-data', 'NV Data'], ['service', 'Adaptive Service']],
  port: [['provided', 'P Port'], ['required', 'R Port'], ['provided-required', 'PR Port']]
};
const autosarKindLabel = kind => ({ swc: 'Software Component', 'application-data-type': 'Application Data Type', 'implementation-data-type': 'Implementation Data Type', 'base-type': 'SW Base Type', unit: 'Unit', 'compu-method': 'Compu Method', 'data-constraint': 'Data Constraint', interface: 'Interface', port: 'Port' })[kind] || kind;
function autosarEntryFields() {
  const kind = $('autosar-entry-kind').value, variants = autosarVariants[kind] || [], previous = $('autosar-entry-variant').value;
  $('autosar-entry-variant').replaceChildren(...variants.map(([value, label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; return option; }));
  if (variants.some(([value]) => value === previous)) $('autosar-entry-variant').value = previous;
  const adaptiveService = kind === 'interface' && $('autosar-entry-variant').value === 'service', adaptiveField = adaptiveService && $('autosar-entry-member-kind').value === 'field', adaptiveSwc = kind === 'swc' && $('autosar-entry-variant').value === 'adaptive-application';
  if (kind === 'swc') $('autosar-entry-platform').value = adaptiveSwc ? 'AP' : 'CP';
  $('autosar-entry-platform').disabled = kind === 'swc';
  $('autosar-variant-field').hidden = !variants.length; $('autosar-platform-field').hidden = !['swc', 'port'].includes(kind); $('autosar-owner-field').hidden = kind !== 'port'; $('autosar-entry-owner').required = kind === 'port'; $('autosar-member-field').hidden = kind !== 'interface'; $('autosar-member-kind-field').hidden = !adaptiveService; $('autosar-is-service-field').hidden = kind !== 'interface' || adaptiveService; $('autosar-major-version-field').hidden = !adaptiveService; $('autosar-minor-version-field').hidden = !adaptiveService; $('autosar-field-access-field').hidden = !adaptiveField; $('autosar-reference-field').hidden = !['implementation-data-type', 'interface', 'port'].includes(kind); $('autosar-bits-field').hidden = kind !== 'base-type';
  refreshAutosarOwnerChoices();
  refreshAutosarReferenceChoices();
  $('autosar-entry-help').textContent = kind === 'swc' ? '创建 Classic 或 Adaptive Software Component。保存后会生成标准 SWC 元素，随后可为它添加 P、R 或 PR Port。' : kind === 'port' ? 'Port 会关联所属 SWC 和 Interface。P 表示提供，R 表示需要，PR 表示双向；引用只能从工程已解析的 Interface 中选择。' : kind === 'interface' ? '支持 Sender Receiver、Client Server、Mode Switch、Parameter、Trigger、NV Data 与 Adaptive Service；成员类型和标准枚举使用下拉选择。' : '条目会写入工具管理的 ARXML 数据字典，并与项目中的全部 ARXML 一起解析。';
}
function refreshAutosarOwnerChoices(selected = $('autosar-entry-owner').value) {
  const candidates = new Map();
  for (const entry of autosarWorkspace.entries || []) if (entry.kind === 'swc') candidates.set(entry.name, `${entry.name} · 工具管理 · ${entry.platform}`);
  for (const node of autosarData?.nodes || []) if (node.type === 'swc' && !node.inferred && node.source !== 'LocalCodeStudio.autosar.arxml' && !candidates.has(node.label)) candidates.set(node.label, `${node.label} · 工程已有 · ${node.kind}`);
  if (selected && !candidates.has(selected)) candidates.set(selected, `${selected} · 当前所属组件`);
  const select = $('autosar-entry-owner'); select.replaceChildren();
  const empty = document.createElement('option'); empty.value = ''; empty.textContent = candidates.size ? '请选择 SWC' : '请先创建 SWC'; select.append(empty);
  for (const [name, label] of [...candidates].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN', { numeric: true }))) { const option = document.createElement('option'); option.value = name; option.textContent = label; select.append(option); }
  select.value = selected && [...select.options].some(option => option.value === selected) ? selected : '';
}
function syncAutosarPortPlatform() {
  if ($('autosar-entry-kind').value !== 'port') return;
  const owner = $('autosar-entry-owner').value, managed = (autosarWorkspace.entries || []).find(entry => entry.kind === 'swc' && entry.name === owner), existing = (autosarData?.nodes || []).find(node => node.type === 'swc' && node.label === owner && !node.inferred);
  if (managed?.platform) $('autosar-entry-platform').value = managed.platform;
  else if (existing?.details?.platform) $('autosar-entry-platform').value = existing.details.platform;
}
function refreshAutosarReferenceChoices(selected = $('autosar-entry-reference').value) {
  const kind = $('autosar-entry-kind').value, candidates = new Map();
  const accepts = node => kind === 'port' ? node.type === 'interface' && !node.inferred : kind === 'interface' ? node.type === 'dataType' : kind === 'implementation-data-type' ? node.type === 'dataType' && node.kind === 'SW-BASE-TYPE' : false;
  for (const node of autosarData?.nodes || []) if (accepts(node) && node.referencePath) candidates.set(node.referencePath, `${node.label} · ${node.kind}`);
  for (const entry of autosarWorkspace.entries || []) {
    const accepted = kind === 'port' ? entry.kind === 'interface' : kind === 'interface' ? ['application-data-type', 'implementation-data-type', 'base-type'].includes(entry.kind) : kind === 'implementation-data-type' ? entry.kind === 'base-type' : false;
    if (accepted) candidates.set(`/LocalCodeStudio/${entry.package}/${entry.name}`, `${entry.name} · 待保存数据字典`);
  }
  if (selected && !candidates.has(selected)) candidates.set(selected, `${selected.split('/').filter(Boolean).at(-1) || selected} · 当前引用`);
  const select = $('autosar-entry-reference'); select.replaceChildren();
  const empty = document.createElement('option'); empty.value = ''; empty.textContent = '不设置引用'; select.append(empty);
  for (const [reference, label] of [...candidates].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN', { numeric: true }))) { const option = document.createElement('option'); option.value = reference; option.textContent = `${label} · ${reference}`; select.append(option); }
  select.value = selected && [...select.options].some(option => option.value === selected) ? selected : '';
  select.title = kind === 'port' ? '选择 Port Interface 引用' : kind === 'interface' ? '选择成员数据类型引用' : '选择 SW Base Type 引用';
}
function resetAutosarEntry(entry = null) {
  $('autosar-entry-id').value = entry?.id || ''; $('autosar-entry-kind').value = entry?.kind || 'application-data-type'; autosarEntryFields();
  $('autosar-entry-name').value = entry?.name || ''; $('autosar-entry-package').value = entry?.package || 'LocalCodeStudio'; $('autosar-entry-variant').value = entry?.variant || $('autosar-entry-variant').options[0]?.value || ''; $('autosar-entry-platform').value = entry?.platform || 'CP'; refreshAutosarOwnerChoices(entry?.owner || ''); $('autosar-entry-member').value = entry?.member || ''; $('autosar-entry-member-kind').value = entry?.memberKind || 'event'; $('autosar-entry-is-service').value = String(Boolean(entry?.isService)); $('autosar-entry-major-version').value = entry?.majorVersion || 1; $('autosar-entry-minor-version').value = entry?.minorVersion ?? 0; $('autosar-entry-field-access').value = entry?.fieldAccess || 'getter-notifier'; refreshAutosarReferenceChoices(entry?.reference || ''); $('autosar-entry-bits').value = entry?.bitLength || 8; $('autosar-entry-delete').hidden = !entry;
  autosarEntryFields();
  for (const button of $('autosar-entries').querySelectorAll('.autosar-entry')) button.classList.toggle('active', Boolean(entry) && button.dataset.id === entry.id);
}
function existingAutosarDictionaryNodes() {
  return (autosarData?.nodes || []).filter(node => ['swc', 'interface', 'port', 'dataType'].includes(node.type) && !node.inferred && node.source !== 'LocalCodeStudio.autosar.arxml');
}
function appendAutosarEntrySection(list, label, group) {
  const heading = document.createElement('div'); heading.className = 'autosar-entry-section'; heading.dataset.group = group; heading.textContent = label; list.append(heading);
}
function filterAutosarEntries() {
  const query = $('autosar-entry-search').value.trim().toLocaleLowerCase('zh-CN');
  let visible = 0;
  for (const button of $('autosar-entries').querySelectorAll('.autosar-entry')) {
    const matches = !query || button.textContent.toLocaleLowerCase('zh-CN').includes(query);
    button.hidden = !matches; if (matches) visible++;
  }
  for (const heading of $('autosar-entries').querySelectorAll('.autosar-entry-section')) {
    heading.hidden = Boolean(query) && ![...$('autosar-entries').querySelectorAll(`.autosar-entry[data-group="${heading.dataset.group}"]`)].some(button => !button.hidden);
  }
  for (const empty of $('autosar-entries').querySelectorAll('.autosar-entry-group-empty')) empty.hidden = Boolean(query);
  const noResults = $('autosar-entry-no-results'); if (noResults) noResults.hidden = !query || visible > 0;
}
function renderAutosarEntries() {
  const list = $('autosar-entries'); list.replaceChildren();
  const existing = existingAutosarDictionaryNodes();
  appendAutosarEntrySection(list, `工程 ARXML · ${existing.length}`, 'existing');
  if (!existing.length) { const empty = document.createElement('p'); empty.className = 'mcp-note autosar-entry-group-empty'; empty.dataset.group = 'existing'; empty.textContent = '没有解析到现有的 SWC、Interface、Port 或数据类型。'; list.append(empty); }
  for (const node of existing) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'autosar-entry autosar-entry-existing'; button.dataset.group = 'existing'; button.dataset.nodeId = node.id; button.textContent = node.label;
    const kind = document.createElement('small'); kind.textContent = `${node.type === 'dataType' ? 'Data Type' : node.type === 'interface' ? 'Interface' : node.type === 'swc' ? 'SWC' : 'Port'} · ${node.kind}`;
    const source = document.createElement('small'); source.className = 'autosar-entry-source'; source.textContent = `${node.source}:${node.line}`; source.title = `${node.source}:${node.line}`;
    button.append(kind, source); button.onclick = () => { $('autosar-dictionary-dialog').close(); showAutosarDetails(node); }; list.append(button);
  }
  appendAutosarEntrySection(list, `工具管理 · ${autosarWorkspace.entries.length}`, 'managed');
  if (!autosarWorkspace.entries.length) { const empty = document.createElement('p'); empty.className = 'mcp-note autosar-entry-group-empty'; empty.dataset.group = 'managed'; empty.textContent = '尚未新增工具管理的数据。'; list.append(empty); }
  for (const entry of autosarWorkspace.entries) { const button = document.createElement('button'); button.type = 'button'; button.className = 'autosar-entry'; button.dataset.group = 'managed'; button.dataset.id = entry.id; button.textContent = entry.name; const kind = document.createElement('small'); kind.textContent = `${autosarKindLabel(entry.kind)}${entry.kind === 'port' ? ` · ${entry.variant.toUpperCase()} · ${entry.owner}` : ''}`; button.append(kind); button.onclick = () => resetAutosarEntry(entry); list.append(button); }
  const noResults = document.createElement('p'); noResults.id = 'autosar-entry-no-results'; noResults.className = 'mcp-note'; noResults.textContent = '没有匹配的配置项。'; noResults.hidden = true; list.append(noResults);
  filterAutosarEntries();
}
async function saveAutosarDictionary() {
  $('autosar-dictionary-feedback').textContent = '正在生成并校验 ARXML…';
  autosarWorkspace.profile = autosarProjectConfig()?.profile || 'auto';
  const result = await api.autosarWorkspaceSave(autosarWorkspace); autosarWorkspace = result.workspace; updateProject(result.info); $('autosar-file').value = ''; await refreshAutosar(); renderAutosarEntries(); $('autosar-dictionary-feedback').textContent = `已保存 ${autosarWorkspace.entries.length} 项，全部 ARXML 已重新分析。`;
  window.appLog('autosar', 'success', window.logText("数据字典已保存 · {p0} 项", { p0: autosarWorkspace.entries.length }));
}
$('autosar-dictionary').onclick = async () => { $('autosar-dictionary-dialog').showModal(); $('autosar-entry-search').value = ''; $('autosar-dictionary-feedback').textContent = '正在读取全部 ARXML 与数据字典…'; try { if ($('autosar-file').value) { $('autosar-file').value = ''; await refreshAutosar(); } autosarWorkspace = await api.autosarWorkspace(); renderAutosarEntries(); resetAutosarEntry(); $('autosar-dictionary-feedback').textContent = `已加载 ${existingAutosarDictionaryNodes().length} 个现有元素，${autosarWorkspace.entries.length} 个工具管理项。`; } catch (error) { $('autosar-dictionary-feedback').textContent = error.message; } };
function newAutosarEntry(kind = 'application-data-type') { resetAutosarEntry(); $('autosar-entry-kind').value = kind; autosarEntryFields(); $('autosar-entry-name').focus(); }
$('autosar-dictionary-close').onclick = () => $('autosar-dictionary-dialog').close(); $('autosar-entry-search').oninput = filterAutosarEntries; $('autosar-entry-new').onclick = () => newAutosarEntry(); $('autosar-entry-new-swc').onclick = () => newAutosarEntry('swc'); $('autosar-entry-new-interface').onclick = () => newAutosarEntry('interface'); $('autosar-entry-new-port').onclick = () => newAutosarEntry('port'); $('autosar-entry-kind').onchange = autosarEntryFields; $('autosar-entry-variant').onchange = autosarEntryFields; $('autosar-entry-member-kind').onchange = autosarEntryFields; $('autosar-entry-owner').onchange = syncAutosarPortPlatform;
$('autosar-entry-form').onsubmit = async event => {
  event.preventDefault(); const id = $('autosar-entry-id').value || `entry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entry = { id, kind: $('autosar-entry-kind').value, name: $('autosar-entry-name').value.trim(), package: $('autosar-entry-package').value.trim(), variant: $('autosar-entry-variant').value, platform: $('autosar-entry-platform').value, owner: $('autosar-entry-owner').value.trim(), member: $('autosar-entry-member').value.trim(), memberKind: $('autosar-entry-member-kind').value, isService: $('autosar-entry-is-service').value === 'true', majorVersion: Number($('autosar-entry-major-version').value), minorVersion: Number($('autosar-entry-minor-version').value), fieldAccess: $('autosar-entry-field-access').value, reference: $('autosar-entry-reference').value, bitLength: Number($('autosar-entry-bits').value) };
  const index = autosarWorkspace.entries.findIndex(item => item.id === id), previousName = index >= 0 && autosarWorkspace.entries[index].kind === 'swc' ? autosarWorkspace.entries[index].name : ''; if (index >= 0) autosarWorkspace.entries[index] = entry; else autosarWorkspace.entries.push(entry);
  if (entry.kind === 'swc' && previousName && previousName !== entry.name) for (const port of autosarWorkspace.entries) if (port.kind === 'port' && port.owner === previousName) port.owner = entry.name;
  try { await saveAutosarDictionary(); resetAutosarEntry(autosarWorkspace.entries.find(item => item.id === id)); } catch (error) { $('autosar-dictionary-feedback').textContent = error.message; }
};
$('autosar-entry-delete').onclick = async () => { const id = $('autosar-entry-id').value; if (!id) return; const target = autosarWorkspace.entries.find(item => item.id === id), dependents = target?.kind === 'swc' ? autosarWorkspace.entries.filter(item => item.kind === 'port' && item.owner === target.name) : []; if (dependents.length) { $('autosar-dictionary-feedback').textContent = `“${target.name}”仍被 ${dependents.length} 个 Port 使用，请先删除这些 Port 或调整所属 SWC。`; return; } const previous = autosarWorkspace.entries; autosarWorkspace.entries = previous.filter(item => item.id !== id); try { await saveAutosarDictionary(); resetAutosarEntry(); } catch (error) { autosarWorkspace.entries = previous; $('autosar-dictionary-feedback').textContent = error.message; } };
