/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const $ = id => document.getElementById(id), api = window.studio;
  const input = $('code-input'), status = $('java-language-status'), button = $('java-definition');
  let busy = false, timer, syncPending = false, syncing = false, projectRoot = null, generation = 0, lastPath = null;
  const states = new Map();
  const history = [];
  const language = () => window.languageServices.detect(currentFile);
  const isSupported = () => Boolean(language());
  function display(state, message = '') {
    const current = language();
    if (current && state) states.set(current.family, { state, message });
    const saved = states.get(current?.family) || { state: 'idle', message: '' }; state = saved.state; message = saved.message;
    const active = isSupported(); status.hidden = !active; button.hidden = !active;
    button.disabled = busy || running || writing;
    $('java-back').hidden = !history.length;
    const label = {java:'Java',python:'Python',javascript:'JavaScript',javascriptreact:'JSX',typescript:'TypeScript',typescriptreact:'TSX',cpp:'C++',c:'C','objective-c':'Objective-C','objective-cpp':'Objective-C++',go:'Go',rust:'Rust',swift:'Swift',kotlin:'Kotlin'}[current?.languageId] || current?.label || '';
    const key = { idle: '{language}：等待分析', starting: '{language}：正在启动', indexing: '{language}：正在分析工程', ready: '{language}：已就绪', error: '{language}：服务不可用' }[state] || '{language}：等待分析';
    window.i18n.text(status, key, { language: label }); status.title = message; status.dataset.state = state;
  }
  function documents() {
    const current = currentFile && fileBuffers.get(currentFile);
    const entries = [...fileBuffers].filter(([name]) => window.languageServices.detect(name)?.family === language()?.family && name !== currentFile).slice(-31).map(([path, buffer]) => ({ path, text: buffer.text }));
    if (current && isSupported()) entries.push({ path: currentFile, text: current.text });
    return entries;
  }
  async function synchronize() {
    if (syncing || !info || !isSupported()) return;
    syncing = true;
    try {
      while (syncPending && isSupported()) {
        syncPending = false; const root = info.root, family = language().family;
        try { const result = await api.codeSync({path:currentFile, documents:documents()}); if (info.root === root && language()?.family === result.family) display(result.state, result.message); }
        catch (error) { if (info?.root === root && language()?.family === family) display('error', error.message); }
      }
    } finally { syncing = false; }
  }
  function schedule() { if (!isSupported()) return; syncPending = true; clearTimeout(timer); timer = setTimeout(synchronize, 300); }
  function remember() { history.push({ path: currentFile, offset: input.selectionStart, scroll: window.codeEditor.scroll() }); if (history.length > 40) history.shift(); }
  async function navigate(location) {
    remember();
    if (location.external) {
      const content = await api.codeSource({family:location.family,token:location.external});
      $('java-source-title').textContent = location.name; $('java-source-title').dataset.i18nIgnore = '';
      const source = $('java-source-content'); source.replaceChildren();
      const lines = content.split('\n'), target = Math.min(lines.length - 1, location.range.start.line);
      if (target > 0) source.append(document.createTextNode(lines.slice(0, target).join('\n') + '\n'));
      const line = document.createElement('span'); line.textContent = lines[target]; line.className = 'java-source-selected'; source.append(line);
      if (target + 1 < lines.length) source.append(document.createTextNode('\n' + lines.slice(target + 1).join('\n')));
      $('java-source-dialog').showModal(); source.querySelector('.java-source-selected')?.scrollIntoView({ block: 'center' });
    } else {
      await openFile(location.path, true);
      if (currentFile !== location.path) return;
      const lines = input.value.split('\n'), line = Math.min(location.range.start.line, lines.length - 1);
      const offset = lines.slice(0, line).reduce((n, value) => n + value.length + 1, 0) + Math.min(location.range.start.character, lines[line].length);
      input.focus(); input.setSelectionRange(offset, offset); window.codeEditor.select(offset); input.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(input).lineHeight)); input.dispatchEvent(new Event('scroll'));
    }
    display();
  }
  async function definition() {
    if (!isSupported() || busy || running || writing) return;
    const root = info.root, path = currentFile, source = input.value, request = ++generation;
    const before = source.slice(0, input.selectionStart).split('\n');
    busy = true; display();
    try {
      const locations = await api.codeDefinition({ path, documents: documents(), position: { line: before.length - 1, character: before.at(-1).length } });
      if (request !== generation || info.root !== root || currentFile !== path || input.value !== source) return;
      if (!locations.length) { notify('未找到定义，工程可能仍在分析或依赖尚未解析'); return; }
      if (locations.length === 1) await navigate(locations[0]);
      else {
        const list = $('java-targets-list'); list.replaceChildren();
        for (const location of locations) {
          const target = document.createElement('button'); target.type = 'button'; target.dataset.i18nIgnore = '';
          target.textContent = `${location.path || location.name}:${location.range.start.line + 1}`;
          target.onclick = () => { $('java-targets-dialog').close(); navigate(location).catch(error => notify(error.message, true)); };
          list.append(target);
        }
        $('java-targets-dialog').showModal();
      }
    } catch (error) { if (info?.root === root && currentFile === path && request === generation) { display('error', error.message); notify(error.message, true); } }
    finally { if (request === generation) { busy = false; display(); } }
  }
  async function back() {
    const target = history.pop(); if (!target) return;
    await openFile(target.path, true);
    if (currentFile === target.path) { input.focus(); input.setSelectionRange(target.offset, target.offset); window.codeEditor.select(target.offset, target.offset, target.scroll); input.scrollTop = target.scroll; input.dispatchEvent(new Event('scroll')); }
    display();
  }
  button.onclick = definition; $('java-back').onclick = () => back().catch(error => notify(error.message, true));
  input.addEventListener('keydown', event => {
    if (event.key === 'F12' && isSupported()) { event.preventDefault(); definition(); }
    if (event.altKey && event.key === 'ArrowLeft' && history.length) { event.preventDefault(); back().catch(error => notify(error.message, true)); }
  });
  input.addEventListener('click', event => { if ((event.metaKey || event.ctrlKey) && isSupported()) definition(); });
  input.addEventListener('input', schedule);
  $('java-source-close').onclick = () => $('java-source-dialog').close();
  $('java-targets-close').onclick = () => $('java-targets-dialog').close();
  api.onCodeLanguage(event => { if (event.root === info?.root) { states.set(event.family, {state:event.state,message:event.message}); if (language()?.family === event.family) display(); } });
  window.addEventListener('project-updated', event => { if (projectRoot !== event.detail.root) { history.length = 0; states.clear(); generation++; busy=false; projectRoot = event.detail.root; display(); } });
  window.addEventListener('project-runtime-changed', () => { states.clear(); display(); schedule(); });
  window.addEventListener('language-changed', () => display());
  window.codeNavigation = { documents, opened() { if (lastPath !== currentFile) { generation++; busy=false; lastPath=currentFile; } display(); schedule(); } };
  window.javaNavigation = window.codeNavigation;
})();
