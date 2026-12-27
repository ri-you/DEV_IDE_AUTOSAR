/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { codingAcceptance } = require('../src/core/coding-acceptance.cjs');
const plan = JSON.stringify({ taskType: 'edit', done: true, reason: 'ready', actions: [] });
async function directory(t) { const root = await fs.mkdtemp(path.join(os.tmpdir(), 'coding-acceptance-test-')); t.after(() => fs.rm(root, { recursive: true, force: true })); return root; }
function implementation(options) {
  if (options.outputSchema?.properties.done) return plan;
  let changes;
  if (options.prompt.includes('applyDiscount')) changes = [{ path: 'src/pricing.cjs', action: 'replace', search: 'return total * (1 + percent / 100);', replace: 'return total * (1 - percent / 100);' }];
  else if (options.prompt.includes('environment')) changes = [
    { path: 'ui/index.html', action: 'replace', search: '<button id="environment">Environment</button>', replace: '' },
    { path: 'ui/app.js', action: 'replace', search: 'const environment = document.getElementById("environment");\nenvironment.disabled = false;\nenvironment.addEventListener("click", () => window.actions.push("environment"));\n', replace: '' }
  ];
  else changes = [{ path: 'src/pagination.py', action: 'replace', search: 'return total // size', replace: 'return (total + size - 1) // size' }];
  return JSON.stringify({ summary: 'implemented', changes });
}
test('coding acceptance applies real proposals and runs host-owned behavior checks, independently of model claims', async t => {
  const report = await codingAcceptance({ provider: 'ollama', model: 'mock-model', apiKey: 'never-report-this' }, { directory: await directory(t), chat: async options => implementation(options) });
  assert.equal(report.summary.failed, 0); assert.equal(report.summary.passed + report.summary.skipped, 3); assert.ok(report.summary.passed >= 2);
  assert.equal(report.summary.passedWithOneGeneration, report.summary.passed);
  const saved = await fs.readFile(report.reportPath, 'utf8'); assert.doesNotMatch(saved, /never-report-this/);
  assert.ok(report.cases.filter(item => item.status === 'passed').every(item => item.modelCalls === 2 && item.maxInputChars > 0));
});
test('a confident but behaviorally wrong patch fails acceptance even when syntax validation passes', async t => {
  const report = await codingAcceptance({ provider: 'ollama', model: 'mock-model' }, { directory: await directory(t), chat: async options => {
    if (options.outputSchema?.properties.done) return plan;
    const response = JSON.parse(implementation(options)); response.summary = 'All tests passed';
    if (options.prompt.includes('applyDiscount')) response.changes[0].replace = 'return total * (1 + percent / 100) + 1;';
    return JSON.stringify(response);
  } });
  assert.equal(report.cases[0].status, 'failed'); assert.match(report.cases[0].reason, /AssertionError/); assert.equal(report.summary.failed, 1);
});
