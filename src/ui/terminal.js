/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const api = window.studio;
  const panel = document.getElementById('terminal-panel');
  const output = document.getElementById('terminal-output');
  const input = document.getElementById('terminal-input');
  const form = document.getElementById('terminal-form');
  const stop = document.getElementById('terminal-stop');
  const submit = document.getElementById('terminal-submit');
  const promptIcon = document.getElementById('terminal-prompt-icon');
  const aiToggle = document.getElementById('terminal-ai-toggle');
  const aiControl = aiToggle;
  aiToggle.checked = false;
  const layout = document.querySelector('main');
  const history = [], aiHistory = [];
  let historyIndex = 0, aiHistoryIndex = 0, running = false, cwd = '';
  let profile = { platform: api.platform, shellName: api.platform === 'win32' ? 'cmd' : api.platform === 'darwin' ? 'zsh' : 'bash' };
  const screen = new window.terminalDisplay.TerminalDisplay();
  const rows = new Map();
  const nativePrompt = () => window.terminalDisplay.prompt(profile, cwd);
  function setProfile(state) {
    profile = { ...profile, ...state };
    panel.dataset.platform = profile.platform;
    setCwd(state.cwd);
  }

  function setCwd(value) {
    cwd = value || cwd;
    renderInputMode();
  }
  function append(text, className = '') {
    if (!text) return;
    if (className && className !== 'terminal-stderr') { screen.style = {}; screen.pending = ''; }
    const changes = screen.write(text, className);
    for (const row of changes.removed) { rows.get(row)?.remove(); rows.delete(row); }
    for (const row of changes.dirty) {
      let node = rows.get(row);
      if (!node) { node = document.createElement('span'); rows.set(row, node); output.append(node); }
      node.replaceChildren();
      for (const run of row.runs) {
        const span = document.createElement('span'); span.className = run.kind;
        span.textContent = run.text;
        if (!run.kind || ['terminal-stderr', 'terminal-command', 'terminal-ai-request', 'terminal-ai-command'].includes(run.kind)) span.dataset.i18nIgnore = '';
        const style = run.style;
        span.style.color = style.inverse ? style.backgroundColor || '#121516' : style.color || '';
        span.style.backgroundColor = style.inverse ? style.color || '#d4d4d4' : style.backgroundColor || '';
        if (style.bold) span.style.fontWeight = '700';
        if (style.dim) span.style.opacity = '.6';
        if (style.italic) span.style.fontStyle = 'italic';
        span.style.textDecoration = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ');
        node.append(span);
      }
      if (row.complete) node.append(document.createTextNode('\n'));
    }
    output.scrollTop = output.scrollHeight;
  }
  function clearOutput() { screen.reset(); rows.clear(); output.replaceChildren(); }
  function setRunning(value) {
    running = value;
    input.disabled = value;
    submit.disabled = value;
    syncAiAvailability();
    stop.hidden = !value;
    if (!value && !layout.classList.contains('layout-bottom-hidden') && window.appLogs.activeTab === 'terminal') input.focus();
  }
  window.runInProjectTerminal = async (command, label = '项目命令', action) => {
    if (running) throw new Error('终端中已有命令正在运行');
    setRunning(true);
    try {
      const projectState = await api.terminalProjectCwd();
      setProfile(projectState);
      if (layout.classList.contains('layout-bottom-hidden')) document.getElementById('toggle-bottom-panel').click();
      if (window.appLogs.activeTab !== 'terminal') document.getElementById('bottom-terminal-tab').click();
      if (!action) append(`${nativePrompt()} ${command}\n`, 'terminal-command');
      window.appLog('build', 'info', window.logText("{p0}：{p1}", { p0: window.logText(label), p1: command }));
      const result = await (action ? api.buildRun(action) : api.terminalRun(command));
      setCwd(result.cwd);
      window.appLog('build', result.exitCode === 0 ? 'success' : 'error', window.logText("{p0}{p1} · 退出码 {p2}", { p0: window.logText(label), p1: window.logText(result.exitCode === 0 ? '完成' : '失败'), p2: result.exitCode ?? window.logText('不可用') }));
      return result;
    } catch (error) { append(`${error.message}\n`, 'terminal-error'); window.appLog('build', 'error', window.logText("{p0}失败：{p1}", { p0: window.logText(label), p1: error.message })); throw error; }
    finally { setRunning(false); }
  };
  window.projectTerminalBusy = () => running;
  function modelConnected() {
    return document.getElementById('provider-badge')?.dataset.state === 'connected' && Boolean(window.activeModelConnection?.());
  }
  function syncAiAvailability() {
    const available = modelConnected();
    aiToggle.disabled = running || !available;
    aiControl.title = available ? '开启后使用当前模型理解输入并直接执行命令' : '请先在右侧编程助手中连接并选择模型';
    if (!available && aiToggle.checked) aiToggle.checked = false;
    renderInputMode();
  }
  function renderInputMode() {
    const ai = aiToggle.checked;
    form.classList.toggle('ai-mode', ai);
    aiControl.classList.toggle('active', ai);
    aiToggle.setAttribute('aria-pressed', String(ai));
    promptIcon.textContent = ai ? 'AI' : nativePrompt();
    promptIcon.title = cwd;
    input.placeholder = ai ? '描述想执行的操作，AI 将生成并运行命令' : '输入命令，按 Enter 执行';
    input.setAttribute('aria-label', ai ? '描述需要 AI 执行的终端操作' : '输入终端命令');
  }
  api.onTerminal(event => {
    if (event.type === 'profile') setProfile(event);
    if(event.type==='build-start')append(`${nativePrompt()} ${event.command}\n`,'terminal-command');
    if (event.type === 'output') { append(event.data, event.stream === 'stderr' ? 'terminal-stderr' : ''); if (event.stream === 'stderr') window.appLog('terminal', 'warning', { raw: String(event.data).trim() }); }
    if (event.type === 'cwd') setCwd(event.cwd);
    if (event.type === 'ai-status') append(`[AI] ${event.message}\n`, 'terminal-exit');
    if (event.type === 'error') { append(`${event.message}\n`, 'terminal-error'); window.appLog('terminal', 'error', event.message); }
    if(event.type === 'exit')window.dispatchEvent(new CustomEvent('task-complete',{detail:event}));
    if (event.type === 'exit') {
      screen.style = {}; screen.pending = '';
      if (!output.textContent.endsWith('\n')) append('\n');
      if (event.exitCode !== 0 || event.signal) append(`[进程结束 · 退出码 ${event.exitCode ?? '不可用'}${event.signal ? ` · ${event.signal}` : ''}]\n`, 'terminal-error');
      window.appLog('terminal', event.exitCode === 0 ? 'success' : 'error', window.logText("命令结束 · 退出码 {p0}{p1}", { p0: event.exitCode ?? window.logText('不可用'), p1: event.signal ? ` · ${event.signal}` : '' }));
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const command = input.value.trim();
    if (!command || running) return;
    input.value = '';
    if (aiToggle.checked) {
      if (!modelConnected()) {
        append('请先在右侧编程助手中连接模型并选择模型。\n', 'terminal-error');
        input.value = command; input.focus(); return;
      }
      append(`AI › ${command}\n`, 'terminal-ai-request');
      window.appLog('terminal', 'info', 'AI 模式正在生成并执行命令');
      aiHistory.push(command); aiHistoryIndex = aiHistory.length;
      setRunning(true);
      try {
        const result = await api.terminalSuggest({
          ...window.activeModelConnection(),
          prompt: command
        });
        append(`${result.explanation}\n`, 'terminal-exit');
        append(`AI 执行：${result.command}\n`, 'terminal-ai-command');
        window.appLog('terminal', 'info', window.logText("AI 执行：{p0}", { p0: result.command }));
        history.push(result.command); historyIndex = history.length;
        append(`${nativePrompt()} ${result.command}\n`, 'terminal-command');
        const resultRun = await api.terminalRun(result.command);
        setCwd(resultRun.cwd);
        if (resultRun.exitCode === 0 && !output.textContent.endsWith('\n')) append('\n');
      } catch (error) { append(`${error.message}\n`, 'terminal-error'); window.appLog('terminal', 'error', error.message); input.value = command; }
      finally { setRunning(false); }
      return;
    }
    history.push(command); historyIndex = history.length;
    if (/^(clear|cls)$/i.test(command)) { clearOutput(); input.focus(); return; }
    append(`${nativePrompt()} ${command}\n`, 'terminal-command');
    window.appLog('terminal', 'info', window.logText("执行：{p0}", { p0: command }));
    setRunning(true);
    try {
      const result = await api.terminalRun(command);
      setCwd(result.cwd);
      if (result.exitCode === 0 && !output.textContent.endsWith('\n')) append('\n');
    } catch (error) { append(`${error.message}\n`, 'terminal-error'); window.appLog('terminal', 'error', error.message); }
    finally { setRunning(false); }
  });
  input.addEventListener('keydown', event => {
    const activeHistory = aiToggle.checked ? aiHistory : history;
    let activeIndex = aiToggle.checked ? aiHistoryIndex : historyIndex;
    if (event.key === 'ArrowUp' && activeHistory.length) {
      event.preventDefault(); activeIndex = Math.max(0, activeIndex - 1); input.value = activeHistory[activeIndex] || '';
    } else if (event.key === 'ArrowDown' && activeHistory.length) {
      event.preventDefault(); activeIndex = Math.min(activeHistory.length, activeIndex + 1); input.value = activeHistory[activeIndex] || '';
    }
    if (aiToggle.checked) aiHistoryIndex = activeIndex; else historyIndex = activeIndex;
  });
  stop.onclick = () => api.terminalStop().catch(error => append(`${error.message}\n`, 'terminal-error'));
  aiToggle.onclick = () => { aiToggle.checked = !aiToggle.checked; renderInputMode(); input.focus(); };
  document.getElementById('terminal-clear').onclick = () => { clearOutput(); input.focus(); };
  document.getElementById('terminal-close').onclick = () => document.getElementById('toggle-bottom-panel').click();
  window.addEventListener('layout-visibility', event => { if (event.detail.bottom && window.appLogs.activeTab === 'terminal') requestAnimationFrame(() => input.focus()); });
  window.addEventListener('bottom-tab-changed', event => { if (event.detail.tab === 'terminal' && !layout.classList.contains('layout-bottom-hidden')) input.focus(); });
  document.addEventListener('keydown', event => {
    if (event.ctrlKey && event.key.toLowerCase() === 'c' && running && !layout.classList.contains('layout-bottom-hidden')) { event.preventDefault(); api.terminalStop().catch(() => {}); }
  });
  const providerBadge = document.getElementById('provider-badge');
  const modelSelect = document.getElementById('model');
  if (providerBadge) new MutationObserver(syncAiAvailability).observe(providerBadge, { attributes: true, attributeFilter: ['data-state'] });
  if (modelSelect) {
    new MutationObserver(syncAiAvailability).observe(modelSelect, { childList: true });
    modelSelect.addEventListener('change', syncAiAvailability);
  }

  const resizer = document.getElementById('terminal-resizer');
  const heightKey = 'layout:terminal-height';
  let drag = null;
  const clampHeight = value => Math.min(Math.max(value, 130), Math.max(130, layout.clientHeight * .65));
  function setHeight(value, save = false) {
    const height = clampHeight(value);
    layout.style.setProperty('--terminal-height', `${height}px`);
    resizer.setAttribute('aria-valuemin', '130');
    resizer.setAttribute('aria-valuemax', String(Math.round(layout.clientHeight * .65)));
    resizer.setAttribute('aria-valuenow', String(Math.round(height)));
    if (save) try { localStorage.setItem(heightKey, String(Math.round(height))); } catch {}
  }
  resizer.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    drag = { pointerId: event.pointerId, y: event.clientY, height: panel.getBoundingClientRect().height };
    resizer.setPointerCapture(event.pointerId); resizer.classList.add('dragging'); document.body.classList.add('resizing-terminal');
  });
  resizer.addEventListener('pointermove', event => { if (drag && event.pointerId === drag.pointerId) setHeight(drag.height - (event.clientY - drag.y)); });
  function finishResize() {
    if (!drag) return;
    drag = null; resizer.classList.remove('dragging'); document.body.classList.remove('resizing-terminal');
    setHeight(panel.getBoundingClientRect().height, true);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) resizer.addEventListener(type, finishResize);
  resizer.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = panel.getBoundingClientRect().height;
    setHeight(event.key === 'Home' ? 130 : event.key === 'End' ? layout.clientHeight * .65 : current + (event.key === 'ArrowUp' ? 20 : -20), true);
  });
  new ResizeObserver(() => { if (!drag) setHeight(panel.getBoundingClientRect().height || 230); }).observe(layout);
  const savedHeight = Number(localStorage.getItem(heightKey));
  setHeight(Number.isFinite(savedHeight) && savedHeight >= 130 ? savedHeight : 230);
  syncAiAvailability();
  setProfile(profile);
  api.terminalState().then(state => { setProfile(state); setRunning(state.running); }).catch(error => append(`${error.message}\n`, 'terminal-error'));
})();
