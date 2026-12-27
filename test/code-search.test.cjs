/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchCode, mergeCodeHits } = require('../src/core/code-search.cjs');
test('mixed Chinese requests locate an English symbol beyond the first 200 lines', () => {
  const file = { path: 'src/service.py', text: '# get_user example\n' + '# padding\n'.repeat(2000) + 'def get_user(user_id):\n    return None\n', symbols: [{ name: 'get_user', line: 2002 }] };
  const hits = searchCode([file], '请修改get_user函数，保留其他行为');
  assert.equal(hits.length, 1); assert.equal(hits[0].hits[0].line, 2002);
});
test('exact code and actual declaration lines outrank incidental earlier mentions', () => {
  const file = { path: 'src/policy.ts', text: '// canDelete should be checked\n' + '// note\n'.repeat(500) + 'function canDelete(user) { return user.active; }\n', symbols: [{ name: 'canDelete', line: 502 }] };
  assert.equal(searchCode([file], 'canDelete')[0].hits[0].line, 502);
  const other = { path: 'docs/policy.md', text: 'canDelete canDelete canDelete', symbols: [] };
  assert.equal(searchCode([other, file], 'function canDelete(user) { return user.active; }')[0].path, file.path);
});
test('deduplication retains the strongest source and its line, without mutating input', () => {
  const hits = [{ path: 'a.py', score: 90, hits: [{ line: 900 }] }, { path: 'b.py', score: 40, hits: [{ line: 10 }] }, { path: 'a.py', score: 12, hits: [{ line: 1 }] }];
  assert.deepEqual(mergeCodeHits(hits).map(hit => [hit.path, hit.hits[0].line]), [['a.py', 900], ['b.py', 10]]); assert.equal(hits[2].score, 12);
});
