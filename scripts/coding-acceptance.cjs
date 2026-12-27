/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const os = require('node:os');
const path = require('node:path');
const { codingAcceptance } = require('../src/core/coding-acceptance.cjs');
const args = process.argv.slice(2), value = key => { const index = args.indexOf(`--${key}`); return index >= 0 ? args[index + 1] : undefined; };
const model = value('model');
if (!model) { console.error('Usage: npm run test:coding-model -- --model qwen2.5-coder:7b [--provider ollama] [--base URL] [--directory PATH]'); process.exitCode = 1; }
else {
  const controller = new AbortController(); process.once('SIGINT', () => controller.abort());
  codingAcceptance({ model, provider: value('provider') || 'ollama', base: value('base'), apiKey: process.env.STUDIO_MODEL_API_KEY || '', locale: 'zh-CN' }, {
    directory: path.resolve(value('directory') || path.join(os.tmpdir(), 'studio-coding-acceptance')),
    signal: controller.signal,
    onEvent: event => { if (['phase', 'model-call', 'coding-acceptance-check'].includes(event.type)) console.log(JSON.stringify(event)); }
  }).then(report => { console.log(JSON.stringify({ summary: report.summary, reportPath: report.reportPath }, null, 2)); process.exitCode = report.summary.failed || report.summary.skipped ? 1 : 0; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
