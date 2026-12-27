/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { verifyRelease } = require('./release-validation.cjs');
const root = path.join(__dirname, '..');
const version = require('../package.json').version;
const targets = [
  { platform: 'darwin', arch: 'arm64', resources: 'mac-arm64/Local Code Studio.app/Contents/Resources', files: ['mac-arm64.dmg', 'mac-arm64.zip'] },
  { platform: 'win32', arch: 'x64', resources: 'win-unpacked/resources', files: ['win-x64.exe'] },
  { platform: 'linux', arch: 'x64', resources: 'linux-unpacked/resources', files: ['linux-x86_64.AppImage'] }
];

(async () => {
  for (const target of targets) verifyRelease({ ...target, root, resources: path.join(root, 'release', target.resources) });
  const lines = [];
  for (const filename of targets.flatMap(target => target.files.map(file => `Local-Code-Studio-${version}-${file}`))) {
    const hash = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(path.join(root, 'release', filename)), hash);
    lines.push(hash.digest('hex') + '  ' + filename);
  }
  for (const filename of ['SHA256SUMS', 'SHA256SUMS.txt']) await fs.promises.writeFile(path.join(root, 'release', filename), lines.join('\n') + '\n');
  console.log(`PASS: SHA-256 recorded for ${lines.length} verified release artifacts`);
})().catch(error => { console.error(error); process.exitCode = 1; });
