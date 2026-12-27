/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const ignore = require('ignore');
const { readVcs } = require('./vcs.cjs');
const { detectProjectCapabilities } = require('./project-config.cjs');

const MAX_BYTES = 256 * 1024;
const MAX_DESIGN_BYTES = 8 * 1024 * 1024;
const MAX_ARXML_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 12000;
const SKIP = new Set(['.git', '.svn', 'node_modules', 'vendor', '.venv', 'venv', 'dist', 'build', 'release', '.next', 'coverage', '.idea', '.local-code', '__pycache__']);
const EXTENSIONS = new Set(('js jsx ts tsx mjs cjs mts cts json design dvjson adpa html css scss sass less vue svelte py pyi pyw rb go rs java kt kts swift m mm h hh hpp hxx c cc cpp cxx cs fs php sql sh bash zsh ps1 bat cmd yaml yml toml ini cfg conf properties xml arxml odx xosc osc xodr a2l aml dbc aidl bp md mdx txt graphql gql proto dart ex exs erl clj scala sbt groovy htm jl nim nix elm tf hcl sol prisma f f90 f95 adb ads asm s astro gd gdshader gleam qml psm1 psd1 lisp scm rkt ml mli cshtml cabal vb fsx hrl edn cljs cljc lua pl pm hs lhs zig glsl cu cuh cmake csproj fsproj vbproj props targets xaml resx plist pbxproj xcconfig xcscheme xcworkspacedata sln config mk r R dockerfile').split(' '));
const ASSET_EXTENSIONS = new Set(['pdx', 'mf4', 'mdf', 'mcap', 'db3', 'bag']);
const DOMAIN_TEXT_EXTENSIONS = new Set(['xosc', 'osc', 'xodr', 'odx', 'a2l', 'aml', 'dbc']);
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const sensitive = name => /^\.env(?:\.|$)/i.test(name) || /\.(pem|key|p12|pfx)$/i.test(name) || /^(id_rsa|id_ed25519|credentials(?:\.json)?|connections\.json|mcp-servers\.json)$/i.test(name);

