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
const asar = require('@electron/asar');
const { verifySources, verifyParserResources } = require('../scripts/release-validation.cjs');

async function fixture(t, unpack = true) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-release-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source'), resources = path.join(root, 'resources');
  await fs.mkdir(path.join(source, 'src/native/linux'), { recursive: true });
  await fs.mkdir(resources);
  await fs.writeFile(path.join(source, 'package.json'), '{}');
  await fs.writeFile(path.join(source, 'src/main.cjs'), 'current');
  await fs.writeFile(path.join(source, 'src/native/linux/DesktopControl.py'), 'current helper');
  await asar.createPackageWithOptions(source, path.join(resources, 'app.asar'), unpack ? { unpackDir: 'src/native/linux' } : {});
  return { source, resources };
}

test('release validation checks every source file including unpacked Linux helpers', async t => {
  const { source, resources } = await fixture(t);
  assert.equal(verifySources(source, resources, 'linux').length, 3);
  await fs.writeFile(path.join(source, 'src/main.cjs'), 'newer source');
  assert.throws(() => verifySources(source, resources, 'linux'), /stale src\/main.cjs/);
});
test('release validation rejects omitted new files and helpers left inside asar', async t => {
  const missing = await fixture(t);
  await fs.writeFile(path.join(missing.source, 'src/new.cjs'), 'new');
  assert.throws(() => verifySources(missing.source, missing.resources, 'linux'), /missing src\/new.cjs/);
  const packed = await fixture(t, false);
  assert.throws(() => verifySources(packed.source, packed.resources, 'linux'), /ENOENT|unpacked/);
});
test('release validation rejects missing or stale unpacked grammar assets', async t => {
  const { source, resources } = await fixture(t);
  const assets = {
    'node_modules/tree-sitter-wasm/manifest.json': JSON.stringify({ python: [], java: [] }),
    'node_modules/web-tree-sitter/web-tree-sitter.cjs': 'runtime',
    'node_modules/web-tree-sitter/web-tree-sitter.wasm': 'runtime wasm',
    'node_modules/tree-sitter-wasm/out/python/tree-sitter-python.wasm': 'python wasm',
    'node_modules/tree-sitter-wasm/out/java/tree-sitter-java.wasm': 'java wasm'
  };
  for (const [name, content] of Object.entries(assets)) for (const base of [source, path.join(resources, 'app.asar.unpacked')]) {
    await fs.mkdir(path.dirname(path.join(base, name)), { recursive: true }); await fs.writeFile(path.join(base, name), content);
  }
  assert.equal(verifyParserResources(source, resources), 2);
  const java = path.join(resources, 'app.asar.unpacked/node_modules/tree-sitter-wasm/out/java/tree-sitter-java.wasm');
  await fs.writeFile(java, 'stale'); assert.throws(() => verifyParserResources(source, resources), /stale.*java/);
  await fs.unlink(java); assert.throws(() => verifyParserResources(source, resources), /ENOENT/);
});
