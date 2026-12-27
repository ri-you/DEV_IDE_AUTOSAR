/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const MODEL = 'Xenova/bge-small-zh-v1.5';
const REVISION = '75c43b069aac4d136ba6bc1122f995fedcfd2781';
let extractorPromise, tokenizerPromise;
const MAX_TOKENS = 512;

async function localTransformers() {
  const transformers = await import('@huggingface/transformers');
  transformers.env.allowRemoteModels = false;
  transformers.env.allowLocalModels = true;
  transformers.env.localModelPath = `${modelsDirectory()}${path.sep}`;
  transformers.env.useFSCache = false;
  return transformers;
}

async function builtinTokenCounter() {
  if (!tokenizerPromise) tokenizerPromise = (async () => {
    const { AutoTokenizer } = await localTransformers();
    return AutoTokenizer.from_pretrained(MODEL, { local_files_only: true });
  })().catch(error => { tokenizerPromise = null; throw error; });
  const tokenizer = await tokenizerPromise;
  return text => tokenizer.encode(text, { add_special_tokens: true }).length;
}

function modelsDirectory() {
  return __dirname.includes('app.asar')
    ? path.join(process.resourcesPath, 'models')
    : path.join(__dirname, '..', '..', 'build', 'models');
}

async function extractor() {
  if (!extractorPromise) extractorPromise = (async () => {
    const root = modelsDirectory();
    try { await fs.access(path.join(root, MODEL, 'onnx', 'model_quantized.onnx')); }
    catch { throw new Error('内置 Embedding 模型文件缺失，请重新安装应用'); }
    const { pipeline } = await localTransformers();
    return pipeline('feature-extraction', MODEL, { dtype: 'q8', local_files_only: true });
  })().catch(error => { extractorPromise = null; throw error; });
  return extractorPromise;
}

async function embedBuiltin(texts, signal, role = 'passage', onStage = () => {}) {
  if (!texts.length) return [];
  signal?.throwIfAborted();
  const prefix = role === 'query' ? '为这个句子生成表示以用于检索相关文章：' : '';
  onStage('model');
  const inputs = texts.map(text => `${prefix}${text}`);
  const countTokens = await builtinTokenCounter();
  if (role !== 'query' && inputs.some(text => countTokens(text) > MAX_TOKENS)) throw new Error('Embedding 片段超过 512 Token，请重新拆分并建立索引');
  const model = await extractor();
  signal?.throwIfAborted();
  onStage('embedding');
  const tensor = await model(inputs, { pooling: 'cls', normalize: true, truncation: true, max_length: MAX_TOKENS });
  signal?.throwIfAborted();
  const dimensions = tensor.dims.at(-1);
  if (tensor.dims.length !== 2 || tensor.dims[0] !== texts.length || dimensions !== 512) throw new Error('内置 Embedding 返回了无效向量');
  return Array.from({ length: texts.length }, (_, index) => Array.from(tensor.data.subarray(index * dimensions, (index + 1) * dimensions)));
}

module.exports = { MODEL, REVISION, MAX_TOKENS, embedBuiltin, modelsDirectory, builtinTokenCounter };
