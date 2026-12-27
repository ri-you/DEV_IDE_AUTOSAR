/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { runTask } = require('./task-runner.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function splitSimpleCommand(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8000 || /[\0\r\n;&|<>`]|\$\(/.test(value)) throw new Error('命令包含 Shell 语法，无法安全自动拆分');
  const parts = [];
  let current = '', quote = '', escaped = false, started = false;
  for (const char of value.trim()) {
    if (escaped) { current += char; escaped = false; started = true; continue; }
    if (char === '\\' && quote !== "'") { escaped = true; started = true; continue; }
    if (quote) {
      if (char === quote) quote = '';
      else current += char;
      started = true; continue;
    }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (/\s/.test(char)) {
      if (started) { parts.push(current); current = ''; started = false; }
      continue;
    }
    current += char; started = true;
  }
  if (escaped || quote) throw new Error('命令引号或转义符不完整，无法安全自动拆分');
  if (started) parts.push(current);
  if (!parts.length) throw new Error('命令为空');
  return parts;
}
function validateCommand(spec) {
  if (!spec || typeof spec.command !== 'string') throw new Error('命令必须使用程序名及独立参数数组，不能使用整段 Shell 命令');
  let command = spec.command.trim(), args = spec.args;
  if (/\s/.test(command)) {
    const [program, ...embeddedArgs] = splitSimpleCommand(command);
    command = program;
    if (args === undefined) args = embeddedArgs;
    else if (Array.isArray(args)) args = [...embeddedArgs, ...args];
    else if (typeof args === 'string') args = [...embeddedArgs, ...splitSimpleCommand(args)];
  } else if (typeof args === 'string') args = splitSimpleCommand(args);
  else if (args === undefined) args = [];
  if (!(/^[a-zA-Z0-9_.+-]+$/.test(command) || /^(?:\.\/)?[a-zA-Z0-9_.+-]+(?:\/[a-zA-Z0-9_.+-]+)+$/.test(command)) || command.split('/').includes('..') || !Array.isArray(args) || args.length > 40 || args.some(a => typeof a !== 'string' || a.length > 2000 || /[\0\r\n]/.test(a))) throw new Error('命令必须使用程序名及独立参数数组，不能使用整段 Shell 命令');
  if (typeof spec.cwd !== 'undefined' && typeof spec.cwd !== 'string') throw new Error('工作目录无效');
  return { command, args, cwd: spec.cwd || '.', reason: String(spec.reason || '').slice(0, 500), timeoutSeconds: Math.min(86400, Math.max(1, Number(spec.timeoutSeconds) || 1800)) };
}
function automatic(spec) {
  const { command, args } = spec;
  if (['node', 'npm', 'pnpm', 'yarn', 'git', 'python', 'python3', 'go', 'cargo', 'dotnet'].includes(command) && args.length === 1 && ['--version', '-v'].includes(args[0])) return true;
  if (command === 'git') return (args[0] === 'status' && args.slice(1).every(a => ['--short', '--porcelain', '-sb'].includes(a))) || (args[0] === 'diff' && args.slice(1).every(a => ['--stat', '--name-only', '--check'].includes(a)));
  if (['npm', 'pnpm', 'yarn'].includes(command)) return (args.length === 2 && args[0] === 'run' && ['test', 'build', 'lint', 'typecheck', 'check'].includes(args[1])) || (args.length === 1 && args[0] === 'test');
  if (command === 'node') return args.length >= 1 && args[0] === '--test' && args.slice(1).every(a => !a.startsWith('-'));
  if (command === 'cargo') return args.length === 1 && ['test', 'check', 'build'].includes(args[0]);
  if (command === 'go') return args.length === 2 && ['test', 'build', 'vet'].includes(args[0]) && args[1] === './...';
  if (command === 'dotnet') return args.length === 1 && ['test', 'build'].includes(args[0]);
  return false;
}
async function workingDirectory(root, relative) {
  const base = await fs.realpath(root);
  const absolute = await fs.realpath(path.resolve(base, relative));
  const rel = path.relative(base, absolute);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !(await fs.stat(absolute)).isDirectory()) throw new Error('命令工作目录必须位于当前项目内');
  return absolute;
}
// Windows .cmd shims need cmd.exe; never forward shell metacharacters to that wrapper.
function windowsShimLine(executable, args) {
  if ([executable, ...args].some(a => /[%!^"&|<>\r\n]/.test(a))) throw new Error('Windows 批处理参数包含不支持的 Shell 字符，请使用独立可执行程序');
  return `""${executable}" ${args.map(a => `"${a}"`).join(' ')}"`;
}
async function invocation(spec, env) {
  if (process.platform !== 'win32') return { file: spec.command, args: spec.args, windowsVerbatimArguments: false };
  if (path.isAbsolute(spec.command) && !/\.(cmd|bat)$/i.test(spec.command)) return { file: spec.command, args: spec.args, windowsVerbatimArguments: false };
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    for (const ext of ['', '.exe', '.com', '.cmd', '.bat']) {
      const candidate = path.join(dir.replace(/^"|"$/g, ''), spec.command + ext);
      try {
        if (!(await fs.stat(candidate)).isFile()) continue;
        if (/\.(cmd|bat)$/i.test(candidate)) return { file: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), args: ['/d', '/s', '/c', windowsShimLine(candidate, spec.args)], windowsVerbatimArguments: true };
        return { file: candidate, args: spec.args, windowsVerbatimArguments: false };
      } catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(e.code)) throw e; }
    }
  }
  return { file: spec.command, args: spec.args, windowsVerbatimArguments: false };
}
async function runCommand(root, input, { policy = 'auto-checks', signal, approve = async () => false, onEvent = () => {}, logDirectory, env: extraEnv = {}, programs = {} } = {}) {
  const spec = validateCommand(input), id = randomUUID();
  const emit = event => onEvent({ ...event, id });
  const title = [spec.command, ...spec.args.map(a => JSON.stringify(a))].join(' ');
  if (policy === 'disabled') return { command: title, skipped: true, output: '用户已禁用命令执行', exitCode: null };
  if (!['auto-checks', 'ask'].includes(policy)) throw new Error('命令策略无效');
  signal?.throwIfAborted();
  let cwd = await workingDirectory(root, spec.cwd);
  if (policy === 'ask' || !automatic(spec)) {
    emit({ type: 'command-start', command: title, cwd, reason: spec.reason, awaitingApproval: true });
    const allowed = await approve({ ...spec, cwd, display: title });
    if (!allowed) {
      const result = { command: title, cwd, skipped: true, output: '用户未允许执行此命令', exitCode: null };
      emit({ type: 'command-end', result }); return result;
    }
  }
  signal?.throwIfAborted();
  cwd = await workingDirectory(root, spec.cwd);
  const env = { ...process.env, ...extraEnv, CI: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' };
  if (process.platform === 'win32') {
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path');
    if (pathKey) { const value = env[pathKey]; delete env[pathKey]; env.PATH = value; }
  }
  if (process.platform === 'darwin') env.PATH = [...new Set([...(env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin'])].join(':');
  const launch = await invocation({ ...spec, command: programs[spec.command] || spec.command }, env);
  signal?.throwIfAborted();
  emit({ type: 'command-start', command: title, cwd, reason: spec.reason });
  const result = await runTask({file:launch.file,args:launch.args,cwd,env,windowsVerbatimArguments:launch.windowsVerbatimArguments,timeoutSeconds:spec.timeoutSeconds,signal,logDirectory,command:title,onOutput:(_stream,text)=>emit({type:'command-output',text})});
  const prefix=path.relative(await fs.realpath(root),cwd).split(path.sep).join('/');
  if(prefix)result.diagnostics=result.diagnostics.map(item=>({...item,path:prefix+'/'+item.path}));
  emit({type:'command-end',result}); return result;
}
module.exports = { runCommand, validateCommand, splitSimpleCommand, automatic, workingDirectory, windowsShimLine };
