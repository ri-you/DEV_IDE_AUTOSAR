/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { unzipSync } = require('fflate');
const version = '1.3.13';
const sha256 = '4fe7d71d087b307c7869036171bd9d8c6a4284cd7c25b89098b0a24eb2d9b6d2';
const source = 'https://github.com/fwcd/kotlin-language-server/releases/download/' + version + '/server.zip';
const dir = path.join(__dirname,'..','build','kotlin-language-server',version);
async function prepare() {
  const marker = path.join(dir,'studio-bundle.json');
  if (await fs.readFile(marker,'utf8').then(s => JSON.parse(s).sha256 === sha256, () => false)) return;
  let bytes;
  if (process.argv[2]) bytes = await fs.readFile(process.argv[2]);
  else {
    const response = await fetch(source, { signal: AbortSignal.timeout(600000) });
    if (!response.ok) throw Error('Kotlin LS download failed: ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error('Kotlin LS SHA-256 mismatch');
  const jars = unzipSync(bytes, { filter: entry => /^server\/lib\/[^/\\]+\.jar$/.test(entry.name) });
  if (!jars['server/lib/server-' + version + '.jar']) throw Error('Missing Kotlin LS');
  await fs.mkdir(dir,{recursive:true});
  for (const [name, data] of Object.entries(jars)) await fs.writeFile(path.join(dir,path.basename(name)), data);
  await fs.writeFile(marker,JSON.stringify({ source, version, sha256 }));
}
prepare().catch(error => { console.error(error); process.exitCode = 1; });
