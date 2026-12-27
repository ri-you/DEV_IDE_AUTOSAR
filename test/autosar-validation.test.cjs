/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAutosarProject } = require('../src/core/autosar-validation.cjs');

const wrap = (body, schema = 'AUTOSAR_4-3-1.xsd') => `<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 ${schema}"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME><ELEMENTS>${body}</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;

test('engineering check resolves cross-file references and repeated package fragments', () => {
  const report = validateAutosarProject([
    { path: 'types.arxml', text: wrap('<SENDER-RECEIVER-INTERFACE><SHORT-NAME>Speed_I</SHORT-NAME></SENDER-RECEIVER-INTERFACE>') },
    { path: 'components.arxml', text: wrap('<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>Display</SHORT-NAME><PORTS><R-PORT-PROTOTYPE><SHORT-NAME>SpeedIn</SHORT-NAME><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Demo/Speed_I</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE></PORTS></APPLICATION-SW-COMPONENT-TYPE>') }
  ]);
  assert.deepEqual(report.counts, { errors: 0, warnings: 0 });
  assert.deepEqual(report.schema, ['AUTOSAR_4-3-1.xsd']);
});

test('engineering check reports missing, duplicate, incompatible and inconsistent schema with source location', () => {
  const report = validateAutosarProject([
    { path: 'types.arxml', text: wrap('<SW-BASE-TYPE><SHORT-NAME>Speed_I</SHORT-NAME></SW-BASE-TYPE>') },
    { path: 'components.arxml', text: wrap('<SW-BASE-TYPE><SHORT-NAME>Speed_I</SHORT-NAME></SW-BASE-TYPE><APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>Display</SHORT-NAME><PORTS><R-PORT-PROTOTYPE><SHORT-NAME>SpeedIn</SHORT-NAME>\n<REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/Demo/Speed_I</REQUIRED-INTERFACE-TREF><TYPE-TREF DEST="SW-BASE-TYPE">/Demo/Missing</TYPE-TREF></R-PORT-PROTOTYPE></PORTS></APPLICATION-SW-COMPONENT-TYPE>', 'AUTOSAR_4-4-0.xsd') }
  ]);
  assert.ok(report.issues.some(item => item.code === 'duplicate' && item.file === 'components.arxml'));
  assert.ok(report.issues.some(item => item.code === 'reference-type' && item.target === '/Demo/Speed_I' && item.line >= 2));
  assert.ok(report.issues.some(item => item.code === 'missing-reference' && item.target === '/Demo/Missing'));
  assert.ok(report.issues.some(item => item.code === 'schema-version'));
});

test('engineering check rejects malformed XML without trusting partial model paths', () => {
  const report = validateAutosarProject([{ path: 'broken.arxml', text: '<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME></AR-PACKAGES></AUTOSAR>' }]);
  assert.ok(report.issues.some(item => item.code === 'xml-syntax' && item.file === 'broken.arxml'));
  assert.equal(report.counts.errors > 0, true);
});
