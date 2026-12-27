/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const translator = window.studioI18nCore.createTranslator(window.studioLocales, window.studio.initialLocale);
  const originals = new WeakMap();
  const bindings = new WeakMap();
  // These surfaces contain source code, model output, paths, or user-authored data.
  const protectedText = '#design-canvas,.design-inspector option,.design-layer-row,.design-component-row,.design-page-row,script,style,textarea,pre,code,[data-i18n-ignore],.message-body,.diff-title,#file-path,#project-name,#file-meta,#editor-tabs,#context-files,.file,.folder,.search-result,.chat-history-item strong,.general-chat-item strong,.attachment-chip span,.connection-choice strong,.rag-project-library span,.rag-project-library small,.rag-library-item strong,.rag-library-item small,#autosar-graph text,#autosar-source-meta,.project-detected-files,.project-capability-evidence,#protocol-source,#protocol-members,#general-computer-action,#general-computer-reason,#command-detail,.app-log-message,.tree-label,.recent-name,.recent-path,#model option:not([value=""]),#rag-model-select option:not([value=""]),.autosar-entry-source,.autosar-entry-existing,.general-computer-step summary,.message-context,#context,.mcp-server strong,.mcp-tool';
  const attributes = ['title', 'placeholder', 'aria-label'];
  function record(node, name, current) {
    let slots = originals.get(node);
    if (!slots) { slots = new Map(); originals.set(node, slots); }
    let slot = slots.get(name);
    // App code can overwrite a translated status at any time: capture that new source.
    if (!slot || current !== slot.output) { slot = { source: current, output: current }; slots.set(name, slot); }
    slot.output = translator.t(slot.source);
    return slot.output;
  }
  function translateNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (!parent || parent.closest(protectedText)) return;
      const next = record(node, 'text', node.data);
      if (next !== node.data) node.data = next;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.closest('[data-i18n-ignore]')) return;
    const nodeBindings = bindings.get(node);
    if (nodeBindings) for (const [attribute, binding] of nodeBindings) {
      const value = translator.t(binding.key, binding.values);
      if (attribute === 'text') { if (node.textContent !== value) node.textContent = value; }
      else if (node.getAttribute(attribute) !== value) node.setAttribute(attribute, value);
    }
    const rawAttributes = node.matches('.tree-row,.editor-tab,.editor-tab-name,.recent-item,.recent-name,.recent-path,.attachment-chip span,.connection-choice,.connection-choice strong,.rag-library-item,.rag-project-library small,.autosar-entry-source,#project-name,#file-path,#file-meta');
    for (const name of attributes) {
      if (rawAttributes) continue;
      if (nodeBindings?.has(name) || !node.hasAttribute(name)) continue;
      const current = node.getAttribute(name);
      const next = record(node, name, current);
      if (next !== current) node.setAttribute(name, next);
    }
    if (node.matches('script,style,pre,code,textarea,.message-body,.diff-title')) return;
    // Walk text nodes individually so icons, listeners, form values, and DOM identity survive.
    for (const child of node.childNodes) translateNode(child);
  }
  const observer = new MutationObserver(records => {
    observer.disconnect();
    for (const record of records) {
      if (record.type === 'childList') for (const child of record.addedNodes) translateNode(child);
      else translateNode(record.target);
    }
    observe();
  });
  function observe() { observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes }); }
  function apply(locale) {
    translator.setLocale(locale);
    document.documentElement.lang = locale;
    observer.disconnect(); translateNode(document.body); observe();
    window.dispatchEvent(new CustomEvent('language-changed', { detail: { locale } }));
  }
  function text(element, key, values = {}, attribute = null) {
    let slots = bindings.get(element);
    if (!slots) { slots = new Map(); bindings.set(element, slots); }
    slots.set(attribute || 'text', { key, values });
    const value = translator.t(key, values);
    if (attribute) element.setAttribute(attribute, value);
    else { element.dataset.i18nIgnore = ''; element.textContent = value; }
  }
  function release(element) { bindings.delete(element); delete element.dataset.i18nIgnore; }
  window.i18n = { t: translator.t, text, release, get locale() { return translator.locale; }, refresh: () => refreshBindings(translator.locale) };
  // Explicit bindings are also refreshed inside protected user-content surfaces.
  function refreshBindings(locale) {
    apply(locale);
    document.querySelectorAll('[data-i18n-ignore]').forEach(element => {
      const binding = bindings.get(element)?.get('text');
      if (binding) element.textContent = translator.t(binding.key, binding.values);
    });
  }
  window.studio.onLocaleChanged(refreshBindings);
  text(document.getElementById('project-name'), '尚未选择项目');
  text(document.getElementById('file-path'), '未打开文件');
  text(document.getElementById('protocol-source'), '未选择配置');
  apply(translator.locale);
  // Reconcile a native-menu change during window creation.
  window.studio.getLocale().then(refreshBindings).catch(() => {});
})();
