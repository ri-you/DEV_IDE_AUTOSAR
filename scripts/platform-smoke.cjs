/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
if (args.some(argument => !argument.startsWith('--resources='))) throw new Error('Usage: npm run test:platform -- [--resources=ABSOLUTE_RESOURCES_DIRECTORY]');
const resources = args.find(argument => argument.startsWith('--resources='))?.slice('--resources='.length);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (resources) {
  if (!path.isAbsolute(resources) || !fs.existsSync(path.join(resources, 'app.asar'))) throw new Error('Invalid packaged resources directory');
  env.STUDIO_TEST_RESOURCES = resources;
}
const packagedExecutable = !resources ? null : process.platform === 'darwin'
  ? path.join(resources, '..', 'MacOS', 'Local Code Studio')
  : path.join(resources, '..', process.platform === 'win32' ? 'Local Code Studio.exe' : 'local-code-studio');
if (packagedExecutable && !fs.existsSync(packagedExecutable)) throw new Error('Packaged Electron executable is missing');
fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
for (const stage of [
  { executable: packagedExecutable || process.execPath, args: [path.join(root, 'test/platform-native-smoke.cjs')], env: resources ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env },
  ...(!resources ? ['computer-execution-ui-smoke.cjs', 'smoke.cjs', ...(process.platform === 'darwin' ? [] : ['platform-desktop-smoke.cjs'])].map(file => ({ executable: require('electron'), args: [path.join(root, 'test', file)], env })) : [])
]) {
  const result = spawnSync(stage.executable, stage.args, { cwd: root, env: stage.env, stdio: 'inherit', timeout: 180000, windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
const report = { platform: process.platform, arch: process.arch, checkedAt: new Date().toISOString(), packaged: Boolean(resources), nativeModules: 'passed', desktopWorkflows: resources ? 'not-run' : 'passed', nativeDesktopControls: resources || process.platform === 'darwin' ? 'not-run' : 'passed', modelResponses: 'simulated', realModelAcceptance: 'not-run' };
fs.writeFileSync(path.join(root, 'artifacts', `platform-${process.platform}-${process.arch}${resources ? '-packaged' : ''}.json`), JSON.stringify(report, null, 2) + '\n');
