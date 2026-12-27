/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { ChangeManager } = require('./changes.cjs');
const { MAX_BYTES, MAX_DESIGN_BYTES } = require('./project.cjs');

async function saveFiles(project, edits) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 50) throw new Error('一次可保存 1–50 个文件');
  const seen = new Set(), changes = [];
  for (const edit of edits) {
    if (!edit || typeof edit.path !== 'string' || seen.has(edit.path) || !project.files.has(edit.path) && !project.openedTextFiles?.has(edit.path)) throw new Error('只能保存当前项目中的文件，且路径不能重复');
    const limit = /\.design$/i.test(edit.path) ? MAX_DESIGN_BYTES : MAX_BYTES;
    if (typeof edit.content !== 'string' || typeof edit.original !== 'string' || Buffer.byteLength(edit.content) > limit || Buffer.byteLength(edit.original) > limit || edit.content.includes('\0') || edit.content.includes('\uFFFD')) throw new Error(limit === MAX_DESIGN_BYTES ? '设计文件超过 8 MB 限制或不是有效 UTF-8 文本' : '仅支持 256 KB 以内的 UTF-8 文本');
    seen.add(edit.path);
    await project.resolve(edit.path);
    changes.push({ path: edit.path, before: edit.original, after: edit.content });
  }
  // Reuse batch conflict checks and atomic writes; stale editors never overwrite external edits.
  await new ChangeManager(project).write(changes, false);
}
module.exports = { saveFiles };
