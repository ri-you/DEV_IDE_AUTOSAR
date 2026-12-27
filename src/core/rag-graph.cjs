/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path').posix;
const sax = require('sax');
const { setImmediate: yieldThread } = require('node:timers/promises');

const GRAPH_VERSION = 2;
const SEMANTIC_FILE_LIMIT = 300;
const REFERENCE_EDGE_LIMIT = 20000;
const SIMILARITY_THRESHOLD = 0.8;
const fileId = name => `file:${name}`;
const directoryId = name => `dir:${name}`;

function resolveReference(source, reference, files) {
  let value = reference.trim().replace(/^<|>$/g, '').split(/[?#]/)[0];
  try { value = decodeURIComponent(value); } catch { return null; }
  if (!value || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(value) || value.includes('\0')) return null;
  value = value.replace(/\\/g, '/');
  const candidate = path.normalize(value.startsWith('/') ? value.slice(1) : path.join(path.dirname(source), value));
  if (candidate === '..' || candidate.startsWith('../')) return null;
  const possibilities = [candidate];
  if (!path.extname(candidate)) for (const extension of ['.md', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.json', '.py']) possibilities.push(candidate + extension, `${candidate}/index${extension}`);
  // A reference with several possible targets is ambiguous, so do not invent
  // an edge (for example, both util.js and util.ts in the same directory).
  if (files.has(candidate)) return candidate;
  const matches = possibilities.filter(name => files.has(name));
  return matches.length === 1 ? matches[0] : null;
}

function textReferences(file, files) {
  const references = [];
  const patterns = [];
  if (/\.(?:md|mdx|html?|txt)$/i.test(file.path)) {
    patterns.push({ type: 'document-link', regex: /\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+[^)]*)?\)|^\s*\[[^\]]+\]:\s*(<[^>]+>|\S+)|\b(?:href|src)\s*=\s*["']([^"']+)["']/gmi });
  }
  if (/\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(file.path)) {
    patterns.push({ type: 'relative-import', regex: /\b(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s*)["'](\.{1,2}\/[^"']+)["']/g });
  }
  if (/\.(?:c|cpp|cc|h|hpp|m|mm)$/i.test(file.path)) patterns.push({ type: 'include', regex: /^\s*#\s*include\s*"([^"]+)"/gm });
  for (const { type, regex } of patterns) for (const match of file.text.matchAll(regex)) {
    const reference = match.slice(1).find(Boolean);
    const target = resolveReference(file.path, reference, files);
    if (target && target !== file.path) references.push({ target, evidence: { type, line: file.text.slice(0, match.index).split('\n').length, text: match[0].slice(0, 180) } });
    if (references.length >= 1000) return references;
  }
  return references;
}

function arxmlReferences(file) {
  const definitions = [], references = [], stack = [];
  const parser = sax.parser(true, { trim: false });
  parser.onopentag = node => stack.push({ tag: node.name.split(':').at(-1), name: '', text: '', line: parser.line + 1 });
  parser.ontext = parser.oncdata = text => {
    const frame = stack.at(-1);
    if (frame && (frame.tag === 'SHORT-NAME' || /-T?REF$/.test(frame.tag))) frame.text = (frame.text + text).slice(0, 2000);
  };
  parser.onclosetag = () => {
    const frame = stack.pop();
    if (frame.tag === 'SHORT-NAME' && stack.length) stack.at(-1).name = frame.text.trim();
    if (frame.name) definitions.push('/' + [...stack.map(item => item.name), frame.name].filter(Boolean).join('/'));
    if (/-T?REF$/.test(frame.tag) && frame.text.trim().startsWith('/')) references.push({ target: frame.text.trim(), evidence: { type: 'arxml-reference', line: frame.line, text: `${frame.tag}: ${frame.text.trim()}`.slice(0, 180) } });
  };
  try { parser.write(file.text).close(); return { definitions, references }; }
  catch { return { definitions: [], references: [] }; }
}

function cosine(first, second) {
  if (!first || !second || first.length !== second.length) return 0;
  let dot = 0, a = 0, b = 0;
  for (let index = 0; index < first.length; index++) { dot += first[index] * second[index]; a += first[index] ** 2; b += second[index] ** 2; }
  return a && b ? Math.max(-1, Math.min(1, dot / Math.sqrt(a * b))) : 0;
}

async function buildRagGraph(project, table, { signal, fingerprint = '' } = {}) {
  const files = [...project.files.values()].sort((a, b) => a.path.localeCompare(b.path));
  const names = new Set(files.map(file => file.path));
  const profiles = new Map(files.map(file => [file.path, { chunks: 0, sum: null, firstLine: Infinity, excerpt: '', sections: new Map(), category: '', documentTitle: '' }]));
  const semanticNames = new Set(files.slice(0, SEMANTIC_FILE_LIMIT).map(file => file.path));
  // Stream vector records instead of loading the entire vector table into JS.
  if (table) for await (const batch of table.query().select(['path', 'vector', 'content', 'startLine', 'startPage', 'section', 'sectionId', 'category', 'documentTitle'])) {
    signal?.throwIfAborted();
    for (const row of batch.toArray()) {
      const profile = profiles.get(row.path);
      if (!profile) continue;
      profile.chunks++;
      profile.category = row.category || ''; profile.documentTitle = row.documentTitle || '';
      if (row.section) {
        const key = row.sectionId || row.section;
        const section = profile.sections.get(key) || { title: row.section, startLine: row.startLine, startPage: row.startPage, chunks: 0 };
        section.chunks++; profile.sections.set(key, section);
      }
      if (row.startLine < profile.firstLine) { profile.firstLine = row.startLine; profile.excerpt = String(row.content).slice(0, 260); }
      if (!semanticNames.has(row.path)) continue;
      const vector = Array.from(row.vector);
      const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
      if (!norm || vector.some(value => !Number.isFinite(value))) continue;
      profile.sum ||= new Float64Array(vector.length);
      if (profile.sum.length !== vector.length) continue;
      for (let index = 0; index < vector.length; index++) profile.sum[index] += vector[index] / norm;
    }
    await yieldThread();
  }
  const nodes = new Map([[directoryId(''), { id: directoryId(''), kind: 'directory', path: '', label: '资料库', parent: null }]]);
  const edges = [], explicit = new Map(), xml = new Map(), symbols = new Map();
  const addReference = (source, target, evidence) => {
    const key = `${source}\0${target}`;
    if (explicit.has(key)) { if (explicit.get(key).evidence.length < 3) explicit.get(key).evidence.push(evidence); return; }
    if (explicit.size >= REFERENCE_EDGE_LIMIT) return;
    explicit.set(key, { source: fileId(source), target: fileId(target), kind: 'reference', evidence: [evidence] });
  };
  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted();
    let parent = '';
    for (const name of file.path.split('/').slice(0, -1)) {
      const folder = parent ? `${parent}/${name}` : name;
      if (!nodes.has(directoryId(folder))) {
        nodes.set(directoryId(folder), { id: directoryId(folder), kind: 'directory', path: folder, label: name, parent: directoryId(parent) });
        edges.push({ source: directoryId(parent), target: directoryId(folder), kind: 'contains' });
      }
      parent = folder;
    }
    const profile = profiles.get(file.path);
    nodes.set(fileId(file.path), { id: fileId(file.path), kind: 'file', path: file.path, label: path.basename(file.path), parent: directoryId(parent), chunks: profile.chunks, excerpt: profile.excerpt, startLine: Number.isFinite(profile.firstLine) ? profile.firstLine : 1, category: profile.category, documentTitle: profile.documentTitle, sectionCount: profile.sections.size, sections: [...profile.sections.values()].sort((a, b) => a.startLine - b.startLine).slice(0, 100) });
    edges.push({ source: directoryId(parent), target: fileId(file.path), kind: 'contains' });
    for (const reference of textReferences(file, names)) addReference(file.path, reference.target, reference.evidence);
    if (/\.arxml$/i.test(file.path)) {
      const parsed = arxmlReferences(file); xml.set(file.path, parsed);
      for (const name of parsed.definitions) {
        if (!symbols.has(name)) symbols.set(name, new Set());
        symbols.get(name).add(file.path);
      }
    }
    if (index % 32 === 0) await yieldThread();
  }
  for (const [source, parsed] of xml) for (const reference of parsed.references) {
    const targets = symbols.get(reference.target);
    if (targets?.size === 1) { const [target] = targets; if (source !== target) addReference(source, target, reference.evidence); }
  }
  edges.push(...explicit.values());
  const semanticFiles = files.filter(file => semanticNames.has(file.path) && profiles.get(file.path).sum);
  const semanticEdges = new Map();
  for (let first = 0; first < semanticFiles.length; first++) {
    signal?.throwIfAborted();
    const source = semanticFiles[first].path, related = [];
    for (let second = 0; second < semanticFiles.length; second++) {
      if (first === second) continue;
      const target = semanticFiles[second].path;
      const score = cosine(profiles.get(source).sum, profiles.get(target).sum);
      if (score >= SIMILARITY_THRESHOLD) related.push({ target, score });
    }
    for (const item of related.sort((a, b) => b.score - a.score).slice(0, 3)) {
      const pair = [source, item.target].sort();
      const key = pair.join('\0');
      if (!semanticEdges.has(key)) semanticEdges.set(key, { source: fileId(pair[0]), target: fileId(pair[1]), kind: 'similar', score: Number(item.score.toFixed(4)), evidence: [{ type: 'file-centroid-cosine' }] });
    }
    if (first % 16 === 0) await yieldThread();
  }
  edges.push(...semanticEdges.values());
  return { version: GRAPH_VERSION, fingerprint, generatedAt: new Date().toISOString(), nodes: [...nodes.values()], edges,
    stats: { files: files.length, directories: nodes.size - files.length, chunks: [...profiles.values()].reduce((sum, value) => sum + value.chunks, 0), references: explicit.size, similar: semanticEdges.size, semanticFiles: semanticFiles.length, semanticFileLimit: SEMANTIC_FILE_LIMIT, similarityThreshold: SIMILARITY_THRESHOLD, referencesLimited: explicit.size >= REFERENCE_EDGE_LIMIT } };
}

module.exports = { GRAPH_VERSION, SEMANTIC_FILE_LIMIT, buildRagGraph, resolveReference, textReferences, arxmlReferences, cosine };
