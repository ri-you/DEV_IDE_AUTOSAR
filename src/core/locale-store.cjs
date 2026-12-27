/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { locales } = require('../ui/i18n-core.js');

class LocaleStore {
  constructor(directory) { this.file = path.join(directory, 'language.json'); this.locale = 'zh-CN'; this.queue = Promise.resolve(); }
  async load() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (locales.includes(saved.locale)) this.locale = saved.locale;
    } catch (error) { if (!['ENOENT'].includes(error.code) && !(error instanceof SyntaxError)) throw error; }
    return this.locale;
  }
  save(locale) {
    if (!locales.includes(locale)) return Promise.reject(new Error('Unsupported locale'));
    const operation = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(`${this.file}.tmp`, JSON.stringify({ locale }), { mode: 0o600 });
      await fs.rename(`${this.file}.tmp`, this.file);
      this.locale = locale;
      return locale;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
}
module.exports = { LocaleStore };
