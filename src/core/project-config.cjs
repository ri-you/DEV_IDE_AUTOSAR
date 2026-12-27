/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const SOFTWARE_MODES = require('../ui/software-modes.js');

const TYPES = new Set(['general', 'autosar', 'design']);
const LEGACY_GENERAL_TYPES = new Set(['java', 'android']);
const AUTOSAR_PROFILES = new Set(['auto', 'standard', 'eb', 'vector']);
const AUTOSAR_PLATFORMS = new Set(['auto', 'CP', 'AP', 'MIXED']);
const VENDOR_TOOLS = new Set(['auto', 'vector', 'vector-adaptive', 'eb-tresos', 'eb-corbos']);
const CAPABILITIES = ['design', 'autosar', 'adas', 'diagnostics', 'calibration', 'aaos', ...Object.keys(SOFTWARE_MODES)];
const DOMAIN_FIELDS = {
  adas: ['rosRoot', 'scenarioRoot', 'mapRoot'],
  diagnostics: ['odxRoot'],
  calibration: ['a2lRoot', 'measurementRoot'],
  aaos: ['moduleRoot', 'vhalRoot'],
  ...Object.fromEntries(Object.entries(SOFTWARE_MODES).map(([id, mode]) => [id, Object.keys(mode.fields)]))
};

function detectProjectCapabilities(files = [], assets = []) {
  const paths = [...files, ...assets].map(item => typeof item === 'string' ? item : item?.path).filter(Boolean);
  const matching = predicate => {
    const hits = paths.filter(path => predicate(path.toLowerCase()));
    return { count: hits.length, examples: hits.slice(0, 5), suggested: hits.length > 0 };
  };
  const result = {
    design: matching(path => /\.design$/.test(path)),
    autosar: matching(path => /\.(?:arxml|dvjson|adpa)$/.test(path)),
    adas: matching(path => /\.(?:xosc|osc|xodr|mcap|db3|bag)$/.test(path) || /(?:^|\/)package\.xml$/.test(path) || path.includes('autoware')),
    diagnostics: matching(path => /\.(?:odx|pdx)$/.test(path)),
    calibration: matching(path => /\.(?:a2l|aml|mf4|mdf)$/.test(path)),
    aaos: matching(path => /(?:^|\/)ivehicle\.aidl$/.test(path) || path.includes('/automotive/') || path.startsWith('packages/services/car/'))
  };
  result.adas.suggested = paths.some(path => /\.(?:xosc|osc|xodr)$/.test(path.toLowerCase()) || path.toLowerCase().includes('autoware'));
  return result;
}

function projectDirectory(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new Error('项目资料目录必须是相对路径');
  const normalized = value.trim().replaceAll('\\', '/').replace(/\/$/, '');
  if (!normalized || normalized === '.') return '';
  if (normalized.length > 256 || normalized.startsWith('/') || /[:\0<>"|?*]/.test(normalized) || normalized.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('项目资料目录必须位于当前项目内');
  return normalized;
}

function vendorValidationConfig(input) {
  if (!input) return undefined;
  const tool = VENDOR_TOOLS.has(input.tool) ? input.tool : 'auto';
  const string = value => typeof value === 'string' ? value.trim().slice(0, 4096) : '';
  const args = Array.isArray(input.args) ? input.args.filter(value => typeof value === 'string').slice(0, 32).map(value => value.slice(0, 4096)) : [];
  return { tool, executable: string(input.executable), projectFile: string(input.projectFile), bswPackage: string(input.bswPackage), args };
}

function validateProjectConfig(input) {
  if (!input || (!TYPES.has(input.type) && !LEGACY_GENERAL_TYPES.has(input.type))) throw new Error('请选择有效的工程类型');
  const capabilities = Object.fromEntries(CAPABILITIES.map(id => [id, input.capabilities && typeof input.capabilities === 'object' ? input.capabilities[id] === true : (id === 'autosar' && input.type === 'autosar') || (id === 'design' && input.type === 'design')]));
  const config = { version: 2, type: capabilities.design ? 'design' : capabilities.autosar ? 'autosar' : 'general', capabilities };
  if (capabilities.autosar) config.autosar = {
    profile: AUTOSAR_PROFILES.has(input.autosar?.profile) ? input.autosar.profile : 'auto',
    platform: AUTOSAR_PLATFORMS.has(input.autosar?.platform) ? input.autosar.platform : 'auto'
  };
  if (capabilities.autosar && input.autosar?.vendorValidation) config.autosar.vendorValidation = vendorValidationConfig(input.autosar.vendorValidation);
  config.domains = {};
  for (const [id, fields] of Object.entries(DOMAIN_FIELDS)) if (capabilities[id]) {
    config.domains[id] = Object.fromEntries(fields.map(field => [field, projectDirectory(input.domains?.[id]?.[field])]));
  }
  return config;
}

class ProjectConfigStore {
  constructor(directory) { this.file = path.join(directory, 'project-configs.json'); this.loaded = false; this.records = {}; this.queue = Promise.resolve(); }
  async load() {
    if (this.loaded) return;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) for (const [root, config] of Object.entries(parsed)) {
        try { this.records[root] = validateProjectConfig(config); } catch {}
      }
    } catch (error) { if (error.code !== 'ENOENT') throw new Error(`工程配置读取失败：${error.message}`); }
    this.loaded = true;
  }
  async get(root) { await this.load(); return this.records[root] ? structuredClone(this.records[root]) : null; }
  async save(root, input) {
    const config = validateProjectConfig(input);
    this.queue = this.queue.then(async () => {
      await this.load(); this.records[root] = config;
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file, JSON.stringify(this.records, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    });
    await this.queue;
    return structuredClone(config);
  }
}

module.exports = { ProjectConfigStore, validateProjectConfig, vendorValidationConfig, detectProjectCapabilities, CAPABILITIES };
