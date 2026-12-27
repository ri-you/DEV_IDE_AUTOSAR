/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.editorGutter = api;
})(typeof globalThis === 'object' ? globalThis : this, () => {
  const languages = new Set(['java', 'python', 'javascript', 'typescript', 'c', 'cpp', 'csharp', 'go', 'rust', 'kotlin', 'swift', 'dart', 'scala', 'ruby', 'php', 'groovy', 'lua', 'r']);
  const lineCount = text => text.split('\n').length;
  function remap(lines, before, after) {
    if (before === after) return lines;
    let start = 0, end = before.length, newEnd = after.length;
    while (start < end && start < newEnd && before[start] === after[start]) start++;
    while (end > start && newEnd > start && before[end - 1] === after[newEnd - 1]) { end--; newEnd--; }
    const first = lineCount(before.slice(0, start));
    const last = lineCount(before.slice(0, end));
    const delta = lineCount(after.slice(start, newEnd)) - lineCount(before.slice(start, end));
    const atLineStart = start === 0 || before[start - 1] === '\n';
    return [...new Set(lines.flatMap(line => {
      if (line < first) return [line];
      if (line > last || (line === last && (last > first || atLineStart))) return [line + delta];
      if (line === first && !(atLineStart && last > first)) return [line];
      return [];
    }).filter(line => line > 0 && line <= lineCount(after)))].sort((a, b) => a - b);
  }
  function createStore(storage) {
    const cache = new Map();
    const key = (root, path) => `studio.breakpoints.v1:${JSON.stringify([root, path])}`;
    function get(root, path) {
      const id = key(root, path);
      if (!cache.has(id)) {
        let lines = [];
        try { const value = JSON.parse(storage.getItem(id)); if (Array.isArray(value)) lines = value.filter(line => Number.isSafeInteger(line) && line > 0); } catch {}
        cache.set(id, [...new Set(lines)].sort((a, b) => a - b));
      }
      return [...cache.get(id)];
    }
    function set(root, path, lines) {
      const id = key(root, path); cache.set(id, [...lines]);
      try { if (lines.length) storage.setItem(id, JSON.stringify(lines)); else storage.removeItem(id); } catch {}
    }
    return { get, toggle(root, path, line) {
      const lines = get(root, path); set(root, path, lines.includes(line) ? lines.filter(value => value !== line) : [...lines, line].sort((a, b) => a - b));
    }, update(root, path, before, after) { set(root, path, remap(get(root, path), before, after)); } };
  }
  return { supportsBreakpoints: language => languages.has(language), lineCount, remap, createStore };
});
