/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Shared by the coding agent for every model provider. Search results identify
// evidence to read; they never grant permission to edit an unread file.
function searchCode(files, query, limit = 16) {
  const literal = query.trim().toLowerCase();
  // Users often put English symbols directly between Chinese words.
  const separated = literal.replace(/([\p{Script=Han}])([a-z_$])/gu, '$1 $2').replace(/([a-z0-9_$])([\p{Script=Han}])/gu, '$1 $2');
  const terms = [...new Set(separated.match(/[\p{L}\p{N}_$./-]+/gu) || [])].slice(0, 24);
  if (!terms.length && !literal) return [];
  const results = [];
  for (const file of files) {
    const symbols = file.symbols || [], lowerPath = file.path.toLowerCase();
    const matchingSymbols = symbols.filter(symbol => terms.some(term => symbol.name.toLowerCase().includes(term)));
    const symbolLines = new Set(matchingSymbols.map(symbol => symbol.line));
    const pathScore = terms.reduce((score, term) => score + (lowerPath.includes(term) ? 20 : 0), 0);
    const hits = [];
    for (const [index, line] of file.text.split('\n').entries()) {
      const lower = line.toLowerCase();
      let score = terms.reduce((sum, term) => sum + (lower.includes(term) ? Math.min(term.length, 20) : 0), 0);
      if (literal && lower.includes(literal)) score += 80;
      if (symbolLines.has(index + 1)) score += 40;
      if (score) hits.push({ line: index + 1, text: line.slice(0, 250), score });
    }
    hits.sort((a, b) => b.score - a.score || a.line - b.line);
    const score = pathScore + (hits[0]?.score || 0) + matchingSymbols.length * 10;
    if (score) results.push({ path: file.path, score, hits: hits.slice(0, 4), symbols: matchingSymbols.length ? matchingSymbols.slice(0, 8) : symbols.slice(0, 8) });
  }
  return results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
}
function mergeCodeHits(hits, limit = 16) {
  const byPath = new Map();
  for (const hit of [...hits].sort((a, b) => b.score - a.score)) {
    // Keep the strongest source and its actual hit lines, not the last (weakest)
    // duplicate produced by Map construction after sorting.
    if (!byPath.has(hit.path)) byPath.set(hit.path, hit);
  }
  return [...byPath.values()].slice(0, limit);
}
module.exports = { searchCode, mergeCodeHits };
