/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Run with: node_modules/.bin/electron test/desktop-native-smoke.cjs
const { app } = require('electron');
const assert = require('node:assert/strict');
const { DesktopControl } = require('../src/core/desktop-control.cjs');

(async () => {
  await app.whenReady();
  const result = JSON.parse(await new DesktopControl().run('list'));
  assert.ok(Array.isArray(result));
  console.log('PASS: Electron loaded the macOS desktop control module');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => app.exit(process.exitCode || 0));
