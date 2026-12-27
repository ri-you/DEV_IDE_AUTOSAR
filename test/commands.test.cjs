/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runCommand, automatic, validateCommand, splitSimpleCommand, windowsShimLine } = require('../src/core/commands.cjs');
async function directory(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'command-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true })); return root;
}
test('automatic policy accepts finite checks but does not accept installs, push, shell or eval', () => {
  for (const spec of [{ command: 'npm', args: ['run', 'test'] }, { command: 'git', args: ['status', '--short'] }, { command: 'node', args: ['--version'] }]) assert.equal(automatic(spec), true);
  for (const spec of [{ command: 'npm', args: ['install'] }, { command: 'git', args: ['push'] }, { command: 'sh', args: ['-c', 'echo hi'] }, { command: 'node', args: ['-e', 'console.log(1)'] }, { command: 'npm', args: ['run', 'lint', '--', '--fix'] }]) assert.equal(automatic(spec), false);
  assert.throws(() => validateCommand({ command: 'npm test && echo hi', args: [] }));
});
test('simple flattened model commands are safely split without invoking a shell', () => {
  assert.deepEqual(validateCommand({ command: 'npm run test', args: [] }), { command: 'npm', args: ['run', 'test'], cwd: '.', reason: '', timeoutSeconds: 1800 });
  assert.deepEqual(validateCommand({ command: 'node', args: '--test "test/my file.test.js"' }).args, ['--test', 'test/my file.test.js']);
  assert.deepEqual(splitSimpleCommand("git diff --stat 'src/my file.js'"), ['git', 'diff', '--stat', 'src/my file.js']);
  for (const value of ['npm test && echo bad', 'npm test | tee out', 'npm test > out', 'echo $(whoami)', 'echo `whoami`']) assert.throws(() => validateCommand({ command: value, args: [] }), /Shell 语法/);
});
test('command returns real stdout, stderr, exit status and current working directory', async t => {
  const root = await directory(t), events = [];
  const result = await runCommand(root, { command: 'node', args: ['-e', 'console.log(process.cwd()); console.error("diagnostic"); process.exitCode=3;'] }, { approve: async () => true, onEvent: e => events.push(e) });
  assert.equal(result.exitCode, 3); assert.match(result.output, /diagnostic/);
  assert.ok(result.output.includes(await fs.realpath(root)));
  assert.ok(events.some(e => e.type === 'command-output'));
});
test('disabled and rejected commands do not execute', async t => {
  const root = await directory(t), spec = { command: 'node', args: ['-e', 'require("fs").writeFileSync("bad.txt","bad")'] };
  assert.equal((await runCommand(root, spec, { policy: 'disabled' })).skipped, true);
  assert.equal((await runCommand(root, spec, { approve: async () => false })).skipped, true);
  await assert.rejects(fs.stat(path.join(root, 'bad.txt')), { code: 'ENOENT' });
});
test('commands are stopped on timeout and abort', async t => {
  const root = await directory(t), spec = { command: 'node', args: ['-e', 'setInterval(()=>{},1000)'], timeoutSeconds: 1 };
  assert.equal((await runCommand(root, spec, { approve: async () => true })).timedOut, true);
  const controller = new AbortController();
  const result = runCommand(root, { ...spec, timeoutSeconds: 30 }, { signal: controller.signal, approve: async () => true, onEvent: e => { if (e.type === 'command-start' && !e.awaitingApproval) setTimeout(() => controller.abort(), 80); } });
  assert.equal((await result).cancelled, true);
});
test('working directory cannot escape the project and missing executables return feedback', async t => {
  const root = await directory(t);
  await assert.rejects(runCommand(root, { command: 'node', args: ['--version'], cwd: '..' }), /项目内/);
  const result = await runCommand(root, { command: 'local-code-nonexistent-executable', args: [] }, { approve: async () => true });
  assert.equal(result.exitCode, null); assert.match(result.output, /无法启动/);
});
test('Windows shim quoting supports spaces and rejects cmd metacharacters', () => {
  assert.equal(windowsShimLine('C:\\Program Files\\nodejs\\npm.cmd', ['run', 'test']), '""C:\\Program Files\\nodejs\\npm.cmd" "run" "test""');
  for (const arg of ['x&whoami', '%PATH%', '!VAR!', 'x"', 'a|b', '^x']) assert.throws(() => windowsShimLine('npm.cmd', [arg]));
});
