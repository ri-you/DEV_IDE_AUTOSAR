/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

class ChatStore {
  constructor(directory) {
    this.file = path.join(directory, 'chats.json');
    this.records = {};
    this.loaded = false;
    this.queue = Promise.resolve();
  }

  async load() {
    if (this.loaded) return;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('聊天记录格式无效');
      this.records = parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`聊天记录读取失败：${error.message}`);
    }
    this.loaded = true;
  }

  async mutate(fn) {
    const operation = this.queue.catch(() => {}).then(async () => {
      await this.load();
      const result = fn();
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, JSON.stringify(this.records, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        await fs.rename(temporary, this.file);
      } catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
      return result;
    });
    this.queue = operation;
    return operation;
  }

  project(root) {
    if (typeof root !== 'string' || !root) throw new Error('请先打开项目');
    return this.records[root] ||= { activeId: null, chats: [] };
  }

  createIn(project) {
    const now = new Date().toISOString();
    const chat = { id: randomUUID(), title: '新聊天', createdAt: now, updatedAt: now, messages: [] };
    project.chats.unshift(chat);
    project.activeId = chat.id;
    return chat;
  }

  view(project, chat) {
    return {
      activeId: project.activeId,
      chats: project.chats.map(({ id, title, createdAt, updatedAt, messages }) => ({ id, title, createdAt, updatedAt, messageCount: messages.length })),
      current: structuredClone(chat)
    };
  }

  async open(root) {
    return this.mutate(() => {
      const project = this.project(root);
      const chat = project.chats.find(item => item.id === project.activeId) || this.createIn(project);
      return this.view(project, chat);
    });
  }

  async create(root) {
    return this.mutate(() => {
      const project = this.project(root);
      return this.view(project, this.createIn(project));
    });
  }

  async select(root, id) {
    return this.mutate(() => {
      const project = this.project(root);
      const chat = project.chats.find(item => item.id === id);
      if (!chat) throw new Error('聊天记录不存在');
      project.activeId = id;
      return this.view(project, chat);
    });
  }

  async delete(root, id) {
    return this.mutate(() => {
      const project = this.project(root);
      const index = project.chats.findIndex(item => item.id === id);
      if (index < 0) throw new Error('聊天记录不存在');
      project.chats.splice(index, 1);
      let active = project.chats.find(item => item.id === project.activeId);
      if (!active) {
        active = project.chats[0] || this.createIn(project);
        project.activeId = active.id;
      }
      return this.view(project, active);
    });
  }

  async append(root, id, input) {
    if (!input || !['user', 'assistant'].includes(input.role) || typeof input.content !== 'string' || !input.content.trim() || input.content.length > 1_000_000 || !['normal', 'error', 'notice'].includes(input.kind || 'normal')) throw new Error('聊天消息无效');
    return this.mutate(() => {
      const project = this.project(root);
      const chat = project.chats.find(item => item.id === id);
      if (!chat) throw new Error('聊天记录不存在');
      chat.messages.push({ role: input.role, content: input.content, kind: input.kind || 'normal', at: new Date().toISOString(), ...(typeof input.executionId==='string'&&/^[a-f0-9-]{36}$/.test(input.executionId)?{executionId:input.executionId}:{}) });
      if (input.role === 'assistant' && ['proposed', 'completed', 'applied', 'discarded', 'superseded', 'failed'].includes(input.taskState)) chat.messages.at(-1).taskState = input.taskState;
      if (input.role === 'user' && chat.title === '新聊天') chat.title = input.content.split(/\r?\n/)[0].trim().slice(0, 48) || '新聊天';
      chat.updatedAt = new Date().toISOString();
      project.chats.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      return this.view(project, chat);
    });
  }
}

module.exports = { ChatStore };
