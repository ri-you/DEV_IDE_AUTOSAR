/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const syntax = require('../src/ui/syntax-highlight.js');

test('detects common source, configuration and AUTOSAR file types', () => {
  assert.equal(syntax.detectLanguage('System/Vehicle.arxml'), 'xml');
  assert.equal(syntax.detectLanguage('scenarios/City.xosc'), 'xml');
  assert.equal(syntax.detectLanguage('roads/City.xodr'), 'xml');
  assert.equal(syntax.detectLanguage('diagnostics/Engine.odx'), 'xml');
  assert.equal(syntax.detectLanguage('hardware/IVehicle.aidl'), 'java');
  assert.equal(syntax.detectLanguage('src/main.tsx'), 'typescript');
  assert.equal(syntax.detectLanguage('Dockerfile'), 'dockerfile');
  assert.equal(syntax.detectLanguage('config/application.yml'), 'yaml');
  assert.equal(syntax.detectLanguage('README.md'), 'markdown');
});

test('highlights ARXML tags, attributes and values without injecting markup', () => {
  const result = syntax.render('<AR-PACKAGE UUID="abc"><SHORT-NAME>Body</SHORT-NAME><!-- note --></AR-PACKAGE>', 'body.arxml');
  assert.equal(result.language, 'xml');
  assert.match(result.html, /syntax-tag">AR-PACKAGE/);
  assert.match(result.html, /syntax-attribute">UUID/);
  assert.match(result.html, /syntax-value">&quot;abc&quot;/);
  assert.match(result.html, /syntax-comment/);
  assert.doesNotMatch(result.html, /<AR-PACKAGE/);
});

test('highlights programming tokens and escapes unsafe input', () => {
  const result = syntax.render('const value = "<script>"; // safe\nfunction run() { return 42; }', 'main.js');
  assert.match(result.html, /syntax-keyword">const/);
  assert.match(result.html, /syntax-function">run/);
  assert.match(result.html, /syntax-number">42/);
  assert.match(result.html, /&lt;script&gt;/);
  assert.doesNotMatch(result.html, /<script>/);
});
