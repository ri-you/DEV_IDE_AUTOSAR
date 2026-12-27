/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Parser, Language } = require('web-tree-sitter');
const { SUPPORTED_EXTENSIONS } = require('../src/core/project.cjs');
const { describe } = require('../src/core/language-validation.cjs');

test('all mapped bundled grammar assets load offline with the pinned parser ABI', async () => {
  await Parser.init();
  const grammars = new Set(SUPPORTED_EXTENSIONS.map(extension => describe(`file.${extension}`).grammar).filter(Boolean));
  assert.ok(grammars.size > 40);
  for (const grammar of grammars) {
    const file = path.join(path.dirname(require.resolve('tree-sitter-wasm/manifest.json')), 'out', grammar, `tree-sitter-${grammar}.wasm`);
    const language = await Language.load(file), parser = new Parser(); let tree;
    try { parser.setLanguage(language); tree = parser.parse(''); assert.ok(tree, `${grammar}: no parse result`); }
    finally { tree?.delete(); parser.delete(); }
  }
});
