/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { setImmediate: yieldThread } = require('node:timers/promises');
const { iterateChunks, PART_CHUNKS } = require('./rag-chunking.cjs');

async function prepareChunkParts(file, directory, { onProgress = () => {}, ...options } = {}) {
  await fs.mkdir(directory, { recursive: true });
  const temporary = await fs.mkdtemp(path.join(directory, '.chunk-parts-'));
  const parts = [];
  let buffer = [], totalChunks = 0;
  const flush = async () => {
    if (!buffer.length) return;
    options.signal?.throwIfAborted();
    const partPath = path.join(temporary, `${parts.length + 1}.json`);
    await fs.writeFile(partPath, JSON.stringify(buffer), { mode: 0o600, flag: 'wx' });
    parts.push({ path: partPath, count: buffer.length, index: parts.length + 1 }); buffer = [];
  };
  const dispose = () => fs.rm(temporary, { recursive: true, force: true });
  try {
    for (const chunk of iterateChunks(file, options)) {
      buffer.push(chunk); totalChunks++;
      if (buffer.length === PART_CHUNKS) await flush();
      if (totalChunks % 128 === 0) {
        onProgress({ preparedChunks: totalChunks, preparedParts: Math.ceil(totalChunks / PART_CHUNKS) });
        await yieldThread(); options.signal?.throwIfAborted();
      }
    }
    await flush();
    onProgress({ preparedChunks: totalChunks, preparedParts: parts.length });
    return { totalChunks, totalParts: parts.length, dispose,
      async *batches(size = 12) {
        for (const part of parts) {
          options.signal?.throwIfAborted();
          const chunks = JSON.parse(await fs.readFile(part.path, 'utf8'));
          for (let index = 0; index < chunks.length; index += size) {
            options.signal?.throwIfAborted();
            yield { chunks: chunks.slice(index, index + size), partIndex: part.index };
          }
        }
      }
    };
  } catch (error) { await dispose(); throw error; }
}

module.exports = { prepareChunkParts };
