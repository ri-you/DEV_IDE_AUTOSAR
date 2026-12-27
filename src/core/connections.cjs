/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const providers = new Set(['ollama', 'lmstudio', 'deepseek', 'openai', 'gemini']);
function validate(input) {
  if (!input || !providers.has(input.provider)) throw new Error('连接平台无效');
  const text = (key, max) => { const value = input[key] ?? ''; if (typeof value !== 'string' || value.length > max || /[\r\n\0]/.test(value)) throw new Error('连接配置格式无效'); return value.trim(); };
  const base = text('base', 2048), apiKey = text('apiKey', 8192), name = text('name', 80), model = text('model', 200);
  let url; try { url = new URL(base); } catch { throw new Error('请输入有效的服务器地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('服务器地址不能包含账号、密码、查询参数或锚点');
  return { provider: input.provider, base, apiKey: input.provider === 'ollama' ? '' : apiKey, name: name || `${input.provider} · ${url.host}`, model };
}
class ConnectionStore {
  constructor(directory) { this.file = path.join(directory, 'connections.json'); this.queue = Promise.resolve(); }
  run(fn) { const result = this.queue.then(fn); this.queue = result.catch(() => {}); return result; }
  async read() {
    let text;
    try { text = await fs.readFile(this.file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { records: [], activeId: null }; throw new Error('无法读取已保存连接'); }
    try {
      const data = JSON.parse(text);
      if (data.version !== 1 || !Array.isArray(data.records) || data.records.length > 100) throw new Error();
      for (const record of data.records) { validate(record); if (typeof record.id !== 'string') throw new Error(); }
      // Migrate older multi-profile records: retain the newest token for each address.
      const seen = new Set();
      data.records = data.records.filter(r => { const key = JSON.stringify([r.provider, r.base]); if (seen.has(key)) return false; seen.add(key); return true; });
      if (!data.records.some(r => r.id === data.activeId)) data.activeId = null;
      return data;
    } catch { throw new Error('连接记录已损坏，原文件未被覆盖'); }
  }
  async write(data) {
    const content = JSON.stringify({ ...data, version: 1 }, null, 2);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try { await fs.writeFile(temp, content, { mode: 0o600, flag: 'wx' }); await fs.rename(temp, this.file); await fs.chmod(this.file, 0o600); }
    catch { throw new Error('连接记录写入失败，请检查磁盘空间和目录权限'); }
    finally { await fs.rm(temp, { force: true }).catch(() => {}); }
  }
  summary(data) { return { activeId: data.activeId, records: data.records.map(({ apiKey, ...record }) => ({ ...record, hasToken: !!apiKey })) }; }
  list() { return this.run(async () => this.summary(await this.read())); }
  get(id) { return this.run(async () => { const data = await this.read(); const record = data.records.find(r => r.id === id); if (!record) throw new Error('该连接记录已不存在'); return record; }); }
  save(input) { return this.run(async () => {
    const record = validate(input), data = await this.read();
    const existing = data.records.find(r => r.provider === record.provider && r.base === record.base);
    if (!existing && data.records.length >= 100) throw new Error('最多保存 100 条连接，请删除不再使用的记录');
    const saved = { ...record, id: existing?.id || randomUUID() };
    data.records = [saved, ...data.records.filter(r => r.id !== saved.id)]; data.activeId = saved.id;
    await this.write(data); return { id: saved.id, ...this.summary(data) };
  }); }
  remove(id) { return this.run(async () => {
    const data = await this.read(); data.records = data.records.filter(r => r.id !== id);
    if (data.activeId === id) data.activeId = null;
    await this.write(data); return this.summary(data);
  }); }
}
module.exports = { ConnectionStore, validate };
