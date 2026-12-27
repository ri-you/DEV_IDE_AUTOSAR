/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildRagGraph, resolveReference, arxmlReferences, SEMANTIC_FILE_LIMIT } = require('../src/core/rag-graph.cjs');
const { projectGraph, displayEdges, edgePath, NODE_WIDTH, NODE_HEIGHT } = require('../src/ui/rag-graph-model.js');
const { RagIndex, validateConfig } = require('../src/core/rag.cjs');
const { Project } = require('../src/core/project.cjs');

function project(records) { return { files: new Map(Object.entries(records).map(([name, text]) => [name, { path: name, text }])) }; }
function vectorTable(records) {
  return { query: () => ({ select: () => ({ async *[Symbol.asyncIterator]() { yield { toArray: () => records }; } }) }) };
}
const record = (name, vector) => ({ path: name, vector, content: `${name} 原文片段`, startLine: 3 });

test('graph distinguishes source references, folder membership, and vector similarity with evidence', async () => {
  const source = project({ 'guide.md': '# Guide\n[Design](docs/design.md)\n[remote](https://example.com)\n[missing](missing.md)', 'docs/design.md': 'Architecture details', 'src/main.js': "import { value } from './util';", 'src/util.js': 'export const value = 1;', 'other.md': 'Other topic' });
  const rows = [record('guide.md', [1, 0]), record('docs/design.md', [0.99, 0.01]), record('src/main.js', [0, 1]), record('src/util.js', [0, -1]), record('other.md', [-1, 0])];
  const graph = await buildRagGraph(source, vectorTable(rows));
  assert.equal(graph.stats.files, 5); assert.equal(graph.stats.chunks, 5);
  assert.equal(graph.stats.references, 2);
  const reference = graph.edges.find(edge => edge.source === 'file:guide.md' && edge.kind === 'reference');
  assert.equal(reference.target, 'file:docs/design.md');
  assert.equal(reference.evidence[0].line, 2);
  assert.match(reference.evidence[0].text, /docs\/design.md/);
  const similarity = graph.edges.find(edge => edge.kind === 'similar');
  assert.ok(similarity.score > 0.99); assert.equal(similarity.evidence[0].type, 'file-centroid-cosine');
  assert.ok(graph.edges.some(edge => edge.kind === 'contains' && edge.source === 'dir:docs' && edge.target === 'file:docs/design.md'));
  assert.ok(graph.nodes.find(node => node.id === 'file:guide.md').excerpt.includes('原文片段'));
  assert.ok(graph.edges.every(edge => graph.nodes.some(node => node.id === edge.source) && graph.nodes.some(node => node.id === edge.target)));
});

test('only resolvable references are linked; traversal, external URLs, missing and ambiguous imports are excluded', () => {
  const names = new Set(['src/a.js', 'src/util.ts', 'src/util.js', 'docs/说明.md']);
  assert.equal(resolveReference('src/a.js', './util', names), null);
  assert.equal(resolveReference('src/a.js', './util.ts', names), 'src/util.ts');
  assert.equal(resolveReference('readme.md', 'docs/%E8%AF%B4%E6%98%8E.md#intro', names), 'docs/说明.md');
  for (const value of ['../../outside.md', 'https://example.com/a.md', 'javascript:alert(1)', '#intro', 'file:///etc/passwd', 'missing.md']) assert.equal(resolveReference('src/a.js', value, names), null);
});