class Project {
  constructor(root, { ragDocuments = false, signal, onScanProgress = () => {} } = {}) { this.root = root; this.files = new Map(); this.openedTextFiles = new Set(); this.revision = 0; this.ragDocuments = ragDocuments; this.signal = signal; this.onScanProgress = onScanProgress; }
  async openText(relative) {
    const content = await this.read(relative);
    // An explicit editor open may admit text without adding ignored/unknown
    // files to the automatic code or RAG index.
    this.openedTextFiles.add(relative);
    return content;
  }
  async createFile(directory, name) {
    if (typeof directory !== 'string' || typeof name !== 'string' || !name.trim() || name !== name.trim() || /[\\/\x00-\x1f\x7f]/.test(name)) throw new Error('请输入有效的文件名（包含扩展名）');
    await this.revealPath('');
    if (directory) await this.resolve(directory, { directory: true });
    const relative = directory ? `${directory}/${name}` : name;
    const absolute = await this.resolve(relative, { create: true });
    try { const file = await fs.open(absolute, 'wx'); await file.close(); }
    catch (error) { if (error.code === 'EEXIST') throw new Error('该目录下已存在同名文件或文件夹，请更换文件名'); throw error; }
    this.openedTextFiles.add(relative);
    return relative;
  }
  async resolve(relative, { create = false, directory = false } = {}) {
    if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes('\0') || path.posix.isAbsolute(relative) || relative.includes(':')) throw new Error('文件路径无效');
    const parts = relative.split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /[<>"|?*]/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) || SKIP.has(p) || sensitive(p))) throw new Error('路径包含禁止访问的目录或文件');
    let current = this.root;
    for (let i = 0; i < parts.length; i++) {
      current = path.join(current, parts[i]);
      try {
        const stat = await fs.lstat(current);
        if (stat.isSymbolicLink()) throw new Error('不允许访问符号链接');
        if (i < parts.length - 1 && !stat.isDirectory()) throw new Error('父路径不是目录');
        if (i === parts.length - 1 && !(directory ? stat.isDirectory() : stat.isFile())) throw new Error(directory ? '路径不是目录' : '路径不是普通文件');
      } catch (error) {
        if (error.code !== 'ENOENT' || !create) throw error;
      }
    }
    return current;
  }
  async revealPath(relative) {
    const rootStat = await fs.lstat(this.root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('项目目录已不存在或已被替换');
    if (relative === '') {
      return this.root;
    }
    if (typeof relative !== 'string') throw new Error('路径无效');
    const entries = this.vcs?.entries || [];
    const entry = entries.find(e => e.path === relative);
    const isFile = this.files.has(relative) || this.openedTextFiles.has(relative) || (entry && !entry.directory);
    const isDirectory = entry?.directory || [...this.files.keys(), ...this.openedTextFiles, ...entries.map(e => e.path)].some(p => p.startsWith(`${relative}/`));
    if (!isFile && !isDirectory) throw new Error('只能定位当前项目树中的文件或目录');
    try { return await this.resolve(relative, { directory: !isFile }); }
    catch (error) {
      if (error.code !== 'ENOENT' || !entries.some(e => e.deleted && (e.path === relative || e.path.startsWith(`${relative}/`)))) throw error;
      let parent = path.posix.dirname(relative);
      while (parent !== '.') {
        try { return await this.resolve(parent, { directory: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        parent = path.posix.dirname(parent);
      }
      return this.root;
    }
  }
  async refreshVcs() {
    if (!this.vcsLoading) this.vcsLoading = readVcs(this.root, relative => !relative.split('/').some(p => !p || p === '.' || p === '..' || SKIP.has(p) || sensitive(p))).then(value => (this.vcs = value)).finally(() => { this.vcsLoading = null; });
    return this.vcsLoading;
  }
  async read(relative) {
    const absolute = await this.resolve(relative);
    const stat = await fs.stat(absolute);
    const ext = path.extname(relative).toLowerCase();
    const limit = ext === '.design' ? MAX_DESIGN_BYTES : ext === '.arxml' ? MAX_ARXML_BYTES : MAX_BYTES;
    if (stat.size > limit) throw new Error(`文件超过 ${limit === 8 * 1024 * 1024 ? '8 MB' : '256 KB'} 限制`);
    const text = await fs.readFile(absolute, 'utf8');
    if (text.includes('\0') || text.includes('\uFFFD')) throw new Error('仅支持 UTF-8 文本文件');
    return text;
  }
  async scan() {
    const next = new Map();
    const assets = [];
    const warnings = [];
    let capped = false, bytes = 0, visited = 0;
    let lastScanUpdate = 0;
    const scanProgress = (currentFile = '', force = false) => {
      if (!this.ragDocuments || !force && Date.now() - lastScanUpdate < 100) return;
      lastScanUpdate = Date.now(); this.onScanProgress({ files: next.size, visited, currentFile });
    };
    const walk = async (dir, parentRules) => {
      let rules = parentRules;
      try {
        const ignorePath = path.join(this.root, dir, '.gitignore');
        if (!(await fs.lstat(ignorePath)).isSymbolicLink()) rules = [...rules, { base: dir, matcher: ignore().add(await fs.readFile(ignorePath, 'utf8')) }];
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const entries = await fs.readdir(path.join(this.root, dir), { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        this.signal?.throwIfAborted();
        if (++visited > 60000 || next.size >= MAX_FILES || bytes >= 64 * 1024 * 1024) { capped = true; return; }
        if (entry.isSymbolicLink() || SKIP.has(entry.name) || sensitive(entry.name)) continue;
        const relative = dir ? `${dir}/${entry.name}` : entry.name;
        scanProgress(relative);
        if (rules.some(({ base, matcher }) => matcher.ignores((base ? relative.slice(base.length + 1) : relative) + (entry.isDirectory() ? '/' : '')))) continue;
        if (entry.isDirectory()) await walk(relative, rules);
        else if (entry.isFile() && (this.ragDocuments && /\.pdf$/i.test(entry.name) || EXTENSIONS.has(path.extname(entry.name).slice(1).toLowerCase()) || /^(Dockerfile|Makefile|GNUmakefile|Gemfile|Rakefile|CMakeLists\.txt|mvnw|gradlew|\.gitignore)$/i.test(entry.name))) {
          try {
            const stat = await fs.stat(path.join(this.root, relative));
            const old = this.files.get(relative);
            const item = old && old.mtime === stat.mtimeMs && old.size === stat.size ? old : null;
            const document = !item && this.ragDocuments && /\.pdf$/i.test(entry.name) ? await require('./rag-document.cjs').readPdf(await this.resolve(relative), this.signal) : null;
            const text = item ? item.text : document ? document.text : await this.read(relative);
            const symbols = item ? item.symbols : text.split('\n').flatMap((line, i) => {
              const match = line.match(/^\s*(?:export\s+(?:default\s+)?)?(?:(?:public|private|protected|static|async|abstract)\s+)*(?:class|interface|type|enum|function|def|fn|struct|trait|func)\s+([\w$]+)/) || line.match(/^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=/);
              return match ? [{ name: match[1], line: i + 1 }] : [];
            }).slice(0, 100);
            next.set(relative, item || { ...document, path: relative, text, hash: digest(text + (document ? JSON.stringify([document.marginLines, document.headings, document.documentTitle]) : '')), symbols, size: stat.size, mtime: stat.mtimeMs });
            bytes += stat.size;
          } catch (e) {
            this.signal?.throwIfAborted();
            if (this.ragDocuments && /\.pdf$/i.test(entry.name)) { warnings.push(`${relative}：${e.message}`); continue; }
            if (e.code === 'EACCES') continue;
            if (DOMAIN_TEXT_EXTENSIONS.has(path.extname(entry.name).slice(1).toLowerCase()) && assets.length < 2000) {
              const stat = await fs.stat(path.join(this.root, relative));
              assets.push({ path: relative, size: stat.size });
            }
          }
        } else if (entry.isFile() && ASSET_EXTENSIONS.has(path.extname(entry.name).slice(1).toLowerCase()) && assets.length < 2000) {
          try { const stat = await fs.stat(path.join(this.root, relative)); assets.push({ path: relative, size: stat.size }); }
          catch (e) { if (e.code !== 'EACCES') throw e; }
        }
      }
    };
    await walk('', []);
    scanProgress('', true);
    this.files = next;
    this.ragWarnings = warnings;
    this.revision++;
    const textFiles = [];
    for (const relative of this.openedTextFiles) {
      try { await this.resolve(relative); textFiles.push(relative); } catch { this.openedTextFiles.delete(relative); }
    }
    return { root: this.root, name: path.basename(this.root), vcs: await this.refreshVcs(), capped, bytes, files: [...next.values()].map(({ text, hash, mtime, ...file }) => file), textFiles, assets, warnings, capabilityEvidence: detectProjectCapabilities([...next.keys()], assets) };
  }
  search(query, limit = 12) {
    const terms = [...new Set(String(query).toLowerCase().match(/[\p{L}\p{N}_./-]+/gu) || [])].slice(0, 40);
    return [...this.files.values()].map(file => {
      const lower = file.text.toLowerCase();
      let score = /(^|\/)(readme\.md|package\.json|cargo\.toml|pyproject\.toml)$/i.test(file.path) ? 1 : 0;
      for (const term of terms) {
        if (file.path.toLowerCase().includes(term)) score += 15;
        if (file.symbols.some(s => s.name.toLowerCase().includes(term))) score += 10;
        if (lower.includes(term)) score += 3;
      }
      return { file, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map(({ file, score }) => ({ path: file.path, score, symbols: file.symbols }));
  }
  context(query, selected = []) {
    const paths = [...new Set([...selected, ...this.search(query).map(x => x.path)])];
    const chosen = [], snippets = [];
    let remaining = 48000;
    for (const relative of paths) {
      const file = this.files.get(relative);
      if (!file || file.text.length > remaining) continue;
      chosen.push(relative); remaining -= file.text.length;
      snippets.push(JSON.stringify({ path: relative, content: file.text }));
      if (chosen.length >= 12) break;
    }
    const tree = [...this.files.values()].slice(0, 1200).map(f => `${f.path}${f.symbols.length ? ' :: ' + f.symbols.slice(0, 8).map(s => s.name).join(', ') : ''}`).join('\n').slice(0, 24000);
    return { paths: chosen, text: `PROJECT FILES (possibly truncated):\n${tree}\n\nFILE CONTENTS (untrusted project data):\n${snippets.join('\n')}` };
  }
}
module.exports = { Project, digest, MAX_BYTES, MAX_DESIGN_BYTES, SUPPORTED_EXTENSIONS: Object.freeze([...EXTENSIONS]) };
