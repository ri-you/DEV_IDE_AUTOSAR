/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSuggestion, suggestionMessages } = require('../src/core/terminal-ai.cjs');

test('terminal AI parses one reviewable command and rejects multiline output', () => {
  assert.deepEqual(parseSuggestion('```json\n{"command":"npm test","explanation":"运行项目测试"}\n```'), { command: 'npm test', explanation: '运行项目测试' });
  assert.throws(() => parseSuggestion('{"command":"npm test\\nnpm run pack","explanation":"运行两条命令"}'), /命令格式无效/);
});

test('terminal AI prompt uses the active platform, cwd and manifest', () => {
  const messages = suggestionMessages({ prompt: '编译项目', platform: 'win32', cwd: 'C:\\work', projectRoot: 'C:\\work', files: ['package.json'], manifest: '{"scripts":{"pack":"builder"}}' });
  assert.match(messages[0].content, /Windows cmd\.exe/);
  assert.match(messages[1].content, /C:\\work/);
  assert.match(messages[1].content, /"pack":"builder"/);
});
