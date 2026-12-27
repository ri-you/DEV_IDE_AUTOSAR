/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const crypto = require('node:crypto');
const sax = require('sax');
const { nativeSyntax } = require('./native-syntax.cjs');
const { validateChanges: validateWebChanges } = require('./change-validation.cjs');
const manifest = require('tree-sitter-wasm/manifest.json');
const extensions = {
  py: 'python', pyi: 'python', pyw: 'python', java: 'java', kt: 'kotlin', kts: 'kotlin',
  c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', m: 'objc', mm: 'objc',
  cs: 'c_sharp', go: 'go', rs: 'rust', swift: 'swift', rb: 'ruby', php: 'php', dart: 'dart',
  sh: 'bash', bash: 'bash', zsh: 'bash', ps1: 'powershell', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini',
  css: 'css', scss: 'css', sass: 'css', less: 'css', html: 'html', htm: 'html', vue: 'vue', svelte: 'svelte',
  graphql: 'graphql', gql: 'graphql', proto: 'proto', sql: 'sql', ex: 'elixir', exs: 'elixir', erl: 'erlang', hrl: 'erlang',
  clj: 'clojure', cljs: 'clojure', cljc: 'clojure', edn: 'clojure', scala: 'scala', sbt: 'scala', r: 'r',
  lua: 'lua', pl: 'perl', pm: 'perl', hs: 'haskell', lhs: 'haskell', zig: 'zig', groovy: 'groovy', gradle: 'groovy',
  jl: 'julia', nim: 'nim', nix: 'nix', elm: 'elm', tf: 'hcl', hcl: 'hcl', sol: 'solidity', prisma: 'prisma',
  f: 'fortran', f90: 'fortran', f95: 'fortran', adb: 'ada', ads: 'ada', asm: 'asm', s: 'asm', astro: 'astro',
  gd: 'gdscript', gdshader: 'gdshader', gleam: 'gleam', qml: 'qmljs', psm1: 'powershell', psd1: 'powershell',
  lisp: 'commonlisp', scm: 'scheme', rkt: 'racket', ml: 'ocaml', mli: 'ocaml_interface', cshtml: 'razor',
  cabal: 'configuration', vb: 'visual-basic',
  cmake: 'cmake', dockerfile: 'dockerfile', mk: 'make', make: 'make', glsl: 'glsl', cu: 'cuda', cuh: 'cuda',
  xml: 'xml', arxml: 'xml', odx: 'xml', xosc: 'xml', osc: 'xml', xodr: 'xml', csproj: 'xml', fsproj: 'xml', vbproj: 'xml',
  props: 'xml', targets: 'xml', xaml: 'xml', resx: 'xml', plist: 'xml', xcscheme: 'xml', xcworkspacedata: 'xml',
  json: 'json', design: 'json', dvjson: 'json', adpa: 'json', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  fs: 'fsharp', fsx: 'fsharp', bat: 'batch', cmd: 'batch', properties: 'properties', a2l: 'a2l', aml: 'aml', dbc: 'dbc', aidl: 'aidl', bp: 'blueprint',
  md: 'text', mdx: 'text', txt: 'text', cfg: 'configuration', conf: 'configuration', config: 'configuration', pbxproj: 'configuration', xcconfig: 'configuration', sln: 'sln'
};
const advisory = new Set(['mm', 'zsh', 'scss', 'sass', 'less', 'sql', 'mdx', 'lhs']);
const declarations = new Set(['function_definition', 'function_declaration', 'function_item', 'method_declaration', 'method_definition', 'method', 'class_definition', 'class_declaration', 'class_specifier', 'struct_specifier', 'struct_item', 'enum_item', 'trait_item', 'interface_declaration', 'type_declaration', 'type_spec', 'object_declaration']);
const identifiers = /^(?:identifier|simple_identifier|type_identifier|field_identifier|property_identifier|constant|name)$/;
const languages = new Map(), cache = new Map(); let initializing;
function describe(name) {
  const base = path.posix.basename(name), extension = path.posix.extname(name).slice(1).toLowerCase();
  const grammar = path.posix.extname(name) === '.C' ? 'cpp' : /^(?:GNUmakefile|Makefile|makefile)$/.test(base) ? 'make' : /^Dockerfile(?:\.|$)/i.test(base) ? 'dockerfile'
    : base === 'CMakeLists.txt' ? 'cmake' : base === 'Gemfile' || base === 'Rakefile' ? 'ruby' : /^(?:gradlew|mvnw)$/.test(base) ? 'bash'
      : base === 'rebar.config' ? 'erlang' : /^(?:App|Web)\.config$/i.test(base) ? 'xml' : base === '.gitignore' ? 'gitignore' : extensions[extension];
  return { language: grammar || 'unknown', grammar: manifest[grammar] ? grammar : null, advisory: advisory.has(extension) };
}
const unpacked = value => value.replace(/\.asar([\\/])/, '.asar.unpacked$1');
async function language(grammar) {
  const { Parser, Language } = require('web-tree-sitter');
  initializing ||= Parser.init({ locateFile: () => unpacked(require.resolve('web-tree-sitter/web-tree-sitter.wasm')) });
  await initializing;
  if (!languages.has(grammar)) {
    const file = unpacked(path.join(path.dirname(require.resolve('tree-sitter-wasm/manifest.json')), 'out', grammar, `tree-sitter-${grammar}.wasm`));
    languages.set(grammar, Language.load(file).catch(error => { languages.delete(grammar); throw error; }));
  }
  return { Parser, language: await languages.get(grammar) };
}
async function parse(name, text, descriptor, options) {
  options.signal?.throwIfAborted();
  const key = `${descriptor.grammar}:${crypto.createHash('sha256').update(text).digest('hex')}`;
  if (cache.has(key)) return cache.get(key);
  const loaded = await language(descriptor.grammar), parser = new loaded.Parser(); let tree;
  const errors = [], names = new Set(), declarationIds = new Set(), uses = [], started = Date.now();
  try {
    parser.setLanguage(loaded.language);
    tree = parser.parse(text, null, { progressCallback: () => options.signal?.aborted || Date.now() - started > (options.maxParseMs || 250) });
    options.signal?.throwIfAborted(); if (!tree) throw Error('语法解析超过时间预算');
    const stack = [tree.rootNode]; let visited = 0;
    while (stack.length) {
      if (++visited > 150000) throw Error('语法树超过检查预算');
      const node = stack.pop();
      if (node.type === 'ERROR' || node.isMissing) {
        if (errors.length < 40) errors.push({ code: node.isMissing ? `missing:${node.type}` : `error:${node.type}`, line: node.startPosition.row + 1,
          fingerprint: `${node.type}:${node.isMissing ? 'missing' : node.text.slice(0, 80).replace(/\s+/g, ' ')}`,
          message: node.isMissing ? `缺少 ${node.type}` : `无法解析此处语法：${node.text.slice(0, 100).replace(/\s+/g, ' ')}` });
      }
      if (declarations.has(node.type)) {
        let nameNode = node.childForFieldName('name') || node.childForFieldName('declarator') || node.namedChildren.find(child => identifiers.test(child.type));
        for (let i = 0; nameNode && !identifiers.test(nameNode.type) && i < 6; i++) nameNode = nameNode.childForFieldName('declarator') || nameNode.childForFieldName('name') || nameNode.namedChildren.find(child => identifiers.test(child.type));
        if (nameNode && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(nameNode.text) && nameNode.text.length <= 120) { names.add(nameNode.text); declarationIds.add(nameNode.id); }
      }
      if (identifiers.test(node.type) && uses.length < 5000) uses.push({ name: node.text, line: node.startPosition.row + 1, declaration: declarationIds.has(node.id) });
      // Comments and strings are not code references.
      if (/comment|string|heredoc/.test(node.type)) continue;
      const children = node.children; for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  } finally { tree?.delete(); parser.delete(); }
  const result = { errors, names: [...names], uses };
  cache.set(key, result); if (cache.size > 120) cache.delete(cache.keys().next().value);
  return result;
}
function xmlErrors(text) {
  try { sax.parser(true, { strictEntities: true }).write(text).close(); return []; }
  catch (error) { return [{ code: 'xml', line: Number(error.message.match(/Line:\s*(\d+)/)?.[1] || 0) + 1, fingerprint: error.message.split('\n')[0], message: error.message.split('\n')[0] }]; }
}
function newErrors(before, after) {
  const old = new Map();
  for (const error of before) old.set(error.fingerprint, (old.get(error.fingerprint) || 0) + 1);
  return after.filter(error => { const count = old.get(error.fingerprint) || 0; if (count) { old.set(error.fingerprint, count - 1); return false; } return true; });
}
function embeddedScripts(text) {
  return [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter(match => !/(?:^|\s)src\s*=/i.test(match[1])).map(match => {
    const attrs = match[1], language = attrs.match(/\blang\s*=\s*(?:['"]([^'"]+)['"]|([^\s>]+))/i), lang = language?.[1] || language?.[2] || '', type = attrs.match(/\btype\s*=\s*['"]([^'"]+)['"]/i)?.[1] || '';
    const extension = /json|importmap/i.test(type) ? 'json' : /^(tsx|jsx)$/i.test(lang) ? lang.toLowerCase() : /^(ts|typescript)$/i.test(lang) || /typescript/i.test(type) ? 'ts' : !lang && (!type || /^(?:module|text\/javascript|application\/javascript)$/i.test(type)) ? 'js' : /^(js|javascript)$/i.test(lang) ? 'js' : null;
    return { extension, text: match[2], line: text.slice(0, match.index + match[0].indexOf('>') + 1).split('\n').length };
  });
}
async function validateProjectChanges(project, pending, options = {}) {
  const result = validateWebChanges(project, pending), coverage = [], warnings = [], references = [], removed = [];
  const changed = new Set(pending.changes.map(change => change.path));
  for (const change of pending.changes) {
    await new Promise(resolve => setImmediate(resolve));
    options.signal?.throwIfAborted(); const descriptor = describe(change.path);
    const entry = { path: change.path, language: descriptor.language, status: 'unavailable', engine: '', reason: '' }; coverage.push(entry);
    if (['html', 'vue', 'svelte', 'php'].includes(descriptor.language)) {
      const old = embeddedScripts(change.before || ''), next = embeddedScripts(change.after);
      for (let i = 0; i < next.length; i++) {
        const script = next[i];
        if (!script.extension || /<\?/.test(script.text)) { warnings.push({ path: change.path, reason: '内嵌脚本使用模板或未支持的语言，需要工程验证' }); continue; }
        const report = validateWebChanges({ files: new Map() }, { changes: [{ path: `${change.path}.inline.${script.extension}`, before: old[i]?.extension === script.extension ? old[i].text : null, after: script.text }] });
        result.findings.push(...report.findings.map(finding => ({ ...finding, path: change.path, line: script.line + finding.line - 1 })));
      }
      const styles = text => [...text.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)];
      const oldStyles = styles(change.before || ''), nextStyles = styles(change.after);
      for (let i = 0; i < nextStyles.length; i++) {
        const style = nextStyles[i];
        if (/\blang\s*=\s*['"]?(?:scss|sass|less)\b/i.test(style[1])) { warnings.push({ path: change.path, reason: '内嵌样式预处理器需要工程编译验证' }); continue; }
        try {
          const css = { grammar: 'css' }, previous = oldStyles[i] ? (await parse(change.path, oldStyles[i][2], css, options)).errors : [];
          const current = await parse(change.path, style[2], css, options), line = change.after.slice(0, style.index + style[0].indexOf('>') + 1).split('\n').length;
          result.findings.push(...newErrors(previous, current.errors).map(error => ({ ...error, kind: 'syntax', path: change.path, line: line + error.line - 1 })));
        } catch (error) { options.signal?.throwIfAborted(); warnings.push({ path: change.path, reason: `内嵌样式检查未完成：${error.message}` }); }
      }
    }
    const authoritative = result.checked.includes(change.path) && /\.(?:[cm]?[jt]s|[jt]sx|json)$/i.test(change.path);
    if (authoritative) {
      entry.status = 'syntax-checked'; entry.engine = descriptor.language === 'json' ? 'JSON' : 'TypeScript';
      if (result.syntaxDebt.includes(change.path)) { entry.status = 'partial'; entry.reason = '文件仍有语法异常，仅比较新增错误'; warnings.push(entry); }
      if (descriptor.language === 'json') continue;
    }
    if (descriptor.language === 'text' || descriptor.language === 'gitignore') { entry.status = 'not-code'; entry.reason = '文档或自由格式文本，不做程序语法验证'; continue; }
    if (descriptor.language === 'json') {
      try { JSON.parse(change.after); entry.status = 'syntax-checked'; entry.engine = 'JSON'; result.checked.push(change.path); }
      catch (error) { result.findings.push({ kind: 'syntax', path: change.path, line: 1, message: error.message }); }
      continue;
    }
    if (descriptor.language === 'xml') {
      const before = change.before === null ? [] : xmlErrors(change.before), after = xmlErrors(change.after);
      result.findings.push(...newErrors(before, after).map(error => ({ ...error, kind: 'syntax', path: change.path })));
      entry.status = before.length && after.length ? 'partial' : 'syntax-checked'; entry.engine = 'XML';
      if (entry.status === 'partial') { entry.reason = '文件仍有语法异常，仅比较新增错误'; warnings.push(entry); }
      result.checked.push(change.path); continue;
    }
    if (!descriptor.grammar) { entry.reason = '无内置语法解析器，需要工程编译、测试或专用校验器'; warnings.push(entry); continue; }
    try {
      const before = change.before === null ? { errors: [], names: [] } : await parse(change.path, change.before, descriptor, options);
      const after = await parse(change.path, change.after, descriptor, options);
      const errors = newErrors(before.errors, after.errors).map(error => ({ ...error, kind: 'syntax', path: change.path }));
      if (!authoritative) {
        if (descriptor.advisory) warnings.push(...errors); else result.findings.push(...errors);
        entry.status = descriptor.advisory || before.errors.length && after.errors.length ? 'partial' : 'syntax-checked'; entry.engine = `Tree-sitter/${descriptor.grammar}`;
        if (entry.status === 'partial') { entry.reason = descriptor.advisory ? '方言或混合语法仅作部分解析，需工程检查' : '原文件含语法异常，仅比较新增错误'; warnings.push(entry); }
      }
      result.checked.push(change.path);
      const names = before.names.filter(name => !after.names.includes(name));
      if (names.length && !after.errors.length) removed.push({ path: change.path, descriptor, names });
    } catch (error) {
      options.signal?.throwIfAborted(); entry.status = authoritative ? 'partial' : 'unavailable'; entry.reason = error.message; warnings.push(entry);
    }
    const native = await (options.nativeSyntaxCheck || nativeSyntax)(change.path, change.before, change.after, options);
    if (native?.available) {
      result.findings.push(...newErrors(native.before, native.after).map(error => ({ ...error, kind: 'syntax', path: change.path, engine: native.engine })));
      entry.engine += `${entry.engine ? ' + ' : ''}${native.engine}`;
      if (native.before.length && native.after.length) { entry.status = 'partial'; entry.reason = '原文件仍有编译级语法异常，仅比较新增错误'; warnings.push(entry); }
    } else if (native) {
      if (entry.status === 'syntax-checked') entry.status = 'partial';
      entry.reason = native.reason; warnings.push({ path: change.path, reason: native.reason });
    }
  }
  // Candidate references only: same-name identifiers are not proof of binding.
  // Read the related code before accepting a removal; compilers/tests decide semantics.
  let inspected = 0;
  for (const change of removed) {
    for (const [name, file] of project.files) {
      if (changed.has(name) || describe(name).grammar !== change.descriptor.grammar || !change.names.some(symbol => file.text.includes(symbol))) continue;
      if (inspected++ >= 12) break;
      try {
        const parsed = await parse(name, file.text, change.descriptor, options);
        for (const use of parsed.uses) if (!use.declaration && change.names.includes(use.name)) {
          references.push({ path: name, line: use.line, symbol: use.name, removedFrom: change.path, text: file.text.split('\n')[use.line - 1] || '', confidence: 'candidate' });
          if (references.length >= 12) break;
        }
      } catch { options.signal?.throwIfAborted(); }
      if (references.length >= 12) break;
    }
    if (inspected >= 12 || references.length >= 12) break;
  }
  for (const entry of coverage) {
    if (result.findings.some(finding => finding.path === entry.path)) entry.status = 'failed';
    else if (entry.status === 'syntax-checked' && warnings.some(warning => warning.path === entry.path && warning.reason?.startsWith('内嵌'))) { entry.status = 'partial'; entry.reason = warnings.find(warning => warning.path === entry.path && warning.reason?.startsWith('内嵌')).reason; }
  }
  return { ...result, checked: [...new Set(result.checked)], findings: result.findings.slice(0, 40), scope: 'multi-language-syntax-and-reference-review', coverage, warnings, references };
}
module.exports = { validateProjectChanges, describe, extensions };
