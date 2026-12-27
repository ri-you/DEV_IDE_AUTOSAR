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
const { validationCommand, parseVendorIssues, resolveTool } = require('../src/core/vendor-validation.cjs');

test('vendor selection distinguishes EB Classic and Adaptive projects', () => {
  assert.equal(resolveTool({ tool: 'auto' }, { profile: 'vector', platform: 'CP' }), 'vector');
  assert.equal(resolveTool({ tool: 'auto' }, { profile: 'vector', platform: 'AP' }), 'vector-adaptive');
  assert.equal(resolveTool({ tool: 'auto' }, { profile: 'eb', platform: 'CP' }), 'eb-tresos');
  assert.equal(resolveTool({ tool: 'auto' }, { profile: 'eb', platform: 'AP' }), 'eb-corbos');
  assert.throws(() => resolveTool({ tool: 'auto' }, { profile: 'vector', platform: 'MIXED' }), /无法确定/);
  assert.throws(() => resolveTool({ tool: 'auto' }, { profile: 'standard', platform: 'CP' }), /无法确定/);
});

test('Vector Adaptive validation uses its own CLI and .adpa project', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vector-adaptive-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'vehicle.adpa'), 'project');
  const executable = path.join(root, 'DvCliAdaptive');
  await fs.writeFile(executable, 'tool');
  const result = await validationCommand(root, { tool: 'vector-adaptive', executable, projectFile: 'vehicle.adpa' }, {});
  assert.deepEqual(result.args, ['validate', `-p=${path.join(root, 'vehicle.adpa')}`, '--full', '--no-mex-migration', '--schema-validation']);
  await assert.rejects(validationCommand(root, { tool: 'vector-adaptive', executable, projectFile: 'missing.dvjson' }, {}), /不存在/);
});

test('Vector validation uses explicit project and BSW paths without shell', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vendor-validation-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'vehicle.dvjson'), '{}');
  await fs.mkdir(path.join(root, 'BSW'));
  const executable = path.join(root, 'dvcfg-b');
  await fs.writeFile(executable, 'tool');
  const result = await validationCommand(root, { tool: 'vector', executable, projectFile: 'vehicle.dvjson', bswPackage: 'BSW' }, {});
  assert.deepEqual(result.args, ['project', 'validate', `-p=${path.join(root, 'vehicle.dvjson')}`, `-b=${path.join(root, 'BSW')}`, '--ext-steps=', '--no-save']);
});

test('EB validation requires explicit version-specific arguments', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eb-validation-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const executable = path.join(root, 'eb-cli');
  await fs.writeFile(executable, 'tool');
  await fs.mkdir(path.join(root, 'project'));
  await assert.rejects(validationCommand(root, { tool: 'eb-tresos', executable, projectFile: 'project' }, {}), /校验参数/);
  const result = await validationCommand(root, { tool: 'eb-tresos', executable, projectFile: 'project', args: ['verify', '{project}'] }, {});
  assert.deepEqual(result.args, ['verify', path.join(root, 'project')]);
});

test('vendor output only links locations present in the indexed project', () => {
  const root = path.join(os.tmpdir(), 'vendor-project');
  const issues = parseVendorIssues(`ERROR src/Vehicle.arxml:42: missing port\nWARN /outside/Other.arxml:7: warning`, root, ['src/Vehicle.arxml'], 'vector');
  assert.equal(issues[0].file, 'src/Vehicle.arxml');
  assert.equal(issues[0].line, 42);
  assert.equal(issues[1].file, '');
  assert.equal(issues[1].line, null);
});
