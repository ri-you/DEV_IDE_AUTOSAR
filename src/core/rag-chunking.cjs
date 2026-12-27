/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const crypto = require('node:crypto');

// Bump this whenever cleaning, splitting or stored context changes: old vectors
// must not be reused with a different text representation.
const CHUNKING_VERSION = 'section-hybrid-context-v3';
const DEFAULT_MAX_TOKENS = 480;
const PART_CHUNKS = 512;
const conservativeTokens = text => Buffer.byteLength(text, 'utf8') + 2;
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const isPageNumber = text => /^(?:[-–—]\s*)?(?:\d+|[ivxlcdm]+)(?:\s*[-–—])?$/i.test(text) || /^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|第\s*\d+\s*页(?:\s*共\s*\d+\s*页)?)$/i.test(text);
const marginKey = text => isPageNumber(text) ? '<page-number>' : text.replace(/\bpage\s+\d+(?:\s+of\s+\d+)?/gi, 'page #').replace(/第\s*\d+\s*页/g, '第#页');

function cleanDocument(file) {
  const text = file.text.replace(/\r\n?/g, '\n');
  let page = 1;
  const rows = text.split('\n').map((value, index) => {
    const currentPage = page;
    page += (value.match(/\f/g) || []).length;
    return { text: value.replace(/\f/g, ''), line: index + 1, page: currentPage };
  });
  const pages = new Map();
  for (const row of rows) {
    if (!pages.has(row.page)) pages.set(row.page, []);
    if (row.text.trim()) pages.get(row.page).push(row);
  }
  const explicitMargins = file.marginLines ? new Set(file.marginLines) : null;
  const candidates = new Map();
  if (pages.size >= 2) for (const [number, lines] of pages) {
    // Unpaginated prose and code must never lose repeated first/last lines.
    const edges = explicitMargins ? lines.filter(row => explicitMargins.has(row.line)) : lines.length >= 5 ? [...lines.slice(0, 2), ...lines.slice(-2)] : [];
    for (const row of edges) {
      const value = row.text.trim().replace(/\s+/g, ' ');
      if (!value || value.length > 160) continue;
      const side = explicitMargins ? row === lines[0] || lines.indexOf(row) < lines.length / 2 ? 'top' : 'bottom' : lines.indexOf(row) < 2 ? 'top' : 'bottom';
      const key = `${side}:${marginKey(value)}`;
      if (!candidates.has(key)) candidates.set(key, { pages: new Set(), rows: [] });
      const entry = candidates.get(key); entry.pages.add(number); entry.rows.push(row);
    }
  }
  let removedMarginLines = 0;
  for (const entry of candidates.values()) if (entry.pages.size >= Math.max(2, Math.ceil(pages.size * 0.6))) {
    for (const row of entry.rows) {
      const pageRows = pages.get(row.page);
      if (pageRows.filter(item => item.text.trim()).length <= 2) continue;
      row.text = ''; removedMarginLines++;
    }
  }
  return { rows, removedMarginLines };
}

function headingOf(text) {
  // A contents entry is evidence about navigation, not a new body section.
  if (/(?:\.{3,}|…{2,}|·{3,})\s*\d+\s*$/.test(text)) return null;
  const markdown = text.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
  if (markdown) return { level: markdown[1].length, title: markdown[2] };
  const chinese = text.match(/^\s*(第[一二三四五六七八九十百零〇\d]+([章节篇部])(?:分)?\s*.*)\s*$/);
  if (chinese && text.length <= 120) return { level: chinese[2] === '节' ? 2 : 1, title: chinese[1].trim() };
  const appendix = text.match(/^\s*((?:Appendix|Annex)\s+[A-Z]\b.{0,90}|附录\s*[A-Z一二三四五六七八九十].{0,90})$/i);
  if (appendix) return { level: 1, title: appendix[1] };
  const numbered = text.match(/^\s*(\d+(?:\.\d+)*)\s+([^\s].{0,99})$/);
  if (numbered && /[。！？!?；;]$|\.\s*$/.test(numbered[2])) return null;
  return numbered ? { level: Math.min(6, numbered[1].split('.').length), title: `${numbered[1]} ${numbered[2]}` } : null;
}

