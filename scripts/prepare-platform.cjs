/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const unzipper = require('unzipper');
const root = path.join(__dirname, '..');
const version = '0.12.15';

async function preparePlatform() {
  const platform = process.platform, arch = process.arch;
  const pattern = platform === 'darwin' && arch === 'arm64' ? /macosx.*arm64\.whl$/
    : platform === 'win32' && arch === 'x64' ? /win_amd64\.whl$/
      : platform === 'linux' && arch === 'x64' ? /manylinux.*x86_64\.whl$/ : null;
  if (!pattern) throw new Error(`Unsupported release platform: ${platform}-${arch}`);
  const directory = path.join(root, 'build/runtime', `${platform}-${arch}`);
  const names = ['uv', 'uvx'].map(name => name + (platform === 'win32' ? '.exe' : ''));
  const available = names.every(name => {
    try { return execFileSync(path.join(directory, name), ['--version'], { encoding: 'utf8', timeout: 10000, windowsHide: true }).includes(version); }
    catch { return false; }
  });
  if (!available) {
    const response = await fetch(`https://pypi.org/pypi/uv/${version}/json`, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`uv metadata: HTTP ${response.status}`);
    const metadata = await response.json();
    const wheel = metadata.urls.find(item => pattern.test(item.filename));
    if (!wheel || !wheel.url.startsWith('https://files.pythonhosted.org/') || !/^[a-f0-9]{64}$/i.test(wheel.digests.sha256)) throw new Error('Invalid official uv release metadata');
    const download = await fetch(wheel.url, { signal: AbortSignal.timeout(180000) });
    if (!download.ok) throw new Error(`uv wheel: HTTP ${download.status}`);
    const bytes = Buffer.from(await download.arrayBuffer());
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== wheel.digests.sha256) throw new Error('uv SHA-256 mismatch');
    const archive = await unzipper.Open.buffer(bytes);
    await fs.mkdir(directory, { recursive: true });
    for (const name of names) {
      const entry = archive.files.find(file => file.type === 'File' && file.path.endsWith('/' + name));
      if (!entry) throw new Error(`uv wheel missing ${name}`);
      const destination = path.join(directory, name);
      await fs.writeFile(destination, await entry.buffer(), { mode: 0o755 });
      if (platform !== 'win32') await fs.chmod(destination, 0o755);
    }
  }
  console.log(`PASS ${platform}-${arch}: uv / uvx ${version}`);
  execFileSync(process.execPath, [path.join(__dirname, 'fetch-embedding-model.cjs')], { stdio: 'inherit' });
}

preparePlatform().catch(error => { console.error(error); process.exitCode = 1; });
