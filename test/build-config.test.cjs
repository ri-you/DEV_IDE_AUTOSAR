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
const { BuildConfigStore, detectBuildSystems, validateBuildConfig } = require('../src/core/build-config.cjs');

test('detects project build files and uses platform-specific wrappers', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-build-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  for (const name of ['CMakeLists.txt', 'Makefile', 'gradlew', 'gradlew.bat', 'mvnw', 'mvnw.cmd', 'pyproject.toml']) await fs.writeFile(path.join(directory, name), '');
  const mac = await detectBuildSystems(directory, 'darwin');
  assert.deepEqual(mac.map(item => item.id), ['cmake', 'make', 'gradle', 'maven', 'python', 'custom']);
  assert.equal(mac[0].build, 'cmake -S . -B build && cmake --build build');
  assert.equal(mac.find(item => item.id === 'gradle').build, './gradlew build');
  assert.equal(mac.find(item => item.id === 'maven').build, './mvnw package');
  const windows = await detectBuildSystems(directory, 'win32');
  assert.equal(windows.find(item => item.id === 'gradle').build, 'gradlew.bat build');
  assert.equal(windows.find(item => item.id === 'maven').build, 'mvnw.cmd package');
  assert.match(windows.find(item => item.id === 'python').build, /^py -m compileall -q -x /);
});

test('saves separate build, run and debug commands per project', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-build-store-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const first = path.join(directory, 'first'), second = path.join(directory, 'second'), data = path.join(directory, 'data');
  await fs.mkdir(first); await fs.mkdir(second);
  await fs.writeFile(path.join(first, 'CMakeLists.txt'), 'project(demo CXX)');
  const store = new BuildConfigStore(data);
  assert.equal((await store.get(first)).config.system, 'cmake');
  const input = { system: 'cmake', build: 'cmake --build build', run: './build/demo', debug: 'lldb --batch -o run -- ./build/demo' };
  await store.save(first, input);
  const reopened = new BuildConfigStore(data);
  assert.deepEqual((await reopened.get(first)).config, input);
  assert.equal((await reopened.get(second)).config.system, 'custom');
  assert.equal((await reopened.get(second)).config.build, '');
  assert.throws(() => validateBuildConfig({ ...input, run: 'x\0y' }, [{ id: 'cmake' }]), /命令无效/);
});

test('uses only scripts actually present in a Node project', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-build-npm-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ scripts: { build: 'tsc', start: 'node main.js' } }));
  const npm = (await detectBuildSystems(directory)).find(item => item.id === 'npm');
  assert.deepEqual({ build: npm.build, run: npm.run, debug: npm.debug }, { build: 'npm run build', run: 'npm start', debug: '' });
  await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ scripts: { pack: 'electron-builder --dir' } }));
  assert.equal((await detectBuildSystems(directory)).find(item => item.id === 'npm').build, '');
});
