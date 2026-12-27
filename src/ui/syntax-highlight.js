/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.syntaxHighlight = api;
})(typeof globalThis === 'object' ? globalThis : this, () => {
  'use strict';

  const LANGUAGE_BY_EXTENSION = {
    arxml: 'xml', odx: 'xml', xosc: 'xml', xodr: 'xml', xml: 'xml', xsd: 'xml', xsl: 'xml', xslt: 'xml', svg: 'xml', plist: 'xml', csproj: 'xml', vcxproj: 'xml', pom: 'xml',
    html: 'markup', htm: 'markup', vue: 'markup', svelte: 'markup', astro: 'markup',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
    py: 'python', pyi: 'python', pyw: 'python', rb: 'ruby', php: 'php',
    c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp',
    java: 'java', aidl: 'java', kt: 'kotlin', kts: 'kotlin', cs: 'csharp', go: 'go', rs: 'rust', swift: 'swift', dart: 'dart', scala: 'scala',
    css: 'css', scss: 'css', sass: 'css', less: 'css',
    json: 'json', dvjson: 'json', jsonc: 'json', json5: 'json', yaml: 'yaml', yml: 'yaml', toml: 'config', ini: 'config', cfg: 'config', conf: 'config', bp: 'config', a2l: 'config', aml: 'config', dbc: 'config', properties: 'config', env: 'config',
    md: 'markdown', mdx: 'markdown', sql: 'sql', graphql: 'graphql', gql: 'graphql',
    sh: 'shell', bash: 'shell', zsh: 'shell', fish: 'shell', ps1: 'powershell', bat: 'batch', cmd: 'batch',
    dockerfile: 'dockerfile', makefile: 'makefile', gradle: 'groovy', groovy: 'groovy', lua: 'lua', r: 'r',
    txt: 'text', log: 'text', csv: 'text'
  };

  const KEYWORDS = new Set(('abstract as async await break case catch class const continue debugger default delete do else enum export extends false final finally for from function if implements import in instanceof interface let namespace new null package private protected public readonly return static super switch synchronized this throw throws transient true try typeof undefined var void volatile while with yield ' +
    'and assert async await def del elif except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield ' +
    'auto bool char constexpr decltype double explicit extern float friend inline int long mutable noexcept nullptr operator register short signed sizeof static_cast struct template thread_local typedef typename union unsigned using virtual wchar_t ' +
    'func guard defer fallthrough protocol extension init deinit associatedtype actor some any mut ref self Self trait impl crate pub mod match move dyn where loop unsafe use type macro select chan map range go fallthrough ' +
    'SELECT FROM WHERE JOIN INNER LEFT RIGHT FULL OUTER ON AS INSERT INTO UPDATE SET DELETE CREATE ALTER DROP TABLE VIEW INDEX VALUES GROUP BY ORDER HAVING LIMIT OFFSET DISTINCT UNION ALL AND OR NOT NULL IS LIKE BETWEEN EXISTS PRIMARY KEY FOREIGN REFERENCES').split(/\s+/));
  const TYPES = new Set(('string number boolean object any unknown never void bigint symbol byte short int integer long float double decimal char bool uint ushort ulong usize isize i8 i16 i32 i64 u8 u16 u32 u64 f32 f64 String Number Boolean Object Array Map Set Promise List Dictionary Date').split(/\s+/));

  const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const token = (kind, value) => `<span class="syntax-${kind}">${escapeHtml(value)}</span>`;
  const extensionOf = path => {
    const name = String(path || '').split(/[\\/]/).pop().toLowerCase();
    if (LANGUAGE_BY_EXTENSION[name]) return name;
    const dot = name.lastIndexOf('.');
    return dot < 0 ? name : name.slice(dot + 1);
  };
  function detectLanguage(path = '') {
    const extension = extensionOf(path);
    return LANGUAGE_BY_EXTENSION[extension] || 'text';
  }

  function highlightXml(source) {
    let html = '';
    let cursor = 0;
    const parts = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/?[A-Za-z_][\w:.-]*(?:\s+[\s\S]*?)?\/?>/gi;
    for (const match of source.matchAll(parts)) {
      html += escapeHtml(source.slice(cursor, match.index));
      const value = match[0];
      if (value.startsWith('<!--')) html += token('comment', value);
      else if (value.startsWith('<![CDATA[')) html += token('string', value);
      else if (value.startsWith('<?') || /^<!DOCTYPE/i.test(value)) html += token('meta', value);
      else html += highlightXmlTag(value);
      cursor = match.index + value.length;
    }
    return html + escapeHtml(source.slice(cursor));
  }

  function highlightXmlTag(value) {
    const edge = value.match(/^(<\/?)([A-Za-z_][\w:.-]*)([\s\S]*?)(\/?>)$/);
    if (!edge) return escapeHtml(value);
    let body = '';
    let cursor = 0;
    const attributes = /([A-Za-z_:][\w:.-]*)(\s*)(=)(\s*)("[^"]*"|'[^']*')/g;
    for (const match of edge[3].matchAll(attributes)) {
      body += escapeHtml(edge[3].slice(cursor, match.index));
      body += token('attribute', match[1]) + escapeHtml(match[2]) + token('operator', match[3]) + escapeHtml(match[4]) + token('value', match[5]);
      cursor = match.index + match[0].length;
    }
    body += escapeHtml(edge[3].slice(cursor));
    return token('punctuation', edge[1]) + token('tag', edge[2]) + body + token('punctuation', edge[4]);
  }

  function classifyWord(word, source, end, language) {
    if (KEYWORDS.has(word) || KEYWORDS.has(word.toUpperCase())) return 'keyword';
    if (TYPES.has(word)) return 'type';
    if (/^(true|false|null|undefined|None|True|False|nil)$/i.test(word)) return 'literal';
    if (/^\s*\(/.test(source.slice(end))) return 'function';
    if (language === 'css' && /^\s*:/.test(source.slice(end))) return 'property';
    return '';
  }

  function highlightCode(source, language) {
    const hashComments = ['python', 'ruby', 'shell', 'powershell', 'yaml', 'config', 'dockerfile', 'makefile', 'r'].includes(language);
    const dashComments = language === 'sql';
    const pattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\[\s\S]|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|0x[\da-fA-F]+|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|[A-Za-z_$][\w$]*|[{}()[\].,;:+*%=!<>?&|~^-]+/gy;
    let html = '';
    let cursor = 0;
    while (cursor < source.length) {
      if ((hashComments && source[cursor] === '#') || (dashComments && source.startsWith('--', cursor))) {
        const end = source.indexOf('\n', cursor);
        const stop = end < 0 ? source.length : end;
        html += token('comment', source.slice(cursor, stop)); cursor = stop; continue;
      }
      pattern.lastIndex = cursor;
      const match = pattern.exec(source);
      if (!match || match.index !== cursor) { html += escapeHtml(source[cursor++]); continue; }
      const value = match[0];
      let kind = '';
      if (value.startsWith('//') || value.startsWith('/*')) kind = 'comment';
      else if (/^["'`]/.test(value)) kind = language === 'json' && /^\s*:/.test(source.slice(pattern.lastIndex)) ? 'property' : 'string';
      else if (/^(?:0x[\da-f]+|\d)/i.test(value)) kind = 'number';
      else if (/^[A-Za-z_$]/.test(value)) kind = classifyWord(value, source, pattern.lastIndex, language);
      else kind = 'operator';
      html += kind ? token(kind, value) : escapeHtml(value);
      cursor = pattern.lastIndex;
    }
    return html;
  }

  function highlightMarkdown(source) {
    return source.split('\n').map(line => {
      let escaped = escapeHtml(line);
      escaped = escaped.replace(/^(#{1,6})(\s+)(.*)$/, '<span class="syntax-keyword">$1</span>$2<span class="syntax-heading">$3</span>');
      escaped = escaped.replace(/(`+)(.+?)\1/g, '<span class="syntax-string">$1$2$1</span>');
      escaped = escaped.replace(/(\[[^\]]+\])(\([^\s)]+\))/g, '<span class="syntax-tag">$1</span><span class="syntax-value">$2</span>');
      escaped = escaped.replace(/^(&gt;\s?)/, '<span class="syntax-comment">$1</span>');
      return escaped;
    }).join('\n');
  }

  function render(source, path = '') {
    const language = detectLanguage(path);
    const text = String(source ?? '');
    let html;
    if (language === 'xml' || language === 'markup') html = highlightXml(text);
    else if (language === 'markdown') html = highlightMarkdown(text);
    else if (language === 'text') html = escapeHtml(text);
    else html = highlightCode(text, language);
    return { language, html };
  }

  return { detectLanguage, escapeHtml, render };
});
