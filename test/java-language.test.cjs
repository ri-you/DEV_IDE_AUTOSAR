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
const { JavaLanguageService, serverJdk, javaRelease } = require('../src/core/java-language.cjs');
const { discoverRuntimes } = require('../src/core/project-runtime.cjs');
const { Project } = require('../src/core/project.cjs');
const serverDirectory = path.join(__dirname, '..', 'build/java-language-server/1.50.0');

test('real JDT language server resolves overloaded methods across files and tracks unsaved source changes', { timeout: 120000 }, async t => {
  if (!await fs.stat(serverDirectory).catch(() => null)) { t.skip('Run npm run prepare:java to prepare JDT LS'); return; }
  let jdk;
  try { jdk = await serverJdk(process.cwd(), {}, process.env); } catch { t.skip('JDK 21+ unavailable'); return; }
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-java-language-'))), root = path.join(directory, 'project');
  await fs.mkdir(path.join(root, 'src/main/java/demo'), { recursive: true });
  const name = 'src/main/java/demo/Main.java', helper = 'src/main/java/demo/Greeter.java';
  const main = 'package demo;\npublic class Main {\n public String run() { return Greeter.greet("there"); }\n}\n';
  const greeter = 'package demo;\npublic class Greeter {\n public static String greet(String name) { return "hello " + name; }\n public static String greet(int number) { return "number"; }\n}\n';
  await Promise.all([fs.writeFile(path.join(root, name), main), fs.writeFile(path.join(root, helper), greeter)]);
  const project = new Project(root); await project.scan();
  let projectJdk = jdk;
  for (const candidate of (await discoverRuntimes(root, process.env)).java) if (await javaRelease(candidate.path) === 17) { projectJdk = candidate.path; break; }
  const diagnostics = [], statuses = [], service = new JavaLanguageService({ root, directory: path.join(directory, 'cache'), serverDirectory, runtime: { javaHome: projectJdk }, env: process.env, onDiagnostics: event => diagnostics.push(event), onStatus: status => statuses.push(status) });
  t.after(async () => { await service.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const documents = [{ path: name, text: main }, { path: helper, text: greeter }];
  const position = { line: 2, character: main.split('\n')[2].indexOf('greet') + 2 };
  let hits = [];
  for (let i = 0; i < 20; i++) {
    hits = await service.definition(project, documents, name, position);
    if (hits.length) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.equal(hits[0]?.path, helper, JSON.stringify({ hits, status: service.status, stderr: service.client?.stderr }));
  assert.equal(hits[0].range.start.line, 2, 'String overload must be chosen instead of the int overload');
  documents[1].text = greeter.replace(' public static String greet(String', '\n public static String greet(String');
  const updated = await service.definition(project, documents, name, position);
  assert.equal(updated[0].range.start.line, 3);
  assert.equal(await fs.readFile(path.join(root, helper), 'utf8'), greeter, 'unsaved editor text must never overwrite the source');
  await assert.rejects(service.source('not-issued-by-definition'), /尚未定位/);
  const external = await service.definition(project, documents, name, { line: 2, character: main.split('\n')[2].indexOf('String') + 2 });
  assert.ok(external[0]?.external, 'JDK String definition should open as read-only dependency source');
  assert.match(await service.source(external[0].external), /class String/);
  const diskEdit = greeter.replace(' public static String greet(String', '\n\n public static String greet(String');
  await fs.writeFile(path.join(root, helper), diskEdit); await project.scan();
  const refreshed = await service.definition(project, [documents[0]], name, position);
  assert.equal(refreshed[0].range.start.line, 4, 'refreshed disk edits must replace a closed unsaved overlay');
  assert.equal(service.settings.java.home, projectJdk);
  assert.ok(statuses.some(status => status.state === 'ready'));
  const assist = (kind, text, character) => service.assist(project, { kind, path: name, documents: [{ path: name, text }], position: { line: 2, character }, tabSize: 2, insertSpaces: true });
  const partial = main.replace('greet("there")', 'gre');
  const completion = await assist('completion', partial, partial.split('\n')[2].indexOf('gre') + 3);
  assert.ok(completion.items.some(item => item.label.includes('greet')));
  const typePrefix = main.replace('Greeter.greet("there")', 'new ArrayLis');
  const types = await assist('completion', typePrefix, typePrefix.split('\n')[2].indexOf('ArrayLis') + 8);
  const choice = types.items.find(item => item.label.startsWith('ArrayList') && !item.label.includes('ArrayListMultimap'));
  assert.ok(choice, 'JDT should suggest ArrayList');
  const resolved = await service.assist(project, { kind: 'resolve', path: name, token: choice.token });
  assert.match(JSON.stringify(resolved), /import java\.util\.ArrayList/);
  const hover = await assist('hover', main, position.character);
  assert.match(JSON.stringify(hover.contents), /greet/);
  const signature = await assist('signatureHelp', main, main.split('\n')[2].indexOf('("there') + 1);
  assert.ok(signature.signatures.some(item => item.label.includes('greet')));
  assert.ok((await assist('formatting', main, 0)).length);
  const broken = main.replace('Greeter.greet("there")', 'missingVariable');
  await service.sync(project, [{ path: name, text: broken }]);
  for (let i = 0; i < 50 && !diagnostics.some(d => d.text === broken && d.diagnostics.length); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(diagnostics.some(d => d.text === broken && d.diagnostics.some(item => item.severity === 1)));
  assert.equal(await fs.readFile(path.join(root, name), 'utf8'), main);
  t.diagnostic(`Real JDT LS used ${jdk}; project JDK: ${projectJdk}`);
});
