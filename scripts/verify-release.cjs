/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const { verifyRelease } = require('./release-validation.cjs');
const root = path.join(__dirname, '..');
const targets = [
  { platform: 'darwin', arch: 'arm64', resources: 'release/mac-arm64/Local Code Studio.app/Contents/Resources' },
  { platform: 'win32', arch: 'x64', resources: 'release/win-unpacked/resources' },
  { platform: 'linux', arch: 'x64', resources: 'release/linux-unpacked/resources' }
];
const args = process.argv.slice(2);
if (args.some(argument => !targets.some(target => target.platform === argument))) throw new Error('Usage: node scripts/verify-release.cjs [darwin|win32|linux]');
for (const target of targets.filter(target => !args.length || args.includes(target.platform))) {
  try {
    const result = verifyRelease({ ...target, root, resources: path.join(root, target.resources) });
    console.log(`PASS ${target.platform}: ${result.sourceFiles} current source files; dependencies, runtime and offline model verified`);
  } catch (error) {
    console.error(`FAIL ${target.platform}: ${error.message}`);
    process.exitCode = 1;
  }
}
