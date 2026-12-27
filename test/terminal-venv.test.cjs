/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const { TerminalSession } = require('../src/core/terminal.cjs');
const { directoryEnvironment } = require('../src/core/terminal-venv.cjs');

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-auto-venv-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'project'), nested = path.join(project, 'service'), other = path.join(root, 'other');
  await Promise.all([fs.mkdir(nested, { recursive: true }), fs.mkdir(other)]);
  return { root, project, nested, other };
}
async function dummyVenv(folder) {
  const prefix = path.join(folder, '.venv'), bin = path.join(prefix, process.platform === 'win32' ? 'Scripts' : 'bin');
  await fs.mkdir(bin, { recursive: true });
  await fs.writeFile(path.join(prefix, 'pyvenv.cfg'), 'home = fixture\n');
  await fs.writeFile(path.join(bin, process.platform === 'win32' ? 'python.exe' : 'python'), '#!/bin/sh\n', { mode: 0o700 });
  return { prefix, bin };
}

test('nearest valid .venv wins within the project and never accumulates PATH entries', async t => {
  const { project, nested, other } = await fixture(t);
  const parent = await dummyVenv(project);
  const pathKey = process.platform === 'win32' ? 'Path' : 'PATH', delimiter = path.delimiter;
  const base = { [pathKey]: 'original-tools', PYTHONHOME: '/original-python', VIRTUAL_ENV_PROMPT: '(old)', CONDA_DEFAULT_ENV: 'base', CONDA_PREFIX: '/conda' };
  const first = await directoryEnvironment(nested, project, base, process.platform);
  assert.equal(first.VIRTUAL_ENV, parent.prefix); assert.equal(first[pathKey], parent.bin + delimiter + 'original-tools');
  assert.equal(first.PYTHONHOME, undefined); assert.equal(first.VIRTUAL_ENV_PROMPT, undefined);
  const child = await dummyVenv(nested);
  const second = await directoryEnvironment(nested, project, base, process.platform);
  assert.equal(second.VIRTUAL_ENV, child.prefix); assert.equal(second[pathKey], child.bin + delimiter + 'original-tools');
  assert.deepEqual(await directoryEnvironment(other, project, base, process.platform), base);
  assert.deepEqual(base, { [pathKey]: 'original-tools', PYTHONHOME: '/original-python', VIRTUAL_ENV_PROMPT: '(old)', CONDA_DEFAULT_ENV: 'base', CONDA_PREFIX: '/conda' });
});

test('incomplete directories are ignored; removed environments restore the inherited variables', async t => {
  const { project } = await fixture(t);
  const base = { PATH: 'system-tools' };
  await fs.mkdir(path.join(project, '.venv'));
  assert.deepEqual(await directoryEnvironment(project, project, base, process.platform), base);
  await dummyVenv(project);
  assert.ok((await directoryEnvironment(project, project, base, process.platform)).VIRTUAL_ENV);
  await fs.rm(path.join(project, '.venv'), { recursive: true });
  assert.deepEqual(await directoryEnvironment(project, project, base, process.platform), base);
});

test('a real project Python is selected across commands and subdirectories, then restored on leaving or project switch', { skip: process.platform === 'win32' }, async t => {
  const { root, project, nested, other } = await fixture(t);
  try { await execute('python3', ['-m', 'venv', '--without-pip', path.join(project, '.venv')]); }
  catch (error) { if (error.code === 'ENOENT') { t.skip('Python 3 is unavailable'); return; } throw error; }
  const env = { ...process.env, SHELL: '/bin/sh' }; delete env.VIRTUAL_ENV; delete env.VIRTUAL_ENV_PROMPT; delete env.PYTHONHOME;
  const events = [], session = new TerminalSession({ cwd: project, env, logDirectory: path.join(root, 'logs'), onEvent: event => events.push(event) });
  t.after(() => session.close());
  await session.environment;
  const prefix = path.join(project, '.venv');
  assert.deepEqual(session.state().environments.filter(item => item.kind === 'venv'), [{ kind: 'venv', name: '.venv' }]);
  const command = `python -c 'import sys; print(sys.prefix)'`;
  assert.equal((await session.run(command)).output.trim(), prefix);
  await session.run(`cd ${JSON.stringify(nested)}`);
  assert.equal((await session.run(command)).output.trim(), prefix);
  assert.equal(session.activeEnvironment.PATH.split(path.delimiter).filter(value => value === path.join(prefix, 'bin')).length, 1);
  await session.run(`cd ${JSON.stringify(other)}`);
  assert.deepEqual(session.state().environments.filter(item => item.kind === 'venv'), []);
  assert.equal(session.activeEnvironment.PATH, session.baseEnvironment.PATH);
  await session.setCwd(project); assert.ok(session.activeEnvironment.VIRTUAL_ENV);
  await session.setCwd(other); assert.equal(session.activeEnvironment.VIRTUAL_ENV, undefined);
  assert.ok(events.some(event => event.type === 'profile' && event.environments.some(item => item.name === '.venv')));
});
