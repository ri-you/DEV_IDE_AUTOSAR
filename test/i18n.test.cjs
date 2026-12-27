/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createTranslator, locales } = require('../src/ui/i18n-core.js');
const { LocaleStore } = require('../src/core/locale-store.cjs');
const catalogs = Object.fromEntries(locales.map(locale => [locale, require(`../src/ui/locales/${locale}.js`)]));

test('all four catalogs have matching keys, real translations, and identical interpolation tokens', () => {
  const keys = Object.keys(catalogs['zh-CN']).sort();
  assert.ok(keys.length > 800);
  for (const locale of locales) {
    assert.deepEqual(Object.keys(catalogs[locale]).sort(), keys);
    for (const key of keys) {
      assert.equal(typeof catalogs[locale][key], 'string');
      assert.ok(catalogs[locale][key].length);
      assert.deepEqual(catalogs[locale][key].match(/\{\w+\}/g), key.match(/\{\w+\}/g), `${locale}: ${key}`);
    }
  }
  assert.equal(catalogs.en['连接设置'], 'Connection Settings');
  assert.equal(catalogs.ja['连接设置'], '接続設定');
  assert.equal(catalogs['zh-TW']['代码编辑'], '程式碼編輯');
});
test('dynamic UI text uses a single pass and interpolation never translates user values', () => {
  const i18n = createTranslator(catalogs, 'en');
  assert.equal(i18n.t('RAG 正在索引 · 3/9 个文件'), 'RAG Indexing ·  3/9 Files');
  assert.equal(i18n.t('删除 {name}', { name: '项目保存代码.js' }), 'Delete 项目保存代码.js');
  i18n.setLocale('ja');
  assert.equal(i18n.t('删除 {name}', { name: '项目保存代码.js' }), '项目保存代码.js を削除');
  i18n.setLocale('zh-CN');
  assert.equal(i18n.t('保存'), '保存');
  assert.equal(i18n.t('unknown-id'), 'unknown-id');
  assert.throws(() => i18n.setLocale('fr'));
});
test('language persistence survives restart, rejects invalid input, and serializes changes', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-locale-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new LocaleStore(directory);
  assert.equal(await store.load(), 'zh-CN');
  await Promise.all([store.save('en'), store.save('ja'), store.save('zh-TW')]);
  assert.equal(await new LocaleStore(directory).load(), 'zh-TW');
  await assert.rejects(store.save('../../bad'));
  assert.equal(store.locale, 'zh-TW');
  await fs.writeFile(store.file, '{invalid');
  assert.equal(await new LocaleStore(directory).load(), 'zh-CN');
  await fs.writeFile(store.file, JSON.stringify({ locale: 'unknown' }));
  assert.equal(await new LocaleStore(directory).load(), 'zh-CN');
});

test('static markup text and accessible labels are covered by all catalogs', async () => {
  const markup = await fs.readFile(path.join(__dirname, '../src/ui/index.html'), 'utf8');
  const nativeNames = new Set(['简体中文', '繁體中文', '日本語']);
  const values = [...markup.matchAll(/>([^<>]+)</g)].map(match => match[1].trim());
  values.push(...[...markup.matchAll(/(?:title|placeholder|aria-label)="([^"]+)"/g)].map(match => match[1]));
  for (const value of values) {
    if (/[\u4e00-\u9fff]/.test(value) && !nativeNames.has(value)) {
      assert.ok(Object.hasOwn(catalogs['zh-CN'], value), `Missing static label: ${value}`);
    }
  }
});
