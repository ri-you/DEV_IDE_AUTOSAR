/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Parse proposed contents without writing or executing repository code.
const path = require('node:path');
const ts = require('typescript');
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const HTML = /\.html?$/i;
const kind = name => /\.tsx$/i.test(name) ? ts.ScriptKind.TSX : /\.jsx$/i.test(name) ? ts.ScriptKind.JSX : /\.[cm]?ts$/i.test(name) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
function source(name, text) { return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, kind(name)); }
function syntax(name, text) {
  if (/\.json$/i.test(name)) {
    if (/(?:^|\/)(?:tsconfig[^/]*|jsconfig)\.json$/i.test(name)) {
      const error = ts.parseConfigFileTextToJson(name, text).error;
      return error ? [{ code: error.code, line: 1, message: ts.flattenDiagnosticMessageText(error.messageText, ' ') }] : [];
    }
    try { JSON.parse(text); return []; } catch (error) { return [{ code: 'json', line: 1, message: error.message.replace(/ at position \d+.*$/, '').replace(/ \(line \d+ column \d+\).*$/, '') }]; }
  }
  if (!CODE.test(name)) return [];
  const file = source(name, text);
  const program = ts.createProgram([name], { noLib: true, noResolve: true, allowJs: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext }, {
    getSourceFile: requested => requested === name ? file : undefined, getDefaultLibFileName: () => '', writeFile() {},
    getCurrentDirectory: () => '/', getDirectories: () => [], fileExists: requested => requested === name,
    readFile: requested => requested === name ? text : undefined, getCanonicalFileName: value => value, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n'
  });
  return program.getSyntacticDiagnostics(file).map(error => ({ code: error.code, line: file.getLineAndCharacterOfPosition(error.start || 0).line + 1, message: ts.flattenDiagnosticMessageText(error.messageText, ' ') }));
}
function page(text) {
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  const scripts = [], ids = new Set();
  const markup = text.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_tag, attrs, content) => {
    const src = attrs.match(/(?:^|\s)src\s*=\s*(['"])(.*?)\1/i);
    if (src) scripts.push({ src: src[2] });
    else if (!/\btype\s*=\s*(['"])(?:application\/(?:ld\+)?json|importmap)\1/i.test(attrs)) scripts.push({ content });
    return '';
  });
  for (const tag of markup.match(/<[a-z][^>]*>/gi) || []) {
    const id = tag.match(/\sid\s*=\s*(?:(["'])(.*?)\1|([^\s>]+))/i);
    if (id) ids.add(id[2] ?? id[3]);
  }
  return { ids, scripts };
}
function localModule(owner, specifier, files) {
  if (!specifier || /^(?:[a-z]+:|\/\/|#)/i.test(specifier)) return null;
  let name;
  try { name = decodeURIComponent(specifier.split(/[?#]/)[0]); } catch { return null; }
  name = path.posix.normalize(name.startsWith('/') ? name.slice(1) : path.posix.join(path.posix.dirname(owner), name));
  if (name.startsWith('../')) return null;
  return [name, ...['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '/index.js', '/index.ts'].map(ext => name + ext)].find(candidate => files.has(candidate)) || null;
}
function consumers(owner, parsed, files) {
  const result = new Map(), queue = [];
  for (const script of parsed.scripts) {
    if (script.src) { const name = localModule(owner, script.src, files); if (name) queue.push(name); }
    else result.set(`${owner}#inline-${result.size}`, script.content);
  }
  while (queue.length && result.size < 256) {
    const name = queue.shift(); if (result.has(name)) continue;
    const text = files.get(name); result.set(name, text);
    for (const match of text.matchAll(/(?:\b(?:import|export)\s+(?:[^;\n]*?\s+from\s*)?|\b(?:import|require)\s*\()\s*['"]([^'"]+)['"]/g)) {
      if (!match[1].startsWith('.')) continue;
      const dependency = localModule(name, match[1], files); if (dependency) queue.push(dependency);
    }
  }
  return result;
}
function domReferences(name, text, ids, aliases) {
  const file = source(name, text), hits = [];
  function lookup(node) {
    if (!ts.isCallExpression(node) || !node.arguments.length || !ts.isStringLiteralLike(node.arguments[0])) return null;
    const callee = node.expression, value = node.arguments[0].text;
    if (ts.isIdentifier(callee) && aliases.has(callee.text)) return value;
    if (ts.isPropertyAccessExpression(callee) && callee.expression.getText(file) === 'document') {
      if (callee.name.text === 'getElementById') return value;
      if (callee.name.text === 'querySelector' && /^#[\w-]+$/.test(value)) return value.slice(1);
    }
    return null;
  }
  function provesPresent(node, id) {
    if (lookup(node) === id) return true;
    if (ts.isParenthesizedExpression(node)) return provesPresent(node.expression, id);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return provesPresent(node.left, id) || provesPresent(node.right, id);
    return false;
  }
  function guarded(node, id) {
    let child = node;
    for (let parent = node.parent; parent && !ts.isFunctionLike(parent); child = parent, parent = parent.parent) {
      if (ts.isIfStatement(parent) && child === parent.thenStatement && provesPresent(parent.expression, id)) return true;
      if (ts.isConditionalExpression(parent) && child === parent.whenTrue && provesPresent(parent.condition, id)) return true;
      if (ts.isBinaryExpression(parent) && child === parent.right && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && provesPresent(parent.left, id)) return true;
    }
    return false;
  }
  function visit(node) {
    const id = lookup(node);
    if (id && ids.has(id)) {
      let target = node;
      while (ts.isParenthesizedExpression(target.parent) || ts.isNonNullExpression(target.parent)) target = target.parent;
      const parent = target.parent;
      if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && !parent.questionDotToken && !guarded(node, id)) hits.push({ id, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
    }
    ts.forEachChild(node, visit);
  }
  visit(file); return hits;
}
function validateChanges(project, pending) {
  const files = new Map([...project.files].map(([name, file]) => [name, file.text]));
  for (const change of pending.changes) files.set(change.path, change.after);
  const findings = [], checked = [], syntaxDebt = [];
  for (const change of pending.changes) {
    if (!CODE.test(change.path) && !/\.json$/i.test(change.path)) continue;
    checked.push(change.path);
    const existing = new Map();
    for (const error of change.before === null ? [] : syntax(change.path, change.before)) { const key = `${error.code}:${error.message}`; existing.set(key, (existing.get(key) || 0) + 1); }
    const afterErrors = syntax(change.path, change.after);
    if (afterErrors.length) syntaxDebt.push(change.path);
    for (const error of afterErrors) {
      const key = `${error.code}:${error.message}`, count = existing.get(key) || 0;
      if (count) { existing.set(key, count - 1); continue; }
      findings.push({ kind: 'syntax', path: change.path, line: error.line, message: error.message });
    }
  }
  for (const change of pending.changes.filter(change => HTML.test(change.path) && change.before !== null)) {
    const before = page(change.before), after = page(change.after), removed = new Set([...before.ids].filter(id => !after.ids.has(id)));
    if (!removed.size) continue;
    checked.push(change.path);
    const scripts = consumers(change.path, after, files), aliases = new Set();
    for (const text of scripts.values()) for (const match of text.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:\(\s*)?[$\w]+\s*\)?\s*=>\s*document\.getElementById\s*\(/g)) aliases.add(match[1]);
    for (const [name, text] of scripts) {
      if (![...removed].some(id => text.includes(id))) continue;
      const actualPath = name.split('#inline-')[0];
      for (const hit of domReferences(actualPath, text, removed, aliases)) {
        findings.push({ kind: 'dom-reference', path: actualPath, line: hit.line, id: hit.id, relatedPath: change.path,
          message: `${change.path} 删除了元素 #${hit.id}，但 ${actualPath}:${hit.line} 仍直接访问它的属性或方法；请清理关联引用，或在元素缺失时安全处理。` });
      }
    }
  }
  return { checked: [...new Set(checked)], findings: findings.slice(0, 40), syntaxDebt, scope: 'syntax-and-removed-dom-references' };
}
module.exports = { validateChanges };
