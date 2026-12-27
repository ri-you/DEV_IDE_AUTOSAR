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
const { TerminalSession } = require('../src/core/terminal.cjs');
const { loadTerminalEnvironment } = require('../src/core/terminal-environment.cjs');

async function fixture(t, delay = '0.08') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-terminal-env-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const shell = path.join(root, 'shell'), count = path.join(root, 'init-count'), bin = path.join(root, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(shell, `#!/bin/sh\nif [ "$1" = "-lc" ]; then\n printf 'init\\n' >> "$STUDIO_TEST_COUNT"\n sleep ${delay}\n printf 'profile chatter that must not enter command output\\n'\n export PATH="$STUDIO_TEST_BIN:$PATH"\n export STUDIO_TEST_VALUE='ready'\n unset STUDIO_TEST_REMOVE\n exec /bin/sh -c "$2"\nfi\nexec /bin/sh "$@"\n`, { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'studio-test-cli'), '#!/bin/sh\nprintf "tool-ready\\n"\n', { mode: 0o700 });
  const env = { ...process.env, SHELL: shell, STUDIO_TEST_COUNT: count, STUDIO_TEST_BIN: bin, STUDIO_TEST_REMOVE: 'remove-me' };
  return { root, shell, env, count };
}

test('a terminal initializes its login environment once and preserves tool PATH, exports, unsets and task overrides', { skip: process.platform === 'win32' }, async t => {
  const { root, env, count } = await fixture(t);
  const events = [], session = new TerminalSession({ cwd: root, env, logDirectory: path.join(root, 'logs'), onEvent: event => events.push(event) });
  t.after(() => session.close());
  const first = await session.run('studio-test-cli');
  assert.equal(first.exitCode, 0); assert.equal(first.output, 'tool-ready\n');
  assert.equal((await session.run('test "$STUDIO_TEST_VALUE" = "ready" && test -z "$STUDIO_TEST_REMOVE"')).exitCode, 0);
  assert.equal((await session.run('test "$STUDIO_TEST_VALUE" = "override"', { env: { STUDIO_TEST_VALUE: 'override' } })).exitCode, 0);
  assert.equal(await fs.readFile(count, 'utf8'), 'init\n');
  assert.ok(!events.some(event => String(event.data).includes('profile chatter')));
  assert.equal(await fs.readFile(first.logPath, 'utf8'), 'tool-ready\n');
});

test('failed or timed-out environment loading falls back to the inherited environment', { skip: process.platform === 'win32' }, async t => {
  const { shell, env } = await fixture(t, '5');
  assert.deepEqual(await loadTerminalEnvironment('/missing/studio-shell', env), env);
  assert.deepEqual(await loadTerminalEnvironment(shell, env, { timeoutMs: 30 }), env);
});

test('stop remains responsive while the first environment is initializing', { skip: process.platform === 'win32' }, async t => {
  const { root, env } = await fixture(t, '5');
  const session = new TerminalSession({ cwd: root, env, logDirectory: root }); t.after(() => session.close());
  const run = session.run('echo should-not-start'); assert.equal(session.stop(), true);
  await assert.rejects(run, /abort/i); assert.equal(session.state().running, false);
});

test('login-initialized Conda state refreshes the prompt profile without exposing the full environment', { skip: process.platform === 'win32' }, async t => {
  const { root, shell, env } = await fixture(t);
  const original = await fs.readFile(shell, 'utf8');
  await fs.writeFile(shell, original.replace("export STUDIO_TEST_VALUE='ready'", "export STUDIO_TEST_VALUE='ready'\n export CONDA_PREFIX='/fixture/conda/envs/vision'\n export CONDA_DEFAULT_ENV='vision'\n export CONDA_SHLVL='1'\n unset VIRTUAL_ENV"));
  const events = [], session = new TerminalSession({ cwd: root, env, logDirectory: root, onEvent: event => events.push(event) }); t.after(() => session.close());
  await session.environment;
  assert.deepEqual(session.state().environments, [{ kind: 'conda', name: 'vision' }]);
  const profile = events.find(event => event.type === 'profile');
  assert.deepEqual(profile.environments, [{ kind: 'conda', name: 'vision' }]);
  assert.equal(profile.STUDIO_TEST_VALUE, undefined); assert.equal(profile.CONDA_PREFIX, undefined);
  assert.equal((await session.run('test "$CONDA_DEFAULT_ENV" = "vision" && test "$CONDA_PREFIX" = "/fixture/conda/envs/vision"')).exitCode, 0);
});
