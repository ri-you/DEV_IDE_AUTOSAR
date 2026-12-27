/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const lancedb = require('@lancedb/lancedb');
const ollama = require('./ollama.cjs');
const lmstudio = require('./lmstudio.cjs');
const cloud = require('./cloud.cjs');
const { MODEL: builtinModel, REVISION: builtinRevision, embedBuiltin, builtinTokenCounter } = require('./builtin-embedding.cjs');
const { CHUNKING_VERSION, chunksFor, embeddingText, retrievedContent } = require('./rag-chunking.cjs');
const { GRAPH_VERSION, buildRagGraph } = require('./rag-graph.cjs');
const { prepareChunkParts } = require('./rag-chunk-parts.cjs');
const { ensureKeywords, searchKeywords, fuseRanks } = require('./rag-keywords.cjs');

const providers = new Set(['builtin', 'ollama', 'lmstudio', 'openai', 'gemini']);
const defaults = { ollama: 'http://127.0.0.1:11434', lmstudio: 'http://127.0.0.1:1234/v1', openai: 'https://api.openai.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta' };
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function validateConfig(input) {
  if (!input || typeof input !== 'object') throw new Error('RAG 配置无效');
  const enabled = input.enabled === true, provider = String(input.provider || 'builtin');
  if (!providers.has(provider)) throw new Error('Embedding 服务不受支持');
  const model = provider === 'builtin' ? builtinModel : String(input.model || '').trim();
  const base = provider === 'builtin' ? '' : String(input.base || defaults[provider]).trim();
  const apiKey = provider === 'builtin' ? '' : String(input.apiKey || '').trim();
  if (model.length > 200 || base.length > 2048 || apiKey.length > 8192 || /[\r\n\0]/.test(model + base + apiKey)) throw new Error('RAG 配置格式无效');
  if (enabled && (!model || (['openai', 'gemini'].includes(provider) && !apiKey))) throw new Error('请填写 Embedding 模型和所需 API Key');
  if (provider === 'builtin') { /* Model files are loaded only from the bundled resources. */ }
  else if (provider === 'ollama') ollama.endpoint(base);
  else if (provider === 'lmstudio') lmstudio.endpoint(base);
  else cloud.endpoint(provider, base);
  return { enabled, provider, model, base, apiKey };
}
async function embed(texts, config, signal, role = 'passage', onStage = () => {}) {
  if (!texts.length) return [];
  const provider = config.provider;
  if (provider === 'builtin') return embedBuiltin(texts, signal, role, onStage);
  let url, headers = { 'Content-Type': 'application/json' }, body;
  if (provider === 'ollama') { url = `${ollama.endpoint(config.base)}/api/embed`; body = { model: config.model, input: texts }; }
  else if (provider === 'lmstudio') { url = `${lmstudio.endpoint(config.base)}/embeddings`; if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`; body = { model: config.model, input: texts }; }
  else if (provider === 'openai') { url = `${cloud.endpoint('openai', config.base)}/embeddings`; headers.Authorization = `Bearer ${config.apiKey}`; body = { model: config.model, input: texts }; }
  else { url = `${cloud.endpoint('gemini', config.base)}/models/${encodeURIComponent(config.model.replace(/^models\//, ''))}:batchEmbedContents`; headers['x-goog-api-key'] = config.apiKey; body = { requests: texts.map(text => ({ model: `models/${config.model.replace(/^models\//, '')}`, content: { parts: [{ text }] } })) }; }
  const timeout = AbortSignal.timeout(60000);
  onStage('embedding');
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error' });
  if (!response.ok) throw new Error(`${provider} Embedding HTTP ${response.status}：${(await response.text()).slice(0, 240)}`);
  const payload = await response.json();
  const vectors = provider === 'ollama' ? payload.embeddings : provider === 'gemini' ? payload.embeddings?.map(item => item.values) : payload.data?.sort((a, b) => a.index - b.index).map(item => item.embedding);
  if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors[0]?.length || vectors.some(vector => !Array.isArray(vector) || vector.length !== vectors[0].length || vector.some(value => !Number.isFinite(value)))) throw new Error('Embedding 服务返回了无效向量');
  return vectors;
}
class RagIndex {
  constructor(directory, projectRoot, namespace = 'rag') {
    this.directory = path.join(directory, namespace, hash(projectRoot));
    this.manifestPath = path.join(this.directory, 'manifest.json');
    this.graphPath = path.join(this.directory, 'graph.json');
    this.keywordPath = path.join(this.directory, 'keywords.sqlite');
    this.queue = Promise.resolve(); this.status = { state: 'idle', files: 0, chunks: 0, indexed: 0 };
  }
  async connect() { await fs.mkdir(this.directory, { recursive: true }); return lancedb.connect(path.join(this.directory, 'vectors')); }
  async table(db) { return (await db.tableNames()).includes('chunks') ? db.openTable('chunks') : null; }
  async readManifest() { try { return JSON.parse(await fs.readFile(this.manifestPath, 'utf8')); } catch { return null; } }
  async readGraphFile() {
    try { const graph = JSON.parse(await fs.readFile(this.graphPath, 'utf8')); return graph.version === GRAPH_VERSION ? graph : null; }
    catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
  }
  async readGraph() {
    await this.queue;
    if (this.status.state === 'error') throw new Error('索引未完成，请先更新索引');
    const manifest = await this.readManifest(), graph = await this.readGraphFile();
    return manifest && graph?.fingerprint === hash(JSON.stringify([manifest.signature, manifest.files])) ? graph : null;
  }
  async readStatus() {
    return this.status.state !== 'idle' ? this.status : (await this.readManifest())?.lastRun || this.status;
  }
  async index(project, config, { signal, onStatus = () => {}, startedAt = Date.now() } = {}) {
    let progress = { state: 'indexing', phase: 'preparing', startedAt, phaseStartedAt: Date.now(), files: project.files.size, chunks: 0, indexed: 0, changedFiles: 0, reusedFiles: 0, removedFiles: 0, embeddedChunks: 0, writtenChunks: 0, cachedChunks: 0, embeddingCalls: 0, embeddingMs: 0, modelPreparationMs: 0, embeddingActiveAt: null, currentFile: '', fileChunksDone: 0, fileChunksTotal: 0, preparedChunks: 0, preparedParts: 0, filePartIndex: 0, filePartsTotal: 0, splitFiles: 0, autoParts: 0, dimensions: 0, provider: config.provider, model: config.model, progress: null };
    const publish = patch => {
      const now = Date.now();
      if (patch.phase && patch.phase !== progress.phase) progress.phaseStartedAt = now;
      progress = { ...progress, ...patch, updatedAt: now, elapsedMs: Math.max(0, now - startedAt) };
      this.status = { ...progress }; onStatus({ ...this.status });
    };
    const run = async () => {
      if (!config.enabled) { publish({ state: 'disabled', files: 0 }); return this.status; }
      publish({ phase: 'preparing' });
      const signature = hash(JSON.stringify([config.provider, config.base, config.model, config.provider === 'builtin' ? builtinRevision : '', CHUNKING_VERSION]));
      const old = await this.readManifest(), rebuild = old?.signature !== signature;
      const fileHashes = Object.fromEntries([...project.files].map(([name, file]) => [name, file.hash]));
      const changed = [...project.files.values()].filter(file => rebuild || old?.files?.[file.path] !== file.hash);
      const removed = old ? Object.keys(old.files || {}).filter(name => !(name in fileHashes)) : [];
      publish({ changedFiles: changed.length, reusedFiles: project.files.size - changed.length, removedFiles: removed.length, dimensions: rebuild ? 0 : old?.dimensions || 0, progress: changed.length ? 0 : null });
      const db = await this.connect(); let table = await this.table(db);
      if (rebuild && table) { await db.dropTable('chunks'); table = null; }
      for (const relative of [...new Set([...changed.map(file => file.path), ...removed])]) if (table) await table.delete(`path = '${relative.replaceAll("'", "''")}'`);
      let dimensions = rebuild ? 0 : old?.dimensions || 0;
      publish({ phase: changed.length ? 'model' : 'preparing', cachedChunks: table ? await table.countRows() : 0 });
      const countTokens = changed.length && config.provider === 'builtin' ? await builtinTokenCounter() : undefined;
      for (const file of changed) {
        signal?.throwIfAborted();
        publish({ phase: 'chunking', currentFile: file.path, fileChunksDone: 0, fileChunksTotal: 0, preparedChunks: 0, preparedParts: 0, filePartIndex: 0, filePartsTotal: 0 });
        const plan = await prepareChunkParts(file, this.directory, { countTokens, signal, onProgress: value => publish(value) });
        publish({ fileChunksTotal: plan.totalChunks, filePartsTotal: plan.totalParts, splitFiles: progress.splitFiles + (plan.totalParts > 1 ? 1 : 0), autoParts: progress.autoParts + (plan.totalParts > 1 ? plan.totalParts : 0) });
        try {
          for await (const part of plan.batches(12)) {
            const batch = part.chunks;
            publish({ filePartIndex: part.partIndex });
            const preparationStartedAt = Date.now();
            let embeddingStartedAt = null, vectors;
            try {
              vectors = await embed(batch.map(embeddingText), config, signal, 'passage', phase => {
                if (phase === 'embedding') {
                  embeddingStartedAt = Date.now();
                  publish({ phase, embeddingActiveAt: embeddingStartedAt, embeddingCalls: progress.embeddingCalls + 1, modelPreparationMs: progress.modelPreparationMs + embeddingStartedAt - preparationStartedAt });
                } else publish({ phase });
              });
            } finally {
              if (embeddingStartedAt !== null) progress.embeddingMs += Date.now() - embeddingStartedAt;
              progress.embeddingActiveAt = null;
            }
            if (dimensions && vectors[0].length !== dimensions) throw new Error('Embedding 向量维度变化，请重新建立索引');
            dimensions ||= vectors[0].length;
            publish({ phase: 'writing', dimensions, embeddedChunks: progress.embeddedChunks + batch.length });
            const rows = batch.map((item, offset) => ({ ...item, vector: vectors[offset] }));
            if (table) await table.add(rows); else table = await db.createTable('chunks', rows);
            const done = progress.fileChunksDone + rows.length;
            publish({ chunks: progress.chunks + rows.length, writtenChunks: progress.writtenChunks + rows.length, fileChunksDone: done, progress: (progress.indexed + done / plan.totalChunks) / changed.length * 100 });
          }
        } finally { await plan.dispose(); }
        publish({ indexed: progress.indexed + 1, progress: (progress.indexed + 1) / changed.length * 100 });
      }
      const manifest = { signature, dimensions, files: fileHashes };
      await fs.writeFile(this.manifestPath, JSON.stringify(manifest), 'utf8');
      const rowCount = table ? await table.countRows() : 0;
      await ensureKeywords(this.keywordPath, table, hash(JSON.stringify([signature, fileHashes])), signal);
      let graphReady = false, graphError = '';
      try {
        const fingerprint = hash(JSON.stringify([signature, fileHashes]));
        const cached = await this.readGraphFile();
        if (cached?.fingerprint !== fingerprint) {
          publish({ phase: 'graph', progress: null, currentFile: '' });
          const graph = await buildRagGraph(project, table, { signal, fingerprint });
          const temporary = `${this.graphPath}.${crypto.randomUUID()}.tmp`;
          try { await fs.writeFile(temporary, JSON.stringify(graph), { mode: 0o600 }); await fs.rename(temporary, this.graphPath); }
          finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
        }
        graphReady = true;
      } catch (error) { signal?.throwIfAborted(); graphError = error.message; }
      publish({ state: rowCount ? 'ready' : 'empty', phase: changed.length || removed.length || rebuild ? 'complete' : 'reused', currentFile: '', chunks: rowCount, indexed: changed.length, progress: 100, graphReady, graphError, warnings: project.ragWarnings || [] });
      await fs.writeFile(this.manifestPath, JSON.stringify({ ...manifest, lastRun: this.status }), 'utf8');
      return this.status;
    };
    const result = this.queue.then(run); this.queue = result.catch(() => {});
    try { return await result; } catch (error) { publish({ state: 'error', phase: 'error', embeddingActiveAt: null, error: error.message }); throw error; }
  }
  async search(query, config, limit = 12, signal) {
    if (!config.enabled || this.status.state !== 'ready') return [];
    const db = await this.connect(), table = await this.table(db);
    if (!table) return [];
    limit = Math.max(1, Math.min(limit, 30));
    const candidates = Math.min(120, Math.max(40, limit * 8));
    const keywords = searchKeywords(this.keywordPath, query, candidates);
    const keywordRows = keywords.length ? await table.query().where(`id IN (${keywords.map(hit => `'${hit.id.replaceAll("'", "''")}'`).join(',')})`).toArray() : [];
    const keywordMap = new Map(keywordRows.map(row => [row.id, row]));
    const [vector] = await embed([query], config, signal, 'query');
    const vectors = await table.vectorSearch(vector).limit(candidates).toArray();
    return fuseRanks(vectors, keywords.map(hit => keywordMap.get(hit.id)).filter(Boolean), limit).map(({ row, score, methods }) => ({ path: row.path, startLine: row.startLine, endLine: row.endLine, symbol: row.symbol, content: retrievedContent(row), matchedContent: row.content, section: row.section, category: row.category, documentTitle: row.documentTitle, retrievalMethods: methods, partIndex: row.partIndex, partChunkIndex: row.partChunkIndex, startPage: row.startPage, endPage: row.endPage, contextStartLine: row.contextStartLine, contextEndLine: row.contextEndLine, contextStartPage: row.contextStartPage, contextEndPage: row.contextEndPage, score }));
  }
}
module.exports = { RagIndex, validateConfig, embed, chunksFor };
