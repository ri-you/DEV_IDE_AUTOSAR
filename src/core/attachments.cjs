/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const textExtensions = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.xml', '.arxml', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.log', '.html', '.htm', '.css', '.scss', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.java', '.kt', '.kts', '.c', '.h', '.cpp', '.hpp', '.cs', '.go', '.rs', '.swift', '.sh', '.bat', '.ps1', '.sql', '.vue', '.svelte', '.gradle', '.properties']);
const imageTypes = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp']]);
const maxImageBytes = 4 * 1024 * 1024;
const maxTextBytes = 1024 * 1024;
const maxPdfBytes = 4 * 1024 * 1024;

function validImage(buffer, mime) {
  if (mime === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === 'image/webp') return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  return false;
}
function parseAttachment(name, buffer, provider) {
  if (typeof name !== 'string' || !name || name.length > 255 || /[\\/\x00-\x1f]/.test(name)) throw new Error('附件名称无效');
  if (!Buffer.isBuffer(buffer)) throw new Error(`${name}：文件内容无效`);
  const extension = path.extname(name).toLowerCase();
  const imageMime = imageTypes.get(extension);
  const pdf = extension === '.pdf' && provider === 'gemini';
  if (!imageMime && !textExtensions.has(extension) && !pdf) throw new Error(`${name}：此格式暂无法读取；目前支持 PNG/JPEG/WebP 图片、常见文本和代码文件；Gemini 还支持 PDF`);
  const limit = imageMime ? maxImageBytes : pdf ? maxPdfBytes : maxTextBytes;
  if (buffer.length > limit) throw new Error(`${name}：文件超过 ${imageMime || pdf ? '4 MB' : '1 MB'} 限制`);
  if (imageMime) {
    if (!validImage(buffer, imageMime)) throw new Error(`${name}：图片格式与内容不匹配`);
    return { name, kind: 'image', mime: imageMime, data: buffer.toString('base64'), size: buffer.length };
  }
  if (pdf) {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error(`${name}：PDF 格式与内容不匹配`);
    return { name, kind: 'document', mime: 'application/pdf', data: buffer.toString('base64'), size: buffer.length };
  }
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { throw new Error(`${name}：不是有效的 UTF-8 文本`); }
  if (content.includes('\0')) throw new Error(`${name}：包含二进制内容`);
  return { name, kind: 'text', content, size: buffer.length };
}

async function readAttachment(filePath, provider) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error(`${path.basename(filePath)}：请选择文件`);
  if (stat.size > maxImageBytes) throw new Error(`${path.basename(filePath)}：文件超过 4 MB 限制`);
  return parseAttachment(path.basename(filePath), await fs.readFile(filePath), provider);
}

module.exports = { readAttachment, parseAttachment };
