/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Project } = require('../src/core/project.cjs');
const { analyzeAutosar, parseAutosarFiles, classifyPlatform, detectToolProfile, saveAutosarWorkspace, loadAutosarWorkspace, updateAutosarNode, renderWorkspaceArxml, validateWorkspace } = require('../src/core/autosar.cjs');

const arxml = `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0"><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME><ELEMENTS>
<SENDER-RECEIVER-INTERFACE><SHORT-NAME>VehicleSpeed_I</SHORT-NAME></SENDER-RECEIVER-INTERFACE>
<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>SpeedSensor</SHORT-NAME><PORTS><P-PORT-PROTOTYPE><SHORT-NAME>SpeedOut</SHORT-NAME><PROVIDED-INTERFACE-TREF>/Demo/VehicleSpeed_I</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE></PORTS></APPLICATION-SW-COMPONENT-TYPE>
<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>Dashboard</SHORT-NAME><PORTS><R-PORT-PROTOTYPE><SHORT-NAME>SpeedIn</SHORT-NAME><REQUIRED-INTERFACE-TREF>/Demo/VehicleSpeed_I</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE></PORTS></APPLICATION-SW-COMPONENT-TYPE>
<COMPOSITION-SW-COMPONENT-TYPE><SHORT-NAME>Vehicle</SHORT-NAME><COMPONENTS>
<SW-COMPONENT-PROTOTYPE><SHORT-NAME>SensorInstance</SHORT-NAME><TYPE-TREF>/Demo/SpeedSensor</TYPE-TREF></SW-COMPONENT-PROTOTYPE>
<SW-COMPONENT-PROTOTYPE><SHORT-NAME>DashboardInstance</SHORT-NAME><TYPE-TREF>/Demo/Dashboard</TYPE-TREF></SW-COMPONENT-PROTOTYPE></COMPONENTS><CONNECTORS>
<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>SpeedConnection</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF>/Demo/Vehicle/SensorInstance</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF>/Demo/SpeedSensor/SpeedOut</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF>/Demo/Vehicle/DashboardInstance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF>/Demo/Dashboard/SpeedIn</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>
</CONNECTORS></COMPOSITION-SW-COMPONENT-TYPE></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;

test('AUTOSAR parser maps SWCs, ports, interfaces and assembly connectors', () => {
  const result = parseAutosarFiles([{ path: 'system/demo.arxml', text: arxml }]);
  assert.deepEqual(result.stats, { files: 1, swcs: 3, ports: 2, interfaces: 1, dataElements: 0, dataTypes: 0, connectors: 1 });
  assert.equal(result.platform.kind, 'CP');
  assert.ok(result.nodes.some(node => node.type === 'swc' && node.label === 'SpeedSensor'));
  assert.ok(result.nodes.some(node => node.type === 'port' && node.label === 'SpeedOut' && node.details.direction === 'provided'));
  assert.ok(result.edges.some(edge => edge.type === 'connector' && edge.label === 'SpeedConnection'));
  assert.deepEqual(result.warnings, []);
});

test('AUTOSAR graph nodes edit names and references at their exact XML location', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'autosar-node-edit-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const xml = arxml.replace('<SENDER-RECEIVER-INTERFACE><SHORT-NAME>VehicleSpeed_I</SHORT-NAME></SENDER-RECEIVER-INTERFACE>', '<SENDER-RECEIVER-INTERFACE><SHORT-NAME>VehicleSpeed_I</SHORT-NAME></SENDER-RECEIVER-INTERFACE><SENDER-RECEIVER-INTERFACE><SHORT-NAME>BackupSpeed_I</SHORT-NAME></SENDER-RECEIVER-INTERFACE>');
  await fs.writeFile(path.join(root, 'system.arxml'), xml);
  const project = new Project(root); await project.scan();
  let analysis = analyzeAutosar(project);
  const interfaceNode = analysis.nodes.find(node => node.type === 'interface' && node.label === 'VehicleSpeed_I');
  await updateAutosarNode(project, analysis, interfaceNode.id, { shortName: 'RoadSpeed_I' });
  await project.scan();
  let saved = await fs.readFile(path.join(root, 'system.arxml'), 'utf8');
  assert.match(saved, /<SHORT-NAME>RoadSpeed_I<\/SHORT-NAME>/);
  assert.match(saved, /\/Demo\/RoadSpeed_I<\/PROVIDED-INTERFACE-TREF>/);
  analysis = analyzeAutosar(project);
  const port = analysis.nodes.find(node => node.type === 'port' && node.label === 'SpeedOut');
  await updateAutosarNode(project, analysis, port.id, { shortName: 'RoadSpeedOut', interfaceRef: '/Demo/BackupSpeed_I' });
  await project.scan(); saved = await fs.readFile(path.join(root, 'system.arxml'), 'utf8');
  assert.match(saved, /<SHORT-NAME>RoadSpeedOut<\/SHORT-NAME><PROVIDED-INTERFACE-TREF>\/Demo\/BackupSpeed_I/);
  assert.equal(analyzeAutosar(project).nodes.find(node => node.type === 'port' && node.label === 'RoadSpeedOut').details.interfaceRef, '/Demo/BackupSpeed_I');
});

test('AUTOSAR reference fields expose real project paths as select options', () => {
  const typed = `<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>DataTypes</SHORT-NAME><ELEMENTS>
  <APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>Speed_T</SHORT-NAME></APPLICATION-PRIMITIVE-DATA-TYPE>
  <APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>BackupSpeed_T</SHORT-NAME></APPLICATION-PRIMITIVE-DATA-TYPE>
  <SENDER-RECEIVER-INTERFACE><SHORT-NAME>Speed_I</SHORT-NAME><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Speed</SHORT-NAME><TYPE-TREF DEST="APPLICATION-DATA-TYPE">/DataTypes/Speed_T</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>
  </ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;
  const analysis = parseAutosarFiles([{ path: 'typed.arxml', text: typed }]);
  const member = analysis.nodes.find(node => node.type === 'dataElement' && node.label === 'Speed');
  const field = member.edit.fields.find(item => item.key === 'typeRef');
  assert.equal(field.input, 'reference');
  assert.deepEqual(field.options.map(option => option.value), ['/DataTypes/BackupSpeed_T', '/DataTypes/Speed_T']);
  assert.equal(analysis.nodes.find(node => node.label === 'BackupSpeed_T').referencePath, '/DataTypes/BackupSpeed_T');
});

