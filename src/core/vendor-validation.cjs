/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const TOOLS = { vector: 'Vector DaVinci Configurator (CP)', 'vector-adaptive': 'Vector DaVinci Developer Adaptive (AP)', 'eb-tresos': 'EB tresos (CP)', 'eb-corbos': 'EB corbos (AP)' };
const MAX_OUTPUT = 4 * 1024 * 1024;

function resolveTool(config, detected = {}) {
  const chosen = config.tool && config.tool !== 'auto' ? config.tool : detected.profile === 'vector' ? detected.platform === 'AP' ? 'vector-adaptive' : detected.platform === 'CP' ? 'vector' : '' : detected.profile === 'eb' ? detected.platform === 'AP' ? 'eb-corbos' : detected.platform === 'CP' ? 'eb-tresos' : '' : '';
  if (!TOOLS[chosen]) throw new Error('无法确定厂商工具，请在工程属性中选择校验工具');
  return chosen;
}

function projectPath(root, value) {
  if (!value) return '';
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(root, value);
}

async function validationCommand(root, config, detected) {
  const tool = resolveTool(config, detected);
  if (!config.executable || !path.isAbsolute(config.executable)) throw new Error('请先在工程属性中填写厂商工具可执行文件的绝对路径');
  const executable = path.normalize(config.executable);
  const stat = await fs.stat(executable).catch(() => null);
  if (!stat?.isFile()) throw new Error(`厂商工具不存在：${executable}`);
  const projectFile = projectPath(root, config.projectFile);
  if (!projectFile) throw new Error('请先在工程属性中设置厂商工程文件或工程目录');
  if (!await fs.stat(projectFile).catch(() => null)) throw new Error(`厂商工程路径不存在：${projectFile}`);
  let args;
  if (tool === 'vector') {
    if (path.extname(projectFile).toLowerCase() !== '.dvjson') throw new Error('Vector DaVinci 校验需要 .dvjson 工程文件');
    const bswPackage = projectPath(root, config.bswPackage);
    if (!bswPackage || !(await fs.stat(bswPackage).catch(() => null))?.isDirectory()) throw new Error('请先在工程属性中填写有效的 BSW Package 目录');
    args = ['project', 'validate', `-p=${projectFile}`, `-b=${bswPackage}`, '--ext-steps=', '--no-save'];
  } else if (tool === 'vector-adaptive') {
    if (path.extname(projectFile).toLowerCase() !== '.adpa') throw new Error('Vector Adaptive 校验需要 .adpa 工程文件');
    args = ['validate', `-p=${projectFile}`, '--full', '--no-mex-migration', '--schema-validation'];
    if (config.bswPackage) {
      const bswPackage = projectPath(root, config.bswPackage);
      if (!(await fs.stat(bswPackage).catch(() => null))?.isDirectory()) throw new Error('Vector Adaptive 的 BSW Package 目录不存在');
      args.push(`-b=${bswPackage}`);
    }
  } else {
    if (!config.args?.length) throw new Error('请按当前 EB 工具版本在工程属性中填写校验参数；支持 {project} 占位符');
    args = config.args.map(arg => arg.replaceAll('{project}', projectFile));
    if (!config.args.some(arg => arg.includes('{project}'))) throw new Error('EB 校验参数必须包含 {project}，以明确校验当前工程');
  }
  return { tool, executable, args };
}

function projectRelative(root, candidate, knownFiles) {
  if (!candidate) return '';
  const cleaned = candidate.replace(/^['"]|['"]$/g, '');
  const relative = path.isAbsolute(cleaned) ? path.relative(root, cleaned) : cleaned;
  const normalized = relative.replaceAll('\\', '/').replace(/^\.\//, '');
  if (normalized.startsWith('../') || path.isAbsolute(normalized)) return '';
  return knownFiles.find(file => file.toLowerCase() === normalized.toLowerCase()) || '';
}

function parseVendorIssues(output, root, knownFiles, tool) {
  const issues = [];
  for (const line of output.split(/\r?\n/)) {
    const severity = /\b(?:error|fatal)\b/i.test(line) ? 'error' : /\bwarn(?:ing)?\b/i.test(line) ? 'warning' : '';
    if (!severity) continue;
    const pathMatch = line.match(/((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])?[^\s"'<>:]+\.(?:arxml|xml))(?::|\()\s*(\d+)\b/i);
    const file = projectRelative(root, pathMatch?.[1], knownFiles);
    const code = line.match(/\b(?:[A-Z]{2,}[-_]?)?\d{4,6}\b/)?.[0] || 'vendor';
    issues.push({ source: tool, severity, code, message: line.trim().slice(0, 2000), file, line: file ? Number(pathMatch?.[2]) || 1 : null });
    if (issues.length >= 2000) break;
  }
  return issues;
}

async function runVendorValidation(root, config, detected, knownFiles, { signal, onOutput } = {}) {
  const command = await validationCommand(root, config, detected);
  return new Promise((resolve, reject) => {
    const child = spawn(command.executable, command.args, { cwd: root, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal });
    let output = '', truncated = false, finished = false;
    const timeout = setTimeout(() => child.kill(), 10 * 60 * 1000);
    const append = chunk => {
      const text = chunk.toString('utf8');
      if (output.length < MAX_OUTPUT) output += text.slice(0, MAX_OUTPUT - output.length);
      else truncated = true;
      onOutput?.(text.slice(0, 4000));
    };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.once('error', error => { if (finished) return; finished = true; clearTimeout(timeout); reject(error); });
    child.once('close', (exitCode, signalName) => {
      if (finished) return;
      finished = true; clearTimeout(timeout);
      const issues = parseVendorIssues(output, root, knownFiles, command.tool);
      resolve({ tool: command.tool, label: TOOLS[command.tool], exitCode, signal: signalName || '', output, truncated, issues, command: [command.executable, ...command.args] });
    });
  });
}

module.exports = { resolveTool, validationCommand, parseVendorIssues, runVendorValidation };
