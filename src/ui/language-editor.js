/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// LSP and Monaco both count UTF-16 units. Only line and column origins differ.
window.connectLanguageEditor = ({ editor, monaco }, models) => {
  const { languages, Range, MarkerSeverity } = monaco;
  const range = r => new Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
  const edit = e => ({ range: range(e.range), text: e.newText });
  const doc = value => typeof value === 'string' ? value : value?.value || '';
  const ids = ['java','kotlin','python','javascript','javascriptreact','typescript','typescriptreact','c','cpp','objective-c','objective-cpp','go','rust','swift'];
  const owner = model => 'studio.' + model.getLanguageId();
  const markers = (model, items) => monaco.editor.setModelMarkers(model, owner(model), items);
  const severity = [0, MarkerSeverity.Error, MarkerSeverity.Warning, MarkerSeverity.Info, MarkerSeverity.Hint];
  const kinds = ['', 'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface',
    'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference',
    'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'];
  api.onCodeDiagnostics(event => {
    const entry = models.get(event.path);
    if (info?.root !== event.root || !entry || entry.buffer.text !== event.text || entry.model.isDisposed()) return;
    markers(entry.model, event.diagnostics.map(d => ({
      ...range(d.range), severity: severity[d.severity] || MarkerSeverity.Error, source: event.label, message: d.message
    })));
  });
  editor.onDidChangeModelContent(() => {
    const model = editor.getModel();
    if (model) markers(model, []);
  });
  window.addEventListener('project-runtime-changed', () => {
    for (const { model } of models.values()) markers(model, []);
  });
  async function request(kind, model, position, cancellation, extra = {}) {
    const path = currentFile, root = info?.root;
    if (!window.languageServices.detect(path) || !root || models.get(path)?.model !== model || editor.getModel() !== model || model.isDisposed()) return;
    const version = model.getVersionId();
    if (kind === 'completion') await new Promise(resolve => setTimeout(resolve, 65));
    const stale = () => cancellation?.isCancellationRequested || model.isDisposed() || version !== model.getVersionId()
      || editor.getModel() !== model || path !== currentFile || root !== info?.root;
    if (stale()) return;
    try {
      const result = await api.codeAssist({ root, path, kind, documents: window.codeNavigation.documents(),
        position: { line: position.lineNumber - 1, character: position.column - 1 }, ...extra });
      if (!stale()) return result;
    } catch (error) {
      if (!stale() && kind === 'formatting') notify(error.message, true);
    }
  }
  const contexts = new WeakMap();
  languages.registerCompletionItemProvider(ids, {
    triggerCharacters: ['.', '@', ':'],
    async provideCompletionItems(model, position, _context, token) {
      const result = await request('completion', model, position, token);
      if (!result) return;
      const word = model.getWordUntilPosition(position);
      const fallback = new Range(position.lineNumber, word.startColumn, position.lineNumber, position.column);
      return { incomplete: result.isIncomplete, suggestions: result.items.map(item => {
        const change = item.textEdit;
        const suggestion = {
          label: item.label, detail: item.detail, documentation: doc(item.documentation),
          kind: languages.CompletionItemKind[kinds[item.kind]] ?? languages.CompletionItemKind.Text,
          insertText: change?.newText ?? item.insertText ?? item.label,
          insertTextRules: item.insertTextFormat === 2 ? languages.CompletionItemInsertTextRule.InsertAsSnippet : 0,
          range: change?.range ? range(change.range) : change?.replace ? range(change.replace) : fallback,
          filterText: item.filterText, sortText: item.sortText, additionalTextEdits: item.additionalTextEdits?.map(edit)
        };
        contexts.set(suggestion, { model, position, token: item.token, version: model.getVersionId() });
        return suggestion;
      }) };
    },
    async resolveCompletionItem(item, token) {
      const ctx = contexts.get(item);
      if (!ctx?.token || ctx.model.isDisposed() || ctx.model.getVersionId() !== ctx.version) return item;
      const resolved = await request('resolve', ctx.model, ctx.position, token, { token: ctx.token });
      if (resolved?.additionalTextEdits) item.additionalTextEdits = resolved.additionalTextEdits.map(edit);
      if (resolved?.documentation) item.documentation = doc(resolved.documentation);
      if (resolved?.detail) item.detail = resolved.detail;
      return item;
    }
  });
  languages.registerHoverProvider(ids, {
    async provideHover(model, position, token) {
      const result = await request('hover', model, position, token);
      if (!result?.contents) return;
      const contents = [].concat(result.contents).map(doc).filter(Boolean).map(value => ({ value, isTrusted: false }));
      return { contents, range: result.range && range(result.range) };
    }
  });
  languages.registerSignatureHelpProvider(ids, {
    signatureHelpTriggerCharacters: ['(', ','],
    async provideSignatureHelp(model, position, token) {
      const result = await request('signatureHelp', model, position, token);
      if (!result?.signatures?.length) return;
      return { dispose() {}, value: {
        activeParameter: result.activeParameter ?? 0, activeSignature: result.activeSignature ?? 0,
        signatures: result.signatures.map(s => ({ label: s.label, documentation: doc(s.documentation),
          parameters: (s.parameters || []).map(p => ({ label: p.label, documentation: doc(p.documentation) })) }))
      } };
    }
  });
  languages.registerDocumentFormattingEditProvider(ids, {
    displayName: 'Language Server',
    async provideDocumentFormattingEdits(model, options, token) {
      if (running || writing) return [];
      const edits = await request('formatting', model, { lineNumber: 1, column: 1 }, token,
        { tabSize: options.tabSize, insertSpaces: options.insertSpaces });
      return running || writing ? [] : edits?.map(edit) || [];
    }
  });
};