test('parsed AUTOSAR scalar values are editable while references remain selects', async t => {
  const editable = `<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME><ELEMENTS>
  <SW-BASE-TYPE><SHORT-NAME>uint16</SHORT-NAME><BASE-TYPE-SIZE>16</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING></SW-BASE-TYPE>
  <SENDER-RECEIVER-INTERFACE><SHORT-NAME>Editable_I</SHORT-NAME><IS-SERVICE>false</IS-SERVICE></SENDER-RECEIVER-INTERFACE>
  <APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>EditableSwc</SHORT-NAME><CATEGORY>APPLICATION</CATEGORY></APPLICATION-SW-COMPONENT-TYPE>
  </ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'autosar-values-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'editable.arxml'), editable);
  const project = new Project(root); await project.scan();
  let analysis = analyzeAutosar(project);
  const component = analysis.nodes.find(node => node.label === 'EditableSwc');
  const baseType = analysis.nodes.find(node => node.label === 'uint16');
  const iface = analysis.nodes.find(node => node.label === 'Editable_I');
  assert.equal(component.edit.fields.find(field => field.key === 'shortName').input, 'text');
  assert.equal(component.edit.fields.find(field => field.tag === 'CATEGORY').input, 'value');
  assert.equal(component.edit.fields.find(field => field.tag === 'CATEGORY').line, 4);
  assert.equal(baseType.edit.fields.find(field => field.tag === 'BASE-TYPE-SIZE').input, 'number');
  assert.deepEqual(iface.edit.fields.find(field => field.tag === 'IS-SERVICE').choices, ['true', 'false']);
  const categoryField = component.edit.fields.find(field => field.tag === 'CATEGORY');
  await updateAutosarNode(project, analysis, component.id, { [categoryField.key]: 'SERVICE' });
  await project.scan();
  assert.match(await fs.readFile(path.join(root, 'editable.arxml'), 'utf8'), /<CATEGORY>SERVICE<\/CATEGORY>/);
});

test('port component, direction and abbreviation are editable structural fields', async t => {
  const movable = `<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME><ELEMENTS>
  <SENDER-RECEIVER-INTERFACE><SHORT-NAME>Signal_I</SHORT-NAME></SENDER-RECEIVER-INTERFACE>
  <APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>SourceSwc</SHORT-NAME><PORTS><P-PORT-PROTOTYPE><SHORT-NAME>SignalPort</SHORT-NAME><PROVIDED-INTERFACE-TREF>/Demo/Signal_I</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE></PORTS></APPLICATION-SW-COMPONENT-TYPE>
  <APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>TargetSwc</SHORT-NAME></APPLICATION-SW-COMPONENT-TYPE>
  </ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'autosar-port-structure-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'ports.arxml'), movable);
  const project = new Project(root); await project.scan();
  let analysis = analyzeAutosar(project), port = analysis.nodes.find(node => node.label === 'SignalPort');
  assert.deepEqual(port.edit.fields.find(field => field.key === 'component').choices, ['SourceSwc', 'TargetSwc']);
  assert.deepEqual(port.edit.fields.find(field => field.key === 'direction').choices, ['provided', 'required', 'provided-required']);
  assert.deepEqual(port.edit.fields.find(field => field.key === 'abbreviation').choices, ['P', 'R', 'PR']);
  assert.equal(port.edit.fields.find(field => field.key === 'component').line, port.line);
  await updateAutosarNode(project, analysis, port.id, { direction: 'required' }); await project.scan();
  let saved = await fs.readFile(path.join(root, 'ports.arxml'), 'utf8');
  assert.match(saved, /<R-PORT-PROTOTYPE>[\s\S]*<REQUIRED-INTERFACE-TREF>\/Demo\/Signal_I<\/REQUIRED-INTERFACE-TREF>[\s\S]*<\/R-PORT-PROTOTYPE>/);
  analysis = analyzeAutosar(project); port = analysis.nodes.find(node => node.label === 'SignalPort');
  assert.equal(port.details.abbreviation, 'R');
  await updateAutosarNode(project, analysis, port.id, { abbreviation: 'PR', component: 'TargetSwc' }); await project.scan();
  saved = await fs.readFile(path.join(root, 'ports.arxml'), 'utf8');
  const sourceBody = saved.match(/<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>SourceSwc<\/SHORT-NAME>([\s\S]*?)<\/APPLICATION-SW-COMPONENT-TYPE>/)[1];
  const targetBody = saved.match(/<APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>TargetSwc<\/SHORT-NAME>([\s\S]*?)<\/APPLICATION-SW-COMPONENT-TYPE>/)[1];
  assert.doesNotMatch(sourceBody, /SignalPort/);
  assert.match(targetBody, /<PR-PORT-PROTOTYPE>[\s\S]*<PROVIDED-REQUIRED-INTERFACE-TREF>\/Demo\/Signal_I/);
  const moved = analyzeAutosar(project).nodes.find(node => node.label === 'SignalPort');
  assert.equal(moved.details.component, 'TargetSwc'); assert.equal(moved.details.direction, 'provided-required'); assert.equal(moved.details.abbreviation, 'PR');
});

