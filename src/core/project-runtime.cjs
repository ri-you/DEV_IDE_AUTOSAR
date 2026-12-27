/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const { validateEnvironment } = require('./build-environment.cjs');

const { javaTools, configureTools } = require('./java-tools.cjs');
const kinds = new Set(['python-file', 'python-module', 'java-main', 'java-jar', 'kotlin-main', 'kotlin-jar']);
const text = (value, max = 2048) => {
  if (typeof value !== 'string' || value.length > max || /[\0\r\n]/.test(value)) throw Error('工程运行配置格式无效');
  return value.trim();
};
function validateRuntime(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('工程环境配置无效');
  return { python: text(input.python || ''), javaHome: text(input.javaHome || ''), ...javaTools(input, text) };
}
function strings(input = []) {
  if (!Array.isArray(input) || input.length > 80 || input.some(value => typeof value !== 'string' || value.length > 4096 || /[\0\r\n]/.test(value))) throw Error('运行参数必须是字符串数组');
  return [...input];
}
function relative(value = '') {
  value = text(value);
  if (path.isAbsolute(value) || /^[A-Za-z]:/.test(value) || value.split(/[\\/]/).includes('..')) throw Error('运行文件和工作目录必须位于当前工程内');
  return value;
}
function validateLaunches(input = [], selected = '') {
  if (!Array.isArray(input) || input.length > 40) throw Error('运行配置过多或格式无效');
  const seen = new Set();
  const launches = input.map(item => {
    const id = text(item?.id || '', 80), name = text(item?.name || '', 120);
    if (!id || !/^[\w-]+$/.test(id) || seen.has(id) || !name || !kinds.has(item.type)) throw Error('运行配置名称、类型或标识无效');
    seen.add(id);
    const entry = text(item.entry || '');
    if (!entry) throw Error('请填写运行入口');
    if (['python-file', 'java-jar', 'kotlin-jar'].includes(item.type)) relative(entry);
    else if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(entry)) throw Error('模块或 Main 类名称无效');
    const springProfiles = !item.type.startsWith('python') && item.springProfiles ? text(item.springProfiles, 512) : '';
    return { id, name, ...(springProfiles ? { springProfiles } : {}), type: item.type, entry, args: strings(item.args), vmArgs: strings(item.vmArgs), classpath: strings(item.classpath), cwd: relative(item.cwd), environment: validateEnvironment(item.environment) };
  });
  if (typeof selected !== 'string' || selected && !seen.has(selected)) throw Error('当前运行配置不存在');
  return { launches, activeLaunch: selected };
}
const isFile = async value => { try { return (await fs.stat(value)).isFile(); } catch { return false; } };
async function findProgram(names, env, platform = process.platform) {
  const key = Object.keys(env).find(key => key.toLowerCase() === 'path');
  const dirs = String(env[key] || '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  for (const name of names) for (const directory of dirs) {
    const candidate = path.join(directory.replace(/^"|"$/g, ''), name);
    if (await isFile(candidate)) return candidate;
  }
  return '';
}
async function projectRuntime(root, input, inherited, { strict = true, pythonRequired = false, javaRequired = false, command = '' } = {}) {
  const config = validateRuntime(input), env = { ...inherited }, warnings = [];
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  const prepend = dir => { env[pathKey] = [dir, ...String(env[pathKey] || '').split(path.delimiter).filter(value => value && value !== dir)].join(path.delimiter); };
  let python = '', java = '', javac = '';
  if (config.python) {
    const candidate = path.resolve(root, config.python);
    if (!await isFile(candidate)) {
      if (strict || pythonRequired) throw Error('选定的 Python 解释器不存在，请检查工程环境配置');
      warnings.push('选定的 Python 解释器不存在');
    } else {
      python = candidate; prepend(path.dirname(python));
      const pythonDirectory = path.dirname(python);
      const prefix = /^(?:bin|scripts)$/i.test(path.basename(pythonDirectory)) ? path.dirname(pythonDirectory) : pythonDirectory;
      delete env.VIRTUAL_ENV; delete env.VIRTUAL_ENV_PROMPT; delete env.PYTHONHOME;
      if (await isFile(path.join(prefix, 'pyvenv.cfg'))) env.VIRTUAL_ENV = prefix;
      else if ((await fs.stat(path.join(prefix, 'conda-meta')).catch(() => null))?.isDirectory()) {
        const same = env.CONDA_PREFIX && path.resolve(env.CONDA_PREFIX) === prefix;
        env.CONDA_PREFIX = prefix;
        env.CONDA_DEFAULT_ENV = same && env.CONDA_DEFAULT_ENV ? env.CONDA_DEFAULT_ENV : path.basename(prefix);
        env.CONDA_SHLVL = env.CONDA_SHLVL && env.CONDA_SHLVL !== '0' ? env.CONDA_SHLVL : '1';
        delete env.CONDA_PROMPT_MODIFIER;
      }
    }
  }
  if (config.javaHome || env.JAVA_HOME) {
    const home = path.resolve(root, config.javaHome || env.JAVA_HOME), bin = path.join(home, 'bin');
    const candidate = path.join(bin, process.platform === 'win32' ? 'java.exe' : 'java');
    const compiler = path.join(bin, process.platform === 'win32' ? 'javac.exe' : 'javac');
    if (!await isFile(candidate) || !await isFile(compiler)) {
      if (config.javaHome && (strict || javaRequired)) throw Error('选定的 JDK 缺少 java 或 javac，请检查工程环境配置');
      warnings.push('选定的 JDK 不完整');
    } else { env.JAVA_HOME = home; prepend(bin); java = candidate; javac = compiler; }
  }
  if (pythonRequired && !python) python = await findProgram(process.platform === 'win32' ? ['python.exe', 'python3.exe', 'py.exe'] : ['python', 'python3'], env);
  if (javaRequired && !java) { java = await findProgram([process.platform === 'win32' ? 'java.exe' : 'java'], env); javac = await findProgram([process.platform === 'win32' ? 'javac.exe' : 'javac'], env); }
  if (pythonRequired && !python) throw Error('未找到 Python 解释器，请配置工程环境');
  if (javaRequired && !java) throw Error('未找到 Java 运行环境，请配置 JDK');
  const toolArgs = await configureTools(root, config, env, prepend, warnings, command);
  return { env, python, java, javac, warnings, toolArgs, programs: { ...(python ? { python, python3: python, py: python } : {}), ...(java ? { java } : {}), ...(javac ? { javac } : {}) } };
}
async function projectPath(root, value, directory = false) {
  const base = await fs.realpath(root), target = await fs.realpath(path.resolve(base, value || '.'));
  const rel = path.relative(base, target);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('运行入口或工作目录超出当前工程');
  const stat = await fs.stat(target);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw Error('运行入口或工作目录不存在');
  return target;
}
async function launchProgram(root, launch, runtime) {
  const cwd = await projectPath(root, launch.cwd, true);
  let file, args;
  if (launch.type.startsWith('python')) {
    file = runtime.python; if (!file) throw Error('未找到工程 Python 解释器');
    args = launch.type === 'python-module' ? ['-m', launch.entry, ...launch.args] : [await projectPath(root, launch.entry), ...launch.args];
  } else {
    file = runtime.java; if (!file) throw Error('未找到工程 Java 运行环境');
    const vmArgs = [...launch.vmArgs];
    if (launch.springProfiles && !vmArgs.some(arg => arg.startsWith('-Dspring.profiles.active='))) vmArgs.push('-Dspring.profiles.active=' + launch.springProfiles);
    const defaults = ['target/classes', 'build/classes/java/main'];
    if (launch.type === 'kotlin-main') {
      const { kotlinStdlib } = require('./kotlin.cjs');
      defaults.push('build/classes/kotlin/main');
      if (await isFile(kotlinStdlib)) defaults.push(kotlinStdlib);
    }
    args = launch.type.endsWith('-jar') ? [...vmArgs, '-jar', await projectPath(root, launch.entry), ...launch.args]
      : [...vmArgs, '-cp', (launch.classpath.length ? launch.classpath : defaults).map(item => path.resolve(root, item)).join(path.delimiter), launch.entry, ...launch.args];
  }
  // This string is a log preview only. Execution uses file/args directly, so
  // arguments containing shell characters remain ordinary argument values.
  return { file, args, cwd, command: [file, ...args].map(value => JSON.stringify(value)).join(' ') };
}
function launchPreview(launch) {
  if (!launch) return '';
  return `${launch.type.startsWith('python') ? 'python' : 'java'} ${launch.type === 'python-module' ? '-m ' : launch.type.endsWith('-jar') ? '-jar ' : ''}${launch.entry}`;
}
async function probe(file, kind) {
  const args = kind === 'python' ? ['-I', '-c', 'import sys,json;print(json.dumps({"version":sys.version.split()[0],"prefix":sys.prefix,"executable":sys.executable}))'] : ['-version'];
  try {
    const { stdout, stderr } = await execute(file, args, { timeout: 4000, maxBuffer: 32768, windowsHide: true });
    if (kind === 'python') return { path: file, ...JSON.parse(stdout.trim()) };
    const version = (stdout + stderr).match(/\bversion\s+"([^"\n]+)"|\b(?:openjdk|java)\s+(?:version\s+)?"?([\d][\w.+-]*)/i);
    return { path: file, version: version?.[1] || version?.[2] || (stdout + stderr).split('\n')[0].slice(0, 180) };
  } catch { return { path: file, error: '无法读取版本，请检查程序路径或运行权限' }; }
}
async function runtimeStatus(root, config, inherited) {
  const runtime = await projectRuntime(root, config, inherited, { strict: false, pythonRequired: true }).catch(error => ({ python: '', env: inherited, warnings: [error.message] }));
  const javaRuntime = await projectRuntime(root, config, inherited, { strict: false, javaRequired: true }).catch(error => ({ java: '', warnings: [error.message] }));
  const result = await Promise.allSettled([runtime.python ? probe(runtime.python, 'python') : null, javaRuntime.java ? probe(javaRuntime.java, 'java') : null]);
  const java = result[1].value || null, required = await javaRequirement(root);
  const warnings = [...(runtime.warnings || []), ...(javaRuntime.warnings || [])];
  if (java && required) {
    java.required = required;
    const major = java.version?.match(/^(?:1\.)?(\d+)/)?.[1];
    if (major && Number(major) < required.version) warnings.push('当前 JDK 版本低于工程声明的 Java 目标版本，请检查构建工具链');
  }
  return { python: result[0].value || null, java, warnings: [...new Set(warnings)] };
}
async function javaRequirement(root) {
  const found = [];
  for (const name of ['pom.xml', 'build.gradle', 'build.gradle.kts']) {
    const absolute = path.join(root, name);
    if (!await isFile(absolute) || (await fs.stat(absolute)).size > 512 * 1024) continue;
    const content = (await fs.readFile(absolute, 'utf8')).replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    const patterns = name === 'pom.xml' ? [/<(?:maven\.compiler\.(?:release|source|target)|java\.version)>\s*(?:1\.)?(\d+)\s*</g]
      : [/JavaLanguageVersion\.of\(\s*(\d+)\s*\)|jvmToolchain\(\s*(\d+)\s*\)|(?:sourceCompatibility|targetCompatibility)\s*=\s*(?:JavaVersion\.VERSION_)?["']?(?:1[._])?(\d+)/g];
    for (const pattern of patterns) for (const match of content.matchAll(pattern)) {
      const version = Number(match.slice(1).find(Boolean));
      if (version >= 6 && version <= 99) found.push({ version, source: name });
    }
  }
  return found.sort((a, b) => b.version - a.version)[0] || null;
}
async function discoverRuntimes(root, env) {
  const py = new Set(), java = new Set();
  const addPrefix = async prefix => {
    const candidates = process.platform === 'win32' ? [path.join(prefix, 'Scripts', 'python.exe'), path.join(prefix, 'python.exe')] : [path.join(prefix, 'bin', 'python')];
    for (const candidate of candidates) if (await isFile(candidate)) py.add(candidate);
  };
  for (const prefix of [path.join(root, '.venv'), path.join(root, 'venv'), env.VIRTUAL_ENV, env.CONDA_PREFIX].filter(Boolean)) await addPrefix(prefix);
  for (const name of process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python', 'python3']) { const file = await findProgram([name], env); if (file) py.add(file); }
  const home = env.HOME || env.USERPROFILE || os.homedir();
  for (const directory of ['miniconda3', 'anaconda3', 'miniforge3', 'mambaforge', '.conda'].map(name => path.join(home, name))) {
    await addPrefix(directory);
    for (const item of (await fs.readdir(path.join(directory, 'envs'), { withFileTypes: true }).catch(() => [])).slice(0, 30)) if (item.isDirectory()) await addPrefix(path.join(directory, 'envs', item.name));
  }
  if (env.JAVA_HOME) java.add(env.JAVA_HOME);
  const foundJava = await findProgram([process.platform === 'win32' ? 'java.exe' : 'java'], env);
  if (foundJava) java.add(path.dirname(path.dirname(await fs.realpath(foundJava).catch(() => foundJava))));
  const roots = process.platform === 'darwin' ? ['/Library/Java/JavaVirtualMachines', path.join(home, 'Library/Java/JavaVirtualMachines')]
    : process.platform === 'win32' ? [path.join(env.ProgramFiles || 'C:\\Program Files', 'Java'), path.join(env.ProgramFiles || 'C:\\Program Files', 'Eclipse Adoptium')] : ['/usr/lib/jvm'];
  for (const directory of roots) for (const item of (await fs.readdir(directory, { withFileTypes: true }).catch(() => [])).slice(0, 30)) if (item.isDirectory()) java.add(path.join(directory, item.name, ...(process.platform === 'darwin' ? ['Contents', 'Home'] : [])));
  return { python: [...py].slice(0, 40).map(value => ({ path: value })), java: (await Promise.all([...java].slice(0, 40).map(async home => await isFile(path.join(home, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac')) ? { path: home } : null))).filter(Boolean) };
}
module.exports = { validateRuntime, validateLaunches, projectRuntime, launchProgram, launchPreview, runtimeStatus, discoverRuntimes, findProgram, javaRequirement };
