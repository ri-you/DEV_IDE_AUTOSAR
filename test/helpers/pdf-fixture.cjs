/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

function pdfFixture(pages, bookmarks = []) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const children = [];
  pages.forEach((lines, index) => {
    const pageId = objects.length + 1, streamId = pageId + 1;
    children.push(`${pageId} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`);
    const commands = lines.map(([y, text, size = 12]) => `BT /F1 ${size} Tf 50 ${y} Td (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`).join('\n');
    objects.push(`<< /Length ${Buffer.byteLength(commands)} >>\nstream\n${commands}\nendstream`);
  });
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${children.join(' ')}] >>`;
  if (bookmarks.length) {
    const rootId = objects.length + 1, firstId = rootId + 1;
    objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${rootId} 0 R >>`;
    objects.push(`<< /Type /Outlines /First ${firstId} 0 R /Last ${firstId + bookmarks.length - 1} 0 R /Count ${bookmarks.length} >>`);
    bookmarks.forEach((item, index) => objects.push(`<< /Title (${item.title.replace(/[\\()]/g, '\\$&')}) /Parent ${rootId} 0 R /Dest [${children[item.page - 1]} /Fit] ${index ? `/Prev ${firstId + index - 1} 0 R` : ''} ${index < bookmarks.length - 1 ? `/Next ${firstId + index + 1} 0 R` : ''} >>`));
  }
  let result = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(result)); result += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const start = Buffer.byteLength(result);
  result += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  result += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  result += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(result);
}

module.exports = { pdfFixture };
