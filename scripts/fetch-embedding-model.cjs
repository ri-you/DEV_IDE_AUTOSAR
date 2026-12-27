/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');

const revision = '75c43b069aac4d136ba6bc1122f995fedcfd2781';
const model = 'Xenova/bge-small-zh-v1.5';
const destination = path.join(__dirname, '..', 'build', 'models', model);
const files = [
  'config.json', 'tokenizer.json', 'tokenizer_config.json',
  'special_tokens_map.json', 'vocab.txt', 'onnx/model_quantized.onnx'
];
const modelHash = '15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc';

async function digest(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(require('node:fs').createReadStream(file), hash);
  return hash.digest('hex');
}

async function download(relative) {
  const target = path.join(destination, relative);
  if (relative.startsWith('onnx/') && await fs.stat(target).then(() => true, () => false) && await digest(target) === modelHash) return;
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  try {
    const url = `https://huggingface.co/${model}/resolve/${revision}/${relative}`;
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`${relative}: HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
    if (relative.startsWith('onnx/') && await digest(temp) !== modelHash) throw new Error('模型权重 SHA-256 校验失败');
    await fs.rename(temp, target);
    console.log(`已下载 ${relative}`);
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}

Promise.all(files.map(download)).catch(error => { console.error(error); process.exitCode = 1; });
