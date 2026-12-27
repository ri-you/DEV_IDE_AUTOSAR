/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
function parseGit(output) {
  const fields = output.split('\0'), entries = [];
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i]; if (!record) continue;
    const xy = record.slice(0, 2), name = record.slice(3);
    const oldPath = /[RC]/.test(xy) ? fields[++i] : undefined;
    const status = xy.includes('U') || ['AA', 'DD'].includes(xy) ? 'C' : xy === '??' ? '?' : xy.includes('D') ? 'D' : xy.includes('R') ? 'R' : xy.includes('A') ? 'A' : 'M';
    entries.push({ path: name, status, deleted: xy.includes('D') && status !== 'C', detail: `Git [${xy}]${oldPath ? ` ← ${oldPath}` : ''}` });
  }
  return entries;
}
const decode = value => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, key) => key[0] === '#' ? String.fromCodePoint(key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[key]);
function attrs(text) { return Object.fromEntries([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], decode(m[2])])); }
function parseSvn(output) {
  if (!/<status[\s>]/.test(output)) throw new Error('SVN 返回了无效的状态数据');
  return [...output.matchAll(/<entry\s+([^>]+)>([\s\S]*?)<\/entry>/g)].flatMap(m => {
    const entry = attrs(m[1]), match = m[2].match(/<wc-status\s+([^>]+)>/); if (!match) return [];
    const wc = attrs(match[1]);
    const status = wc['tree-conflicted'] === 'true' || wc.item === 'conflicted' || wc.props === 'conflicted' ? 'C' : ({ modified: 'M', added: 'A', deleted: 'D', missing: 'D', replaced: 'R', unversioned: '?', obstructed: '!' })[wc.item] || (wc.props === 'modified' ? 'M' : null);
    return status ? [{ path: entry.path, status, deleted: ['deleted', 'missing'].includes(wc.item), detail: `SVN ${wc.item} · 属性 ${wc.props || 'none'}` }] : [];
  });
}
async function readVcs(root, visible = () => true) {
  let base = root, kind;
  while (true) {
    for (const [marker, value] of [['.git', 'git'], ['.svn', 'svn']]) {
      try { await fs.lstat(path.join(base, marker)); kind = value; break; } catch (e) { if (e.code !== 'ENOENT') return { kind: value, entries: [], error: e.message }; }
    }
    if (kind || path.dirname(base) === base) break;
    base = path.dirname(base);
  }
  if (!kind) return { kind: null, entries: [] };
  try {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1' };
    for (const key of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|CONFIG.*)$/i.test(key)) delete env[key];
    if (process.platform !== 'win32') env.PATH = `${env.PATH || '/usr/bin:/bin'}:/opt/homebrew/bin:/usr/local/bin`;
    const args = kind === 'git' ? ['-c', 'core.fsmonitor=false', '-C', base, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', path.relative(base, root) || '.'] : ['status', '--xml', '--non-interactive', '--ignore-externals'];
    const { stdout } = await exec(kind, args, { cwd: root, env, timeout: 6000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    const raw = kind === 'git' ? parseGit(stdout) : parseSvn(stdout), entries = [];
    for (const entry of raw) {
      const absolute = path.resolve(kind === 'git' ? base : root, entry.path);
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative) || !visible(relative)) continue;
      let directory = false;
      try { const stat = await fs.lstat(absolute); if (stat.isSymbolicLink()) continue; directory = stat.isDirectory(); } catch (e) { if (e.code !== 'ENOENT') continue; }
      entries.push({ ...entry, path: relative, directory });
    }
    return { kind, entries: entries.sort((a, b) => a.path.localeCompare(b.path)) };
  } catch (error) {
    return { kind, entries: [], error: error.code === 'ENOENT' ? `未找到 ${kind.toUpperCase()} 命令，请安装并加入 PATH 后重启应用` : `${kind.toUpperCase()} 状态读取失败：${error.killed ? '超时' : error.message.slice(0, 240)}` };
  }
}
module.exports = { readVcs, parseGit, parseSvn };
