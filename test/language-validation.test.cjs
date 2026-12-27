/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateProjectChanges, describe } = require('../src/core/language-validation.cjs');
const { SUPPORTED_EXTENSIONS } = require('../src/core/project.cjs');
const project = files => ({ files: new Map(Object.entries(files).map(([name, text]) => [name, { text }])) });
const samples = [
  ['python', 'app.py', 'def greet(value):\n    return value\n', 'def greet(:\n    return 1\n'],
  ['Java', 'App.java', 'class App { int greet() { return 1; } }', 'class App { int greet( { return 1; } }'],
  ['Kotlin', 'app.kt', 'fun greet(value: String): String { return value }', 'fun greet( { return 1 }'],
  ['Swift', 'app.swift', 'func greet(_ value: String) -> String { return value }', 'func greet( -> String { return "a" }'],
  ['C', 'app.c', 'int greet(int value) { return value; }', 'int greet( { return 1; }'],
  ['C++', 'app.cpp', 'class App { public: int greet() { return 1; } };', 'int greet( { return 1; }'],
  ['C#', 'App.cs', 'class App { static int Greet() { return 1; } }', 'class App { static int Greet( { return 1; } }'],
  ['Go', 'app.go', 'package main\nfunc greet() int { return 1 }\n', 'package main\nfunc greet( { return 1 }'],
  ['Rust', 'app.rs', 'fn greet() -> i32 { 1 }', 'fn greet( -> i32 { 1 }'],
  ['Ruby', 'app.rb', 'def greet(value)\n  value\nend\n', 'def greet(\nend'],
  ['PHP', 'app.php', '<?php function greet($value) { return $value; }', '<?php function greet( {'],
  ['Dart', 'app.dart', 'int greet(int value) { return value; }', 'int greet( { return 1; }'],
  ['Bash', 'app.sh', 'if true; then\n echo ok\nfi\n', 'if true; then\n echo ok\n'],
  ['PowerShell', 'app.ps1', 'function Get-Value { param($Value) return $Value }', 'function Get-Value { if ( }'],
  ['Lua', 'app.lua', 'function greet(value) return value end', 'function greet( return 1 end'],
  ['Elixir', 'app.ex', 'defmodule App do\n def greet(value), do: value\nend', 'defmodule App do\n def greet(\nend'],
  ['Erlang', 'app.erl', '-module(app).\ngreet(Value) -> Value.\n', '-module(app).\ngreet( -> 1.'],
  ['Clojure', 'app.clj', '(defn greet [value] value)', '(defn greet [value] value'],
  ['Scala', 'app.scala', 'object App { def greet(value: Int): Int = value }', 'object App { def greet( = 1 }'],
  ['R', 'app.R', 'greet <- function(value) value\n', 'greet <- function( {'],
  ['YAML', 'app.yml', 'app:\n  value: 1\n', 'app: [1, 2\n'],
  ['TOML', 'app.toml', '[app]\nname = "demo"\n', '[app]\nname = "demo\n'],
  ['XML/AUTOSAR', 'app.arxml', '<AUTOSAR><VALUE>1</VALUE></AUTOSAR>', '<AUTOSAR><VALUE>1</AUTOSAR>'],
  ['GraphQL', 'app.graphql', 'type Query { name: String }', 'type Query { name: }'],
  ['Protobuf', 'app.proto', 'syntax = "proto3"; message App { string name = 1; }', 'syntax = "proto3"; message App { string = ; }'],
  ['CSS', 'app.css', '.app { color: red; }', '.app { color: red;'],
  ['HTML', 'app.html', '<div id="app">Hello</div>', '<div id="app>Hello</div>']
];
for (const [label, name, valid, invalid] of samples) test(`offline ${label} parser accepts valid source and blocks a newly introduced syntax error`, async () => {
  const p = project({ [name]: valid });
  const good = await validateProjectChanges(p, { changes: [{ path: name, before: valid, after: valid + '\n' }] });
  assert.deepEqual(good.findings, [], JSON.stringify(good));
  assert.notEqual(good.coverage[0].status, 'unavailable', JSON.stringify(good));
  const bad = await validateProjectChanges(p, { changes: [{ path: name, before: valid, after: invalid }] });
  assert.ok(bad.findings.some(item => item.path === name), JSON.stringify(bad));
});
test('every indexed extension has a classified outcome; missing and mixed-language coverage is explicit', async () => {
  assert.equal(describe('Worker.C').grammar, 'cpp');
  assert.deepEqual(SUPPORTED_EXTENSIONS.filter(extension => describe(`app.${extension}`).language === 'unknown'), []);
  const p = project({});
  const result = await validateProjectChanges(p, { changes: [{ path: 'app.fs', before: null, after: 'let value = 1' }, { path: 'data.a2l', before: null, after: '/begin PROJECT Demo ""\n/end PROJECT' }, { path: 'app.scss', before: null, after: '$color: red; .app { color: $color; }' }] });
  assert.equal(result.coverage.find(item => item.path === 'app.fs').status, 'unavailable');
  assert.equal(result.coverage.find(item => item.path === 'data.a2l').status, 'unavailable');
  assert.equal(result.coverage.find(item => item.path === 'app.scss').status, 'partial');
});
test('Python declaration removal finds candidate code references, not comments and string literals', async () => {
  const original = 'def old_name():\n    return 1\n', p = project({ 'helper.py': original, 'main.py': 'from helper import old_name\nvalue = old_name()\n', 'notes.py': '# old_name()\nmessage = "old_name()"\n' });
  const result = await validateProjectChanges(p, { changes: [{ path: 'helper.py', before: original, after: 'def new_name():\n    return 1\n' }] });
  assert.ok(result.references.some(item => item.path === 'main.py' && item.symbol === 'old_name'));
  assert.ok(result.references.every(item => item.path !== 'notes.py' && item.confidence === 'candidate'));
});
test('Vue and Svelte embedded TypeScript is checked without running the component', async () => {
  for (const extension of ['vue', 'svelte']) {
    const before = '<script lang="ts">let value: number = 1;</script><div>{value}</div>';
    const after = before.replace('number = 1', 'number = ;');
    const result = await validateProjectChanges(project({}), { changes: [{ path: `App.${extension}`, before, after }] });
    assert.ok(result.findings.some(item => item.path === `App.${extension}`));
  }
});
test('cancelled validation stops before parsing or writing', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(validateProjectChanges(project({}), { changes: [{ path: 'app.java', before: null, after: 'class App {}' }] }, { signal: controller.signal }), { name: 'AbortError' });
});
test('remaining old syntax errors are partial coverage, while fixing them restores syntax coverage', async () => {
  for (const [name, invalid, fixed] of [['app.js', 'const value = ;', 'const value = 1;'], ['data.json', '{invalid}', '{}'], ['app.py', 'def greet(:\n    return 1\n', 'def greet():\n    return 1\n'], ['data.xml', '<a><b></a>', '<a><b/></a>']]) {
    const p = project({ [name]: invalid });
    const old = await validateProjectChanges(p, { changes: [{ path: name, before: invalid, after: invalid }] });
    assert.equal(old.coverage[0].status, 'partial', JSON.stringify(old));
    const repaired = await validateProjectChanges(p, { changes: [{ path: name, before: invalid, after: fixed }] });
    assert.equal(repaired.coverage[0].status, 'syntax-checked', JSON.stringify(repaired));
  }
});

