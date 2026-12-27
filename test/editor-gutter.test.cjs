/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { supportsBreakpoints, lineCount, remap, createStore } = require('../src/ui/editor-gutter.js');

test('source languages support breakpoints; data files only show line numbers', () => {
  for (const language of ['java', 'python', 'javascript', 'cpp']) assert.equal(supportsBreakpoints(language), true);
  for (const language of ['xml', 'json', 'markdown', 'text']) assert.equal(supportsBreakpoints(language), false);
  assert.equal(lineCount('one\ntwo\n'), 3);
});

test('breakpoints follow inserted and deleted lines and disappear with deleted code', () => {
  assert.deepEqual(remap([2, 3], 'a\nb\nc', 'intro\na\nb\nc'), [3, 4]);
  assert.deepEqual(remap([1, 2, 3], 'a\nb\nc', 'a\nc'), [1, 2]);
  assert.deepEqual(remap([2, 3], 'a\nb\nc', 'a\nupdated\nc'), [2, 3]);
  assert.deepEqual(remap([2, 3], 'a\nb\nc', 'a\nb\nnew\nc'), [2, 4]);
  assert.deepEqual(remap([1, 2, 3], 'a\nb\nc', 'b\nc'), [1, 2]);
});

test('breakpoints survive reload, toggle off and remain isolated by project and file', () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  let store = createStore(storage);
  store.toggle('/one', 'main.py', 2);
  store = createStore(storage);
  assert.deepEqual(store.get('/one', 'main.py'), [2]);
  assert.deepEqual(store.get('/two', 'main.py'), []);
  assert.deepEqual(store.get('/one', 'main.java'), []);
  store.update('/one', 'main.py', 'a\nb', 'new\na\nb');
  assert.deepEqual(store.get('/one', 'main.py'), [3]);
  store.toggle('/one', 'main.py', 3);
  assert.deepEqual(createStore(storage).get('/one', 'main.py'), []);
});