function structuralBlocks(rows, file) {
  const blocks = [], headings = [];
  let pending = [], fence = null, list = false, sectionId = '', kind = 'paragraph';
  const explicit = new Map((file.headings || []).map(item => [item.line, item]));
  const section = () => headings.filter(Boolean).join(' > ');
  const flush = () => {
    if (pending.some(row => row.text.trim())) blocks.push({ text: pending.map(row => row.text).join('\n'), rows: pending, section: section(), sectionId, kind, symbol: '' });
    pending = []; list = false; kind = 'paragraph';
  };
  const code = /\.(?:[cm]?[jt]sx?|py|java|kt|kts|swift|c|cpp|h|hpp|cs|go|rs|rb|php|sh|ps1|xml|arxml)$/i.test(file.path);
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const marker = row.text.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      pending.push(row);
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) { fence = null; flush(); }
      continue;
    }
    if (marker) { flush(); fence = marker[1]; kind = 'code'; pending.push(row); continue; }
    const underline = rows[rowIndex + 1]?.text.match(/^\s{0,3}(={3,}|-{3,})\s*$/);
    const setext = underline && row.text.trim() && row.text.length <= 120 && !/^\s*[-*+]/.test(row.text);
    const heading = !code && row.text.trim() && (explicit.get(row.line) || (setext ? { level: underline[1][0] === '=' ? 1 : 2, title: row.text.trim() } : headingOf(row.text)));
    if (heading) {
      flush(); headings.length = heading.level; headings[heading.level - 1] = heading.title;
      sectionId = String(row.line); kind = 'heading';
      pending.push(row);
      if (setext) pending.push(rows[++rowIndex]);
      flush(); continue;
    }
    if (!row.text.trim()) { flush(); continue; }
    if (!code) {
      const item = /^\s*(?:[-*+]\s+|\d+[.)、]\s+)/.test(row.text);
      if (item && !list) flush();
      if (!item && list && !/^\s+/.test(row.text)) flush();
      list ||= item;
      if (list) kind = 'list';
    }
    // Function boundaries supplement blank-line splitting for source files.
    if (code && pending.length && /^\s*(?:(?:export|public|private|static|async)\s+)*(?:function|class|def|fn|func|interface)\s+/.test(row.text)) flush();
    pending.push(row);
  }
  flush();
  return blocks;
}

function arxmlBlocks(rows) {
  const text = rows.map(row => row.text).join('\n');
  const pattern = /<(?:[\w.-]+:)?(APPLICATION-SW-COMPONENT-TYPE|ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE|COMPOSITION-SW-COMPONENT-TYPE|SENDER-RECEIVER-INTERFACE|CLIENT-SERVER-INTERFACE|SERVICE-INTERFACE|P-PORT-PROTOTYPE|R-PORT-PROTOTYPE|PR-PORT-PROTOTYPE|IMPLEMENTATION-DATA-TYPE|APPLICATION-PRIMITIVE-DATA-TYPE)(?:\s[^>]*)?>[\s\S]*?<\/(?:[\w.-]+:)?\1\s*>/gi;
  const blocks = [];
  let offset = 0, line = 0;
  const add = (value, symbol = '') => {
    const count = (value.match(/\n/g) || []).length;
    if (value.trim()) blocks.push({ text: value, rows: rows.slice(line, line + count + 1), section: symbol, symbol });
    line += count;
  };
  for (const match of text.matchAll(pattern)) {
    add(text.slice(offset, match.index));
    add(match[0], match[0].match(/<(?:[\w.-]+:)?SHORT-NAME>([^<]+)<\/(?:[\w.-]+:)?SHORT-NAME>/)?.[1] || match[1]);
    offset = match.index + match[0].length;
  }
  add(text.slice(offset)); // Keep unmapped XML too: never silently drop source.
  return blocks;
}

