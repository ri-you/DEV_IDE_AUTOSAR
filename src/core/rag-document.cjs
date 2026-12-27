/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 500;
const MAX_TEXT_CHARS = 2 * 1024 * 1024;
let pdfModule;

async function readPdf(absolute, signal) {
  signal?.throwIfAborted();
  if ((await fs.stat(absolute)).size > MAX_PDF_BYTES) throw new Error('PDF 超过 20 MB 限制');
  pdfModule ||= import('pdfjs-dist/legacy/build/pdf.mjs');
  const { getDocument } = await pdfModule;
  const packageRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const task = getDocument({
    data: new Uint8Array(await fs.readFile(absolute)),
    isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
    // All decoding resources are local; PDF indexing never needs a cloud API.
    cMapUrl: path.join(packageRoot, 'cmaps') + path.sep, cMapPacked: true,
    standardFontDataUrl: path.join(packageRoot, 'standard_fonts') + path.sep,
    wasmUrl: path.join(packageRoot, 'wasm') + path.sep,
  });
  const abort = () => { task.destroy().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  const pages = [], marginLines = [], headings = [];
  let lineNumber = 1, characters = 0;
  try {
    signal?.throwIfAborted();
    const document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) throw new Error('PDF 超过 500 页，请拆分后导入');
    const outline = [];
    const collect = async (items, level = 1) => {
      for (const item of items || []) {
        signal?.throwIfAborted();
        let page = null;
        try {
          const dest = typeof item.dest === 'string' ? await document.getDestination(item.dest) : item.dest;
          if (dest?.[0] != null) page = typeof dest[0] === 'number' ? dest[0] + 1 : await document.getPageIndex(dest[0]) + 1;
        } catch { /* Broken optional bookmarks must not prevent text extraction. */ }
        if (page) outline.push({ page, level: Math.min(level, 6), title: String(item.title || '').trim() });
        await collect(item.items, level + 1);
      }
    };
    await collect(await document.getOutline());
    const metadata = await document.getMetadata().catch(() => null);
    const documentTitle = String(metadata?.info?.Title || '').trim().slice(0, 200);
    for (let number = 1; number <= document.numPages; number++) {
      signal?.throwIfAborted();
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const lines = [];
      let current;
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        if (!current || Math.abs(y - current.y) > Math.max(2, Math.abs(item.height || 0) * 0.4)) {
          current = { text: '', x, endX: x, y, height: Math.abs(item.height || 10) }; lines.push(current);
        }
        const gap = current.text && x - current.endX > 1.5 ? ' ' : '';
        current.text += gap + item.str;
        current.endX = x + Math.abs(item.width || 0);
        if (item.hasEOL) current = null;
      }
      const output = [];
      const sizes = lines.filter(line => line.text.trim()).flatMap(line => Array(Math.min(200, line.text.length)).fill(line.height)).sort((a, b) => a - b);
      const bodyHeight = sizes[Math.floor(sizes.length / 2)] || 12;
      const normalize = value => value.toLowerCase().replace(/[\s\u00a0]+/g, '');
      let previous;
      for (const line of lines) {
        if (!line.text.trim()) continue;
        // Preserve larger vertical gaps as paragraph boundaries.
        if (previous && Math.abs(line.y - previous.y) > Math.max(line.height, previous.height) * 1.8) {
          output.push(''); lineNumber++;
        }
        if (line.y < viewport.height * 0.1 || line.y > viewport.height * 0.9) marginLines.push(lineNumber);
        const bookmark = outline.find(item => item.page === number && normalize(item.title) === normalize(line.text));
        if (bookmark || (line.height >= bodyHeight * 1.25 && line.text.trim().length <= 120 && !/[。！？!?；;]$/.test(line.text.trim()))) {
          headings.push({ line: lineNumber, title: line.text.trim(), level: bookmark?.level || (line.height >= bodyHeight * 1.6 ? 1 : 2) });
        }
        output.push(line.text); lineNumber++; previous = line;
      }
      const text = output.join('\n'); characters += text.length;
      if (characters > MAX_TEXT_CHARS) throw new Error('PDF 提取文字超过 2 MB，请拆分后导入');
      pages.push(text); lineNumber += output.length ? 1 : 2; // Empty pages also occupy a text line.
      page.cleanup();
    }
    if (!pages.some(text => text.trim())) throw new Error('PDF 没有可提取文字；扫描件需先进行 OCR');
    return { text: pages.join('\n\f\n'), marginLines, headings, documentTitle, pageCount: document.numPages };
  } finally {
    signal?.removeEventListener('abort', abort);
    await task.destroy();
  }
}

module.exports = { readPdf, MAX_PDF_BYTES };
