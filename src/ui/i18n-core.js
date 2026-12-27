/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

/* Shared by the Electron main process and the isolated renderer. */
(function (root) {
  const locales = ['zh-CN', 'zh-TW', 'en', 'ja'];
  function createTranslator(catalogs, initial = 'zh-CN') {
    let locale = locales.includes(initial) ? initial : 'zh-CN';
    const keys = Object.keys(catalogs['zh-CN']).sort((a, b) => b.length - a.length);
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A single pass prevents translated output from being translated again.
    const phrases = new RegExp(keys.map(escape).join('|'), 'g');
    function t(key, values = {}) {
      const catalog = catalogs[locale] || catalogs['zh-CN'];
      let value = Object.hasOwn(catalog, key) ? catalog[key] : String(key).replace(phrases, match => catalog[match] ?? match);
      return value.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
    }
    return { t, get locale() { return locale; }, setLocale(value) {
      if (!locales.includes(value)) throw new Error('Unsupported locale');
      locale = value;
    } };
  }
  const exported = { locales, createTranslator };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  else root.studioI18nCore = exported;
})(globalThis);
