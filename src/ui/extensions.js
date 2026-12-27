/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const panel = $('extensions-panel'), toggle = $('extensions-toggle'), box = $('ext-query');
  const results = $('ext-results'), status = $('ext-status'), file = $('ext-file');
  const t = key => window.i18n.t(key);
  const manager = () => $('studio-editor').contentWindow.studio?.extensionManager;
  let page = 'market', generation = 0, timer, busy = false, entries = [], more = false, offset = 0;
  const queries = { market:'', installed:'' };
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  function message(key, error = false) {
    status.classList.toggle('error', error);
    window.i18n.text(status, key);
  }
  function button(key, action, cls) {
    const node = el('button', t(key), cls);
    node.disabled = busy || !action;
    node.onclick = action;
    return node;
  }
  async function modify(action) {
    if (busy) return;
    if (!manager()) return message('编辑器尚未就绪', true);
    busy = true;
    clearTimeout(timer); ++generation;
    message('正在处理扩展…');
    render();
    try {
      const done = await action(manager());
      if (done !== false) {
        if (currentFile) editorStatus();
        message('扩展已更新');
      } else message('');
    } catch (error) {
      const reasons = { SCRIPT:'此扩展需要脚本或其他扩展，暂不支持', SIZE:'扩展超过 4 MB', BUILTIN:'这是内置扩展',
        CHECKSUM:'扩展校验失败', IDENTITY:'扩展校验失败', 'Unsupported VSIX':'没有兼容的语言、语法或代码片段' };
      message(reasons[error.message] || '无法导入，请检查插件格式、大小和可用空间', true);
    } finally { busy = false; render(); }
  }
  function render() {
    const local = new Map((manager()?.list() || []).map(item => [item.id,item]));
    const query = box.value.trim().toLowerCase();
    const items = page === 'market' ? entries : [...local.values()].filter(item => item.id.includes(query));
    const scroll = results.scrollTop;
    results.replaceChildren();
    for (const entry of items) {
      const installed = local.get(entry.id);
      const row = el('article', '', 'ext-entry');
      row.dataset.extension = entry.id;
      const head = el('div','','ext-head'), title = el('div');
      title.append(el('strong',entry.title || entry.name), el('span',entry.publisher + ' · ' + entry.version,'ext-meta'));
      head.title = entry.id + ' · ' + entry.version;
      head.append(el('span',entry.name.slice(0,2).toUpperCase(),'ext-logo'),title);
      row.append(head);
      if (entry.description) {
        const description = el('p',entry.description);
        description.title = entry.description;
        row.append(description);
      }
      const actions = el('div','','ext-actions');
      if (entry.downloads) actions.append(el('small','↓ ' + Intl.NumberFormat(undefined,{notation:'compact'}).format(entry.downloads)));
      if (page === 'installed') {
        actions.append(button(installed.enabled ? '禁用' : '启用', () => modify(host=>host.change(entry.id,installed.enabled?'disable':'enable'))),
          button('卸载', () => { if (confirm(t('确认卸载扩展？')+' '+entry.id)) modify(host=>host.change(entry.id,'remove')); }));
      } else if (installed?.version === entry.version) {
        actions.append(button('已安装',()=>switchPage('installed')));
      } else {
        actions.append(button(installed ? '更新' : '安装', () => modify(async host => {
          const data = await api.downloadExtension({publisher:entry.publisher,name:entry.name,version:entry.version});
          return host.install(data,entry);
        }), 'primary'));
      }
      row.append(actions);
      results.append(row);
    }
    if (page === 'installed' && !items.length) results.append(el('p',t('暂无匹配的扩展'),'sidebar-empty'));
    if (page === 'market' && more) results.append(button('加载更多',()=>search(true),'more'));
    results.scrollTop = scroll;
  }
  async function search(append = false) {
    const request = ++generation;
    if (!append) { offset = 0; entries = []; results.scrollTop = 0; }
    more = false;
    render();
    if (page !== 'market') return;
    message('正在搜索扩展…');
    try {
      const data = await api.searchExtensions(box.value.trim(), offset);
      if (generation !== request) return;
      entries.push(...data.items);
      offset += 20;
      more = data.more;
      message(entries.length ? '' : '暂无匹配的扩展');
      render();
    } catch {
      if (generation === request) { more = append; message('无法连接 Open VSX，请刷新重试',true); render(); }
    }
  }
  function switchPage(next) {
    clearTimeout(timer);
    page = next;
    box.value = queries[page];
    for (const name of ['market','installed']) $('ext-'+name).setAttribute('aria-pressed',String(name === page));
    window.i18n.text(box,page === 'market' ? '搜索 Open VSX 扩展' : '搜索已安装扩展',{},'placeholder');
    message('');
    box.focus();
    search();
  }
  function show(open) {
    if (open && document.querySelector('main').classList.contains('layout-left-hidden')) $('toggle-left-panel').click();
    panel.hidden = !open;
    $('project-sidebar').classList.toggle('extensions-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    window.i18n.text($('workspace-label'),open?'扩展':'工作区');
    window.i18n.text(toggle,open?'返回工作区':'扩展',{},'title');
    window.i18n.text(toggle,open?'返回工作区':'扩展',{},'aria-label');
    if (open) switchPage(page);
    else { ++generation; clearTimeout(timer); toggle.focus(); }
  }
  toggle.onclick = () => show(panel.hidden);
  $('ext-market').onclick = () => switchPage('market');
  $('ext-installed').onclick = () => switchPage('installed');
  $('ext-refresh').onclick = () => switchPage(page);
  $('ext-import').onclick = () => file.click();
  file.onchange = () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    if (selected.size > 4194304) return message('扩展超过 4 MB',true);
    modify(async host => {
      const ok = await host.install(new Uint8Array(await selected.arrayBuffer()).toBase64());
      if (ok) { queries.installed = ''; switchPage('installed'); }
      return ok;
    });
  };
  box.oninput = () => {
    queries[page] = box.value;
    clearTimeout(timer);
    ++generation;
    timer = setTimeout(()=>search(),page === 'market'?350:0);
  };
  box.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); clearTimeout(timer); search(); }
    if (event.key === 'Escape') { event.preventDefault(); show(false); }
  };
  window.addEventListener('keydown',event=>{
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyX') {
      event.preventDefault(); show(true);
    }
  });
  window.addEventListener('extensions-changed', () => {
    if (currentFile) editorStatus();
    if (!panel.hidden) render();
  });
  window.addEventListener('language-changed',()=>{ if (!panel.hidden) render(); });
  $('studio-editor').addEventListener('studio-ready',()=>{ if (!panel.hidden) render(); });
})();
