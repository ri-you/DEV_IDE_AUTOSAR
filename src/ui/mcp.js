/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const connectionLog=(level,message)=>window.appLog('mcp',level,message,{global:true});
  let servers = [], pending = false;
  function parseConfigText(text) {
    try { return JSON.parse(text); }
    catch (error) {
      const message = String(error.message || error);
      const positionMatch = message.match(/position\s+(\d+)/i);
      const lineMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
      let position = positionMatch ? Number(positionMatch[1]) : null;
      let line = lineMatch ? Number(lineMatch[1]) : null, column = lineMatch ? Number(lineMatch[2]) : null;
      if (position === null && line !== null) {
        const lines = text.split('\n'); position = lines.slice(0, line - 1).reduce((total, value) => total + value.length + 1, 0) + column - 1;
      }
      if (position !== null && (line === null || column === null)) {
        const before = text.slice(0, position); line = before.split('\n').length; column = position - before.lastIndexOf('\n');
      }
      const input = $('mcp-config');
      if (position !== null) { const start = Math.max(0, Math.min(position, text.length)); input.focus(); input.setSelectionRange(start, Math.min(start + 1, text.length)); }
      let reason = 'JSON 语法无效';
      if (/double-quoted property name|property name/i.test(message)) reason = '对象字段名必须使用双引号，或前一个字段后缺少逗号';
      else if (/bad escaped character|escape/i.test(message)) reason = '存在无效转义字符；例如 @ 前面不需要反斜线';
      else if (/expected ','|unexpected non-whitespace character/i.test(message)) reason = '字段之间可能缺少逗号，或结尾存在多余字符';
      else if (/unexpected end|end of json/i.test(message)) reason = 'JSON 没有完整结束，请检查缺少的引号、方括号或大括号';
      else if (/unexpected token/i.test(message)) reason = '当前位置存在无效字符，可能是特殊空格、缺少引号或多余符号';
      const location = line !== null ? `第 ${line} 行，第 ${column} 列：` : '';
      throw new Error(`JSON 格式错误：${location}${reason}`);
    }
  }
  function render() {
    const count = servers.filter(s => s.state === 'connected').length;
    $('mcp-toggle').textContent = count ? `MCP · ${count} 已连接` : 'MCP 工具';
    const list = $('mcp-servers'); list.replaceChildren();
    if (!servers.length) { const empty = document.createElement('p'); empty.className = 'mcp-note'; empty.textContent = '尚未配置 MCP Server。展开下方配置区，粘贴或导入服务器 JSON。'; list.append(empty); }
    for (const server of servers) {
      const card = document.createElement('section'); card.className = 'mcp-server'; card.dataset.server = server.name;
      const head = document.createElement('div'); head.className = 'mcp-server-head';
      const title = document.createElement('strong'); title.textContent = server.name;
      const state = document.createElement('span'); state.textContent = ({ connected: '已连接', connecting: '连接中', error: '连接失败', disconnected: '未连接' })[server.state];
      head.append(title, state); card.append(head);
      const info = document.createElement('p'); info.className = 'mcp-note'; info.textContent = `${server.type} · ${server.target} · ${server.approval === 'auto' ? '自动调用' : '每次调用确认'}`; card.append(info);
      if (server.setupHint) { const hint = document.createElement('p'); hint.className = 'mcp-setup-hint'; hint.textContent = server.setupHint; card.append(hint); }
      const autoLabel = document.createElement('label'); autoLabel.className = 'mcp-auto-start';
      const autoInput = document.createElement('input'); autoInput.type = 'checkbox'; autoInput.checked = server.autoStart; autoInput.disabled = pending; autoInput.dataset.action = 'auto-start';
      const autoText = document.createElement('span'); autoText.textContent = '启动应用时自动连接';
      autoLabel.append(autoInput, autoText); card.append(autoLabel);
      autoInput.onchange = () => { const enabled = autoInput.checked; run(() => api.mcpAutoStart(server.name, enabled), enabled ? '正在保存并连接 MCP Server…' : '正在关闭自动连接…'); };
      const actions = document.createElement('div'); actions.className = 'mcp-actions';
      function button(label, action, id, progress, disabled = false) { const el = document.createElement('button'); el.textContent = label; el.dataset.action = id; el.disabled = pending || disabled; el.onclick = () => run(action, progress); actions.append(el); }
      const target = String(server.target || '').toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(?:cmd|exe)$/, '');
      const connectProgress = server.type === 'stdio' && target === 'npx'
        ? '正在通过内置 npm 获取并启动 MCP Server；首次下载会保存到应用缓存，最长等待 10 分钟…'
        : server.type === 'stdio' && target === 'uvx'
          ? '正在通过内置 uv 获取并启动 MCP Server；首次运行可能下载 Python 和服务器包，最长等待 10 分钟…'
          : '正在连接 MCP Server…';
      button(server.state === 'connected' ? '断开' : server.state === 'connecting' ? '连接中…' : '连接', () => server.state === 'connected' ? api.mcpDisconnect(server.name) : api.mcpConnect(server.name), 'connect', server.state === 'connected' ? '正在断开 MCP Server…' : connectProgress, server.state === 'connecting');
      if (server.state === 'connected') button('刷新工具', () => api.mcpRefresh(server.name), 'refresh');
      button('删除', async () => { const result = await api.mcpRemove(server.name); $('mcp-config').value = JSON.stringify(await api.mcpConfig(), null, 2); return result; }, 'remove');
      card.append(actions);
      if (server.error) { const error = document.createElement('p'); error.className = 'error'; error.textContent = server.error; card.append(error); }
      const details = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = `${server.tools.length} 个工具`; details.append(summary);
      for (const tool of server.tools) { const item = document.createElement('p'); item.className = 'mcp-tool'; item.textContent = `${tool.name} — ${(tool.description || '无描述').slice(0, 500)}`; details.append(item); }
      card.append(details); list.append(card);
    }
    $('mcp-save').disabled = pending; $('mcp-close').disabled = pending; $('mcp-import').disabled = pending; $('mcp-config').disabled = pending;
  }
  async function run(action, progress = '正在处理…') {
    if (pending || running || writing || connecting) return;
    pending = true; connecting = true; controls(); render(); $('mcp-feedback').textContent = progress;
    connectionLog('info', progress);
    try { servers = await action(); $('mcp-feedback').textContent = '已完成'; connectionLog('success', 'MCP 操作已完成'); }
    catch (error) { $('mcp-feedback').textContent = error.message; connectionLog('error', error.message); }
    finally { pending = false; connecting = false; controls(); render(); }
  }
  $('mcp-toggle').onclick = async () => {
    $('mcp-dialog').showModal();
    await run(async () => { const config = await api.mcpConfig(); $('mcp-config').value = JSON.stringify(config, null, 2); const list = await api.mcpList(); $('mcp-config-section').open = !list.length; return list; });
  };
  $('mcp-close').onclick = () => $('mcp-dialog').close();
  $('mcp-dialog').addEventListener('cancel', event => { if (pending) event.preventDefault(); });
  $('mcp-save').onclick = () => {
    let config; try { config = parseConfigText($('mcp-config').value); }
    catch (error) { $('mcp-feedback').textContent = error.message; connectionLog('error', error.message); return; }
    run(() => api.mcpSave(config));
  };
  $('mcp-import').onchange = async () => {
    const file = $('mcp-import').files[0]; if (!file) return;
    try { if (file.size > 200000) throw new Error('配置文件不能超过 200 KB'); const text = await file.text(); $('mcp-config').value = text; const value = parseConfigText(text); $('mcp-config').value = JSON.stringify(value, null, 2); $('mcp-feedback').textContent = '配置已载入编辑框，点击保存配置后连接'; }
    catch (error) { $('mcp-feedback').textContent = error.message; connectionLog('error', error.message); }
    finally { $('mcp-import').value = ''; }
  };
  api.onEvent(event => { if (event.type === 'mcp-status') { const previous = new Map(servers.map(server => [server.name, server.state])); servers = event.servers; for (const server of servers) if (previous.get(server.name) !== server.state && ['connected', 'error', 'disconnected'].includes(server.state)) connectionLog(server.state === 'connected' ? 'success' : server.state === 'error' ? 'error' : 'info', window.logText("{p0} · {p1}", { p0: server.name, p1: server.state === 'error' ? window.logText('连接失败：{p0}', {p0:server.error || window.logText('未知错误')}) : window.logText(server.state === 'connected' ? '已连接' : '已断开') })); render(); } else if (event.type === 'mcp-startup-error') { $('mcp-feedback').textContent = `自动连接失败：${event.error}`; connectionLog('error', window.logText("自动连接失败：{p0}", { p0: event.error })); } });
  api.mcpList().then(result => { servers = result; render(); }).catch(error => { $('mcp-feedback').textContent = error.message; });
})();
