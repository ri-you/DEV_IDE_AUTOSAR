/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const assistCapabilities = {
  completion: { completionItem: { snippetSupport: true, documentationFormat: ['plaintext'],
    resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } } },
  publishDiagnostics: { versionSupport: true }, hover: { contentFormat: ['plaintext'] },
  signatureHelp: { signatureInformation: { documentationFormat: ['plaintext'] } },
  formatting: {}
};
function diagnostics(service, params) {
  const doc = service.documents.get(params.uri);
  if (!doc || (params.version != null && params.version !== doc.version)) return;
  service.onDiagnostics?.({ path: doc.path, text: doc.text, diagnostics: (params.diagnostics || []).slice(0, 500)
    .map(({ range, message, severity }) => ({ range, message, severity })) });
}
async function assist(project, { kind, documents, path: relative, position, token, tabSize, insertSpaces }) {
  const uri = pathToFileURL(path.join(this.root, relative)).href;
  const run = async () => {
    if (kind === 'resolve') {
      const saved = this.completions.get(token);
      if (!saved || saved.uri !== uri || this.documents.get(uri) !== saved.doc) return null;
      return this.client.request('completionItem/resolve', saved.item, 7000);
    }
    await this.syncNow(project, documents);
    const capability = { completion: 'completionProvider', hover: 'hoverProvider', signatureHelp: 'signatureHelpProvider', formatting: 'documentFormattingProvider' }[kind];
    if (!this.capabilities[capability]) return null;
    const params = { textDocument: { uri } };
    if (kind === 'formatting') params.options = { tabSize: Math.min(16, Math.max(1, Number(tabSize) || 2)), insertSpaces: !!insertSpaces };
    else params.position = position;
    const pending = this.client.request('textDocument/' + kind, params, 10000);
    return { pending, doc: this.documents.get(uri) };
  };
  // Serialize document updates, without blocking newer keystrokes on LSP responses.
  const task = this.queue.then(run);
  this.queue = task.then(() => {}, () => {});
  const request = await task;
  if (!request || kind === 'resolve') return request;
  const result = await request.pending;
  if (this.documents.get(uri) !== request.doc) return null;
  if (kind !== 'completion' || !result) return result;
  const items = Array.isArray(result) ? result : result.items;
  // Some servers return thousands of unfiltered candidates for each prefix.
  const prefix = request.doc.text.split('\n')[position.line]?.slice(0, position.character).match(/[\w$]+$/)?.[0]?.toLowerCase();
  if (prefix && items.length > 150) {
    const score = item => (item.filterText || item.label).toLowerCase().startsWith(prefix) ? 0 : 1;
    items.sort((a,b) => score(a) - score(b));
  }
  this.completions.clear();
  return { isIncomplete: result.isIncomplete || items.length > 150, items: items.slice(0, 150).map(item => {
    const token = this.capabilities.completionProvider?.resolveProvider ? crypto.randomUUID() : undefined;
    if (token) this.completions.set(token, { item, uri, doc: request.doc });
    const { data, command, ...fields } = item;
    return { ...fields, token };
  }) };
}
module.exports = { assist, assistCapabilities, diagnostics };
