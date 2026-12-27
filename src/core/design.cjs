/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const model = require('../ui/design-model.js');
async function createDesign(project, relative = 'main.design', { preserve = false } = {}) {
  if (!model.isDesign(relative)) throw Error('设计图文件必须使用 .design 后缀');
  const absolute = await project.resolve(relative, { create: true });
  try { await fs.writeFile(absolute, model.serialize(model.empty()), { encoding: 'utf8', flag: 'wx' }); }
  catch (error) { if (!(preserve && error.code === 'EEXIST')) throw error; }
  return relative;
}
module.exports = { createDesign };
