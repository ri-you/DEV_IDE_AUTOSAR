/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { validateConfig } = require('./rag.cjs');

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
    await fs.chmod(file, 0o600);
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}

class RagLibraryStore {
  constructor(directory) { this.directory = directory; this.file = path.join(directory, 'rag-libraries.json'); this.queue = Promise.resolve(); }
  mutate(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }
  async list() {
    try {
      const records = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (!Array.isArray(records)) throw new Error('资料库列表格式无效');
      return records;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new Error(`RAG 资料库无法读取：${error.message}`);
    }
  }
  async get(id) { return (await this.list()).find(item => item.id === id) || null; }
  async save(input) {
    return this.mutate(async () => {
    if (!input || typeof input !== 'object') throw new Error('RAG 资料库参数无效');
    if (typeof input.folder !== 'string' || !path.isAbsolute(input.folder)) throw new Error('请选择资料目录');
    const folder = await fs.realpath(input.folder);
    if (!(await fs.stat(folder)).isDirectory()) throw new Error('RAG 来源必须是目录');
    const name = String(input.name || path.basename(folder)).trim();
    if (!name || name.length > 100 || /[\r\n\0]/.test(name)) throw new Error('资料库名称无效');
    const embedding = validateConfig({ ...input, enabled: true });
    const records = await this.list();
    const existing = input.id ? records.find(item => item.id === input.id) : null;
    if (input.id && !existing) throw new Error('资料库不存在');
    if (records.some(item => item.folder === folder && item.id !== existing?.id)) throw new Error('该目录已导入为资料库');
    const record = { id: existing?.id || crypto.randomUUID(), name, folder, ...embedding };
    if (existing) records[records.indexOf(existing)] = record;
    else records.push(record);
    await writeJson(this.file, records);
    return record;
    });
  }
  async remove(id) {
    return this.mutate(async () => {
    const records = await this.list();
    if (!records.some(item => item.id === id)) throw new Error('资料库不存在');
    await writeJson(this.file, records.filter(item => item.id !== id));
    await fs.rm(path.join(this.directory, 'rag-libraries', hash(id)), { recursive: true, force: true });
    });
  }
}

class ProjectRagStore {
  constructor(directory) { this.directory = directory; }
  fileFor(projectRoot) { return path.join(this.directory, 'rag-projects', `${hash(projectRoot)}.json`); }
  async get(projectRoot) {
    try { return this.validate(JSON.parse(await fs.readFile(this.fileFor(projectRoot), 'utf8'))); }
    catch (error) { if (error.code === 'ENOENT') return { enabled: false, libraryIds: [] }; throw new Error(`项目 RAG 设置无法读取：${error.message}`); }
  }
  validate(input) {
    if (!input || typeof input !== 'object' || !Array.isArray(input.libraryIds) || input.libraryIds.length > 30 || input.libraryIds.some(id => typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id))) throw new Error('项目 RAG 设置无效');
    return { enabled: input.enabled === true, libraryIds: [...new Set(input.libraryIds)] };
  }
  async save(projectRoot, input) {
    const value = this.validate(input);
    await writeJson(this.fileFor(projectRoot), value);
    return value;
  }
}

module.exports = { RagLibraryStore, ProjectRagStore };