test('ARXML relationships resolve full logical names across files and skip ambiguous or invalid definitions', async () => {
  const wrap = body => `<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Vehicle</SHORT-NAME><ELEMENTS>${body}</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;
  const definitions = wrap('<SENDER-RECEIVER-INTERFACE><SHORT-NAME>Speed</SHORT-NAME></SENDER-RECEIVER-INTERFACE>');
  const source = project({ 'interface.arxml': definitions, 'component.arxml': wrap('<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>Dashboard</SHORT-NAME><PROVIDED-INTERFACE-TREF>/Vehicle/Speed</PROVIDED-INTERFACE-TREF></APPLICATION-SW-COMPONENT-TYPE>') });
  const graph = await buildRagGraph(source, null);
  const edge = graph.edges.find(item => item.kind === 'reference');
  assert.equal(edge.source, 'file:component.arxml'); assert.equal(edge.target, 'file:interface.arxml');
  assert.equal(edge.evidence[0].type, 'arxml-reference');
  source.files.set('duplicate.arxml', { path: 'duplicate.arxml', text: definitions });
  assert.equal((await buildRagGraph(source, null)).stats.references, 0);
  assert.deepEqual(arxmlReferences({ text: '<broken>', path: 'broken.arxml' }), { definitions: [], references: [] });
});

test('large graphs bound similarity work and rendering while search finds hidden files with ancestors', async () => {
  const entries = Object.fromEntries(Array.from({ length: SEMANTIC_FILE_LIMIT + 5 }, (_, index) => [`docs/file-${String(index).padStart(4, '0')}.md`, 'Document']));
  const source = project(entries);
  const graph = await buildRagGraph(source, vectorTable(Object.keys(entries).map(name => record(name, [1, 0]))));
  assert.equal(graph.stats.semanticFiles, SEMANTIC_FILE_LIMIT);
  const collapsed = new Set(['dir:docs']);
  const summary = projectGraph(graph, { collapsed });
  assert.equal(summary.nodes.length, 2);
  const expanded = projectGraph(graph, { collapsed: new Set(), limit: 20 });
  assert.equal(expanded.nodes.length, 20); assert.ok(expanded.hidden > 0);
  const result = projectGraph(graph, { collapsed, query: 'file-0304', limit: 20 });
  assert.ok(result.nodes.some(node => node.id === 'file:docs/file-0304.md'));
  assert.ok(result.nodes.some(node => node.id === 'dir:docs'));
  const noMatches = projectGraph(graph, { query: 'not-a-file' });
  assert.equal(noMatches.nodes.length, 0);
  const focusedFolder = projectGraph(graph, { collapsed, focusId: 'dir:docs' });
  assert.equal(focusedFolder.nodes.length, 2);
});

test('index automatically persists graph, reuses cached graph, and refreshes deleted references without a network', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rag-graph-index-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'docs'); await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'guide.md'), '# 指南\n\n请参阅[设计](design.md)。');
  await fs.writeFile(path.join(folder, 'design.md'), '# 设计\n\n这是车辆软件设计说明。');
  const source = new Project(folder); await source.scan();
  const index = new RagIndex(root, folder), config = validateConfig({ enabled: true, provider: 'builtin' });
  const previousFetch = global.fetch; global.fetch = () => { throw Error('关系图生成不应联网'); };
  t.after(() => { global.fetch = previousFetch; });
  const status = await index.index(source, config);
  assert.equal(status.graphReady, true, status.graphError);
  const graph = await index.readGraph();
  assert.equal(graph.stats.references, 1); assert.equal(graph.stats.files, 2);
  assert.equal((await new RagIndex(root, folder).readGraph()).fingerprint, graph.fingerprint);
  await index.index(source, config);
  assert.equal((await index.readGraph()).generatedAt, graph.generatedAt);
  await fs.unlink(path.join(folder, 'design.md')); await source.scan();
  assert.equal((await index.index(source, config)).graphReady, true);
  const updated = await index.readGraph();
  assert.equal(updated.stats.references, 0); assert.equal(updated.stats.files, 1);
  assert.notEqual(updated.fingerprint, graph.fingerprint);
  // Older installations have vectors but no graph. Updating an unchanged
  // library must regenerate the graph without rebuilding its embeddings.
  await fs.unlink(index.graphPath);
  assert.equal(await index.readGraph(), null);
  assert.equal((await index.index(source, config)).indexed, 0);
  assert.ok(await index.readGraph());
});

test('wide folder layouts use spaced grids and reserve non-overlapping bands for nested subtrees', () => {
  const nodes = [{ id: 'root', path: '', label: 'Root', parent: null, kind: 'directory' }, { id: 'a', path: 'a', label: 'A', parent: 'root', kind: 'directory' }, { id: 'b', path: 'b', label: 'B', parent: 'root', kind: 'directory' }, { id: 'nested', path: 'a/nested', label: 'Nested', parent: 'a', kind: 'directory' }];
  for (const parent of ['a', 'b', 'nested', 'root']) for (let index = 0; index < 20; index++) nodes.push({ id: `${parent}-${index}`, path: `${parent}/file-${index}.md`, label: `File ${index}`, kind: 'file', parent });
  const edges = nodes.filter(node => node.parent).map(node => ({ source: node.parent, target: node.id, kind: 'contains' }));
  const projection = projectGraph({ nodes, edges });
  const files = projection.nodes.filter(node => node.parent === 'a' && node.kind === 'file');
  assert.ok(new Set(files.map(node => node.x)).size >= 3);
  assert.ok(new Set(files.map(node => node.y)).size >= 3);
  const xs = [...new Set(files.map(node => node.x))].sort((a, b) => a - b), ys = [...new Set(files.map(node => node.y))].sort((a, b) => a - b);
  assert.ok(xs[1] - xs[0] - NODE_WIDTH >= 100); assert.ok(ys[1] - ys[0] - NODE_HEIGHT >= 70);
  for (let a = 0; a < projection.nodes.length; a++) for (let b = a + 1; b < projection.nodes.length; b++) {
    const first = projection.nodes[a], second = projection.nodes[b];
    assert.ok(first.x + NODE_WIDTH <= second.x || second.x + NODE_WIDTH <= first.x || first.y + NODE_HEIGHT <= second.y || second.y + NODE_HEIGHT <= first.y, `${first.id} overlaps ${second.id}`);
  }
  const byId = new Map(projection.nodes.map(node => [node.id, node]));
  for (const [index, edge] of projection.edges.entries()) assert.doesNotMatch(edgePath(edge, byId.get(edge.source), byId.get(edge.target), index), /NaN|undefined/);
});

test('simplified links are bounded without changing graph data, and selecting a node preserves its direct links', () => {
  const edges = [];
  for (let a = 0; a < 20; a++) {
    edges.push({ source: 'root', target: `file-${a}`, kind: 'contains' });
    for (let b = a + 1; b < 20; b++) edges.push({ source: `file-${a}`, target: `file-${b}`, kind: a % 2 ? 'similar' : 'reference', score: 0.9 });
  }
  const original = JSON.stringify(edges), overview = displayEdges(edges);
  assert.ok(overview.filter(edge => edge.kind !== 'contains').length <= 32);
  assert.equal(overview.filter(edge => edge.kind === 'contains').length, 20);
  const focused = displayEdges(edges, { mode: 'focus', selected: 'file-0' });
  assert.equal(focused.filter(edge => edge.kind !== 'contains').length, 19);
  assert.ok(focused.filter(edge => edge.kind !== 'contains').every(edge => edge.highlighted));
  assert.equal(displayEdges(edges, { mode: 'all' }).length, edges.length);
  assert.equal(JSON.stringify(edges), original);
});
