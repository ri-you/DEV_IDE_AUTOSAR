/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { planProjectVerification, missingTool } = require('../src/core/verification-plan.cjs');
const { verifyAndRepair } = require('../src/core/repair-loop.cjs');
const available = async () => true;
const project = files => ({ files: new Map(Object.entries(files).map(([name, text]) => [name, { text }])) });
async function plan(files, changed, options = {}) {
  return planProjectVerification(project(files), { changes: [{ path: changed, before: files[changed] || null, after: files[changed] || '' }] }, { available, ...options });
}
for (const [name, files, changed, expected] of [
  ['Maven Java', { 'pom.xml': '<project/>', 'src/App.java': 'class App {}' }, 'src/App.java', [['mvn', ['-B', 'test'], '.']]],
  ['Gradle Kotlin', { 'build.gradle.kts': '', 'src/App.kt': 'fun main() {}' }, 'src/App.kt', [['gradle', ['--no-daemon', 'check'], '.']]],
  ['CMake C++', { 'CMakeLists.txt': '', 'src/app.cpp': 'int main() {}' }, 'src/app.cpp', [['cmake', ['-S', '.', '-B', 'build'], '.'], ['cmake', ['--build', 'build'], '.']]],
  ['Go', { 'go.mod': 'module app', 'main.go': 'package main' }, 'main.go', [['go', ['test', './...'], '.']]],
  ['Rust', { 'Cargo.toml': '[package]', 'src/main.rs': 'fn main() {}' }, 'src/main.rs', [['cargo', ['check'], '.']]],
  ['C#', { 'App.csproj': '<Project/>', 'Program.cs': '' }, 'Program.cs', [['dotnet', ['build', 'App.csproj'], '.']]],
  ['F#', { 'App.fsproj': '<Project/>', 'Program.fs': 'let value=1' }, 'Program.fs', [['dotnet', ['build', 'App.fsproj'], '.']]],
  ['Swift', { 'Package.swift': '// swift package', 'Sources/App.swift': '' }, 'Sources/App.swift', [['swift', ['build'], '.']]],
  ['iOS', { 'App.xcodeproj/project.pbxproj': '{}', 'App/Controller.swift': '' }, 'App/Controller.swift', [['xcodebuild', ['-project', 'App.xcodeproj', '-configuration', 'Debug', 'CODE_SIGNING_ALLOWED=NO', 'build'], '.']]],
  ['Flutter', { 'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter', 'lib/main.dart': '' }, 'lib/main.dart', [['flutter', ['analyze', '--no-pub'], '.']]],
  ['Python pytest', { 'pyproject.toml': '[tool.pytest.ini_options]', 'src/app.py': '' }, 'src/app.py', [['python', ['-m', 'pytest'], '.']]],
  ['Scala', { 'build.sbt': '', 'src/App.scala': '' }, 'src/App.scala', [['sbt', ['-batch', 'compile'], '.']]],
  ['Elixir', { 'mix.exs': '', 'lib/app.ex': '' }, 'lib/app.ex', [['mix', ['compile'], '.']]],
  ['Erlang', { 'rebar.config': '[]', 'src/app.erl': '' }, 'src/app.erl', [['rebar3', ['compile'], '.']]],
  ['Ruby', { 'app.rb': '' }, 'app.rb', [['ruby', ['-c', 'app.rb'], '.']]],
  ['PHP', { 'app.php': '<?php' }, 'app.php', [['php', ['-l', 'app.php'], '.']]],
  ['Bash', { 'app.sh': 'echo hi' }, 'app.sh', [['bash', ['-n', 'app.sh'], '.']]]
]) test(`${name} gets manifest-aware post-apply checks without executing them`, async () => {
  const result = await plan(files, changed);
  assert.deepEqual(result.commands.map(spec => [spec.command, spec.args, spec.cwd]), expected);
});
test('nested manifests, Maven wrappers, explicit CMake settings and declared Make targets are respected', async () => {
  assert.equal((await plan({ 'service/pom.xml': '<project/>', 'service/mvnw': '#!/bin/sh', 'service/src/App.java': '' }, 'service/src/App.java')).commands[0].command, './mvnw');
  assert.equal((await plan({ 'service/pom.xml': '<project/>', 'service/src/App.java': '' }, 'service/src/App.java')).commands[0].cwd, 'service');
  const cmake = await plan({ 'CMakeLists.txt': '', 'app.c': '' }, 'app.c', { buildSettings: { config: { cmake: { buildDirectory: 'out', buildType: 'Debug', target: 'demo' } } } });
  assert.ok(cmake.commands[0].args.includes('-DCMAKE_BUILD_TYPE=Debug'));
  assert.deepEqual(cmake.commands[1].args, ['--build', 'out', '--config', 'Debug', '--target', 'demo']);
  assert.deepEqual((await plan({ Makefile: 'all:\n\tcc app.c', 'app.c': '' }, 'app.c')).commands[0].args, ['all']);
  assert.equal((await plan({ Makefile: 'install:\n\tcp app /usr/bin', 'app.c': '' }, 'app.c')).commands.length, 0);
  const mixed = await plan({ 'pyproject.toml': '[tool.pytest.ini_options]', 'src/package.json': '{"scripts":{"test":"node --test"}}', 'src/app.py': '' }, 'src/app.py');
  assert.deepEqual(mixed.commands[0].args, ['-m', 'pytest']);
});
test('unavailable tools, unsupported project checks and the command cap remain explicit', async () => {
  const missing = await plan({ 'pom.xml': '<project/>', 'App.java': '' }, 'App.java', { available: async () => false });
  assert.equal(missing.commands.length, 0); assert.match(missing.unavailable[0].reason, /mvn/);
  const many = project({ 'a.rb': '', 'b.rb': '', 'c.rb': '', 'd.rb': '' });
  const limited = await planProjectVerification(many, { changes: [...many.files].map(([path]) => ({ path, before: '', after: '' })) }, { available });
  assert.equal(limited.commands.length, 3); assert.ok(limited.unavailable.some(item => /上限/.test(item.reason)));
  const custom = await plan({ 'data.a2l': '' }, 'data.a2l', { buildSettings: { saved: true, config: { build: 'my-validator data.a2l' } } });
  assert.equal(custom.commands[0].command, 'my-validator');
});
test('a newly proposed manifest may select a native build; modified npm test scripts are not adopted silently', async () => {
  const p = project({ 'App.java': '' });
  const created = await planProjectVerification(p, { changes: [{ path: 'App.java', before: '', after: 'class App {}' }, { path: 'pom.xml', before: null, after: '<project/>' }] }, { available });
  assert.equal(created.commands[0].command, 'mvn');
  const old = JSON.stringify({ scripts: { test: 'node --test old.test.cjs' } }), next = JSON.stringify({ scripts: { test: 'node --test new.test.cjs' } });
  const npm = await planProjectVerification(project({ 'package.json': old }), { changes: [{ path: 'package.json', before: old, after: next }] }, { available });
  assert.equal(npm.commands.length, 0);
});
test('missing verification tools stop the repair loop instead of asking the model to rewrite correct code', async () => {
  const failure = { exitCode: 1, output: '/venv/bin/python: No module named pytest' };
  assert.equal(missingTool(failure), true);
  let repairs = 0;
  const result = await verifyAndRepair({ commands: [{ command: 'python', args: ['-m', 'pytest'] }], execute: async () => ({ ...failure, toolUnavailable: true }), propose: async () => { repairs++; } });
  assert.equal(result.status, 'tool-unavailable'); assert.equal(repairs, 0);
});
