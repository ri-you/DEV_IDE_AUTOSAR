/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

let protocolData = null, protocolCurrent = null, protocolLoading = false, protocolMode = 'send', protocolParameters = [], selectedProtocolKind = 'someip';

const protocolHex = (value, width = 4) => `0x${Number(value || 0).toString(16).toUpperCase().padStart(width, '0')}`;
const protocolLabels = { someip: 'SOME/IP', dds: 'DDS / RTPS', doip: 'DoIP', ethernet: 'Ethernet', can: 'CAN', canfd: 'CAN FD' };
function updateProtocolAvailability(enabled = Boolean(autosarProjectConfig?.())) {
  if (!enabled) { $('protocol-tab').hidden = true; if (!$('protocol-panel').hidden) switchTab('code'); }
}
function protocolRequest() {
  return {
    protocol: $('protocol-kind').value, address: $('protocol-address').value.trim(), port: Number($('protocol-port').value),
    bindAddress: $('protocol-bind-address').value.trim(), bindPort: Number($('protocol-bind-port').value), encoding: $('protocol-encoding').value, payload: $('protocol-payload').value,
    serviceId: $('protocol-service-id').value, methodId: $('protocol-method-select').value, clientId: $('protocol-client-id').value, sessionId: $('protocol-session-id').value,
    majorVersion: Number($('protocol-major-version').value), messageType: $('protocol-message-type').value, topic: $('protocol-topic').value.trim(), domainId: Number($('protocol-domain-id').value), writerId: $('protocol-writer-id').value,
    byteOrder: $('protocol-byte-order').value, transport: $('protocol-transport').value, parameters: protocolParameters.map(parameter => ({ ...parameter })), filterMatching: ['can', 'canfd'].includes($('protocol-kind').value) ? $('protocol-can-filter').value === 'matching' : $('protocol-filter').value === 'matching',
    protocolVersion: $('protocol-doip-version').value, payloadType: $('protocol-doip-payload-type').value, sourceAddress: $('protocol-doip-source').value, targetAddress: $('protocol-doip-target').value,
    sourceMac: $('protocol-source-mac').value.trim(), destinationMac: $('protocol-destination-mac').value.trim(), etherType: $('protocol-ether-type').value, vlanId: Number($('protocol-vlan-id').value),
    canId: $('protocol-can-id').value, extended: $('protocol-can-extended').value === 'true', rtr: $('protocol-can-rtr').value === 'true', brs: $('protocol-can-brs').value === 'true'
  };
}
function setProtocolMode(mode) {
  protocolMode = mode === 'receive' ? 'receive' : 'send';
  for (const button of $('protocol-form').querySelectorAll('.protocol-mode button')) { const active = button.id === `protocol-mode-${protocolMode}`; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); }
  for (const element of $('protocol-form').querySelectorAll('[data-protocol-mode]')) element.hidden = element.dataset.protocolMode !== protocolMode;
  if (protocolMode === 'send' && !$('protocol-stop').disabled) api.protocolStop().then(setProtocolState).catch(error => notify(error.message, true));
}
function parameterPlaceholder(type) { return type === 'boolean' ? 'true / false' : type === 'string' ? '文本' : type === 'bytes' ? '01 FF A0' : '0'; }
function renderProtocolParameters() {
  const container = $('protocol-parameters'); container.replaceChildren();
  if (!protocolParameters.length) { const empty = document.createElement('div'); empty.className = 'protocol-parameter-empty'; empty.textContent = protocolMode === 'send' ? '没有自定义参数，将使用下方原始载荷。' : '添加参数后，收到报文时会自动按顺序解析。'; container.append(empty); return; }
  const types = [['uint8', 'uint8'], ['int8', 'int8'], ['uint16', 'uint16'], ['int16', 'int16'], ['uint32', 'uint32'], ['int32', 'int32'], ['float32', 'float32'], ['float64', 'float64'], ['boolean', 'boolean'], ['string', 'string'], ['bytes', 'bytes · 剩余字节']];
  protocolParameters.forEach((parameter, index) => {
    const row = document.createElement('div'); row.className = 'protocol-parameter';
    const name = document.createElement('input'); name.value = parameter.name; name.placeholder = '参数名称'; name.setAttribute('aria-label', `参数 ${index + 1} 名称`); name.oninput = () => { parameter.name = name.value; };
    const type = document.createElement('select'); type.setAttribute('aria-label', `参数 ${index + 1} 类型`); type.replaceChildren(...types.map(([value, label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; return option; })); type.value = parameter.type;
    const value = document.createElement('input'); value.value = parameter.value; value.placeholder = parameterPlaceholder(parameter.type); value.setAttribute('aria-label', `参数 ${index + 1} 值`); value.oninput = () => { parameter.value = value.value; };
    type.onchange = () => { parameter.type = type.value; value.placeholder = parameterPlaceholder(type.value); };
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.title = '删除参数'; remove.onclick = () => { protocolParameters.splice(index, 1); renderProtocolParameters(); };
    row.append(name, type, value, remove); container.append(row);
  });
}
function addProtocolParameter() { protocolParameters.push({ name: `parameter${protocolParameters.length + 1}`, type: 'uint8', value: '0' }); renderProtocolParameters(); $('protocol-parameters').lastElementChild?.querySelector('input')?.focus(); }
function protocolKindChanged() {
  const kind = $('protocol-kind').value;
  for (const name of ['someip', 'dds', 'doip', 'ethernet', 'can']) $(`${name}-fields`).hidden = name === 'can' ? !['can', 'canfd'].includes(kind) : name !== kind;
  $('protocol-can-title').textContent = kind === 'canfd' ? 'CAN FD 帧' : 'CAN 帧'; $('protocol-can-brs-field').hidden = kind !== 'canfd';
  $('protocol-transport').disabled = ['dds', 'can', 'canfd'].includes(kind); if ($('protocol-transport').disabled) $('protocol-transport').value = 'udp';
  if (!protocolCurrent || protocolCurrent.protocol !== $('protocol-kind').value) {
    const fallback = protocolData?.defaults?.[$('protocol-kind').value]; if (fallback) applyProtocolConfiguration(fallback, false);
  }
}
function renderProtocolMembers(configuration) {
  $('protocol-members').replaceChildren();
  if (configuration.protocol !== 'someip' || !configuration.members?.length) return;
  for (const member of configuration.members) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'protocol-member';
    const name = document.createElement('span'); name.textContent = member.name || (member.kind === 'event' ? 'Event' : 'Method');
    const id = document.createElement('small'); id.textContent = `${member.kind} · ${protocolHex(member.id)}`; button.append(name, id);
    button.onclick = () => { $('protocol-method-select').value = String(member.id); if (!$('protocol-method-select').value) { const option = document.createElement('option'); option.value = String(member.id); option.textContent = protocolHex(member.id); $('protocol-method-select').append(option); $('protocol-method-select').value = String(member.id); } };
    $('protocol-members').append(button);
  }
}
function applyProtocolConfiguration(configuration, selectProtocol = true) {
  protocolCurrent = configuration;
  if (selectProtocol) $('protocol-kind').value = configuration.protocol;
  selectedProtocolKind = configuration.protocol;
  const protocolLabel = protocolLabels[configuration.protocol]; $('protocol-kind-label').textContent = protocolLabel; $('protocol-tab').textContent = `${protocolLabel} 仿真`; $('protocol-title').textContent = `${protocolLabel} 仿真测试`;
  $('protocol-byte-order').value = configuration.protocol === 'dds' ? 'little' : 'big';
  $('protocol-transport').value = configuration.transport || (configuration.protocol === 'doip' ? 'tcp' : 'udp'); protocolKindChanged();
  $('protocol-address').value = configuration.address || '127.0.0.1'; $('protocol-port').value = configuration.port || ({ someip: 30490, dds: 7400, doip: 13400, ethernet: 35000, can: 36000, canfd: 36001 }[configuration.protocol]); $('protocol-bind-port').value = $('protocol-port').value;
  if (configuration.source) { window.i18n.release($('protocol-source')); $('protocol-source').textContent = `${configuration.source}:${configuration.line || 1}`; } else window.i18n.text($('protocol-source'), '手动参数');
  $('protocol-source').title = configuration.source ? '点击打开 ARXML 配置位置' : '';
  $('protocol-service-id').value = protocolHex(configuration.serviceId, 4); $('protocol-major-version').value = configuration.majorVersion ?? 1;
  const members = configuration.members?.length ? configuration.members : [{ name: '手动 ID', id: configuration.methodId || 1, kind: 'method' }];
  $('protocol-method-select').replaceChildren(...members.map(member => { const option = document.createElement('option'); option.value = String(member.id); option.textContent = `${protocolHex(member.id)} · ${member.name || member.kind}`; return option; }));
  $('protocol-topic').value = configuration.topic || ''; $('protocol-domain-id').value = configuration.domainId ?? 0; $('protocol-writer-id').value = protocolHex(configuration.writerId ?? 0x000003c2, 8);
  $('protocol-doip-version').value = protocolHex(configuration.protocolVersion ?? 2, 2); $('protocol-doip-payload-type').value = protocolHex(configuration.payloadType ?? 0x8001, 4);
  if (!$('protocol-doip-payload-type').value) { const option = document.createElement('option'); option.value = protocolHex(configuration.payloadType, 4); option.textContent = option.value; $('protocol-doip-payload-type').append(option); $('protocol-doip-payload-type').value = option.value; }
  $('protocol-doip-source').value = protocolHex(configuration.sourceAddress ?? 0x0e00, 4); $('protocol-doip-target').value = protocolHex(configuration.targetAddress ?? 1, 4);
  $('protocol-source-mac').value = configuration.sourceMac || '02:00:00:00:00:01'; $('protocol-destination-mac').value = configuration.destinationMac || 'FF:FF:FF:FF:FF:FF'; $('protocol-ether-type').value = protocolHex(configuration.etherType ?? 0x0800, 4); $('protocol-vlan-id').value = configuration.vlanId ?? 0;
  $('protocol-can-id').value = protocolHex(configuration.canId ?? 0x100, configuration.extended ? 8 : 3); $('protocol-can-extended').value = String(Boolean(configuration.extended)); $('protocol-can-brs').value = String(configuration.brs !== false); $('protocol-can-rtr').value = 'false';
  renderProtocolMembers(configuration);
}
function renderProtocolConfigurations() {
  const select = $('protocol-configuration'), previous = select.value; select.replaceChildren();
  const protocol = selectedProtocolKind, manual = document.createElement('option'); manual.value = `manual:${protocol}`; manual.textContent = protocolData.defaults[protocol].name; select.append(manual);
  for (const configuration of protocolData.configurations.filter(item => item.protocol === protocol)) { const option = document.createElement('option'); option.value = configuration.id; option.textContent = `${configuration.name}${configuration.serviceId ? ` · ${protocolHex(configuration.serviceId)}` : ''}`; select.append(option); }
  const firstDetected = protocolData.configurations.find(item => item.protocol === protocol)?.id;
  select.value = [...select.options].some(option => option.value === previous) ? previous : firstDetected || `manual:${protocol}`;
  $('protocol-warnings').replaceChildren(...protocolData.warnings.map(text => { const warning = document.createElement('div'); warning.className = 'protocol-warning'; warning.textContent = text; return warning; }));
  $('protocol-summary').textContent = `${protocolData.configurations.filter(item => item.protocol === protocol).length} 个 ${protocolLabels[protocol]} 配置 · ${protocolData.files.length} 个 ARXML`;
  selectProtocolConfiguration();
}
function selectProtocolConfiguration() {
  const id = $('protocol-configuration').value, protocol = id.split(':')[1];
  const configuration = protocolData?.configurations.find(item => item.id === id) || protocolData?.defaults?.[protocol] || protocolData?.defaults?.someip;
  if (configuration) applyProtocolConfiguration(configuration);
}
async function refreshProtocolConfigurations() {
  if (!info || !$('autosar-mode').checked || protocolLoading) return;
  protocolLoading = true; $('protocol-refresh').disabled = true; $('protocol-summary').textContent = '正在解析通信配置…';
  try {
    protocolData = await api.protocolAnalyze(); renderProtocolConfigurations();
    window.appLog('protocol', 'success', window.logText("已解析 {p0} 个 ARXML 中的通信配置 · {p1} 项", { p0: protocolData.files.length, p1: protocolData.configurations.length }));
    const count = protocolData.configurations.filter(item => item.protocol === selectedProtocolKind).length;
    $('protocol-summary').textContent = `${count} 个 ${protocolLabels[selectedProtocolKind]} 配置 · ${protocolData.files.length} 个 ARXML`;
  } catch (error) { $('protocol-summary').textContent = '通信配置解析失败'; window.appLog('protocol', 'error', error.message); notify(error.message, true); }
  finally { protocolLoading = false; $('protocol-refresh').disabled = false; }
}
async function loadProtocolProject() {
  const enabled = Boolean(autosarProjectConfig?.()); updateProtocolAvailability(enabled); $('protocol-tab').hidden = true; protocolData = null; protocolCurrent = null;
  $('protocol-log').innerHTML = '<div class="protocol-log-empty">监听或发送后在这里查看原始报文与解析结果。</div>';
  setProtocolState({ listening: false }); if (enabled) await refreshProtocolConfigurations();
}
async function openProtocolSimulator(protocol) {
  if (!info) return notify('请先打开 AUTOSAR 工程', true);
  if (!autosarProjectConfig?.()) return notify('当前项目不是 AUTOSAR 工程，请先在项目属性中设置工程类型', true);
  selectedProtocolKind = Object.hasOwn(protocolLabels, protocol) ? protocol : 'someip'; $('protocol-kind').value = selectedProtocolKind;
  if (!protocolData) await refreshProtocolConfigurations(); else renderProtocolConfigurations();
  const label = protocolLabels[selectedProtocolKind]; $('protocol-kind-label').textContent = label; $('protocol-tab').textContent = `${label} 仿真`; $('protocol-title').textContent = `${label} 仿真测试`; $('protocol-tab').hidden = false; switchTab('protocol');
}
function setProtocolState(state) {
  const listening = Boolean(state?.listening); $('protocol-state').dataset.state = listening ? 'listening' : 'stopped';
  $('protocol-state').textContent = listening ? `监听 ${state.address}:${state.port} · ${protocolLabels[state.protocol] || String(state.protocol).toUpperCase()} · ${String(state.transport || 'udp').toUpperCase()}` : protocolMode === 'receive' ? '未监听' : '发送模式'; $('protocol-listen').disabled = listening; $('protocol-stop').disabled = !listening;
}
function appendProtocolLog(event) {
  $('protocol-log').querySelector('.protocol-log-empty')?.remove(); const entry = document.createElement('article'); entry.className = `protocol-log-entry ${event.type}`;
  const header = document.createElement('header'), title = document.createElement('b'), time = document.createElement('small');
  title.textContent = event.type === 'sent' ? `发送 ${protocolLabels[event.protocol] || String(event.protocol).toUpperCase()} · ${event.remote.address}:${event.remote.port}` : event.type === 'received' ? `接收 ${protocolLabels[event.protocol] || String(event.protocol).toUpperCase()} · ${event.remote.address}:${event.remote.port}` : event.type === 'listening' ? `开始监听 ${event.address}:${event.port}` : `错误 · ${event.message}`;
  time.textContent = new Date(event.at || Date.now()).toLocaleTimeString(); header.append(title, time); entry.append(header);
  if (event.hex) { const details = document.createElement('details'), summary = document.createElement('summary'), raw = document.createElement('pre'); summary.textContent = `${event.bytes} bytes · 查看原始报文`; raw.textContent = event.hex.match(/.{1,2}/g)?.join(' ') || ''; details.append(summary, raw); entry.append(details); }
  if (event.decoded) { const decoded = document.createElement('pre'); decoded.textContent = Object.entries(event.decoded).map(([key, value]) => `${key}: ${value && typeof value === 'object' ? JSON.stringify(value, null, 2) : value}`).join('\n'); entry.append(decoded); }
  $('protocol-log').prepend(entry);
}

