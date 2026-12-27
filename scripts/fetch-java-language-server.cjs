/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const execute = require('node:util').promisify(require('node:child_process').execFile);
const version = '1.50.0'; // Runs on Java 21+, independently of the project's JDK.
const file = 'jdt-language-server-1.50.0-202509041425.tar.gz';
const sha256 = '3292c5c33888f95ab0ff718e777ee94ff5496b8635a23a8844b876ee090ebdea';
const directory = path.join(__dirname, '..', 'build', 'java-language-server', version);
async function main() {
  if (await fs.readFile(path.join(directory, 'studio-bundle.json'), 'utf8').then(JSON.parse).then(data => data.sha256 === sha256, () => false)) { console.log('Java language server already prepared'); return; }
  const parent = path.dirname(directory); await fs.mkdir(parent, { recursive: true });
  const archive = path.join(parent, file), temporary = `${directory}.${crypto.randomUUID()}.tmp`;
  try {
    if (!await fs.stat(archive).then(stat => stat.size === 49143366, () => false)) {
      const response = await fetch(`https://download.eclipse.org/jdtls/milestones/${version}/${file}`, { signal: AbortSignal.timeout(600000) });
      if (!response.ok || !response.body) throw Error(`JDT LS download failed: HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(archive, { mode: 0o600 }));
    }
    const hash = crypto.createHash('sha256'); await pipeline(createReadStream(archive), hash);
    if (hash.digest('hex') !== sha256) throw Error('JDT LS SHA-256 verification failed');
    const list = await execute('tar', ['-tzf', archive], { maxBuffer: 4 * 1024 * 1024 });
    if (list.stdout.split('\n').some(name => name.startsWith('/') || name.split(/[\\/]/).includes('..'))) throw Error('Invalid JDT LS archive paths');
    await fs.mkdir(temporary);
    await execute('tar', ['-xzf', archive, '-C', temporary]);
    await fs.writeFile(path.join(temporary, 'studio-bundle.json'), JSON.stringify({ version, sha256, source: `https://download.eclipse.org/jdtls/milestones/${version}/${file}` }));
    await fs.rm(directory, { recursive: true, force: true }); await fs.rename(temporary, directory);
    console.log(`Prepared Eclipse JDT LS ${version}`);
  } finally { await fs.rm(archive, { force: true }); await fs.rm(temporary, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
