/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { runTask } = require('./task-runner.cjs');
const { loadTerminalEnvironment } = require('./terminal-environment.cjs');
const { directoryEnvironment } = require('./terminal-venv.cjs');
const { validateRuntime, projectRuntime } = require('./project-runtime.cjs');
const { quote } = require('./build-environment.cjs');

const MAX_COMMAND_LENGTH = 8192;
function waitForEnvironment(environment, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    environment.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

function shellCommand(command, platform, env) {
  if (platform === 'win32') return { executable: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/s', '/c', command] };
  return { executable: env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash'), args: ['-c', command] };
}

function directoryArgument(command, platform) {
  const match = command.match(/^\s*cd(?:\s+(.+?))?\s*$/i);
  if (!match) return null;
  let value = (match[1] || '').trim();
  if (platform === 'win32') value = value.replace(/^\/d\s+/i, '');
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  return value;
}

function activeEnvironments(env, platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const label = value => String(value || '').replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim().slice(0, 120);
  const environments = [];
  if (env.VIRTUAL_ENV) {
    const name = label(env.VIRTUAL_ENV_PROMPT?.replace(/^\s*\(|\)\s*$/g, '') || paths.basename(env.VIRTUAL_ENV.replace(/[\\/]+$/, '')));
    if (name) environments.push({ kind: 'venv', name });
  }
  if (env.CONDA_PREFIX && env.CONDA_SHLVL !== '0') {
    const value = env.CONDA_DEFAULT_ENV || env.CONDA_PREFIX;
    const name = label(/[\\/]/.test(value) ? paths.basename(value.replace(/[\\/]+$/, '')) : value);
    if (name) environments.push({ kind: 'conda', name });
  }
  return environments;
}

class TerminalSession {
  constructor({ cwd, platform = process.platform, env = process.env, logDirectory, onEvent = () => {} }) {
    this.cwd = cwd;
    this.platform = platform;
    this.env = env;
    this.scopeRoot = cwd;
    this.environmentVersion = 0;
    this.baseEnvironment = { ...env };
    this.runtime = validateRuntime();
    this.activeEnvironment = { ...env };
    this.onEvent = onEvent;
    this.child = null;
    this.logDirectory = logDirectory;
    this.running = false;
    this.environmentController = new AbortController();
    const initialization = platform === 'win32' ? Promise.resolve({ ...env })
      : loadTerminalEnvironment(shellCommand('', platform, env).executable, env, { signal: this.environmentController.signal, cwd });
    this.environment = initialization.then(async environment => {
      this.baseEnvironment = environment;
      await this.refreshEnvironment();
      return environment;
    });
  }
  state() {
    const shell = shellCommand('', this.platform, this.env).executable;
    const shellName = (this.platform === 'win32' ? path.win32 : path.posix).basename(shell).replace(/\.exe$/i, '');
    return { cwd: this.cwd, running: this.running, platform: this.platform, shell, shellName,
      username: this.env.USERNAME || this.env.USER || '', hostname: os.hostname().split('.')[0], home: this.env.HOME || this.env.USERPROFILE || '', environments: activeEnvironments(this.activeEnvironment, this.platform) };
  }
  async refreshEnvironment() {
    const version = ++this.environmentVersion;
    const automatic = await directoryEnvironment(this.cwd, this.scopeRoot, this.baseEnvironment, this.platform);
    const { env: environment } = await projectRuntime(this.scopeRoot, this.runtime, automatic, { strict: false });
    if (version !== this.environmentVersion || this.environmentController.signal.aborted) return;
    this.activeEnvironment = environment;
    this.onEvent({ type: 'profile', ...this.state() });
  }
  setRuntime(runtime) { this.runtime = validateRuntime(runtime); }
  async executionEnvironment(command = '', cwd = this.cwd, root = this.scopeRoot) {
    await this.environment;
    const automatic = await directoryEnvironment(cwd, root, this.baseEnvironment, this.platform);
    const name = command.trim().split(/\s+/)[0].replace(/^\.\//, '');
    return projectRuntime(root, this.runtime, automatic, { strict: false, command: name, pythonRequired: ['python', 'python3', 'py'].includes(name), javaRequired: /^(java|javac|mvnw?|gradlew?)(?:\.cmd|\.bat)?$/.test(name) });
  }
  setCwd(cwd) {
    if (!this.running) {
      this.cwd = cwd; this.scopeRoot = cwd; this.onEvent({ type: 'cwd', cwd });
      return this.refreshEnvironment();
    }
    return Promise.resolve();
  }
  async changeDirectory(value) {
    let target = value || this.env.HOME || this.env.USERPROFILE || this.cwd;
    if (target === '~') target = this.env.HOME || this.env.USERPROFILE || this.cwd;
    else if (target.startsWith('~/') || target.startsWith('~\\')) target = path.join(this.env.HOME || this.env.USERPROFILE || this.cwd, target.slice(2));
    if (!path.isAbsolute(target)) target = path.resolve(this.cwd, target);
    const real = await fs.realpath(target);
    if (!(await fs.stat(real)).isDirectory()) throw new Error('目标路径不是文件夹');
    this.cwd = real;
    this.onEvent({ type: 'cwd', cwd: real });
    await this.refreshEnvironment();
    return { cwd: real, exitCode: 0 };
  }
  async run(command, options = {}) {
    if (this.running) throw new Error('终端中已有命令正在运行');
    if (typeof command !== 'string' || !command.trim() || command.length > MAX_COMMAND_LENGTH || command.includes('\0')) throw new Error('命令内容无效');
    const directory = directoryArgument(command, this.platform);
    if (directory !== null) return this.changeDirectory(directory);
    this.running = true;
    this.controller=new AbortController();
    const signal=options.signal?AbortSignal.any([options.signal,this.controller.signal]):this.controller.signal;
    try {
      await waitForEnvironment(this.environment, signal);
      await this.refreshEnvironment();
      signal.throwIfAborted();
      const env = this.activeEnvironment;
      const name = command.trim().split(/\s+/)[0];
      const runtime = await projectRuntime(this.scopeRoot, this.runtime, env, { strict: false, command: name, pythonRequired: ['python', 'python3', 'py'].includes(name), javaRequired: /^(?:\.\/)?(?:java|javac|mvnw?|gradlew?)(?:\.cmd|\.bat)?$/.test(name) });
      const mapped = runtime.programs[name];
      const launch = mapped ? quote(mapped, this.platform) : name;
      const prefix = [launch, ...runtime.toolArgs.map(arg => quote(arg, this.platform))].join(' ');
      const shell = shellCommand(command.replace(/^\s*\S+/, () => prefix), this.platform, this.env);
      const executable = options.program?.file || shell.executable, args = options.program?.args || shell.args;
      signal.throwIfAborted();
      const result = await runTask({file:executable,args,cwd:this.cwd,env:{...runtime.env,...options.env},preserveOutputAnsi:true,timeoutSeconds:options.timeoutSeconds,logDirectory:this.logDirectory,signal,command,onChild:child=>{this.child=child;},onOutput:(stream,data)=>this.onEvent({type:'output',stream,data})});
      this.onEvent({type:'exit',...result}); return result;
    } finally {this.child=null;this.controller=null;this.running=false;}
  }
  stop() { if(!this.running)return false;this.controller?.abort();return true; }

  close() { this.stop(); this.environmentController.abort(); }
}

module.exports = { TerminalSession, directoryArgument, shellCommand, activeEnvironments };
