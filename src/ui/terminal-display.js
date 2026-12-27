/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(function (root) {
  const palette = ['#1c1c1c', '#cd3131', '#0dbc79', '#e5c07b', '#5c9ded', '#bc65ce', '#11a8cd', '#d4d4d4', '#767676', '#f14c4c', '#23d18b', '#f5f543', '#66aaff', '#d670d6', '#29b8db', '#ffffff'];
  function indexedColor(value) {
    if (value < 16) return palette[value];
    if (value >= 232 && value < 256) { const c = 8 + (value - 232) * 10; return `rgb(${c},${c},${c})`; }
    if (value < 16 || value > 255) return null;
    const n = value - 16, cube = [0, 95, 135, 175, 215, 255];
    return `rgb(${cube[Math.floor(n / 36)]},${cube[Math.floor(n / 6) % 6]},${cube[n % 6]})`;
  }
  function prompt(state, cwd = state.cwd || '') {
    const shell = String(state.shellName || '').toLowerCase();
    const environment = (state.environments || []).map(item => `(${item.name}) `).join('');
    if (shell === 'cmd' || (!shell && state.platform === 'win32')) return `${environment}${cwd}>`;
    if (shell === 'powershell' || shell === 'pwsh') return `${environment}PS ${cwd}>`;
    const home = state.home?.replace(/\/$/, '');
    const location = home && (cwd === home || cwd.startsWith(home + '/')) ? '~' + cwd.slice(home.length) : cwd;
    const identity = [state.username, state.hostname].filter(Boolean).join('@');
    if (shell === 'zsh' || (!shell && state.platform === 'darwin')) return `${environment}${identity ? identity + ' ' : ''}${location} %`;
    return `${environment}${identity ? identity + ':' : ''}${location} ${shell === 'fish' ? '>' : '$'}`;
  }
  const line = () => ({ runs: [], length: 0, complete: false });
  const slice = (runs, start, end) => {
    const result = []; let offset = 0;
    for (const run of runs) {
      let left = Math.max(0, start - offset), right = Math.max(0, end - offset);
      // Erasing over an emoji must remove the whole code point.
      if (/[\uDC00-\uDFFF]/.test(run.text[left] || '')) left++;
      if (/[\uDC00-\uDFFF]/.test(run.text[right] || '')) right--;
      const text = run.text.slice(left, right);
      if (text) result.push({ ...run, text });
      offset += run.text.length;
      if (offset >= end) break;
    }
    return result;
  };
  class TerminalDisplay {
    constructor(maxLines = 5000) { this.maxLines = maxLines; this.reset(); }
    reset() { this.lines = [line()]; this.cursor = 0; this.style = {}; this.pending = ''; }
    sgr(value) {
      const codes = value ? value.split(';').map(Number) : [0];
      for (let index = 0; index < codes.length; index++) {
        const code = codes[index];
        if (code === 0) this.style = {};
        else if (code === 1) this.style.bold = true;
        else if (code === 2) this.style.dim = true;
        else if (code === 3) this.style.italic = true;
        else if (code === 4) this.style.underline = true;
        else if (code === 7) this.style.inverse = true;
        else if (code === 9) this.style.strike = true;
        else if (code === 22) { delete this.style.bold; delete this.style.dim; }
        else if (code === 23) delete this.style.italic;
        else if (code === 24) delete this.style.underline;
        else if (code === 27) delete this.style.inverse;
        else if (code === 29) delete this.style.strike;
        else if (code === 39) delete this.style.color;
        else if (code === 49) delete this.style.backgroundColor;
        else if (code >= 30 && code <= 37) this.style.color = palette[code - 30];
        else if (code >= 90 && code <= 97) this.style.color = palette[code - 90 + 8];
        else if (code >= 40 && code <= 47) this.style.backgroundColor = palette[code - 40];
        else if (code >= 100 && code <= 107) this.style.backgroundColor = palette[code - 100 + 8];
        else if (code === 38 || code === 48) {
          const property = code === 38 ? 'color' : 'backgroundColor';
          if (codes[index + 1] === 5 && codes[index + 2] >= 0 && codes[index + 2] <= 255) this.style[property] = indexedColor(codes[index += 2]);
          else if (codes[index + 1] === 2 && codes.slice(index + 2, index + 5).length === 3 && codes.slice(index + 2, index + 5).every(c => c >= 0 && c <= 255)) {
            this.style[property] = `rgb(${codes.slice(index + 2, index + 5).join(',')})`; index += 4;
          }
        }
      }
    }
    write(value, kind = '') {
      const dirty = new Set(), removed = [];
      let input = this.pending + String(value); this.pending = '';
      const current = () => this.lines.at(-1);
      const put = text => {
        if (!text) return;
        const row = current();
        const head = slice(row.runs, 0, this.cursor);
        if (this.cursor > row.length) head.push({ text: ' '.repeat(this.cursor - row.length), style: {}, kind: '' });
        const tail = slice(row.runs, this.cursor + text.length, row.length);
        const run = { text, kind, style: { ...this.style } };
        row.runs = [...head, run, ...tail];
        // Coalesce equally styled runs so output chunks do not produce a DOM
        // node per byte when programs stream one character at a time.
        row.runs = row.runs.reduce((runs, item) => {
          const previous = runs.at(-1);
          if (previous && previous.kind === item.kind && JSON.stringify(previous.style) === JSON.stringify(item.style)) previous.text += item.text;
          else runs.push(item);
          return runs;
        }, []);
        this.cursor += text.length; row.length = Math.max(row.length, this.cursor); dirty.add(row);
      };
      for (let index = 0; index < input.length;) {
        const char = input[index];
        if (char === '\x1b') {
          if (index + 1 >= input.length) { this.pending = input.slice(index); break; }
          if (input[index + 1] === '[') {
            const rest = input.slice(index + 2), match = rest.match(/^[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/);
            if (!match) { if (rest.length < 256 && /^[\x20-\x3f]*$/.test(rest)) this.pending = input.slice(index); index = input.length; continue; }
            const command = match[0].at(-1), args = match[0].slice(0, -1), n = Math.max(1, Math.min(10000, Number(args) || 1));
            if (command === 'm' && /^[\d;]*$/.test(args)) this.sgr(args);
            if (command === 'J' && (args === '2' || args === '3')) {
              for (const row of this.lines) { removed.push(row); dirty.delete(row); }
              this.lines = [line()]; this.cursor = 0;
            }
            if (command === 'K') {
              const row = current(), mode = Number(args) || 0;
              if (mode === 0) { row.runs = slice(row.runs, 0, this.cursor); row.length = Math.min(row.length, this.cursor); }
              if (mode === 1) { const saved = this.cursor; this.cursor = 0; put(' '.repeat(saved + 1)); this.cursor = saved; }
              if (mode === 2) { row.runs = []; row.length = 0; }
              dirty.add(row);
            }
            if (command === 'G') this.cursor = Math.max(0, n - 1);
            if (command === 'C') this.cursor = Math.min(10000, this.cursor + n);
            if (command === 'D') this.cursor = Math.max(0, this.cursor - n);
            index += match[0].length + 2; continue;
          }
          if (']P_^X'.includes(input[index + 1])) {
            // Ignore OSC/DCS strings (including title, hyperlinks and clipboard
            // requests). Output can never change the app or open external URLs.
            let end = index + 2;
            while (end < input.length && input[end] !== '\x07' && !(input[end] === '\x1b' && input[end + 1] === '\\')) end++;
            if (end === input.length) { this.pending = input.slice(index, index + 8192); break; }
            index = end + (input[end] === '\x07' ? 1 : 2); continue;
          }
          index += 2; continue;
        }
        if (char === '\n') {
          const row = current(); row.complete = true; dirty.add(row); this.lines.push(line()); this.cursor = 0;
          while (this.lines.length > this.maxLines) { const old = this.lines.shift(); dirty.delete(old); removed.push(old); }
          index++; continue;
        }
        if (char === '\r') { this.cursor = 0; index++; continue; }
        if (char === '\b') {
          const prefix = current().runs.map(run => run.text).join('').slice(0, this.cursor);
          this.cursor = Math.max(0, this.cursor - (Array.from(prefix).at(-1)?.length || 1)); index++; continue;
        }
        if (char === '\t') { put(' '.repeat(8 - this.cursor % 8)); index++; continue; }
        if (char < ' ' || char === '\x7f') { index++; continue; }
        const match = input.slice(index).match(/^[^\x00-\x1f\x7f]+/); put(match[0]); index += match[0].length;
      }
      return { dirty: [...dirty], removed };
    }
  }
  const exported = { TerminalDisplay, prompt, indexedColor };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  else root.terminalDisplay = exported;
})(typeof window !== 'undefined' ? window : globalThis);
