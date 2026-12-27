/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'darwin') process.exit(0);

const include = [
  path.resolve(process.execPath, '..', '..', 'include', 'node'),
  '/usr/local/include/node',
  '/opt/homebrew/include/node'
].find(folder => fs.existsSync(path.join(folder, 'node_api.h')));
if (!include) throw new Error('找不到 Node.js N-API 头文件 node_api.h');

const output = path.join(__dirname, '..', 'build', 'runtime', `darwin-${process.arch}`, 'desktop-control.node');
fs.mkdirSync(path.dirname(output), { recursive: true });
const args = [
  '-std=c++17', '-fobjc-arc', '-fPIC', '-dynamiclib', '-undefined', 'dynamic_lookup',
  `-I${include}`, '-framework', 'AppKit', '-framework', 'ApplicationServices',
  path.join(__dirname, '..', 'src', 'native', 'macos', 'DesktopControl.mm'), '-o', output
];
const result = spawnSync('clang++', args, { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