function boundedText(text, fits, tail = false) {
  if (fits(text)) return text;
  const chars = Array.from(text);
  let low = 0, high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(tail ? chars.slice(-middle).join('') : chars.slice(0, middle).join(''))) low = middle;
    else high = middle - 1;
  }
  return low ? (tail ? chars.slice(-low).join('') : chars.slice(0, low).join('')) : '';
}

function* splitToFit(text, fits) {
  let offset = 0;
  while (offset < text.length) {
    // Limit tokenizer work per iteration on multi-megabyte XML/long paragraphs.
    let windowEnd = Math.min(text.length, offset + 8192);
    if (windowEnd < text.length && /[\uD800-\uDBFF]/.test(text[windowEnd - 1])) windowEnd--;
    const remaining = text.slice(offset, windowEnd);
    if (fits(remaining)) { yield { text: remaining, offset }; offset = windowEnd; continue; }
    const prefix = boundedText(remaining, fits);
    if (!prefix) throw new Error('RAG 分块预算不足，无法容纳一个字符');
    // Prefer sentence/newline boundaries, then whitespace; hard-split only a
    // single overlong sentence/token, without changing or losing its characters.
    const sentenceEnds = [...prefix.matchAll(/[。！？!?；;][”’"']*|\.(?=\s)|\n/g)].map(match => match.index + match[0].length);
    const wordEnds = [...prefix.matchAll(/\s+/g)].map(match => match.index + match[0].length);
    const minimum = prefix.length * 0.5;
    const end = sentenceEnds.filter(index => index >= minimum).at(-1) || wordEnds.filter(index => index >= minimum).at(-1) || prefix.length;
    yield { text: remaining.slice(0, end), offset }; offset += end;
  }
}

function embeddingText(chunk) {
  return [chunk.embeddingLabel, chunk.embeddingContext, chunk.content].filter(Boolean).join('\n');
}

function* rawChunks(file, { countTokens = conservativeTokens, maxTokens = DEFAULT_MAX_TOKENS, signal } = {}) {
  signal?.throwIfAborted();
  const { rows, removedMarginLines } = cleanDocument(file);
  const blocks = file.path.toLowerCase().endsWith('.arxml') ? arxmlBlocks(rows) : structuralBlocks(rows, file);
  const parts = file.path.replace(/\\/g, '/').split('/');
  const category = parts.slice(0, -1).join(' / ');
  const documentTitle = file.documentTitle || blocks.find(block => block.kind === 'heading')?.section.split(' > ')[0] || parts.at(-1);
  for (const block of blocks) {
    signal?.throwIfAborted();
    const symbol = block.symbol || (file.symbols || []).find(item => item.line >= block.rows[0].line && item.line <= block.rows.at(-1).line)?.name || '';
    // The nearest heading wins when deeply nested paths exceed the label budget.
    const label = [block.section.split(' > ').reverse().join(' < '), symbol, category, documentTitle, file.path].filter(Boolean).join('\n');
    const embeddingLabel = boundedText(label, text => countTokens(text) <= Math.min(96, Math.floor(maxTokens / 4)));
    const reserve = Math.min(64, Math.floor(maxTokens / 6));
    const fits = text => countTokens(embeddingText({ embeddingLabel, content: text })) <= maxTokens - reserve;
    let rowOffset = 0, previousOffset = 0;
    for (const part of splitToFit(block.text, fits)) {
      signal?.throwIfAborted();
      rowOffset += (block.text.slice(previousOffset, part.offset).match(/\n/g) || []).length;
      previousOffset = part.offset;
      if (!part.text.trim()) continue;
      const start = block.rows[Math.min(rowOffset, block.rows.length - 1)];
      const end = block.rows[Math.min(rowOffset + (part.text.match(/\n/g) || []).length, block.rows.length - 1)];
      const chunk = { path: file.path, fileHash: file.hash, content: part.text, symbol, section: block.section, sectionId: block.sectionId || block.section, category, documentTitle, blockKind: block.kind || 'code', embeddingLabel, embeddingContext: '', startLine: start.line, endLine: end.line, startPage: start.page, endPage: end.page, removedMarginLines, contextBefore: '', contextAfter: '', contextStartLine: start.line, contextEndLine: end.line, contextStartPage: start.page, contextEndPage: end.page };
      chunk.tokenCount = countTokens(embeddingText(chunk));
      yield chunk;
    }
  }
}

function* iterateChunks(file, options = {}) {
  const countTokens = options.countTokens || conservativeTokens;
  const contextFits = text => countTokens(text) <= 160;
  let before = null, current = null, index = 0;
  // Original neighbours only: never ask an LLM to invent missing facts.
  const complete = (chunk, before, after) => {
    if (before?.sectionId === chunk.sectionId) {
      const sentences = before.content.match(/[^。！？!?\n]+[。！？!?]?/g) || [before.content];
      const last = contextFits(before.content) ? before.content : sentences.at(-1);
      chunk.contextBefore = contextFits(last) ? last : boundedText(before.content, contextFits, true);
      if (chunk.contextBefore) {
        const prefix = before.content.slice(0, before.content.lastIndexOf(chunk.contextBefore));
        chunk.contextStartLine = before.startLine + (prefix.match(/\n/g) || []).length;
        chunk.contextStartPage = before.startPage;
      }
    }
    if (after?.sectionId === chunk.sectionId) {
      const first = contextFits(after.content) ? after.content : after.content.match(/^[\s\S]*?(?:[。！？!?](?:[”’"']*)|\n|$)/)?.[0] || '';
      chunk.contextAfter = contextFits(first) ? first : boundedText(after.content, contextFits);
      if (chunk.contextAfter) { chunk.contextEndLine = after.startLine + (chunk.contextAfter.match(/\n/g) || []).length; chunk.contextEndPage = after.endPage; }
    }
    if (chunk.contextBefore && chunk.blockKind !== 'heading') {
      const budget = Math.min(64, Math.floor((options.maxTokens || DEFAULT_MAX_TOKENS) / 6));
      chunk.embeddingContext = boundedText(chunk.contextBefore, value => countTokens(value) <= budget && countTokens(embeddingText({ ...chunk, embeddingContext: value })) <= (options.maxTokens || DEFAULT_MAX_TOKENS), true);
    }
    chunk.tokenCount = countTokens(embeddingText(chunk));
    chunk.id = digest(`${file.path}:${index}:${chunk.content}`);
    chunk.partIndex = Math.floor(index / PART_CHUNKS) + 1;
    chunk.partChunkIndex = index % PART_CHUNKS + 1;
    index++;
    return chunk;
  };
  for (const after of rawChunks(file, options)) {
    if (current) { yield complete(current, before, after); before = current; }
    current = after;
  }
  if (current) yield complete(current, before, null);
}

// Retain the small-file API for callers/tests. Indexing consumes the iterator
// into bounded temporary parts instead of retaining every chunk in memory.
function chunksFor(file, options) { return Array.from(iterateChunks(file, options)); }

function retrievedContent(row) {
  return [row.category && `【资料分类】${row.category}`, row.section && `【原文章节】${row.section}`, row.contextBefore && `【原文前文】\n${row.contextBefore}`, row.content, row.contextAfter && `【原文后文】\n${row.contextAfter}`].filter(Boolean).join('\n\n');
}

module.exports = { CHUNKING_VERSION, DEFAULT_MAX_TOKENS, PART_CHUNKS, cleanDocument, chunksFor, iterateChunks, embeddingText, retrievedContent, conservativeTokens };
