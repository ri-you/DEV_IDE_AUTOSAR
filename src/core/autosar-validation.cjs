/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const sax = require('sax');

const AUTOSAR_NAMESPACE = 'http://autosar.org/schema/r4.0';
const localName = name => String(name || '').split(':').at(-1).toUpperCase();
const referenceTag = tag => /(?:-REF|-TREF)$/.test(tag);
const issue = (severity, code, message, file, line = 1, target = '') => ({ severity, code, message, file, line, target });

function targetMatches(dest, tag) {
  if (!dest || dest === tag) return true;
  if (dest === 'APPLICATION-DATA-TYPE') return /^APPLICATION-(?:PRIMITIVE|RECORD|ARRAY|DEFERRED)-DATA-TYPE$/.test(tag);
  if (dest === 'PORT-INTERFACE') return /-INTERFACE$/.test(tag);
  if (dest === 'SW-COMPONENT-TYPE') return /-SW-COMPONENT-TYPE$/.test(tag);
  if (dest === 'PORT-PROTOTYPE') return /^(?:P|R|PR)-PORT-PROTOTYPE$/.test(tag);
  if (dest === 'DATA-TYPE') return /-DATA-TYPE$/.test(tag);
  if (dest === 'IMPLEMENTATION-DATA-TYPE' || dest === 'SW-BASE-TYPE' || dest === 'UNIT' || dest === 'COMPU-METHOD' || dest === 'DATA-CONSTR') return false;
  if (/^(?:P|R|PR)-PORT-PROTOTYPE$/.test(dest) || /-INTERFACE$/.test(dest) || /-SW-COMPONENT-TYPE$/.test(dest) || /-DATA-TYPE$/.test(dest)) return false;
  return true;
}

function inspectFile(file) {
  const text = String(file.text || ''), nodes = [], references = [], issues = [];
  const stack = [], parser = sax.parser(true, { xmlns: true, position: true, trim: false });
  let root = null, invalid = false;
  parser.onopentag = tag => {
    const name = localName(tag.local || tag.name), parent = stack.at(-1) || null;
    const frame = { tag: name, parent, file: file.path, line: parser.line + 1, shortName: '', text: '', dest: '', path: '' };
    if (!root) root = { tag: name, namespace: tag.uri || '', schema: '' };
    for (const attribute of Object.values(tag.attributes || {})) {
      const attributeName = localName(attribute.local || attribute.name);
      if (attributeName === 'DEST') frame.dest = String(attribute.value || '').toUpperCase();
      if (stack.length === 0 && attributeName === 'SCHEMALOCATION') root.schema = String(attribute.value || '');
    }
    stack.push(frame);
  };
  const appendText = value => { const frame = stack.at(-1); if (frame && (frame.tag === 'SHORT-NAME' || referenceTag(frame.tag))) frame.text += value; };
  parser.ontext = appendText; parser.oncdata = appendText;
  parser.onclosetag = () => {
    const frame = stack.pop(); if (!frame) return;
    if (frame.tag === 'SHORT-NAME' && frame.parent) frame.parent.shortName = frame.text.trim();
    else if (referenceTag(frame.tag)) {
      const target = frame.text.trim();
      if (target.startsWith('/')) references.push({ ...frame, target });
    } else if (frame.shortName) nodes.push(frame);
  };
  parser.onerror = error => {
    if (!invalid) issues.push(issue('error', 'xml-syntax', `XML 结构错误：${String(error.message || error).split('\n')[0]}`, file.path, parser.line + 1));
    invalid = true;
    parser.error = null;
    parser.resume();
  };
  try { parser.write(text).close(); }
  catch (error) {
    if (!invalid) issues.push(issue('error', 'xml-syntax', `XML 结构错误：${String(error.message || error).split('\n')[0]}`, file.path, parser.line + 1));
    invalid = true;
  }
  if (!root || root.tag !== 'AUTOSAR') issues.push(issue('error', 'root', '根元素应为 AUTOSAR。', file.path));
  if (root?.namespace && root.namespace !== AUTOSAR_NAMESPACE) issues.push(issue('warning', 'namespace', `AUTOSAR 命名空间不常见：${root.namespace}`, file.path));
  return { file: file.path, root, nodes: invalid ? [] : nodes, references: invalid ? [] : references, issues, invalid };
}

function validateAutosarProject(files) {
  const inspected = files.map(inspectFile), issues = inspected.flatMap(item => item.issues), definitions = new Map();
  const pathFor = frame => {
    if (!frame) return '';
    if (frame.path) return frame.path;
    const parent = pathFor(frame.parent);
    frame.path = frame.shortName ? `${parent}/${frame.shortName}` : parent;
    return frame.path;
  };
  for (const file of inspected) for (const node of file.nodes) {
    const name = pathFor(node);
    if (!name) continue;
    const existing = definitions.get(name);
    if (existing && node.tag !== 'AR-PACKAGE') issues.push(issue('error', 'duplicate', `重复定义 ${name}；首次定义位于 ${existing.file}:${existing.line}。`, node.file, node.line, name));
    else definitions.set(name, node);
  }
  for (const file of inspected) for (const ref of file.references) {
    const target = definitions.get(ref.target);
    if (!target) issues.push(issue('warning', 'missing-reference', `未找到引用 ${ref.target}（${ref.tag}）；若来自未导入的外部 ARXML，请将其加入项目。`, ref.file, ref.line, ref.target));
    else if (!targetMatches(ref.dest, target.tag)) issues.push(issue('error', 'reference-type', `${ref.tag} 的 DEST=${ref.dest}，但 ${ref.target} 实际为 ${target.tag}。`, ref.file, ref.line, ref.target));
  }
  const schemaFiles = new Map();
  for (const file of inspected) {
    const declaration = file.root?.schema.trim();
    if (!declaration) continue;
    const tokens = declaration.split(/\s+/), schemaName = tokens.at(-1)?.split(/[\\/]/).at(-1) || '';
    if (schemaName) {
      if (schemaFiles.size && !schemaFiles.has(schemaName)) issues.push(issue('warning', 'schema-version', `Schema 文件 ${schemaName} 与工程中其他 ARXML 声明不一致。`, file.file));
      schemaFiles.set(schemaName, (schemaFiles.get(schemaName) || 0) + 1);
    }
  }
  issues.sort((a, b) => ({ error: 0, warning: 1 }[a.severity] - { error: 0, warning: 1 }[b.severity]) || a.file.localeCompare(b.file) || a.line - b.line);
  return {
    files: inspected.length,
    schema: [...schemaFiles.keys()],
    counts: { errors: issues.filter(item => item.severity === 'error').length, warnings: issues.filter(item => item.severity === 'warning').length },
    issues,
    scope: 'XML 结构、项目内引用、DEST 类型、重复定义与 Schema 声明一致性；未执行 AUTOSAR XSD 或全部语义约束校验。'
  };
}

module.exports = { validateAutosarProject };