test('native Python compile catches a return outside its function without executing proposed code', async t => {
  const before = 'def count(total, size):\n    return total // size\n';
  const after = 'def count(total, size):\n    import math\nreturn math.ceil(total / size)\n';
  const result = await validateProjectChanges(project({ 'count.py': before }), { changes: [{ path: 'count.py', before, after }] });
  if (!result.coverage[0].engine.includes('CPython')) { t.skip('Python runtime unavailable'); return; }
  assert.ok(result.findings.some(item => item.engine === 'CPython/compile' && item.line === 3 && /return/.test(item.message)), JSON.stringify(result));
});
test('native CommonJS compile catches scope errors without importing or executing the module', async () => {
  const before = 'function value() { return 1; }\n', after = 'throw Error("MUST NOT EXECUTE");\nreturn 1;\n';
  const result = await validateProjectChanges(project({}), { changes: [{ path: 'app.cjs', before, after }] });
  assert.ok(result.findings.some(item => item.engine === 'V8/CommonJS' && /return/.test(item.message)));
});
test('a missing native compiler is partial coverage, not a claim of compiler success', async () => {
  const result = await validateProjectChanges(project({}), { changes: [{ path: 'ok.py', before: null, after: 'x = 1\n' }] }, { nativeSyntaxCheck: async () => ({ available: false, engine: 'CPython/compile', reason: 'Python unavailable' }) });
  assert.equal(result.coverage[0].status, 'partial'); assert.equal(result.coverage[0].reason, 'Python unavailable');
});
