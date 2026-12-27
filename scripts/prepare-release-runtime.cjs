/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const lock = require('../package-lock.json');
const uvVersion = '0.12.15';

async function download(url, destination, integrity) {
  console.log(`正在下载 ${path.basename(destination)}`);
  const result = spawnSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--connect-timeout', '15', '--max-time', '900', '--output', destination, url], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`下载失败：${url}`);
  const bytes = await fs.readFile(destination);
  const [algorithm, expected] = integrity.split('-', 2);
  if (crypto.createHash(algorithm).update(bytes).digest('base64') !== expected) throw new Error(`下载校验失败：${url}`);
}

async function prepare(temp) {
  for (const name of ['lancedb-win32-x64-msvc', 'lancedb-linux-x64-gnu']) {
    const relative = `node_modules/@lancedb/${name}`;
    const dependency = lock.packages[relative];
    if (!dependency?.resolved || !dependency.integrity) throw new Error(`缺少锁定依赖：${relative}`);
    const destination = path.join(root, relative);
    try {
      const installed = JSON.parse(await fs.readFile(path.join(destination, 'package.json'), 'utf8'));
      if (installed.version === dependency.version && (await fs.readdir(destination)).some(name => name.endsWith('.node'))) {
        console.log(`已存在 ${name} ${dependency.version}`); continue;
      }
    } catch {}
    const archive = path.join(temp, `${name}.tgz`);
    await download(dependency.resolved, archive, dependency.integrity);
    await fs.mkdir(destination, { recursive: true });
    const result = spawnSync('tar', ['-xzf', archive, '--strip-components=1', '-C', destination], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error(`原生依赖解压失败：${name}`);
    console.log(`已准备 ${name} ${dependency.version}`);
  }
  // PyPI distributes the same official uv executables with published SHA-256 hashes.
  console.log('正在获取官方 PyPI Linux uv 发行信息');
  const metadataResponse = spawnSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--connect-timeout', '15', '--max-time', '60', `https://pypi.org/pypi/uv/${uvVersion}/json`], { encoding: 'utf8' });
  if (metadataResponse.status !== 0) throw new Error(`uv 发行信息下载失败：${metadataResponse.stderr}`);
  const metadata = JSON.parse(metadataResponse.stdout);
  const wheel = metadata.urls.find(item => /manylinux.*x86_64\.whl$/.test(item.filename));
  if (!wheel || !wheel.url.startsWith('https://files.pythonhosted.org/') || !/^[a-f0-9]{64}$/i.test(wheel.digests.sha256)) throw new Error('官方 Linux x64 uv 发行信息无效');
  const archive = path.join(temp, path.basename(wheel.filename));
  await download(wheel.url, archive, `sha256-${Buffer.from(wheel.digests.sha256, 'hex').toString('base64')}`);
  const destination = path.join(root, 'build/runtime/linux-x64');
  await fs.mkdir(destination, { recursive: true });
  const extract = 'import sys,zipfile,pathlib; z=zipfile.ZipFile(sys.argv[1]); dest=pathlib.Path(sys.argv[2]); [(dest/name).write_bytes(z.read(next(p for p in z.namelist() if p.endswith("/"+name)))) for name in ("uv","uvx")]';
  const result = spawnSync('python3', ['-c', extract, archive, destination], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Linux uv 解压失败');
  await Promise.all(['uv', 'uvx'].map(name => fs.chmod(path.join(destination, name), 0o755)));
  console.log(`已准备 Linux x64 uv / uvx ${uvVersion}`);
}

async function prepareLinuxElectron() {
  const version = require('../node_modules/electron/package.json').version;
  const filename = `electron-v${version}-linux-x64.zip`;
  const destination = path.join(root, 'build/electron');
  await fs.mkdir(destination, { recursive: true });
  console.log('正在获取 Electron 官方 SHA-256 校验表');
  const checksums = spawnSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--connect-timeout', '15', '--max-time', '60', `https://github.com/electron/electron/releases/download/v${version}/SHASUMS256.txt`], { encoding: 'utf8' });
  if (checksums.status !== 0) throw new Error(`Electron 官方校验表获取失败：${checksums.stderr}`);
  const line = checksums.stdout.split('\n').find(line => line.trim().endsWith(filename));
  const digest = line?.trim().split(/\s+/)[0];
  if (!/^[a-f0-9]{64}$/i.test(digest || '')) throw new Error('缺少 Linux Electron 官方校验值');
  const integrity = `sha256-${Buffer.from(digest, 'hex').toString('base64')}`;
  await download(`https://registry.npmmirror.com/-/binary/electron/${version}/${filename}`, path.join(destination, filename), integrity);
  console.log(`已准备并校验 Linux Electron ${version}`);
}

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-release-runtime-'));
  try { if (process.argv.includes('--electron-linux')) await prepareLinuxElectron(); else await prepare(temp); }
  finally { await fs.rm(temp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
