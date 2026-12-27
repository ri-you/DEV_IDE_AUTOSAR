/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createTwoFilesPatch } = require('diff');
const { digest, MAX_BYTES } = require('./project.cjs');
const { validateProjectChanges } = require('./language-validation.cjs');

async function atomicWrite(absolute, content, isNew) {
  const temp = path.join(path.dirname(absolute), `.local-code-${randomUUID()}.tmp`);
  const mode = isNew ? 0o644 : (await fs.stat(absolute)).mode & 0o777;
  try {
    await fs.writeFile(temp, content, { encoding: 'utf8', flag: 'wx', mode });
    if (isNew) await fs.link(temp, absolute); // Fails rather than overwriting an existing file.
    else await fs.rename(temp, absolute);
  } finally { await fs.unlink(temp).catch(() => {}); }
}

async function prepare(project, response, allowedPaths) {
  if (!response || typeof response.summary !== 'string' || !Array.isArray(response.changes) || response.changes.length > 20) throw new Error('模型返回的修改格式无效，请重试或换一个模型');
  const states = new Map();
  for (const edit of response.changes) {
    if (typeof edit.path !== 'string' || !['create', 'replace'].includes(edit.action)) throw new Error('修改包含无效操作');
    const absolute = await project.resolve(edit.path, { create: true });
    const indexed = project.files.get(edit.path);
    let before = null;
    try { before = await project.read(edit.path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const existing = states.get(edit.path);
    if (existing && edit.action !== 'replace') throw new Error(`同一文件只能包含连续的 replace 操作：${edit.path}`);
    const current = existing?.after ?? before;
    let after;
    if (edit.action === 'create') {
      if (before !== null) throw new Error(`不能覆盖已存在的文件：${edit.path}`);
      after = edit.content;
    } else {
      if (!indexed || !allowedPaths.includes(edit.path)) throw new Error(`模型未读取此文件，不能修改：${edit.path}。请选中该文件后重试。`);
      if (before === null || digest(before) !== indexed.hash) throw new Error(`文件已变化，请重新生成：${edit.path}`);
      if (typeof edit.search !== 'string' || !edit.search || typeof edit.replace !== 'string') throw new Error('替换操作缺少 search / replace');
      if (current.split(edit.search).length !== 2) throw new Error(`替换片段必须在当前修改结果中精确匹配且只出现一次：${edit.path}`);
      after = current.replace(edit.search, () => edit.replace);
    }
    if (typeof after !== 'string' || Buffer.byteLength(after) > MAX_BYTES || after.includes('\0')) throw new Error('修改结果不是有效的文本文件或超过大小限制');
    states.set(edit.path, { path: edit.path, absolute, before: existing?.before ?? before, after });
  }
  const changes = [...states.values()].filter(change => change.before !== change.after).map(change => ({ ...change, diff: createTwoFilesPatch(change.path, change.path, change.before ?? '', change.after, '原始', '修改后') }));
  return { summary: response.summary, changes };
}

class ChangeManager {
  constructor(project, checkpoints = null) { this.checkpoints = checkpoints; this.project = project; this.pending = null; this.undoState = null; this.busy = false; }
  async apply({ signal } = {}) {
    if (this.busy) throw new Error('正在写入，请稍候');
    if (!this.pending?.changes.length) throw new Error('没有待应用的修改');
    this.busy = true;
    try {
      signal?.throwIfAborted();
      await this.project.revealPath('');
      // A caller may have edited an untouched dependency while the proposal was
      // awaiting approval. Validate against current files, not the old index.
      await this.project.scan();
      const validation = await validateProjectChanges(this.project, this.pending, { signal });
      if (validation.findings.length) throw new Error(`修改预检失败：${validation.findings.map(item => `${item.path}:${item.line} ${item.message}`).join('；')}`);
      this.pending.validation = validation;
      const checkpointId = this.checkpoints ? await this.checkpoints.save(this.project.root,this.pending) : null;
      try {await this.write(this.pending.changes,false);} catch(error) {if(checkpointId && !error.message.includes('回滚失败'))await this.checkpoints.remove(this.project.root,checkpointId).catch(()=>{});throw error;}
      this.pending.checkpointId = checkpointId;
      this.undoState = this.pending;
      this.pending = null;
    } finally { this.busy = false; }
  }
  async undo() {
    if (this.busy) throw new Error('正在写入，请稍候');
    if (!this.undoState) throw new Error('没有可以撤销的修改');
    this.busy = true;
    try {
      await this.write(this.undoState.changes, true);
      if(this.checkpoints && this.undoState.checkpointId)await this.checkpoints.markRestored(this.project.root,this.undoState.checkpointId);
      this.undoState = null;
      this.pending = null;
    } finally { this.busy = false; }
  }
  async write(changes, reverse) {
    // Validate the entire batch before the first write. Re-check immediately before each write.
    const check = async change => {
      const absolute = await this.project.resolve(change.path, { create: true });
      let actual = null;
      try { actual = await this.project.read(change.path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (actual !== (reverse ? change.after : change.before)) throw new Error(`文件已在外部修改，操作已停止：${change.path}`);
      return absolute;
    };
    for (const change of changes) await check(change);
    const done = [];
    try {
      for (const change of changes) {
        const absolute = await check(change);
        const value = reverse ? change.before : change.after;
        await fs.mkdir(path.dirname(absolute), { recursive: true });
        if (value === null) await fs.unlink(absolute);
        else await atomicWrite(absolute, value, (reverse ? change.after : change.before) === null);
        done.push(change);
      }
    } catch (error) {
      const failures = [];
      for (const change of done.reverse()) {
        try {
          const absolute = await this.project.resolve(change.path, { create: true });
          const expected = reverse ? change.before : change.after;
          let actual = null;
          try { actual = await this.project.read(change.path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
          if (actual !== expected) throw new Error('外部修改');
          const original = reverse ? change.after : change.before;
          if (original === null) await fs.unlink(absolute);
          else await atomicWrite(absolute, original, expected === null);
        } catch { failures.push(change.path); }
      }
      throw new Error(`${error.message}${failures.length ? '；回滚失败，请手动检查：' + failures.join(', ') : ''}`);
    }
  }
}
module.exports = { prepare, ChangeManager };
