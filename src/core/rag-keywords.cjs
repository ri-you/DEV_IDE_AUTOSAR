/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Local, portable inverted index. Regular SQLite tables also work in Node builds
// without FTS5; no service, model or copy of the source documents is required.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { setImmediate: yieldThread } = require('node:timers/promises');
const VERSION = 'bm25-segmented-v1';
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stop = new Set('的 了 是 在 和 与 或 及 请 请问 如何 怎么 什么 哪些 是否 一个 这个 那个 我 你 the a an is are of to for in and or how what which please'.split(' '));

function terms(text) {
  const values = [];
  for (const match of String(text || '').matchAll(/[A-Za-z0-9_]+|[\p{Script=Han}]+/gu)) {
    const word = match[0];
    if (/^[A-Za-z0-9_]+$/.test(word)) {
      values.push(word.toLowerCase());
      const pieces = word.replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[_\s]+/).map(value => value.toLowerCase());
      if (pieces.length > 1) values.push(...pieces);
    } else {
      for (const part of segmenter.segment(word)) if (part.isWordLike) values.push(part.segment);
      // Supplement word segmentation so different query boundaries can match.
      for (let index = 0; index < word.length - 1; index++) values.push(word.slice(index, index + 2));
    }
  }
  return values.filter(value => !stop.has(value) && !/^\d+$/.test(value));
}

async function ensureKeywords(filename, table, fingerprint, signal) {
  let existing;
  try {
    existing = new DatabaseSync(filename, { readOnly: true });
    if (existing.prepare('SELECT value FROM meta WHERE key = ?').get('signature')?.value === `${VERSION}:${fingerprint}`) return;
  } catch { /* A missing, obsolete or incomplete auxiliary index is rebuilt. */ }
  finally { existing?.close(); }
  const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
  let db;
  try {
    db = new DatabaseSync(temporary);
    db.exec('PRAGMA journal_mode=DELETE; CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE docs(n INTEGER PRIMARY KEY,id TEXT UNIQUE,len REAL); CREATE TABLE terms(term TEXT,doc INTEGER,tf REAL,PRIMARY KEY(term,doc)) WITHOUT ROWID; CREATE TABLE dictionary(term TEXT PRIMARY KEY,df INTEGER) WITHOUT ROWID; BEGIN');
    const addDoc = db.prepare('INSERT INTO docs VALUES(?,?,?)');
    const addTerm = db.prepare('INSERT INTO terms VALUES(?,?,?)');
    const addDf = db.prepare('INSERT INTO dictionary VALUES(?,1) ON CONFLICT(term) DO UPDATE SET df=df+1');
    let count = 0, length = 0;
    if (table) for await (const batch of table.query().select(['id', 'content', 'section', 'category', 'documentTitle', 'path', 'symbol', 'embeddingContext'])) {
      for (const row of batch.toArray()) {
        signal?.throwIfAborted();
        const tf = new Map();
        const add = (text, weight) => { for (const term of terms(text)) tf.set(term, (tf.get(term) || 0) + weight); };
        add(row.content, 1); add(row.section, 2); add(row.symbol, 2); add(row.path, 0.5); add(row.category, 0.5); add(row.documentTitle, 0.5); add(row.embeddingContext, 0.5);
        const len = [...tf.values()].reduce((sum, value) => sum + value, 0) || 1;
        addDoc.run(++count, row.id, len); length += len;
        for (const [term, frequency] of tf) { addTerm.run(term, count, frequency); addDf.run(term); }
        if (count % 256 === 0) { db.exec('COMMIT; BEGIN'); await yieldThread(); }
      }
      await yieldThread();
    }
    signal?.throwIfAborted();
    const meta = db.prepare('INSERT INTO meta VALUES(?,?)');
    meta.run('signature', `${VERSION}:${fingerprint}`); meta.run('count', String(count)); meta.run('average', String(length / (count || 1)));
    db.exec('COMMIT'); db.close(); db = null;
    await fs.chmod(temporary, 0o600); await fs.rename(temporary, filename);
  } finally { db?.close(); await fs.rm(temporary, { force: true }); }
}

function searchKeywords(filename, query, limit = 60) {
  let db;
  try {
    db = new DatabaseSync(filename, { readOnly: true });
    const meta = db.prepare('SELECT value FROM meta WHERE key = ?');
    const count = Number(meta.get('count')?.value || 0), average = Number(meta.get('average')?.value || 1);
    const df = db.prepare('SELECT df FROM dictionary WHERE term = ?');
    const postings = db.prepare('SELECT docs.id,docs.len,terms.tf FROM terms JOIN docs ON docs.n=terms.doc WHERE term = ?');
    const scores = new Map();
    for (const term of [...new Set(terms(query))].slice(0, 48)) {
      const frequency = df.get(term)?.df;
      if (!frequency) continue;
      const idf = Math.log(1 + (count - frequency + 0.5) / (frequency + 0.5));
      for (const row of postings.iterate(term)) {
        const score = idf * row.tf * 2.2 / (row.tf + 1.2 * (0.25 + 0.75 * row.len / average));
        scores.set(row.id, (scores.get(row.id) || 0) + score);
      }
    }
    return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
  } finally { db?.close(); }
}

function fuseRanks(vectorRows, keywordRows, limit) {
  const hits = new Map();
  for (const [method, rows] of [['vector', vectorRows], ['keyword', keywordRows]]) rows.forEach((row, rank) => {
    const hit = hits.get(row.id) || { row, score: 0, methods: [] };
    hit.score += 1 / (60 + rank + 1); hit.methods.push(method); hits.set(row.id, hit);
  });
  return [...hits.values()].sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id)).slice(0, limit);
}

module.exports = { terms, ensureKeywords, searchKeywords, fuseRanks };
