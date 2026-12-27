/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// The existing buffer owns disk revisions, EOL policy, drafts and AI write locks.
// Keep one Monaco model per buffer so replacing a buffer also drops stale undo history.
(() => {
  const frame = $('studio-editor'), input = $('code-input');
  const models = new Map();
  let engine, active, syncing = false, marks, matches;
  function prune() {
    for (const [path, entry] of models) {
      if (fileBuffers.get(path) === entry.buffer) continue;
      if (entry === active) {
        active = null;
        engine.editor.setModel(null);
      }
      entry.model.dispose();
      models.delete(path);
    }
  }
  function render(path, buffer, language) {
    if (!engine) return false;
    prune();
    if (!buffer || !path || window.designModel.isDesign(path)) {
      frame.hidden = true;
      return false;
    }
    const { editor, monaco } = engine;
    const uri = monaco.Uri.from({ scheme: 'inmemory', path: '/' + path });
    const id = engine.languageService.guessLanguageIdByFilepathOrFirstLine(uri) || ({ text: 'plaintext', markup: 'html', config: 'ini', shell: 'shellscript', batch: 'bat' })[language] || language;
    // Preserve the existing highlighter for languages without a bundled grammar.
    if (!engine.languageService.isRegisteredLanguageId(id)) {
      frame.hidden = true;
      return false;
    }
    syncing = true;
    try {
      let entry = models.get(path);
      if (!entry) {
        const model = monaco.editor.createModel(buffer.text, id, uri);
        entry = { buffer, model };
        models.set(path, entry);
      }
      if (entry.model.getLanguageId() !== id) monaco.editor.setModelLanguage(entry.model, id);
      if (active !== entry) {
        if (active) active.view = editor.saveViewState();
        active = entry;
        editor.setModel(entry.model);
        if (entry.view) editor.restoreViewState(entry.view);
      }
      if (entry.model.getValue() !== buffer.text) entry.model.setValue(buffer.text);
      if (frame.hidden) {
        const focused = document.activeElement === input;
        frame.hidden = false;
        editor.layout();
        if (focused) select(input.selectionStart, input.selectionEnd);
      }
      const selection = editor.getSelection();
      input.setSelectionRange(entry.model.getOffsetAt(selection.getStartPosition()), entry.model.getOffsetAt(selection.getEndPosition()));
      const lines = window.editorGutter.supportsBreakpoints(language) ? editorBreakpoints.get(info.root, path) : [];
      marks.set(lines.map(line => ({
        range: new monaco.Range(line, 1, line, 1),
        options: { glyphMarginClassName: 'studio-breakpoint' }
      })));
      return true;
    } catch (error) {
      console.error('Monaco', error);
      frame.hidden = true;
      return false;
    } finally { syncing = false; }
  }
  function select(start, end = start, scroll) {
    if (!active || frame.hidden) return;
    const { editor, monaco } = engine;
    const range = monaco.Range.fromPositions(active.model.getPositionAt(start), active.model.getPositionAt(end));
    editor.setSelection(range);
    if (scroll != null) editor.setScrollTop(scroll);
    else editor.revealRangeInCenterIfOutsideViewport(range);
    editor.focus();
  }
  function find(items, index, reveal) {
    if (!active || frame.hidden) return;
    const ranges = items.map(({ start, end }, i) => ({
      range: engine.monaco.Range.fromPositions(active.model.getPositionAt(start), active.model.getPositionAt(end)),
      options: { inlineClassName: i === index ? 'studio-current' : 'studio-match' }
    }));
    matches.set(ranges);
    if (reveal && ranges[index]) engine.editor.revealRangeInCenter(ranges[index].range);
  }
  function connect() {
    frame.hidden = true;
    frame.classList.remove('preparing');
    $('code').moveBefore(frame, null);
    engine = frame.contentWindow.studio;
    if (!engine) return;
    const { editor, monaco } = engine;
    window.connectLanguageEditor(engine, models);
    marks = editor.createDecorationsCollection();
    matches = editor.createDecorationsCollection();
    const live = () => !syncing && !frame.hidden && active && active.buffer === fileBuffers.get(currentFile);
    function cursor() {
      if (!live()) return;
      const selection = editor.getSelection();
      input.setSelectionRange(active.model.getOffsetAt(selection.getStartPosition()), active.model.getOffsetAt(selection.getEndPosition()));
    }
    editor.onDidChangeCursorSelection(cursor);
    editor.onDidChangeModelContent(() => {
      if (!live()) return;
      if (input.readOnly) { editorStatus(); return; }
      input.value = active.model.getValue();
      cursor();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    editor.onMouseDown(({ target, event }) => {
      if (!live() || !target.position || !event.leftButton) return;
      if (target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) {
        if (!window.editorGutter.supportsBreakpoints($('code').dataset.language)) return;
        editorBreakpoints.toggle(info.root, currentFile, target.position.lineNumber);
        editorStatus();
      } else if ((event.metaKey || event.ctrlKey) && target.type === monaco.editor.MouseTargetType.CONTENT_TEXT) {
        editor.setPosition(target.position);
        cursor();
        input.dispatchEvent(new MouseEvent('click', { ctrlKey: true }));
      }
    });
    frame.contentWindow.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyX") { event.preventDefault(); event.stopPropagation(); if ($("extensions-panel").hidden) $("extensions-toggle").click(); else $("ext-query").focus(); return; }
      const shortcut = event.ctrlKey || event.metaKey;
      if (shortcut && ['s', 'f'].includes(event.key.toLowerCase()) ||
          event.key === 'F12' || event.altKey && event.key === 'ArrowLeft' ||
          event.key === 'Escape' && !$('editor-find').hidden) {
        event.preventDefault();
        event.stopPropagation();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: event.key, ctrlKey: event.ctrlKey,
          metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, bubbles: true }));
      }
    }, true);
    if (currentFile) editorStatus();
  }
  window.codeEditor = {
    render, select, find, prune,
    get visible() { return !!engine && !frame.hidden; },
    focus() { if (engine && !frame.hidden) engine.editor.focus(); else input.focus(); },
    scroll() { return !engine || frame.hidden ? input.scrollTop : engine.editor.getScrollTop(); },
    lock(readOnly) { if (engine && engine.editor.getRawOptions().readOnly !== readOnly) engine.editor.updateOptions({ readOnly }); }
  };
  if (new URLSearchParams(location.search).get('editor') === 'legacy') return;
  frame.addEventListener('studio-ready', connect, { once: true });
  frame.hidden = false;
  frame.src = 'editor.html';
})();
