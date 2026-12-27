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
const { ProjectConfigStore, validateProjectConfig, detectProjectCapabilities } = require('../src/core/project-config.cjs');
const { Project } = require('../src/core/project.cjs');

test('project configuration supports general and AUTOSAR and migrates removed project types', () => {
  assert.equal(validateProjectConfig({ type: 'general' }).type, 'general');
  assert.equal(validateProjectConfig({ type: 'java', java: { buildSystem: 'maven' } }).type, 'general');
  assert.equal(validateProjectConfig({ type: 'android', android: { module: 'app' } }).type, 'general');
  assert.deepEqual(validateProjectConfig({ type: 'autosar', autosar: { profile: 'vector', platform: 'CP' } }).autosar, { profile: 'vector', platform: 'CP' });
  assert.equal(validateProjectConfig({ type: 'autosar' }).capabilities.autosar, true);
  assert.throws(() => validateProjectConfig({ type: 'unknown' }), /工程类型/);
});

test('capabilities can coexist and keep their project-local directories', () => {
  const config = validateProjectConfig({ type: 'general', capabilities: { autosar: true, adas: true, diagnostics: true, calibration: false, aaos: false }, autosar: { profile: 'eb', platform: 'AP' }, domains: { adas: { rosRoot: 'src', scenarioRoot: 'scenarios', mapRoot: 'maps' }, diagnostics: { odxRoot: 'diagnostics' } } });
  assert.equal(config.type, 'autosar');
  assert.equal(config.capabilities.adas, true);
  assert.equal(config.capabilities.diagnostics, true);
  assert.equal(config.autosar.platform, 'AP');
  assert.equal(config.domains.adas.scenarioRoot, 'scenarios');
  assert.equal(config.domains.diagnostics.odxRoot, 'diagnostics');
  assert.throws(() => validateProjectConfig({ type: 'general', capabilities: { adas: true }, domains: { adas: { rosRoot: '../outside' } } }), /当前项目内/);
});

test('file evidence suggests relevant capabilities without mistaking any ROS or Android build for an automotive project', () => {
  const evidence = detectProjectCapabilities(['arxml/Ecu.arxml', 'src/package.xml', 'scenario/town.xosc', 'road/town.xodr', 'diag/service.odx', 'cal/data.a2l', 'hardware/interfaces/automotive/vehicle/IVehicle.aidl'], [{ path: 'logs/drive.mf4' }, { path: 'diag/catalog.pdx' }]);
  assert.deepEqual(Object.fromEntries(Object.entries(evidence).map(([id, item]) => [id, item.suggested])), { design: false, autosar: true, adas: true, diagnostics: true, calibration: true, aaos: true });
  const generic = detectProjectCapabilities(['package.xml', 'app/Android.bp']);
  assert.equal(generic.adas.suggested, false);
  assert.equal(generic.aaos.suggested, false);
});

test('project scan indexes text standards and lists large binary assets without reading them as code', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'domain-assets-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'scene.xosc'), '<OpenSCENARIO/>');
  await fs.writeFile(path.join(root, 'large.xodr'), 'x'.repeat(300 * 1024));
  await fs.writeFile(path.join(root, 'drive.mf4'), Buffer.from([0, 255, 0, 255]));
  const scan = await new Project(root).scan();
  assert.ok(scan.files.some(file => file.path === 'scene.xosc'));
  assert.ok(scan.assets.some(file => file.path === 'drive.mf4'));
  assert.ok(scan.assets.some(file => file.path === 'large.xodr'));
  assert.equal(scan.files.some(file => file.path === 'drive.mf4'), false);
  assert.equal(scan.capabilityEvidence.adas.suggested, true);
  assert.equal(scan.capabilityEvidence.calibration.suggested, true);
});

test('project configuration persists by absolute project root', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'project-config-')); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const first = new ProjectConfigStore(directory);
  await first.save('/projects/vehicle', { type: 'autosar', autosar: { profile: 'eb', platform: 'auto' } });
  await first.save('/projects/mobile', { type: 'android', android: { module: 'app' } });
  const restored = new ProjectConfigStore(directory);
  assert.equal((await restored.get('/projects/vehicle')).autosar.profile, 'eb');
  assert.equal((await restored.get('/projects/mobile')).type, 'general');
  assert.equal(await restored.get('/projects/missing'), null);
});

test('software modes coexist with automotive capabilities and persist their directories', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'software-modes-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const modes = require('../src/ui/software-modes.js');
  const capabilities = Object.fromEntries(Object.keys(modes).map(id => [id, true]));
  capabilities.calibration = true;
  const domains = Object.fromEntries(Object.entries(modes).map(([id, mode]) => [id, Object.fromEntries(Object.keys(mode.fields).map(field => [field, `${id}/src`]))]));
  const store = new ProjectConfigStore(directory);
  await store.save('/projects/mixed', { type: 'general', capabilities, domains });
  const saved = await new ProjectConfigStore(directory).get('/projects/mixed');
  for (const [id, mode] of Object.entries(modes)) {
    assert.equal(saved.capabilities[id], true);
    for (const field of Object.keys(mode.fields)) assert.equal(saved.domains[id][field], `${id}/src`);
  }
  assert.equal(saved.capabilities.calibration, true);
  assert.equal(saved.capabilities.aaos, false);
  assert.equal(saved.capabilities.autosar, false);
  assert.throws(() => validateProjectConfig({ type: 'general', capabilities: { springboot: true }, domains: { springboot: { sourceRoot: '../outside' } } }), /当前项目内/);
});

test('all capabilities are optional, including when files have automotive evidence', () => {
  const modes = require('../src/ui/software-modes.js');
  const config = validateProjectConfig({ type: 'general', capabilities: {}, domains: { android: { moduleRoot: 'app' } } });
  assert.equal(Object.values(config.capabilities).some(Boolean), false);
  assert.deepEqual(config.domains, {});
  assert.equal(config.type, 'general');
  assert.equal(config.autosar, undefined);
  for (const id of Object.keys(modes)) assert.equal(config.capabilities[id], false);
  assert.equal(detectProjectCapabilities(['Ecu.arxml']).autosar.suggested, true);
});
