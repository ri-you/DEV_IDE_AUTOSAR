/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const asar = require('@electron/asar');

function sourceFiles(root, relative = 'src') {
  return fs.readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.')) return [];
    const name = path.posix.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Source symlink is not supported: ${name}`);
    return entry.isDirectory() ? sourceFiles(root, name) : [name];
  }).sort();
}

function verifySources(root, resources, platform) {
  const archive = path.join(resources, 'app.asar');
  const entries = new Set(asar.listPackage(archive));
  const files = ['package.json', ...sourceFiles(root)];
  for (const relative of files) {
    assert.ok(entries.has('/' + relative), `${platform}: missing ${relative}`);
    const actual = asar.extractFile(archive, relative), expected = fs.readFileSync(path.join(root, relative));
    if (relative === 'package.json') {
      const packaged = JSON.parse(actual), source = JSON.parse(expected);
      for (const key of ['name', 'version', 'main', 'dependencies']) assert.deepEqual(packaged[key], source[key], `${platform}: stale package.json ${key}`);
    } else assert.ok(actual.equals(expected), `${platform}: stale ${relative}`);
  }
  for (const entry of entries) {
    if (entry.startsWith('/src/') && !asar.statFile(archive, entry.slice(1)).files) assert.ok(files.includes(entry.slice(1)), `${platform}: unexpected source ${entry}`);
  }
  if (platform === 'linux') {
    const relative = 'src/native/linux/DesktopControl.py';
    assert.ok(fs.readFileSync(path.join(resources, 'app.asar.unpacked', relative)).equals(fs.readFileSync(path.join(root, relative))), 'linux: desktop helper must be unpacked and current');
  }
  return files;
}

function verifyRelease({ root, resources, platform, arch }) {
  assert.ok(['darwin', 'win32', 'linux'].includes(platform), `Unsupported platform: ${platform}`);
  assert.equal(arch, platform === 'darwin' ? 'arm64' : 'x64', 'Unsupported release architecture');
  const files = verifySources(root, resources, platform);
  const languageParsers = verifyParserResources(root, resources);
  const archive = path.join(resources, 'app.asar');
  const entries = asar.listPackage(archive);
  assert.deepEqual(entries.filter(entry => entry.split('/').length === 2).sort(), ['/node_modules', '/package.json', '/src']);
  const native = platform === 'darwin' ? 'darwin-arm64' : platform === 'win32' ? 'win32-x64-msvc' : 'linux-x64-gnu';
  assert.ok(entries.includes(`/node_modules/@lancedb/lancedb-${native}/lancedb.${native}.node`), `${platform}: native vector database missing`);
  const onnx = `/node_modules/onnxruntime-node/bin/napi-v3/${platform}/${arch}/onnxruntime_binding.node`;
  assert.ok(entries.includes(onnx), `${platform}: native ONNX missing`);
  assert.equal(entries.filter(entry => /\/lancedb\.[^/]+\.node$/.test(entry)).length, 1);
  assert.equal(entries.filter(entry => entry.endsWith('/onnxruntime_binding.node')).length, 1);
  assert.ok(fs.statSync(path.join(resources, 'app.asar.unpacked', onnx.slice(1))).size > 0, `${platform}: ONNX must be unpacked`);
  for (const program of ['uv', 'uvx']) {
    const executable = path.join(resources, 'runtime', program + (platform === 'win32' ? '.exe' : ''));
    assert.ok(fs.statSync(executable).size > 0, `${platform}: missing ${program}`);
    if (platform !== 'win32') assert.ok(fs.statSync(executable).mode & 0o111, `${platform}: ${program} is not executable`);
  }
  if (platform === 'win32') assert.ok(fs.readFileSync(path.join(resources, 'runtime/native-windows/DesktopControl.ps1')).equals(fs.readFileSync(path.join(root, 'src/native/windows/DesktopControl.ps1'))), 'win32: stale desktop helper');
  if (platform === 'darwin') assert.ok(fs.statSync(path.join(resources, 'runtime/desktop-control.node')).size > 0);
  const model = fs.readFileSync(path.join(resources, 'models/Xenova/bge-small-zh-v1.5/onnx/model_quantized.onnx'));
  assert.equal(crypto.createHash('sha256').update(model).digest('hex'), '15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc', 'Offline embedding model checksum mismatch');
  return { platform, arch, languageParsers, version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version, sourceFiles: files.length, sourceHash: crypto.createHash('sha256').update(files.map(file => file + ':' + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')).join('\n')).digest('hex') };
}
function verifyParserResources(root, resources) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/tree-sitter-wasm/manifest.json')));
  const { describe } = require('../src/core/language-validation.cjs');
  const { SUPPORTED_EXTENSIONS } = require('../src/core/project.cjs');
  const grammars = [...new Set(SUPPORTED_EXTENSIONS.map(extension => describe(`file.${extension}`).grammar).filter(grammar => manifest[grammar]))];
  const assets = ['node_modules/web-tree-sitter/web-tree-sitter.wasm', 'node_modules/web-tree-sitter/web-tree-sitter.cjs', 'node_modules/tree-sitter-wasm/manifest.json',
    ...grammars.map(grammar => `node_modules/tree-sitter-wasm/out/${grammar}/tree-sitter-${grammar}.wasm`)];
  for (const relative of assets) assert.ok(fs.readFileSync(path.join(root, relative)).equals(fs.readFileSync(path.join(resources, 'app.asar.unpacked', relative))), `Missing or stale unpacked language parser: ${relative}`);
  return grammars.length;
}

module.exports = { sourceFiles, verifySources, verifyRelease, verifyParserResources };
