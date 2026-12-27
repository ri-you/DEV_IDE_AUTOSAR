/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const kotlinLib = process.resourcesPath && __dirname.includes('app.asar')
  ? path.join(process.resourcesPath, 'kotlin-language-server')
  : path.resolve(__dirname, '../../build/kotlin-language-server/1.3.13');
const kotlinStdlib = path.join(kotlinLib, 'kotlin-stdlib-2.1.0.jar');
module.exports = { kotlinLib, kotlinStdlib };
