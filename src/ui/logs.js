/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const sourceNames = { system: '系统', project: '项目', model: '模型连接', assistant: '编程助手', command: '命令', edit: '代码修改', autosar: 'AUTOSAR', mcp: 'MCP', rag: 'RAG', protocol: '协议仿真', terminal: '终端', build: '构建运行' };
  const entries = [];
  const list = document.getElementById('app-log-list');
  const sourceFilter = document.getElementById('app-log-source');
  const levelFilter = document.getElementById('app-log-level');
  const searchInput = document.getElementById('app-log-search');
  const resultCount = document.getElementById('app-log-results');
  const badge = document.getElementById('app-log-count');
  let activeTab = 'terminal', unread = 0, projectRoot = null, projectName = '';
  const viewSelect=document.getElementById('engineering-view');
  const belongs=entry=>!entry.projectRoot||entry.projectRoot===projectRoot;

  function updateBadge() { badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : String(unread); }
  function appendHighlighted(element, value, query) {
    if (!query) { element.textContent = value; return; }
    const lowered = value.toLocaleLowerCase(), needle = query.toLocaleLowerCase();
    let start = 0, found;
    while ((found = lowered.indexOf(needle, start)) !== -1) {
      element.append(document.createTextNode(value.slice(start, found)));
      const mark = document.createElement('mark'); mark.textContent = value.slice(found, found + needle.length); element.append(mark);
      start = found + needle.length;
    }
    element.append(document.createTextNode(value.slice(start)));
  }
  const redact = value => String(value ?? '').replace(/(Bearer\s+)[^\s]+/gi, '$1[已隐藏]').replace(/((?:api[_ -]?key|token|authorization)\s*[:=]\s*)[^\s,;]+/gi, '$1[已隐藏]').slice(0, 18000);
  window.logText = (key, values = {}) => ({ key: String(key), values });
  function resolveValue(value) {
    if (value && typeof value === 'object' && typeof value.key === 'string') return window.i18n.t(value.key, Object.fromEntries(Object.entries(value.values || {}).map(([name, item]) => [name, resolveValue(item)])));
    return String(value ?? '');
  }
  function displayMessage(entry) {
    if (entry.key) return window.i18n.t(entry.key, Object.fromEntries(Object.entries(entry.values).map(([name, value]) => [name, resolveValue(value)])));
    return entry.raw ? entry.message : window.i18n.t(entry.message);
  }
  function render() {
    // Hidden activity logs must not delay terminal input or streamed output.
    // The full list is rebuilt when the user opens the activity view.
    if (activeTab !== 'logs' || viewSelect.value !== 'activity') return;
    list.replaceChildren();
    const query = searchInput.value.trim().toLocaleLowerCase();
    const scoped=entries.filter(belongs);
    const filtered = scoped.filter(entry => (sourceFilter.value === 'all' || entry.source === sourceFilter.value) && (levelFilter.value === 'all' || entry.level === levelFilter.value) && (!query || [displayMessage(entry), window.i18n.t(sourceNames[entry.source]), entry.level, entry.time].some(value => value.toLocaleLowerCase().includes(query))));
    resultCount.textContent = `${filtered.length} / ${scoped.length} 条`;
    if (!filtered.length) { const empty = document.createElement('p'); empty.className = 'app-log-empty'; empty.textContent = scoped.length ? '没有匹配的日志。' : '操作日志会显示在这里。'; list.append(empty); return; }
    for (const entry of filtered) {
      const row = document.createElement('div'); row.className = `app-log-entry level-${entry.level}`;
      const time = document.createElement('time'); time.textContent = new Date(entry.timestamp).toLocaleTimeString(window.i18n.locale, { hour12: false });
      const tag = document.createElement('span'); tag.className = `app-log-tag source-${entry.source}`; appendHighlighted(tag, sourceNames[entry.source] || entry.source, query);
      const level = document.createElement('span'); level.className = 'app-log-level'; level.textContent = ({ info: '信息', success: '成功', warning: '警告', error: '错误' })[entry.level];
      const message = document.createElement('span'); message.className = 'app-log-message'; appendHighlighted(message, displayMessage(entry), query);
      row.append(time, tag, level, message); list.append(row);
    }
    list.scrollTop = list.scrollHeight;
  }
  function log(source, level, message, options = {}) {
    const channel = sourceNames[source] ? source : 'system', severity = ['info', 'success', 'warning', 'error'].includes(level) ? level : 'info';
    const key = typeof message?.key === 'string' ? message.key : null;
    const sanitizeValue = value => value && typeof value === 'object' && typeof value.key === 'string'
      ? { key: value.key, values: Object.fromEntries(Object.entries(value.values || {}).map(([name, item]) => [name, sanitizeValue(item)])) } : redact(value);
    const values = key ? Object.fromEntries(Object.entries(message.values || {}).map(([name, value]) => [name, sanitizeValue(value)])) : {};
    const raw = typeof message?.raw === 'string';
    const safeMessage = redact(key || (raw ? message.raw : message));
    if (!safeMessage) return;
    const timestamp = Date.now();
    entries.push({projectRoot:options.global || channel==='model'?null:projectRoot, source: channel, level: severity, message: safeMessage, key, values, raw, timestamp, time: new Date(timestamp).toLocaleTimeString(window.i18n.locale, { hour12: false }) });
    if (entries.length > 5000) entries.shift();
    window.studio.activityAppend?.(entries.at(-1)).catch(error=>console.error('Activity log save failed',error));
    if (![...sourceFilter.options].some(option => option.value === channel)) { const option = document.createElement('option'); option.value = channel; option.textContent = sourceNames[channel]; sourceFilter.append(option); }
    if (activeTab !== 'logs') { unread++; updateBadge(); }
    render();
  }
  function switchTab(tab) {
    activeTab = tab === 'logs' ? 'logs' : 'terminal';
    const showingLogs = activeTab === 'logs';
    document.getElementById('terminal-output').hidden = showingLogs;
    document.getElementById('terminal-form').hidden = showingLogs;
    document.getElementById('terminal-clear').hidden = showingLogs;
    document.getElementById('app-log-panel').hidden = !showingLogs;
    document.getElementById('app-log-clear').hidden = !showingLogs || viewSelect.value!=='activity';
    document.getElementById('bottom-terminal-tab').setAttribute('aria-selected', String(!showingLogs));
    document.getElementById('bottom-log-tab').setAttribute('aria-selected', String(showingLogs));
    if (showingLogs) { unread = 0; updateBadge(); }
    if (showingLogs) render();
    window.dispatchEvent(new CustomEvent('bottom-tab-changed', { detail: { tab: activeTab } }));
  }
  function syncView(){
    const activity=viewSelect.value==='activity';
    document.getElementById('app-log-filters').hidden=!activity;list.hidden=!activity;document.getElementById('engineering-records').hidden=activity;
    document.getElementById('app-log-clear').hidden=activeTab!=='logs'||!activity;
    if (activity) render();
  }
  function openView(view='activity'){
    const layout=document.querySelector('main');if(layout.classList.contains('layout-bottom-hidden'))document.getElementById('toggle-bottom-panel').click();
    viewSelect.value=view;syncView();switchTab('logs');
  }
  viewSelect.addEventListener('change',syncView);
  window.addEventListener('project-updated',event=>{projectRoot=event.detail.root;projectName=typeof info!=='undefined'?info?.name||'':'';unread=0;updateBadge();window.i18n.text(document.getElementById('log-project-scope'), '当前工程：{name}', {name:projectName});window.i18n.text(document.getElementById('log-project-scope'),'{root}',{root:projectRoot},'title');render();});
  document.getElementById('bottom-terminal-tab').onclick = () => switchTab('terminal');
  document.getElementById('bottom-log-tab').onclick = () => switchTab('logs');
  for (const button of [document.getElementById('bottom-terminal-tab'), document.getElementById('bottom-log-tab')]) button.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const next = button.id === 'bottom-terminal-tab' ? 'logs' : 'terminal'; switchTab(next);
    document.getElementById(next === 'logs' ? 'bottom-log-tab' : 'bottom-terminal-tab').focus();
  };
  sourceFilter.onchange = render; levelFilter.onchange = render; searchInput.oninput = render;
  searchInput.onkeydown = event => { if (event.key === 'Escape' && searchInput.value) { event.stopPropagation(); searchInput.value = ''; render(); } };
  document.getElementById('app-log-clear').onclick = () => { window.studio.activityClear?.(projectRoot).catch(error=>console.error(error));for(let i=entries.length-1;i>=0;i--)if(belongs(entries[i]))entries.splice(i,1); unread = 0; updateBadge(); sourceFilter.value = 'all'; levelFilter.value = 'all'; searchInput.value = ''; render(); };
  window.addEventListener('language-changed', render);
  const hydrationTimestamp=Date.now();
  window.studio.activityList?.().then(saved=>{const known=new Set(entries.map(e=>JSON.stringify(e)));entries.unshift(...saved.filter(e=>e.timestamp<=hydrationTimestamp&&!known.has(JSON.stringify(e))));while(entries.length>5000)entries.shift();render();}).catch(error=>console.error('Activity log load failed',error));
  window.appLog = log;
  window.appLogs = { entries, switchTab, openView, get activeTab() { return activeTab; } };
  window.i18n.text(document.getElementById('log-project-scope'),'请先打开项目');syncView();render();
})();
