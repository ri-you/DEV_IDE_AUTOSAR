/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { zipSync, strToU8 } = require('fflate');
const { readVsix } = require('../src/editor/vsix.mjs');

function fixture(extra = {}) {
  return zipSync({
    'extension/package.json': strToU8(JSON.stringify({
      name: 'sample', publisher: 'studio', version: '1.0.0',
      contributes: {
        snippets: [{ language: 'python', path: './sample.json' }],
        commands: [{ command: 'unused' }]
      }, ...extra
    })),
    'extension/sample.json': strToU8('{"test":{"prefix":"hello","body":"world"}}'),
    'extension/unused.js': strToU8('unused')
  });
}

test('VSIX importer retains only declarative contributions and their resources', () => {
  const { manifest, resources } = readVsix(fixture());
  assert.deepEqual(Object.keys(resources), ['sample.json']);
  assert.equal(manifest.contributes.snippets[0].path, 'sample.json');
  assert.equal(manifest.contributes.commands, undefined);
});
test('VSIX importer rejects scripts, traversal, missing files, malformed and oversized archives', () => {
  for (const extra of [{ main: 'extension.js' }, { browser: 'browser.js' }, { contributes: {} },
    ...['../sample.json', 'missing.json'].map(path => ({ contributes: { snippets: [{ path }] } }))]) {
    assert.throws(() => readVsix(fixture(extra)));
  }
  assert.throws(() => readVsix(new Uint8Array(10)));
  assert.throws(() => readVsix(zipSync({ 'extension/large': new Uint8Array(4194305) })));
});
