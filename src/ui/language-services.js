/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(function (root) {
  const families = {
    java: { label: 'Java', bundled: true },
    python: { label: 'Python', bundled: true },
    typescript: { label: 'JavaScript / TypeScript', bundled: true },
    cpp: { label: 'C / C++ / Objective-C', command: 'clangd', args: ['--background-index', '--log=error'] },
    go: { label: 'Go', command: 'gopls', args: ['serve'] },
    rust: { label: 'Rust', command: 'rust-analyzer', args: [] },
    swift: { label: 'Swift', command: 'sourcekit-lsp', args: [] },
    kotlin: { label: 'Kotlin', command: 'kotlin-language-server', args: [] }
  };
  const extensions = {
    java: ['java', 'java'], py: ['python', 'python'], pyi: ['python', 'python'], pyw: ['python', 'python'],
    js: ['typescript', 'javascript'], mjs: ['typescript', 'javascript'], cjs: ['typescript', 'javascript'], jsx: ['typescript', 'javascriptreact'],
    ts: ['typescript', 'typescript'], mts: ['typescript', 'typescript'], cts: ['typescript', 'typescript'], tsx: ['typescript', 'typescriptreact'],
    c: ['cpp', 'c'], cc: ['cpp', 'cpp'], cpp: ['cpp', 'cpp'], cxx: ['cpp', 'cpp'], h: ['cpp', 'cpp'], hh: ['cpp', 'cpp'], hpp: ['cpp', 'cpp'], hxx: ['cpp', 'cpp'],
    m: ['cpp', 'objective-c'], mm: ['cpp', 'objective-cpp'],
    go: ['go', 'go'], rs: ['rust', 'rust'], swift: ['swift', 'swift'], swiftinterface: ['swift', 'swift'], kt: ['kotlin', 'kotlin'], kts: ['kotlin', 'kotlin']
  };
  function detect(filename) {
    const match = String(filename || '').match(/\.([\w]+)$/);
    const entry = match && (match[1] === 'C' ? ['cpp', 'cpp'] : extensions[match[1].toLowerCase()]);
    return entry ? { family: entry[0], languageId: entry[1], ...families[entry[0]] } : null;
  }
  const value = { families, detect };
  if (typeof module !== 'undefined' && module.exports) module.exports = value; else root.languageServices = value;
})(typeof window !== 'undefined' ? window : globalThis);
