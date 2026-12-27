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
const { TerminalSession, directoryArgument, shellCommand } = require('../src/core/terminal.cjs');

test('integrated terminal streams command output and keeps a changed working directory', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-terminal-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const nested = path.join(root, 'folder with spaces');
  await fs.mkdir(nested);
  const events = [];
  const terminal = new TerminalSession({ cwd: root, onEvent: event => events.push(event) });
  const executable = JSON.stringify(process.execPath);
  const result = await terminal.run(`${executable} -e "process.stdout.write('terminal-ok')"`);
  assert.equal(result.exitCode, 0);
  assert.match(events.filter(event => event.type === 'output').map(event => event.data).join(''), /terminal-ok/);
  await terminal.run(`cd ${JSON.stringify(nested)}`);
  assert.equal(terminal.state().cwd, await fs.realpath(nested));
  assert.equal(terminal.state().running, false);
});

test('terminal command helpers support Windows and Unix shells without flattening arguments', () => {
  assert.equal(directoryArgument('cd /d "C:\\Work Folder"', 'win32'), 'C:\\Work Folder');
  assert.equal(directoryArgument("cd '../folder'", 'darwin'), '../folder');
  assert.equal(directoryArgument('echo cd', 'darwin'), null);
  assert.deepEqual(shellCommand('echo ok', 'win32', { ComSpec: 'cmd.exe' }), { executable: 'cmd.exe', args: ['/d', '/s', '/c', 'echo ok'] });
  assert.deepEqual(shellCommand('echo ok', 'darwin', { SHELL: '/bin/zsh' }), { executable: '/bin/zsh', args: ['-c', 'echo ok'] });
});
test('terminal stop reports cancellation and permits a subsequent task',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-terminal-cancel-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const terminal=new TerminalSession({cwd:root,logDirectory:root,onEvent:event=>{if(event.type==='output'&&event.data.includes('ready'))terminal.stop();}});
 const first=await terminal.run(`${JSON.stringify(process.execPath)} -e "console.log('ready');setInterval(()=>{},1000)"`);assert.equal(first.cancelled,true);assert.equal(terminal.state().running,false);
 assert.equal((await terminal.run(`${JSON.stringify(process.execPath)} --version`)).exitCode,0);
});
