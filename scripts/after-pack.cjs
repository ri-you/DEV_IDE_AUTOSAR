/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { Arch } = require('builder-util');
const { verifyRelease } = require('./release-validation.cjs');

module.exports = async context => {
  const platform = context.electronPlatformName;
  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const result = verifyRelease({ root: context.packager.projectDir, resources, platform, arch: Arch[context.arch] });
  await fs.writeFile(path.join(resources, 'release-manifest.json'), JSON.stringify({ ...result, checkedAt: new Date().toISOString(), runtimeAcceptance: 'not-run' }, null, 2) + '\n');
  console.log(`PASS ${platform}: ${result.sourceFiles} current source files, native dependencies, desktop helper and offline model`);
};
