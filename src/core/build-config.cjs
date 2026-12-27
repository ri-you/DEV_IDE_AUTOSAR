/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const {validateAdvanced,cmakeCommand,buildEvidence}=require('./build-environment.cjs');
const { validateRuntime, validateLaunches, launchPreview } = require('./project-runtime.cjs');

const COMMAND_FIELDS = ['build', 'run', 'debug'];

async function detectBuildSystems(root, platform = process.platform) {
  const exists = async name => {
    try { return (await fs.stat(path.join(root, name))).isFile(); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  const systems = [];
  if (await exists('CMakeLists.txt')) systems.push({ id: 'cmake', label: 'CMake · C / C++', build: 'cmake -S . -B build && cmake --build build', run: '', debug: '' });
  if (await exists('Makefile') || await exists('makefile') || await exists('GNUmakefile')) systems.push({ id: 'make', label: 'Make · C / C++', build: 'make', run: '', debug: '' });
  if (await exists('gradlew') || await exists('gradlew.bat') || await exists('build.gradle') || await exists('build.gradle.kts')) {
    const wrapper = platform === 'win32' ? await exists('gradlew.bat') ? 'gradlew.bat' : 'gradle' : await exists('gradlew') ? './gradlew' : 'gradle';
    systems.push({ id: 'gradle', label: 'Gradle · Java / Kotlin', build: `${wrapper} build`, run: '', debug: '' });
  }
  if (await exists('mvnw') || await exists('mvnw.cmd') || await exists('pom.xml')) {
    const wrapper = platform === 'win32' ? await exists('mvnw.cmd') ? 'mvnw.cmd' : 'mvn' : await exists('mvnw') ? './mvnw' : 'mvn';
    systems.push({ id: 'maven', label: 'Maven · Java / Kotlin', build: `${wrapper} package`, run: '', debug: '' });
  }
  const entries = await fs.readdir(root, { withFileTypes: true });
  if (await exists('pyproject.toml') || await exists('requirements.txt') || entries.some(item => item.isFile() && item.name.endsWith('.py'))) {
    const excluded = platform === 'win32' ? '"[\\\\/](\\.venv|venv|site-packages)[\\\\/]"' : "'/(\\.venv|venv|site-packages)/'";
    systems.push({ id: 'python', label: 'Python · 语法检查', build: `${platform === 'win32' ? 'py' : 'python3'} -m compileall -q -x ${excluded} .`, run: '', debug: '' });
  }
  if (await exists('package.json')) {
    let scripts = {};
    try { scripts = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).scripts || {}; }
    catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
    systems.push({ id: 'npm', label: 'npm · Node.js', build: scripts.build ? 'npm run build' : scripts.compile ? 'npm run compile' : '', run: scripts.start ? 'npm start' : '', debug: scripts.debug ? 'npm run debug' : '' });
  }
  systems.push({ id: 'custom', label: '自定义命令', build: '', run: '', debug: '' });
  return systems;
}

function validateBuildConfig(input, systems) {
  if (!input || typeof input !== 'object' || !systems.some(item => item.id === input.system)) throw new Error('请选择有效的构建方式');
  const config = { system: input.system };
  for (const field of COMMAND_FIELDS) {
    const value = input[field];
    if (typeof value !== 'string' || value.length > 8192 || value.includes('\0')) throw new Error(`${field} 命令无效`);
    config[field] = value.trim();
  }
  return {...config,...validateAdvanced(input), ...(input.runtime !== undefined ? { runtime: validateRuntime(input.runtime) } : {}), ...(input.launches !== undefined ? validateLaunches(input.launches, input.activeLaunch || '') : {})};
}

class BuildConfigStore {
  constructor(directory) { this.file = path.join(directory, 'build-configs.json'); this.records = {}; this.loaded = false; this.queue = Promise.resolve(); }
  async load() {
    if (this.loaded) return;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('构建配置格式无效');
      this.records = parsed;
    } catch (error) { if (error.code !== 'ENOENT') throw new Error(`构建配置读取失败：${error.message}`); }
    this.loaded = true;
  }
  async get(root) {
    await this.load();
    const systems = await detectBuildSystems(root);
    const stored = this.records[root];
    const selected = systems.find(item => item.id === stored?.system) || systems[0];
    const fallback = { system: selected.id, build: selected.build, run: selected.run, debug: selected.debug,
      ...(stored ? validateAdvanced(stored) : {}),
      ...(stored?.runtime !== undefined ? { runtime: validateRuntime(stored.runtime) } : {}),
      ...(stored?.launches !== undefined ? validateLaunches(stored.launches, stored.activeLaunch || '') : {}) };
    const config = stored && selected.id === stored.system ? validateBuildConfig(stored, systems) : fallback;
    return { systems, config, effectiveRun: launchPreview(config.launches?.find(item => item.id === config.activeLaunch)) || config.run, saved: Boolean(stored), ...await buildEvidence(root,config) };
  }
  async runtime(root) { await this.load(); return validateRuntime(this.records[root]?.runtime); }
  async executionSettings(root) { await this.load(); return { runtime: validateRuntime(this.records[root]?.runtime), environment: this.records[root]?.environment || {}, buildDirectory: this.records[root]?.cmake?.buildDirectory || 'build' }; }
  async save(root, input) {
    const systems = await detectBuildSystems(root);
    const config = validateBuildConfig(input, systems);
    const operation = this.queue.catch(() => {}).then(async () => {
      await this.load();
      this.records[root] = config;
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, JSON.stringify(this.records, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        await fs.rename(temporary, this.file);
      } catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
      return { systems, config: structuredClone(config), effectiveRun: launchPreview(config.launches?.find(item => item.id === config.activeLaunch)) || config.run, saved: true, ...await buildEvidence(root,config) };
    });
    this.queue = operation;
    return operation;
  }
}

module.exports = { cmakeCommand, buildEvidence, BuildConfigStore, detectBuildSystems, validateBuildConfig };