$('protocol-configuration').onchange = selectProtocolConfiguration;
$('protocol-mode-send').onclick = () => { setProtocolMode('send'); renderProtocolParameters(); };
$('protocol-mode-receive').onclick = () => { setProtocolMode('receive'); renderProtocolParameters(); };
$('protocol-parameter-add').onclick = addProtocolParameter;
$('protocol-refresh').onclick = refreshProtocolConfigurations;
$('protocol-source').onclick = () => { if (protocolCurrent?.source && typeof openAutosarSourceAt === 'function') openAutosarSourceAt(protocolCurrent.source, protocolCurrent.line); };
$('protocol-listen').onclick = async () => { try { setProtocolState(await api.protocolStart(protocolRequest())); } catch (error) { $('protocol-state').dataset.state = 'error'; $('protocol-state').textContent = error.message; notify(`监听失败：${error.message}`, true); } };
$('protocol-stop').onclick = async () => { try { setProtocolState(await api.protocolStop()); } catch (error) { notify(error.message, true); } };
$('protocol-form').onsubmit = async event => { event.preventDefault(); try { await api.protocolSend(protocolRequest()); } catch (error) { notify(`发送失败：${error.message}`, true); } };
$('protocol-clear').onclick = () => { $('protocol-log').innerHTML = '<div class="protocol-log-empty">监听或发送后在这里查看原始报文与解析结果。</div>'; };
api.onProtocol(event => { if (event.type === 'listening') setProtocolState({ listening: true, ...event }); else if (event.type === 'error') { $('protocol-state').dataset.state = 'error'; $('protocol-state').textContent = event.message; } appendProtocolLog(event); const label = protocolLabels[event.protocol] || event.protocol || '协议'; window.appLog('protocol', event.type === 'error' ? 'error' : event.type === 'listening' ? 'info' : 'success', event.type === 'error' ? event.message : event.type === 'listening' ? window.logText('{protocol} 开始监听 {address}:{port}', {protocol:label,address:event.address,port:event.port}) : window.logText('{protocol} {state} {bytes} 字节 · {address}:{port}', {protocol:label,state:window.logText(event.type === 'sent' ? '已发送' : '已接收'),bytes:event.bytes || 0,address:event.remote?.address || '',port:event.remote?.port || ''})); });
api.onOpenProtocol(openProtocolSimulator);
setProtocolMode('send'); renderProtocolParameters();
