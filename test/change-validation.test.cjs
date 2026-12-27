/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateChanges } = require('../src/core/change-validation.cjs');
const project = files => ({ files: new Map(Object.entries(files).map(([name, text]) => [name, { text }])) });
const edit = (name, before, after) => ({ path: name, before, after });
const html = '<button id="project-environment">Environment</button><script src="app.js"></script><script src="build.js"></script>';
const removed = '<script src="app.js"></script><script src="build.js"></script>';
const app = "const $ = id => document.getElementById(id);\nfunction controls() { $('project-environment').disabled = true; }";
const build = "$('project-environment').onclick = () => configure();";

test('removing a DOM element catches state and event callers across the scripts actually loaded by that page', () => {
  const p = project({ 'ui/index.html': html, 'ui/app.js': app, 'ui/build.js': build, 'unrelated.js': build });
  const result = validateChanges(p, { changes: [edit('ui/index.html', html, removed)] });
  assert.deepEqual(result.findings.map(hit => hit.path).sort(), ['ui/app.js', 'ui/build.js']);
  assert.ok(result.findings.every(hit => hit.id === 'project-environment' && hit.relatedPath === 'ui/index.html'));
  const fixed = validateChanges(p, { changes: [edit('ui/index.html', html, removed), edit('ui/app.js', app, 'function controls() {}'), edit('ui/build.js', build, '')] });
  assert.deepEqual(fixed.findings, []);
  assert.deepEqual(validateChanges(p, { changes: [edit('ui/index.html', html, html.replace('Environment', '工程环境'))] }).findings, []);
});
test('optional and conditional access is allowed; an element in a different page cannot hide a removed-ID regression', () => {
  const body = "document.getElementById('project-environment')?.remove();\nif (document.getElementById('project-environment')) document.getElementById('project-environment').remove();\nconst value = document.getElementById('project-environment') && document.getElementById('project-environment').hidden;";
  const p = project({ 'ui/index.html': html, 'ui/app.js': body, 'ui/build.js': '', 'other.html': '<button id="project-environment"></button>' });
  assert.deepEqual(validateChanges(p, { changes: [edit('ui/index.html', html, removed)] }).findings, []);
  p.files.get('ui/app.js').text += "\ndocument.querySelector('#project-environment').remove();";
  assert.equal(validateChanges(p, { changes: [edit('ui/index.html', html, removed)] }).findings.length, 1);
});
test('page checks follow local module imports, ignore removed scripts, and inspect inline script access', () => {
  const before = '<div id="panel"></div><script type="module" src="main.js"></script>', after = before.replace('<div id="panel"></div>', '');
  const p = project({ 'web/index.html': before, 'web/main.js': 'import "./controls";', 'web/controls.ts': "document.getElementById('panel').hidden = true;" });
  assert.equal(validateChanges(p, { changes: [edit('web/index.html', before, after)] }).findings[0].path, 'web/controls.ts');
  assert.deepEqual(validateChanges(p, { changes: [edit('web/index.html', before, '')] }).findings, []);
  const inline = '<div id="panel"></div><script>document.getElementById("panel").remove()</script>';
  assert.equal(validateChanges(project({ 'index.html': inline }), { changes: [edit('index.html', inline, inline.replace('<div id="panel"></div>', ''))] }).findings.length, 1);
});
test('syntax checks reject new JS/TS/JSON errors without executing source and preserve existing syntax debt', () => {
  global.__studioValidationExecuted = false;
  const p = project({});
  const result = validateChanges(p, { changes: [edit('app.js', null, 'global.__studioValidationExecuted = true;\nfunction broken( {'), edit('view.tsx', null, 'export const View = () => <div>'), edit('data.json', null, '{bad json}')] });
  assert.deepEqual([...new Set(result.findings.map(hit => hit.path))].sort(), ['app.js', 'data.json', 'view.tsx']);
  assert.equal(global.__studioValidationExecuted, false); delete global.__studioValidationExecuted;
  const old = 'const value = ;';
  assert.deepEqual(validateChanges(p, { changes: [edit('legacy.js', old, '// moved\n' + old)] }).findings, []);
  assert.deepEqual(validateChanges(p, { changes: [edit('tsconfig.json', null, '{// config\n"compilerOptions": {"strict":true,},}'), edit('ok.mjs', null, 'export const value = 1;'), edit('ok.ts', null, 'const value: string = "a";')] }).findings, []);
});