test('unresolved AUTOSAR references remain visible and are marked for the UI', () => {
  const broken = `<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME><ELEMENTS>
  <SENDER-RECEIVER-INTERFACE><SHORT-NAME>Broken_I</SHORT-NAME><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>MissingValue</SHORT-NAME><TYPE-TREF DEST="APPLICATION-DATA-TYPE">/Missing/Unknown_T</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>
  <APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>BrokenSwc</SHORT-NAME><PORTS><R-PORT-PROTOTYPE><SHORT-NAME>MissingPort</SHORT-NAME><REQUIRED-INTERFACE-TREF>/Missing/Unknown_I</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE></PORTS></APPLICATION-SW-COMPONENT-TYPE>
  </ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;
  const analysis = parseAutosarFiles([{ path: 'broken.arxml', text: broken }]);
  const port = analysis.nodes.find(node => node.label === 'MissingPort');
  const member = analysis.nodes.find(node => node.label === 'MissingValue');
  const interfaceRef = port.edit.fields.find(field => field.key === 'interfaceRef');
  const typeRef = member.edit.fields.find(field => field.key === 'typeRef');
  assert.equal(interfaceRef.unresolved, true);
  assert.equal(typeRef.unresolved, true);
  assert.equal(interfaceRef.options.find(option => option.value === '/Missing/Unknown_I').unresolved, true);
  assert.equal(typeRef.options.find(option => option.value === '/Missing/Unknown_T').unresolved, true);
  assert.ok(analysis.nodes.some(node => node.type === 'interface' && node.referencePath === '/Missing/Unknown_I' && node.unresolved));
  assert.ok(analysis.nodes.some(node => node.type === 'dataType' && node.referencePath === '/Missing/Unknown_T' && node.unresolved));
  assert.ok(analysis.edges.some(edge => edge.from === port.id && edge.type === 'interface' && edge.unresolved));
  assert.ok(analysis.edges.some(edge => edge.from === member.id && edge.type === 'data-type' && edge.unresolved));
  assert.ok(analysis.warnings.some(warning => warning.includes('/Missing/Unknown_I')));
  assert.ok(analysis.warnings.some(warning => warning.includes('/Missing/Unknown_T')));
});

test('all recognized REF and TREF associations become validated reference fields', () => {
  const linked = `<AUTOSAR><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Demo</SHORT-NAME><ELEMENTS>
  <APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>Child</SHORT-NAME></APPLICATION-SW-COMPONENT-TYPE>
  <COMPOSITION-SW-COMPONENT-TYPE><SHORT-NAME>Root</SHORT-NAME><COMPONENTS><SW-COMPONENT-PROTOTYPE><SHORT-NAME>ChildInstance</SHORT-NAME><TYPE-TREF DEST="APPLICATION-SW-COMPONENT-TYPE">/Demo/Child</TYPE-TREF></SW-COMPONENT-PROTOTYPE></COMPONENTS></COMPOSITION-SW-COMPONENT-TYPE>
  </ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>`;
  const analysis = parseAutosarFiles([{ path: 'linked.arxml', text: linked }]);
  const root = analysis.nodes.find(node => node.type === 'swc' && node.label === 'Root');
  const reference = root.edit.fields.find(field => field.tag === 'TYPE-TREF');
  assert.equal(reference.input, 'reference');
  assert.equal(reference.target, 'swc');
  assert.equal(root.details[reference.key], '/Demo/Child');
});

test('managed dictionary supports standard CP interface families and AP service members', () => {
  const entries = [
    { id: 'mode', kind: 'interface', name: 'Mode_I', package: 'Interfaces', variant: 'mode-switch', member: 'CurrentMode', reference: '/Types/VehicleMode' },
    { id: 'parameter', kind: 'interface', name: 'Calibration_I', package: 'Interfaces', variant: 'parameter', member: 'Gain', reference: '/Types/Gain_T', isService: true },
    { id: 'trigger', kind: 'interface', name: 'Wakeup_I', package: 'Interfaces', variant: 'trigger', member: 'Wakeup' },
    { id: 'nv', kind: 'interface', name: 'Nv_I', package: 'Interfaces', variant: 'nv-data', member: 'StoredValue', reference: '/Types/Stored_T' },
    { id: 'service', kind: 'interface', name: 'Diagnostics_S', package: 'Interfaces', variant: 'service', memberKind: 'field', member: 'Status', reference: '/Types/Status_T', majorVersion: 2, minorVersion: 3, fieldAccess: 'getter-setter-notifier' }
  ];
  const xml = renderWorkspaceArxml({ profile: 'standard', entries: validateWorkspace({ entries }).entries });
  assert.match(xml, /MODE-SWITCH-INTERFACE/);
  assert.match(xml, /PARAMETER-INTERFACE/);
  assert.match(xml, /TRIGGER-INTERFACE/);
  assert.match(xml, /NV-DATA-INTERFACE/);
  assert.match(xml, /<FIELDS><FIELD>/);
  assert.match(xml, /<IS-SERVICE>true<\/IS-SERVICE>/);
  assert.match(xml, /<MAJOR-VERSION>2<\/MAJOR-VERSION>/);
  assert.match(xml, /<MINOR-VERSION>3<\/MINOR-VERSION>/);
  assert.match(xml, /<HAS-SETTER>true<\/HAS-SETTER>/);
});

test('managed dictionary generates explicit Classic and Adaptive SWCs with owned ports', () => {
  const entries = validateWorkspace({ entries: [
    { id: 'cp-swc', kind: 'swc', name: 'VehicleControl', package: 'Components', variant: 'application', platform: 'CP' },
    { id: 'ap-swc', kind: 'swc', name: 'CloudGateway', package: 'AdaptiveComponents', variant: 'adaptive-application', platform: 'AP' },
    { id: 'interface', kind: 'interface', name: 'Speed_I', package: 'Interfaces', variant: 'sender-receiver', member: 'Speed' },
    { id: 'port', kind: 'port', name: 'SpeedOut', package: 'Components', variant: 'provided', platform: 'CP', owner: 'VehicleControl', reference: '/LocalCodeStudio/Interfaces/Speed_I' }
  ] }).entries;
  const xml = renderWorkspaceArxml({ profile: 'standard', entries });
  assert.equal((xml.match(/<SHORT-NAME>VehicleControl<\/SHORT-NAME>/g) || []).length, 1);
  assert.match(xml, /<APPLICATION-SW-COMPONENT-TYPE>[\s\S]*?<SHORT-NAME>VehicleControl<\/SHORT-NAME>[\s\S]*?<P-PORT-PROTOTYPE><SHORT-NAME>SpeedOut<\/SHORT-NAME><PROVIDED-INTERFACE-TREF>\/LocalCodeStudio\/Interfaces\/Speed_I<\/PROVIDED-INTERFACE-TREF><\/P-PORT-PROTOTYPE>/);
  assert.match(xml, /<ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE>\s*<SHORT-NAME>CloudGateway<\/SHORT-NAME>\s*<\/ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE>/);
  const analysis = parseAutosarFiles([{ path: 'LocalCodeStudio.autosar.arxml', text: xml }]);
  assert.ok(analysis.nodes.some(node => node.type === 'swc' && node.label === 'VehicleControl'));
  assert.ok(analysis.nodes.some(node => node.type === 'swc' && node.label === 'CloudGateway'));
  assert.ok(analysis.nodes.some(node => node.type === 'port' && node.label === 'SpeedOut' && node.details.component === 'VehicleControl'));
});

test('AUTOSAR platform detection distinguishes CP, AP and mixed models from model elements', () => {
  assert.equal(classifyPlatform('<AUTOSAR><RUNNABLE-ENTITY/><SENDER-RECEIVER-INTERFACE/></AUTOSAR>').kind, 'CP');
  assert.equal(classifyPlatform('<AUTOSAR><ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE/><SERVICE-INTERFACE/></AUTOSAR>').kind, 'AP');
  assert.equal(classifyPlatform('<AUTOSAR><RUNNABLE-ENTITY/><SERVICE-INTERFACE/></AUTOSAR>').kind, 'MIXED');
  assert.equal(classifyPlatform('<AUTOSAR><AR-PACKAGES/></AUTOSAR>').kind, 'UNKNOWN');
});

test('AUTOSAR tool profile detects Vector and EB exports and respects a manual selection', () => {
  const vectorFile = { path: 'vector/system.arxml', text: '<AUTOSAR><ADMIN-DATA><SDG GID="MICROSAR">DaVinci Configurator</SDG></ADMIN-DATA></AUTOSAR>' };
  const ebFile = { path: 'eb/system.arxml', text: '<AUTOSAR><ADMIN-DATA><SDG GID="EB_TRESOS">Elektrobit</SDG></ADMIN-DATA></AUTOSAR>' };
  assert.equal(detectToolProfile([vectorFile]).detected, 'vector');
  assert.equal(parseAutosarFiles([vectorFile]).toolProfile.active, 'vector');
  assert.equal(parseAutosarFiles([ebFile]).toolProfile.active, 'eb');
  const manual = parseAutosarFiles([vectorFile], 'standard');
  assert.equal(manual.toolProfile.requested, 'standard');
  assert.equal(manual.toolProfile.active, 'standard');
  const mixed = parseAutosarFiles([vectorFile, ebFile]);
  assert.equal(mixed.toolProfile.detected, 'mixed');
  assert.equal(mixed.toolProfile.active, 'standard');
  assert.match(mixed.warnings[0], /同时检测到 Vector 和 EB/);
});

test('AUTOSAR project platform configuration can override detected CP/AP presentation', () => {
  const forced = parseAutosarFiles([{ path: 'cp.arxml', text: arxml }], 'standard', 'AP');
  assert.equal(forced.platform.detected, 'CP');
  assert.equal(forced.platform.kind, 'AP');
  assert.equal(forced.platform.configured, true);
});

test('managed data dictionary generates ARXML and joins types, interfaces and CP/AP ports into the project graph', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'autosar-dictionary-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = new Project(root); await project.scan();
  const model = { profile: 'vector', entries: [
    { id: 'base', kind: 'base-type', name: 'uint16', package: 'DataTypes', bitLength: 16 },
    { id: 'impl', kind: 'implementation-data-type', name: 'SpeedImpl_T', package: 'DataTypes', variant: 'value', reference: '/LocalCodeStudio/uint16' },
    { id: 'app', kind: 'application-data-type', name: 'VehicleSpeed_T', package: 'DataTypes', variant: 'primitive' },
    { id: 'sr', kind: 'interface', name: 'VehicleSpeed_I', package: 'Interfaces', variant: 'sender-receiver', member: 'VehicleSpeed', reference: '/LocalCodeStudio/VehicleSpeed_T' },
    { id: 'service', kind: 'interface', name: 'Diagnostics_S', package: 'Interfaces', variant: 'service', member: 'StatusChanged', reference: '/LocalCodeStudio/SpeedImpl_T' },
    { id: 'cp-port', kind: 'port', name: 'SpeedOut', package: 'Components', platform: 'CP', owner: 'SpeedSensor', variant: 'provided', reference: '/LocalCodeStudio/VehicleSpeed_I' },
    { id: 'ap-port', kind: 'port', name: 'DiagnosticsIn', package: 'Components', platform: 'AP', owner: 'DiagnosticsApp', variant: 'required', reference: '/LocalCodeStudio/Diagnostics_S' }
  ] };
  const saved = await saveAutosarWorkspace(project, model);
  assert.equal(saved.workspace.entries.length, 7);
  assert.equal(saved.workspace.profile, 'vector');
  assert.deepEqual((await loadAutosarWorkspace(project)).entries, saved.workspace.entries);
  assert.equal(saved.analysis.platform.kind, 'MIXED');
  assert.equal(saved.analysis.stats.dataTypes, 3);
  assert.equal(saved.analysis.stats.dataElements, 2);
  assert.equal(saved.analysis.stats.ports, 2);
  assert.ok(saved.analysis.edges.some(edge => edge.type === 'data-type'));
  const xml = await fs.readFile(path.join(root, 'LocalCodeStudio.autosar.arxml'), 'utf8');
  assert.match(xml, /ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE/);
  assert.match(xml, /PROVIDED-INTERFACE-TREF/);
  assert.match(xml, /compatibility profile: Vector DaVinci/);
});

test('project indexes .arxml files and AUTOSAR analysis supports file filtering', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'autosar-project-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'one.arxml'), arxml);
  await fs.writeFile(path.join(root, 'two.arxml'), '<AUTOSAR><AR-PACKAGES/></AUTOSAR>');
  const project = new Project(root); const info = await project.scan();
  assert.deepEqual(info.files.map(file => file.path).sort(), ['one.arxml', 'two.arxml']);
  assert.equal(analyzeAutosar(project, ['one.arxml']).stats.swcs, 3);
  assert.throws(() => analyzeAutosar(project, ['missing.arxml']), /未索引/);
});
