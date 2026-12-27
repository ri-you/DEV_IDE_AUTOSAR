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
const { ChatStore } = require('../src/core/chat-store.cjs');
test('coding task states survive reload without treating user-supplied states as assistant status', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-chat-task-state-')); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new ChatStore(directory), view = await store.open('/project/one');
  await store.append('/project/one', view.activeId, { role: 'user', content: '下一条需求', taskState: 'applied' });
  await store.append('/project/one', view.activeId, { role: 'assistant', kind: 'notice', content: '修改已应用', taskState: 'applied' });
  const restored = await new ChatStore(directory).open('/project/one');
  assert.equal(restored.current.messages[0].taskState, undefined);
  assert.equal(restored.current.messages[1].taskState, 'applied');
});

test('chats stay separate by project and survive reopening the store', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-chats-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new ChatStore(directory);
  const first = await store.open('/project/one');
  const oldId = first.current.id;
  await store.append('/project/one', oldId, { role: 'user', content: '分析入口文件\n和依赖' });
  await store.append('/project/one', oldId, { role: 'assistant', content: '入口在 src/main.cjs' });
  const next = await store.create('/project/one');
  assert.notEqual(next.current.id, oldId);
  assert.equal(next.chats.length, 2);
  await store.append('/project/one', next.current.id, { role: 'user', content: '添加一个按钮' });
  const other = await store.open('/project/two');
  assert.equal(other.chats.length, 1);
  assert.equal(other.current.messages.length, 0);

  const reopened = new ChatStore(directory);
  const restored = await reopened.open('/project/one');
  assert.equal(restored.current.id, next.current.id);
  assert.equal(restored.chats[0].title, '添加一个按钮');
  const previous = await reopened.select('/project/one', oldId);
  assert.equal(previous.current.messages[0].content, '分析入口文件\n和依赖');
  assert.equal(previous.current.messages[1].content, '入口在 src/main.cjs');
  assert.equal((await reopened.open('/project/two')).current.messages.length, 0);
  await assert.rejects(reopened.select('/project/two', oldId), /聊天记录不存在/);
  await assert.rejects(reopened.append('/project/one', oldId, { role: 'system', content: 'invalid' }), /聊天消息无效/);
});

test('deleting a chat preserves other scopes and always leaves an active conversation', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-chat-delete-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new ChatStore(directory);
  const first = await store.open('/project/one');
  const second = await store.create('/project/one');
  const other = await store.open('local-code-studio:general-chat');
  const afterInactive = await store.delete('/project/one', first.activeId);
  assert.equal(afterInactive.activeId, second.activeId);
  assert.equal(afterInactive.chats.length, 1);
  const afterLast = await store.delete('/project/one', second.activeId);
  assert.equal(afterLast.chats.length, 1);
  assert.notEqual(afterLast.activeId, second.activeId);
  assert.equal(afterLast.current.messages.length, 0);
  assert.equal((await store.open('local-code-studio:general-chat')).activeId, other.activeId);
  await assert.rejects(store.delete('/project/one', second.activeId), /聊天记录不存在/);
  assert.equal((await new ChatStore(directory).open('/project/one')).activeId, afterLast.activeId);
});
