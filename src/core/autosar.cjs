/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const { ChangeManager } = require('./changes.cjs');
const { validateAutosarProject } = require('./autosar-validation.cjs');

const COMPONENT_TAGS = ['APPLICATION-SW-COMPONENT-TYPE', 'ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE', 'COMPOSITION-SW-COMPONENT-TYPE', 'SERVICE-SW-COMPONENT-TYPE', 'ECU-ABSTRACTION-SW-COMPONENT-TYPE', 'COMPLEX-DEVICE-DRIVER-SW-COMPONENT-TYPE', 'SENSOR-ACTUATOR-SW-COMPONENT-TYPE', 'PARAMETER-SW-COMPONENT-TYPE', 'NV-BLOCK-SW-COMPONENT-TYPE'];
const INTERFACE_TAGS = ['SENDER-RECEIVER-INTERFACE', 'CLIENT-SERVER-INTERFACE', 'MODE-SWITCH-INTERFACE', 'PARAMETER-INTERFACE', 'TRIGGER-INTERFACE', 'NV-DATA-INTERFACE', 'SERVICE-INTERFACE'];
const DATA_TYPE_TAGS = ['APPLICATION-PRIMITIVE-DATA-TYPE', 'APPLICATION-RECORD-DATA-TYPE', 'APPLICATION-ARRAY-DATA-TYPE', 'APPLICATION-DEFERRED-DATA-TYPE', 'IMPLEMENTATION-DATA-TYPE', 'SW-BASE-TYPE', 'MODE-DECLARATION-GROUP', 'COMPU-METHOD', 'DATA-CONSTR', 'UNIT'];
const PORT_TAGS = [['P-PORT-PROTOTYPE', 'provided', 'P'], ['R-PORT-PROTOTYPE', 'required', 'R'], ['PR-PORT-PROTOTYPE', 'provided-required', 'PR']];
const SWC_VARIANT_TAGS = { application: 'APPLICATION-SW-COMPONENT-TYPE', composition: 'COMPOSITION-SW-COMPONENT-TYPE', service: 'SERVICE-SW-COMPONENT-TYPE', 'ecu-abstraction': 'ECU-ABSTRACTION-SW-COMPONENT-TYPE', 'complex-device-driver': 'COMPLEX-DEVICE-DRIVER-SW-COMPONENT-TYPE', 'sensor-actuator': 'SENSOR-ACTUATOR-SW-COMPONENT-TYPE', 'adaptive-application': 'ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE' };
const CP_MARKERS = ['RTE-EVENT', 'RUNNABLE-ENTITY', 'SWC-BSW-MAPPING', 'SENDER-RECEIVER-INTERFACE', 'CLIENT-SERVER-INTERFACE', 'MODE-SWITCH-INTERFACE'];
const AP_MARKERS = ['ADAPTIVE-APPLICATION-SW-COMPONENT-TYPE', 'SERVICE-INTERFACE', 'SERVICE-INSTANCE-TO-PORT-PROTOTYPE-MAPPING', 'SOMEIP-SERVICE-INTERFACE-DEPLOYMENT', 'EXECUTABLE', 'PROCESS'];
const WORKSPACE_FILE = 'LocalCodeStudio.autosar.arxml', WORKSPACE_MODEL_FILE = '.local-code-autosar.json';
const TOOL_PROFILE_LABELS = { standard: '标准 AUTOSAR', vector: 'Vector DaVinci', eb: 'EB tresos' };
const TOOL_PROFILE_MARKERS = {
  vector: [['MICROSAR', /\bMICROSAR\b/i], ['DaVinci', /\bDA\s*VINCI\b/i], ['Vector', /\bVECTOR(?:-INFORMATIK)?\b/i]],
  eb: [['EB tresos', /\b(?:EB[ _-]?)?TRESOS\b/i], ['Elektrobit', /\bELEKTROBIT\b/i], ['EB namespace', /(?:^|[\s"'=\/>])EB(?:[_/-]|$)/im]]
};
const normalizeToolProfile = profile => ['auto', 'standard', 'vector', 'eb'].includes(profile) ? profile : 'auto';

const localName = ref => String(ref || '').split('/').filter(Boolean).at(-1) || '';
function decodeXml(input) { return String(input || '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|lt|gt|amp|quot|apos);/gi, (entity, hex, decimal) => hex ? String.fromCodePoint(parseInt(hex, 16)) : decimal ? String.fromCodePoint(parseInt(decimal, 10)) : ({ '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&apos;': "'" })[entity.toLowerCase()] || entity); }
const encodeXml = input => String(input || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
function packageReferenceAt(xml, index, name) {
  const packages = [], prefix = xml.slice(0, Math.max(0, index));
  const tokens = /<\/?(?:(?:[\w.-]+):)?AR-PACKAGE(?=\s|>)[^>]*>|<(?:(?:[\w.-]+):)?SHORT-NAME(?:\s[^>]*)?>([\s\S]*?)<\/(?:(?:[\w.-]+):)?SHORT-NAME\s*>/gi;
  for (const match of prefix.matchAll(tokens)) {
    if (/^<\//.test(match[0])) packages.pop();
    else if (/^<(?:(?:[\w.-]+):)?AR-PACKAGE/i.test(match[0])) packages.push('');
    else if (packages.length && !packages.at(-1)) packages[packages.length - 1] = decodeXml(match[1].replace(/<[^>]+>/g, '').trim());
  }
  return `/${[...packages.filter(Boolean), name].join('/')}`;
}
function blocks(xml, tag) { const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return [...xml.matchAll(new RegExp(`<(?:(?:[\\w.-]+):)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${escaped}\\s*>`, 'gi'))].map((match, ordinal) => ({ body: match[1], index: match.index, length: match[0].length, bodyIndex: match.index + match[0].indexOf(match[1]), ordinal })); }
function value(xml, tag) { const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), match = xml.match(new RegExp(`<(?:(?:[\\w.-]+):)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${escaped}\\s*>`, 'i')); return match ? decodeXml(match[1].replace(/<[^>]+>/g, '').trim()) : ''; }
function firstValue(xml, tags) { for (const tag of tags) { const found = value(xml, tag); if (found) return found; } return ''; }
function firstTaggedValue(xml, tags) { for (const tag of tags) { const found = value(xml, tag); if (found) return { tag, value: found }; } return { tag: '', value: '' }; }
function referenceElements(xml) {
  const pattern = /<(?:(?:[\w.-]+):)?([A-Z][A-Z0-9-]*(?:-TREF|-REF))(\s[^>]*)?>([\s\S]*?)<\/(?:(?:[\w.-]+):)?\1\s*>/gi;
  const counts = new Map();
  return [...xml.matchAll(pattern)].map(match => { const tag = match[1].toUpperCase(), ordinal = counts.get(tag) || 0; counts.set(tag, ordinal + 1); return { tag, ordinal, index: match.index, value: decodeXml(match[3].replace(/<[^>]+>/g, '').trim()), destination: match[2]?.match(/\bDEST\s*=\s*["']([^"']+)["']/i)?.[1] || '' }; }).filter(item => item.value.startsWith('/'));
}
function scalarElements(xml) {
  const pattern = /<(?:(?:[\w.-]+):)?([A-Z][A-Z0-9-]*)(?:\s[^>]*)?>([^<]*)<\/(?:(?:[\w.-]+):)?\1\s*>/gi, counts = new Map();
  return [...xml.matchAll(pattern)].map(match => { const tag = match[1].toUpperCase(), ordinal = counts.get(tag) || 0; counts.set(tag, ordinal + 1); return { tag, ordinal, index: match.index, value: decodeXml(match[2].trim()) }; }).filter(item => item.value !== '');
}
function referenceTarget(tag, destination = '') {
  if (/SW-COMPONENT/.test(destination)) return 'swc';
  if (/INTERFACE/.test(destination)) return 'interface';
  if (/PORT/.test(destination)) return 'port';
  if (/DATA-TYPE|BASE-TYPE|MODE-DECLARATION-GROUP|UNIT|COMPU-METHOD|DATA-CONSTR/.test(destination)) return 'dataType';
  if (/INTERFACE/.test(tag)) return 'interface';
  if (/PORT/.test(tag)) return 'port';
  if (/COMPONENT/.test(tag)) return 'swc';
  if (/DATA-ELEMENT|VARIABLE-DATA|OPERATION|FIELD|TRIGGER/.test(tag)) return 'dataElement';
  if (tag === 'TYPE-TREF' && !destination) return 'any';
  if (/TYPE|BASE-TYPE|UNIT|COMPU-METHOD|DATA-CONSTR|MODE-DECLARATION-GROUP/.test(tag)) return 'dataType';
  return 'any';
}
const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const kindLabel = tag => tag.replace(/-SW-COMPONENT-TYPE$/, '').replaceAll('-', ' ').toLowerCase().replace(/(^| )\w/g, character => character.toUpperCase());
const hasTag = (xml, tag) => new RegExp(`<(?:(?:[\\w.-]+):)?${tag}(?:\\s|/?>)`, 'i').test(xml);
function classifyPlatform(xml) {
  const cp = CP_MARKERS.filter(tag => hasTag(xml, tag)), ap = AP_MARKERS.filter(tag => hasTag(xml, tag));
  const kind = cp.length && ap.length ? 'MIXED' : ap.length ? 'AP' : cp.length ? 'CP' : 'UNKNOWN';
  return { kind, confidence: kind === 'UNKNOWN' ? 'low' : Math.max(cp.length, ap.length) >= 2 ? 'high' : 'medium', cpScore: cp.length, apScore: ap.length, evidence: { CP: cp, AP: ap } };
}

function detectToolProfile(files) {
  const evidence = { vector: [], eb: [] };
  for (const file of files) for (const [profile, markers] of Object.entries(TOOL_PROFILE_MARKERS)) for (const [marker, pattern] of markers) {
    if (pattern.test(file.text)) evidence[profile].push({ path: file.path, marker });
  }
  const hasVector = evidence.vector.length > 0, hasEb = evidence.eb.length > 0;
  const detected = hasVector && hasEb ? 'mixed' : hasVector ? 'vector' : hasEb ? 'eb' : 'standard';
  const count = evidence.vector.length + evidence.eb.length;
  return { detected, confidence: count >= 2 ? 'high' : count ? 'medium' : 'low', evidence };
}

function parseAutosarFiles(files, requestedProfile = 'auto', requestedPlatform = 'auto') {
  requestedProfile = normalizeToolProfile(requestedProfile);
  const profileDetection = detectToolProfile(files);
  const activeProfile = requestedProfile === 'auto' ? (profileDetection.detected === 'mixed' ? 'standard' : profileDetection.detected) : requestedProfile;
  const toolProfile = { requested: requestedProfile, active: activeProfile, detected: profileDetection.detected, label: TOOL_PROFILE_LABELS[activeProfile], confidence: profileDetection.confidence, evidence: profileDetection.evidence };
  const nodes = [], edges = [], warnings = [], instances = new Map(), pendingTypes = [], pendingInterfaces = [], ports = [];
  const interfaces = new Map(), dataTypes = new Map(), add = node => nodes.find(item => item.id === node.id) || (nodes.push(node), node);
  const filePlatforms = [];
  for (const file of files) {
    const xml = file.text; filePlatforms.push({ path: file.path, ...classifyPlatform(xml) });
    if (!hasTag(xml, 'AUTOSAR')) warnings.push(`${file.path}：未找到 AUTOSAR 根元素，仍尝试解析。`);
    for (const tag of DATA_TYPE_TAGS) for (const block of blocks(xml, tag)) {
      const name = value(block.body, 'SHORT-NAME'); if (!name) continue;
      const category = value(block.body, 'CATEGORY'), details = { shortName: name, category: category || tag, baseTypeRef: value(block.body, 'BASE-TYPE-REF'), unitRef: value(block.body, 'UNIT-REF'), compuMethodRef: value(block.body, 'COMPU-METHOD-REF'), dataConstraintRef: value(block.body, 'DATA-CONSTR-REF') };
      const fields = [{ key: 'shortName', label: 'SHORT-NAME', tag: 'SHORT-NAME', input: 'text' }, ...(category ? [{ key: 'category', label: 'CATEGORY', tag: 'CATEGORY', input: 'value' }] : []), ...[['baseTypeRef', 'BASE-TYPE-REF', 'SW-BASE-TYPE'], ['unitRef', 'UNIT-REF', 'UNIT'], ['compuMethodRef', 'COMPU-METHOD-REF', 'COMPU-METHOD'], ['dataConstraintRef', 'DATA-CONSTR-REF', 'DATA-CONSTR']].filter(([key]) => details[key]).map(([key, fieldTag, targetKind]) => ({ key, label: fieldTag, tag: fieldTag, input: 'reference', target: 'dataType', targetKind }))];
      const node = add({ id: `datatype:${file.path}:${tag}:${block.ordinal}`, type: 'dataType', label: name, kind: tag, referencePath: packageReferenceAt(xml, block.index, name), source: file.path, line: lineAt(xml, block.index), details, edit: { locator: [{ tag, ordinal: block.ordinal }], fields } });
      if (!dataTypes.has(name)) dataTypes.set(name, node);
      for (const ref of [node.details.baseTypeRef, node.details.unitRef, node.details.compuMethodRef, node.details.dataConstraintRef]) if (ref) pendingTypes.push({ node, ref });
    }
    for (const tag of INTERFACE_TAGS) for (const block of blocks(xml, tag)) {
      const name = value(block.body, 'SHORT-NAME'); if (!name) continue;
      let node = interfaces.get(name);
      if (node?.inferred) Object.assign(node, { kind: tag, referencePath: packageReferenceAt(xml, block.index, name), source: file.path, line: lineAt(xml, block.index), inferred: false, details: { shortName: name, category: tag }, edit: { locator: [{ tag, ordinal: block.ordinal }], fields: [{ key: 'shortName', label: 'SHORT-NAME', tag: 'SHORT-NAME', input: 'text' }] } });
      else if (!node) { node = add({ id: `interface:${file.path}:${tag}:${block.ordinal}`, type: 'interface', label: name, kind: tag, referencePath: packageReferenceAt(xml, block.index, name), source: file.path, line: lineAt(xml, block.index), details: { shortName: name, category: tag }, edit: { locator: [{ tag, ordinal: block.ordinal }], fields: [{ key: 'shortName', label: 'SHORT-NAME', tag: 'SHORT-NAME', input: 'text' }] } }); interfaces.set(name, node); }
      const memberNames = [];
      for (const memberTag of ['VARIABLE-DATA-PROTOTYPE', 'CLIENT-SERVER-OPERATION', 'MODE-DECLARATION-GROUP-PROTOTYPE', 'PARAMETER-DATA-PROTOTYPE', 'TRIGGER', 'FIELD']) for (const member of blocks(block.body, memberTag)) {
        const memberName = value(member.body, 'SHORT-NAME'); if (!memberName) continue;
        const type = firstTaggedValue(member.body, ['TYPE-TREF', 'TYPE-REF']), typeRef = type.value, child = add({ id: `member:${node.id}:${memberTag}:${member.ordinal}`, type: 'dataElement', label: memberName, kind: memberTag, referencePath: `${node.referencePath}/${memberName}`, source: file.path, line: node.line + lineAt(block.body, member.index) - 1, details: { shortName: memberName, interface: name, typeRef }, edit: { locator: [{ tag, ordinal: block.ordinal }, { tag: memberTag, ordinal: member.ordinal }], fields: [{ key: 'shortName', label: 'SHORT-NAME', tag: 'SHORT-NAME', input: 'text' }, ...(typeRef ? [{ key: 'typeRef', label: type.tag, tag: type.tag, input: 'reference', target: 'dataType' }] : [])] } });
        memberNames.push(memberName); edges.push({ id: `member:${node.id}:${child.id}`, from: node.id, to: child.id, type: 'member', label: memberTag === 'CLIENT-SERVER-OPERATION' ? 'operation' : memberTag === 'FIELD' ? 'field' : 'data' }); if (typeRef) pendingTypes.push({ node: child, ref: typeRef });
      }
      node.details.members = memberNames.join(', ');
    }
    for (const tag of COMPONENT_TAGS) for (const block of blocks(xml, tag)) {
      const name = value(block.body, 'SHORT-NAME'); if (!name) continue;
      const component = add({ id: `swc:${file.path}:${tag}:${block.ordinal}`, type: 'swc', label: name, kind: tag, referencePath: packageReferenceAt(xml, block.index, name), source: file.path, line: lineAt(xml, block.index), details: { shortName: name, category: kindLabel(tag), platform: tag.startsWith('ADAPTIVE-') ? 'AP' : tag === 'APPLICATION-SW-COMPONENT-TYPE' ? 'CP' : '' }, edit: { locator: [{ tag, ordinal: block.ordinal }], fields: [{ key: 'shortName', label: 'SHORT-NAME', tag: 'SHORT-NAME', input: 'text' }] } });
      for (const [portTag, direction, abbreviation] of PORT_TAGS) for (const portBlock of blocks(block.body, portTag)) {
        const portName = value(portBlock.body, 'SHORT-NAME'); if (!portName) continue;
        const interfaceValue = firstTaggedValue(portBlock.body, ['PROVIDED-INTERFACE-TREF', 'REQUIRED-INTERFACE-TREF', 'PROVIDED-REQUIRED-INTERFACE-TREF']), interfaceRef = interfaceValue.value, port = add({ id: `port:${component.id}:${portTag}:${portBlock.ordinal}`, type: 'port', label: portName, kind: portTag, referencePath: `${component.referencePath}/${portName}`, source: file.path, line: component.line + lineAt(block.body, portBlock.index) - 1, details: { shortName: portName, direction, abbreviation, component: name, interfaceRef }, edit: { locator: [{ tag, ordinal: block.ordinal }, { tag: portTag, ordinal: portBlock.ordinal }], fields: [{ key: 'shortName', label: 'SHORT-NAME', tag: 'SHORT-NAME', input: 'text' }, ...(interfaceRef ? [{ key: 'interfaceRef', label: interfaceValue.tag, tag: interfaceValue.tag, input: 'reference', target: 'interface' }] : [])] } });
        ports.push(port); edges.push({ id: `owns:${component.id}:${port.id}`, from: component.id, to: port.id, type: 'owns', label: abbreviation });
        if (interfaceRef) pendingInterfaces.push({ node: port, ref: interfaceRef, direction });
      }
    }
    for (const prototype of blocks(xml, 'SW-COMPONENT-PROTOTYPE')) { const instance = value(prototype.body, 'SHORT-NAME'), typeRef = value(prototype.body, 'TYPE-TREF'); if (instance && typeRef) instances.set(instance, localName(typeRef)); }
  }
  const resolveReference = (type, reference, targetKind = '') => nodes.find(item => !item.inferred && (type === 'any' || item.type === type) && (!targetKind || item.kind === targetKind) && item.referencePath === reference) || null;
  const missingReference = (type, reference, source, line) => add({ id: `unresolved:${type}:${reference}`, type, label: localName(reference) || reference, kind: type === 'interface' ? 'UNRESOLVED-INTERFACE' : 'UNRESOLVED-DATA-TYPE', referencePath: reference, source, line, inferred: true, unresolved: true, details: { shortName: localName(reference) || reference, reference } });
  for (const pending of pendingInterfaces) {
    const target = resolveReference('interface', pending.ref) || missingReference('interface', pending.ref, pending.node.source, pending.node.line);
    edges.push({ id: `interface:${pending.node.id}:${target.id}`, from: pending.node.id, to: target.id, type: 'interface', label: pending.direction, unresolved: Boolean(target.unresolved) });
  }
  for (const pending of pendingTypes) {
    const target = resolveReference('dataType', pending.ref) || missingReference('dataType', pending.ref, pending.node.source, pending.node.line);
    edges.push({ id: `type:${pending.node.id}:${target.id}`, from: pending.node.id, to: target.id, type: 'data-type', label: 'type', unresolved: Boolean(target.unresolved) });
  }
  const componentChoices = [...new Set(nodes.filter(node => node.type === 'swc' && !node.inferred).map(node => node.label))].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  for (const port of ports) port.edit.fields.push(
    { key: 'component', label: 'COMPONENT', input: 'select', choices: componentChoices, virtual: 'component' },
    { key: 'direction', label: 'DIRECTION', input: 'select', choices: ['provided', 'required', 'provided-required'], virtual: 'direction' },
    { key: 'abbreviation', label: 'ABBREVIATION', input: 'select', choices: ['P', 'R', 'PR'], virtual: 'abbreviation' }
  );
  const fileByPath = new Map(files.map(file => [file.path, file]));
  for (const node of nodes) if (node.edit) {
    const file = fileByPath.get(node.source); if (!file) continue;
    let located; try { located = editableBody(file.text, node.edit.locator); } catch { continue; }
    const body = located.body;
    const childTags = node.type === 'swc' ? PORT_TAGS.map(item => item[0]) : node.type === 'interface' ? ['VARIABLE-DATA-PROTOTYPE', 'CLIENT-SERVER-OPERATION', 'MODE-DECLARATION-GROUP-PROTOTYPE', 'PARAMETER-DATA-PROTOTYPE', 'TRIGGER', 'FIELD'] : [];
    const childRanges = childTags.flatMap(tag => blocks(body, tag).map(block => [block.index, block.index + block.length]));
    const belongsToNode = item => !childRanges.some(([start, end]) => item.index >= start && item.index < end);
    const occupied = new Set(node.edit.fields.map(field => `${field.tag}:${field.ordinal || 0}`));
    for (const reference of referenceElements(body)) {
      if (!belongsToNode(reference)) continue;
      const identity = `${reference.tag}:${reference.ordinal}`; if (occupied.has(identity)) continue;
      const key = `reference:${reference.tag}:${reference.ordinal}`;
      node.details[key] = reference.value;
      node.edit.fields.push({ key, label: reference.tag, tag: reference.tag, ordinal: reference.ordinal, input: 'reference', target: referenceTarget(reference.tag, reference.destination), destination: reference.destination });
      occupied.add(identity);
    }
    for (const scalar of scalarElements(body)) {
      if (!belongsToNode(scalar) || /(?:-TREF|-REF)$/.test(scalar.tag)) continue;
      const identity = `${scalar.tag}:${scalar.ordinal}`; if (occupied.has(identity)) continue;
      const key = `value:${scalar.tag}:${scalar.ordinal}`, booleanValue = /^(?:true|false)$/i.test(scalar.value), numericValue = /^-?(?:\d+|\d*\.\d+)$/.test(scalar.value);
      node.details[key] = scalar.value;
      node.edit.fields.push({ key, label: `${scalar.tag}${scalar.ordinal ? ` #${scalar.ordinal + 1}` : ''}`, tag: scalar.tag, ordinal: scalar.ordinal, input: booleanValue ? 'select' : numericValue ? 'number' : 'value', ...(booleanValue ? { choices: ['true', 'false'] } : {}) });
      occupied.add(identity);
    }
    for (const field of node.edit.fields) {
      const element = field.tag ? blocks(body, field.tag)[field.ordinal || 0] : null;
      field.line = element ? lineAt(file.text, located.start + element.index) : node.line;
    }
  }
  const observedReferences = new Map();
  for (const node of nodes) for (const value of Object.values(node.details || {})) if (typeof value === 'string' && value.startsWith('/')) {
    const name = localName(value); if (!observedReferences.has(name)) observedReferences.set(name, new Set()); observedReferences.get(name).add(value);
  }
  for (const node of nodes) for (const field of node.edit?.fields || []) if (field.input === 'reference') {
    const current = String(node.details?.[field.key] || ''), options = new Map();
    for (const candidate of nodes.filter(item => (field.target === 'any' || item.type === field.target) && (!field.targetKind || item.kind === field.targetKind) && !item.inferred)) {
      if (candidate.referencePath) options.set(candidate.referencePath, candidate);
      for (const reference of observedReferences.get(candidate.label) || []) options.set(reference, candidate);
    }
    const resolved = resolveReference(field.target, current, field.targetKind) || (/^CONTEXT-(?:[PR]-)?COMPONENT-REF$/.test(field.tag) && instances.has(localName(current)) ? { label: localName(current), kind: 'SW-COMPONENT-PROTOTYPE', referencePath: current } : null);
    if (current && !options.has(current)) options.set(current, resolved);
    field.unresolved = Boolean(current && !resolved);
    field.options = [...options].map(([value, candidate]) => ({ value, label: candidate?.label || localName(value), kind: candidate?.kind || '', source: candidate?.source || '', unresolved: !candidate || Boolean(candidate.inferred) })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN', { numeric: true }) || a.value.localeCompare(b.value));
    if (field.unresolved) warnings.push(`${node.source}:${node.line}：${field.label} 引用 ${current} 在当前工程中未找到。`);
  }
  const portFor = (instanceRef, portRef) => { const instance = localName(instanceRef), portName = localName(portRef), component = instances.get(instance) || instance, matches = ports.filter(port => port.label === portName && (!component || port.details.component === component)); return matches.length === 1 ? matches[0] : ports.filter(port => port.label === portName).length === 1 ? ports.find(port => port.label === portName) : null; };
  for (const file of files) for (const connector of blocks(file.text, 'ASSEMBLY-SW-CONNECTOR')) {
    const name = value(connector.body, 'SHORT-NAME') || `Connector ${connector.ordinal + 1}`, providerXml = blocks(connector.body, 'PROVIDER-IREF')[0]?.body || connector.body, requesterXml = blocks(connector.body, 'REQUESTER-IREF')[0]?.body || connector.body;
    const provider = portFor(firstValue(providerXml, ['CONTEXT-COMPONENT-REF', 'CONTEXT-P-COMPONENT-REF']), value(providerXml, 'TARGET-P-PORT-REF')), requester = portFor(firstValue(requesterXml, ['CONTEXT-COMPONENT-REF', 'CONTEXT-R-COMPONENT-REF']), value(requesterXml, 'TARGET-R-PORT-REF'));
    if (provider && requester) edges.push({ id: `connector:${file.path}:${connector.ordinal}`, from: provider.id, to: requester.id, type: 'connector', label: name, source: file.path, line: lineAt(file.text, connector.index) }); else warnings.push(`${file.path}:${lineAt(file.text, connector.index)}：连接器 ${name} 的端点无法唯一映射。`);
  }
  const detected = new Set(filePlatforms.map(item => item.kind).filter(kind => kind !== 'UNKNOWN')), detectedPlatformKind = detected.size > 1 || detected.has('MIXED') ? 'MIXED' : [...detected][0] || 'UNKNOWN';
  const platformKind = ['CP', 'AP', 'MIXED'].includes(requestedPlatform) ? requestedPlatform : detectedPlatformKind;
  const platform = { kind: platformKind, detected: detectedPlatformKind, configured: ['CP', 'AP', 'MIXED'].includes(requestedPlatform), label: ({ CP: 'Classic Platform', AP: 'Adaptive Platform', MIXED: 'CP + AP 混合工程', UNKNOWN: '无法判定' })[platformKind], files: filePlatforms };
  if (activeProfile === 'vector') toolProfile.label = platformKind === 'AP' ? 'Vector DaVinci Developer Adaptive' : platformKind === 'CP' ? 'Vector DaVinci Configurator' : 'Vector（平台待确认）';
  if (activeProfile === 'eb') toolProfile.label = platformKind === 'AP' ? 'EB corbos' : platformKind === 'CP' ? 'EB tresos' : 'EB（平台待确认）';
  if (platform.configured && detectedPlatformKind !== 'UNKNOWN' && platformKind !== detectedPlatformKind) warnings.push(`工程属性指定为 ${platform.label}，ARXML 内容自动识别为 ${({ CP: 'Classic Platform', AP: 'Adaptive Platform', MIXED: 'CP + AP 混合工程' })[detectedPlatformKind]}。`);
  if (requestedProfile === 'auto' && profileDetection.detected === 'mixed') warnings.push('同时检测到 Vector 和 EB 工具特征，已采用标准 AUTOSAR 配置；可在工程属性中选择目标工具。');
  if (requestedProfile === 'vector' && !profileDetection.evidence.vector.length) warnings.push('当前文件未检测到 Vector/MICROSAR 特征；仍按 Vector DaVinci 配置执行兼容性检查。');
  if (requestedProfile === 'eb' && !profileDetection.evidence.eb.length) warnings.push(`当前文件未检测到 ${platformKind === 'AP' ? 'EB corbos' : 'EB tresos'} 特征；仍按 EB 配置执行兼容性检查。`);
  if (activeProfile === 'vector') {
    const definitions = new Map();
    for (const node of nodes.filter(item => ['swc', 'interface', 'dataType'].includes(item.type))) {
      const key = `${node.kind}:${node.label}`;
      if (!definitions.has(key)) definitions.set(key, new Set());
      definitions.get(key).add(node.source);
    }
    for (const [key, sources] of definitions) if (sources.size > 1) warnings.push(`Vector 模型合并检查：${key.split(':').slice(1).join(':')} 在多个文件中重复定义（${[...sources].join('、')}）。`);
  }
  if (activeProfile === 'eb' && ['CP', 'MIXED'].includes(platformKind) && !nodes.some(node => node.kind === 'COMPOSITION-SW-COMPONENT-TYPE')) warnings.push('EB tresos 兼容性检查：Classic 工程未找到顶层 COMPOSITION-SW-COMPONENT-TYPE。');
  const limitedNodes = nodes.slice(0, 2000), allowed = new Set(limitedNodes.map(node => node.id)), limitedEdges = edges.filter(edge => allowed.has(edge.from) && allowed.has(edge.to)).slice(0, 6000);
  if (nodes.length > limitedNodes.length) warnings.push(`图中仅显示前 ${limitedNodes.length} 个节点。`);
  const actualNodes = nodes.filter(node => !node.inferred);
  return { files: files.map(file => file.path), toolProfile, platform, nodes: limitedNodes, edges: limitedEdges, warnings: warnings.slice(0, 100), validation: validateAutosarProject(files), dictionary: actualNodes.filter(node => node.type === 'dataType').map(node => ({ id: node.id, name: node.label, category: node.kind, source: node.source, line: node.line, ...node.details })), stats: { files: files.length, swcs: actualNodes.filter(node => node.type === 'swc').length, ports: actualNodes.filter(node => node.type === 'port').length, interfaces: actualNodes.filter(node => node.type === 'interface').length, dataElements: actualNodes.filter(node => node.type === 'dataElement').length, dataTypes: actualNodes.filter(node => node.type === 'dataType').length, connectors: edges.filter(edge => edge.type === 'connector').length } };
}

function analyzeAutosar(project, selected = [], profile = 'auto', platform = 'auto') { const available = [...project.files.values()].filter(file => path.extname(file.path).toLowerCase() === '.arxml'), requested = new Set(Array.isArray(selected) ? selected : []), files = requested.size ? available.filter(file => requested.has(file.path)) : available; if (requested.size && files.length !== requested.size) throw new Error('选择中包含未索引的 ARXML 文件'); const result = parseAutosarFiles(files, profile, platform); if (requested.size) result.validation = validateAutosarProject(available); return result; }
const cleanName = (input, field = '名称') => { if (typeof input !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(input)) throw new Error(`${field}仅支持字母、数字和下划线，且不能以数字开头`); return input; };
const cleanRef = input => { if (!input) return ''; if (typeof input !== 'string' || input.length > 512 || !/^\/[A-Za-z_][A-Za-z0-9_/-]*$/.test(input) || input.includes('//')) throw new Error('引用必须是以 / 开头的 AUTOSAR 路径'); return input; };
const cleanScalar = (input, field) => { if (typeof input !== 'string' || input.length > 10000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input)) throw new Error(`${field} 的值无效`); return input; };
function editableBody(xml, locator) {
  let body = xml, start = 0, blockStart = 0, blockEnd = xml.length, tag = '';
  for (const step of locator) {
    const block = blocks(body, step.tag)[step.ordinal];
    if (!block) throw new Error(`ARXML 节点已变化，无法定位 ${step.tag}，请重新解析后再试`);
    blockStart = start + block.index; blockEnd = blockStart + block.length; start += block.bodyIndex; body = block.body; tag = step.tag;
  }
  return { body, start, end: start + body.length, blockStart, blockEnd, tag };
}
const PORT_STRUCTURE = {
  provided: { abbreviation: 'P', tag: 'P-PORT-PROTOTYPE', refTag: 'PROVIDED-INTERFACE-TREF' },
  required: { abbreviation: 'R', tag: 'R-PORT-PROTOTYPE', refTag: 'REQUIRED-INTERFACE-TREF' },
  'provided-required': { abbreviation: 'PR', tag: 'PR-PORT-PROTOTYPE', refTag: 'PROVIDED-REQUIRED-INTERFACE-TREF' }
};
function retagPortBody(body, nextRefTag) {
  return body.replace(/(<\/?)(?:PROVIDED|REQUIRED|PROVIDED-REQUIRED)-INTERFACE-TREF(?=\s|>)/gi, `$1${nextRefTag}`);
}
function wrapLocatedBody(xml, located, body, nextTag = located.tag) {
  const open = xml.slice(located.blockStart, located.start).replace(new RegExp(`(<(?:[\\w.-]+:)?)(?:${located.tag})(?=\\s|>)`, 'i'), `$1${nextTag}`);
  const close = xml.slice(located.end, located.blockEnd).replace(new RegExp(`(</(?:[\\w.-]+:)?)(?:${located.tag})(?=\\s*>)`, 'i'), `$1${nextTag}`);
  return `${open}${body}${close}`;
}
function insertPortIntoComponent(xml, component, portXml) {
  const located = editableBody(xml, component.edit.locator), portsClose = /<\/(?:(?:[\w.-]+):)?PORTS\s*>/i.exec(located.body);
  const addition = `\n${portXml}`;
  const nextBody = portsClose ? located.body.slice(0, portsClose.index) + addition + located.body.slice(portsClose.index) : `${located.body}\n<PORTS>${addition}\n</PORTS>`;
  return xml.slice(0, located.start) + nextBody + xml.slice(located.end);
}
function replaceElementValue(xml, tag, next, ordinal = 0) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(<(?:(?:[\\w.-]+):)?${escaped}(?:\\s[^>]*)?>)([\\s\\S]*?)(<\\/(?:(?:[\\w.-]+):)?${escaped}\\s*>)`, 'i');
  let index = 0, replaced = false;
  const globalPattern = new RegExp(pattern.source, 'gi');
  const output = xml.replace(globalPattern, (all, open, _current, close) => index++ === ordinal ? (replaced = true, `${open}${encodeXml(next)}${close}`) : all);
  if (!replaced) throw new Error(`ARXML 节点中不存在 ${tag}（第 ${ordinal + 1} 项），请重新解析后再试`);
  return output;
}
function cascadeReferenceRename(text, previous, next, tags) {
  if (!tags.length) return text;
  const alternatives = tags.map(tag => tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const pattern = new RegExp(`(<(?:(?:[\\w.-]+):)?(?:${alternatives})(?:\\s[^>]*)?>)([\\s\\S]*?)(<\\/(?:(?:[\\w.-]+):)?(?:${alternatives})\\s*>)`, 'gi');
  return text.replace(pattern, (all, open, content, close) => {
    const reference = decodeXml(content.replace(/<[^>]+>/g, '').trim());
    if (localName(reference) !== previous) return all;
    const slash = reference.lastIndexOf('/');
    return `${open}${encodeXml(`${slash >= 0 ? reference.slice(0, slash + 1) : '/'}${next}`)}${close}`;
  });
}
async function updateAutosarNode(project, analysis, nodeId, values) {
  if (!analysis || typeof nodeId !== 'string' || !values || typeof values !== 'object' || Array.isArray(values)) throw new Error('AUTOSAR 编辑参数无效');
  const node = analysis.nodes.find(item => item.id === nodeId);
  if (!node?.edit || !node.source || !project.files.has(node.source)) throw new Error('该元素只能查看，无法直接编辑');
  const allowed = new Map(node.edit.fields.map(field => [field.key, field]));
  const entries = Object.entries(values);
  if (!entries.length || entries.length > allowed.size || entries.some(([key]) => !allowed.has(key))) throw new Error('AUTOSAR 编辑字段无效');
  const normalized = {};
  for (const [key, raw] of entries) {
    const field = allowed.get(key);
    if (field.input === 'text') normalized[key] = cleanName(raw, field.label);
    else if (field.input === 'reference') {
      const reference = cleanRef(raw);
      const option = field.options?.find(candidate => candidate.value === reference);
      if (!option || option.unresolved) throw new Error(`${field.label} 必须引用当前工程中已解析的元素`);
      normalized[key] = reference;
    } else { const scalar = cleanScalar(raw, field.label); if (field.choices && !field.choices.includes(scalar)) throw new Error(`${field.label} 必须从标准值中选择`); normalized[key] = scalar; }
  }
  const source = project.files.get(node.source), located = editableBody(source.text, node.edit.locator);
  let nextBody = located.body;
  for (const [key, next] of Object.entries(normalized)) { const field = allowed.get(key); if (!field.virtual) nextBody = replaceElementValue(nextBody, field.tag, next, field.ordinal || 0); }
  let requestedDirection = normalized.direction || (normalized.abbreviation ? ({ P: 'provided', R: 'required', PR: 'provided-required' })[normalized.abbreviation] : '');
  if (normalized.direction && normalized.abbreviation && PORT_STRUCTURE[normalized.direction]?.abbreviation !== normalized.abbreviation) throw new Error('DIRECTION 与 ABBREVIATION 不一致');
  const structure = node.type === 'port' ? PORT_STRUCTURE[requestedDirection || node.details.direction] : null;
  if (structure && requestedDirection) nextBody = retagPortBody(nextBody, structure.refTag);
  const replacementBlock = wrapLocatedBody(source.text, located, nextBody, structure?.tag || located.tag);
  const primary = source.text.slice(0, located.blockStart) + replacementBlock + source.text.slice(located.blockEnd);
  const requestedComponent = normalized.component;
  const targetComponent = requestedComponent && requestedComponent !== node.details.component ? analysis.nodes.find(candidate => candidate.type === 'swc' && !candidate.inferred && candidate.label === requestedComponent) : null;
  if (requestedComponent && requestedComponent !== node.details.component && !targetComponent) throw new Error('COMPONENT 必须选择当前工程中已解析的 SWC');
  const previousName = node.details.shortName, nextName = normalized.shortName;
  const uniqueName = nextName && nextName !== previousName && analysis.nodes.filter(item => item.type === node.type && item.details?.shortName === previousName).length === 1;
  const referenceTags = { interface: ['PROVIDED-INTERFACE-TREF', 'REQUIRED-INTERFACE-TREF', 'PROVIDED-REQUIRED-INTERFACE-TREF'], dataType: ['TYPE-TREF', 'TYPE-REF', 'BASE-TYPE-REF', 'UNIT-REF', 'COMPU-METHOD-REF', 'DATA-CONSTR-REF'], port: ['TARGET-P-PORT-REF', 'TARGET-R-PORT-REF', 'TARGET-PR-PORT-REF'] }[node.type] || [];
  const changedFiles = new Map();
  if (targetComponent) {
    const removed = source.text.slice(0, located.blockStart) + source.text.slice(located.blockEnd);
    changedFiles.set(node.source, removed);
    const targetSource = targetComponent.source === node.source ? removed : project.files.get(targetComponent.source)?.text;
    if (typeof targetSource !== 'string') throw new Error('目标 COMPONENT 所在 ARXML 文件不可编辑');
    changedFiles.set(targetComponent.source, insertPortIntoComponent(targetSource, targetComponent, replacementBlock));
  } else changedFiles.set(node.source, primary);
  const changes = [];
  for (const file of project.files.values()) {
    if (!file.path.toLowerCase().endsWith('.arxml')) continue;
    const before = file.text, base = changedFiles.get(file.path) ?? before;
    const after = uniqueName ? cascadeReferenceRename(base, previousName, nextName, referenceTags) : base;
    if (after !== before) changes.push({ path: file.path, before, after });
  }
  if (!changes.length) return false;
  await new ChangeManager(project).write(changes, false);
  return true;
}
function validateWorkspace(input) {
  if (!input || !Array.isArray(input.entries) || input.entries.length > 500) throw new Error('数据字典必须包含 entries，最多 500 项');
  const ids = new Set(), entries = input.entries.map((raw, index) => { if (!raw || typeof raw !== 'object' || !['swc', 'application-data-type', 'implementation-data-type', 'base-type', 'unit', 'compu-method', 'data-constraint', 'interface', 'port'].includes(raw.kind)) throw new Error(`第 ${index + 1} 项类型无效`); const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(raw.id) ? raw.id : `entry-${Date.now()}-${index}`; if (ids.has(id)) throw new Error('数据字典 ID 重复'); ids.add(id); const entry = { id, kind: raw.kind, name: cleanName(raw.name), package: cleanName(raw.package || 'LocalCodeStudio') }; if (raw.kind === 'swc') { entry.variant = ['application', 'composition', 'service', 'ecu-abstraction', 'complex-device-driver', 'sensor-actuator', 'adaptive-application'].includes(raw.variant) ? raw.variant : 'application'; entry.platform = entry.variant === 'adaptive-application' ? 'AP' : 'CP'; } if (raw.kind === 'application-data-type') entry.variant = ['primitive', 'record', 'array'].includes(raw.variant) ? raw.variant : 'primitive'; if (raw.kind === 'implementation-data-type') { entry.variant = ['value', 'structure', 'array'].includes(raw.variant) ? raw.variant : 'value'; entry.reference = cleanRef(raw.reference); } if (raw.kind === 'base-type') entry.bitLength = Number.isInteger(Number(raw.bitLength)) && Number(raw.bitLength) > 0 && Number(raw.bitLength) <= 4096 ? Number(raw.bitLength) : 8; if (raw.kind === 'interface') { entry.variant = ['sender-receiver', 'client-server', 'mode-switch', 'parameter', 'trigger', 'nv-data', 'service'].includes(raw.variant) ? raw.variant : 'sender-receiver'; entry.member = cleanName(raw.member || 'Data'); entry.memberKind = ['event', 'field', 'method'].includes(raw.memberKind) ? raw.memberKind : 'event'; entry.isService = Boolean(raw.isService); entry.majorVersion = Number.isInteger(Number(raw.majorVersion)) && Number(raw.majorVersion) > 0 ? Number(raw.majorVersion) : 1; entry.minorVersion = Number.isInteger(Number(raw.minorVersion)) && Number(raw.minorVersion) >= 0 ? Number(raw.minorVersion) : 0; entry.fieldAccess = ['getter-notifier', 'getter', 'getter-setter-notifier', 'getter-setter'].includes(raw.fieldAccess) ? raw.fieldAccess : 'getter-notifier'; entry.reference = cleanRef(raw.reference); } if (raw.kind === 'port') { entry.variant = ['provided', 'required', 'provided-required'].includes(raw.variant) ? raw.variant : 'provided'; entry.owner = cleanName(raw.owner, '组件名称'); entry.platform = raw.platform === 'AP' ? 'AP' : 'CP'; entry.reference = cleanRef(raw.reference); } return entry; }); return { version: 1, profile: normalizeToolProfile(input.profile), entries };
}
const indent = (text, spaces) => text.split('\n').map(line => ' '.repeat(spaces) + line).join('\n');
function renderWorkspaceArxml(model) {
  const elements = [];
  for (const entry of model.entries.filter(item => !['swc', 'interface', 'port'].includes(item.kind))) { const tag = entry.kind === 'application-data-type' ? ({ primitive: 'APPLICATION-PRIMITIVE-DATA-TYPE', record: 'APPLICATION-RECORD-DATA-TYPE', array: 'APPLICATION-ARRAY-DATA-TYPE' })[entry.variant] : entry.kind === 'implementation-data-type' ? 'IMPLEMENTATION-DATA-TYPE' : entry.kind === 'base-type' ? 'SW-BASE-TYPE' : entry.kind === 'unit' ? 'UNIT' : entry.kind === 'compu-method' ? 'COMPU-METHOD' : 'DATA-CONSTR'; let body = `<SHORT-NAME>${encodeXml(entry.name)}</SHORT-NAME>`; if (entry.kind === 'application-data-type') body += `\n<CATEGORY>${entry.variant.toUpperCase()}</CATEGORY>`; if (entry.kind === 'implementation-data-type') body += `\n<CATEGORY>${entry.variant.toUpperCase()}</CATEGORY>${entry.reference ? `\n<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">${encodeXml(entry.reference)}</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>` : ''}`; if (entry.kind === 'base-type') body += `\n<BASE-TYPE-SIZE>${entry.bitLength}</BASE-TYPE-SIZE>\n<BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING>`; if (entry.kind === 'unit') body += `\n<DISPLAY-NAME>${encodeXml(entry.name)}</DISPLAY-NAME>`; if (entry.kind === 'compu-method') body += '\n<CATEGORY>IDENTICAL</CATEGORY>'; if (entry.kind === 'data-constraint') body += '\n<DATA-CONSTR-RULES/>'; elements.push({ package: entry.package, xml: `<${tag}>\n${indent(body, 2)}\n</${tag}>` }); }
  for (const entry of model.entries.filter(item => item.kind === 'interface')) {
    const tag = ({ 'sender-receiver': 'SENDER-RECEIVER-INTERFACE', 'client-server': 'CLIENT-SERVER-INTERFACE', 'mode-switch': 'MODE-SWITCH-INTERFACE', parameter: 'PARAMETER-INTERFACE', trigger: 'TRIGGER-INTERFACE', 'nv-data': 'NV-DATA-INTERFACE', service: 'SERVICE-INTERFACE' })[entry.variant];
    const type = entry.reference ? `<TYPE-TREF DEST="${entry.variant === 'service' ? 'IMPLEMENTATION-DATA-TYPE' : entry.variant === 'mode-switch' ? 'MODE-DECLARATION-GROUP' : 'APPLICATION-DATA-TYPE'}">${encodeXml(entry.reference)}</TYPE-TREF>` : '';
    const variable = `<VARIABLE-DATA-PROTOTYPE><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME>${type}</VARIABLE-DATA-PROTOTYPE>`;
    const fieldFlags = entry.fieldAccess || 'getter-notifier';
    let member = entry.variant === 'client-server' ? `<OPERATIONS><CLIENT-SERVER-OPERATION><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME>${entry.reference ? `<ARGUMENTS><ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME>${type}<DIRECTION>IN</DIRECTION></ARGUMENT-DATA-PROTOTYPE></ARGUMENTS>` : ''}</CLIENT-SERVER-OPERATION></OPERATIONS>` : entry.variant === 'mode-switch' ? `<MODE-GROUPS><MODE-DECLARATION-GROUP-PROTOTYPE><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME>${type}</MODE-DECLARATION-GROUP-PROTOTYPE></MODE-GROUPS>` : entry.variant === 'parameter' ? `<PARAMETERS><PARAMETER-DATA-PROTOTYPE><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME>${type}</PARAMETER-DATA-PROTOTYPE></PARAMETERS>` : entry.variant === 'trigger' ? `<TRIGGERS><TRIGGER><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME></TRIGGER></TRIGGERS>` : entry.variant === 'nv-data' ? `<NV-DATAS>${variable}</NV-DATAS>` : entry.variant === 'service' ? entry.memberKind === 'field' ? `<FIELDS><FIELD><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME>${type}<HAS-GETTER>true</HAS-GETTER><HAS-SETTER>${fieldFlags.includes('setter')}</HAS-SETTER><HAS-NOTIFIER>${fieldFlags.includes('notifier')}</HAS-NOTIFIER></FIELD></FIELDS>` : entry.memberKind === 'method' ? `<METHODS><CLIENT-SERVER-OPERATION><SHORT-NAME>${encodeXml(entry.member)}</SHORT-NAME></CLIENT-SERVER-OPERATION></METHODS>` : `<EVENTS>${variable}</EVENTS>` : `<DATA-ELEMENTS>${variable}</DATA-ELEMENTS>`;
    const serviceFlag = entry.variant === 'service' ? '' : `\n  <IS-SERVICE>${entry.isService}</IS-SERVICE>`;
    const versions = entry.variant === 'service' ? `\n  <MAJOR-VERSION>${entry.majorVersion}</MAJOR-VERSION>\n  <MINOR-VERSION>${entry.minorVersion}</MINOR-VERSION>` : '';
    elements.push({ package: entry.package, xml: `<${tag}>\n  <SHORT-NAME>${encodeXml(entry.name)}</SHORT-NAME>${serviceFlag}${versions}\n  ${member}\n</${tag}>` });
  }
  const components = new Map();
  for (const entry of model.entries.filter(item => item.kind === 'swc')) components.set(entry.name, { entry, ports: [] });
  for (const port of model.entries.filter(item => item.kind === 'port')) {
    let component = components.get(port.owner);
    if (!component) {
      const entry = { kind: 'swc', name: port.owner, package: port.package, platform: port.platform, variant: port.platform === 'AP' ? 'adaptive-application' : 'application' };
      component = { entry, ports: [] }; components.set(port.owner, component);
    }
    component.ports.push(port);
  }
  for (const { entry, ports } of components.values()) {
    const componentTag = SWC_VARIANT_TAGS[entry.variant] || (entry.platform === 'AP' ? SWC_VARIANT_TAGS['adaptive-application'] : SWC_VARIANT_TAGS.application);
    const portXml = ports.map(port => { const tag = ({ provided: 'P-PORT-PROTOTYPE', required: 'R-PORT-PROTOTYPE', 'provided-required': 'PR-PORT-PROTOTYPE' })[port.variant], refTag = ({ provided: 'PROVIDED-INTERFACE-TREF', required: 'REQUIRED-INTERFACE-TREF', 'provided-required': 'PROVIDED-REQUIRED-INTERFACE-TREF' })[port.variant], reference = port.reference ? `<${refTag}>${encodeXml(port.reference)}</${refTag}>` : ''; return `<${tag}><SHORT-NAME>${encodeXml(port.name)}</SHORT-NAME>${reference}</${tag}>`; }).join('\n');
    const portsBlock = portXml ? `\n  <PORTS>\n${indent(portXml, 4)}\n  </PORTS>` : '';
    elements.push({ package: entry.package, xml: `<${componentTag}>\n  <SHORT-NAME>${encodeXml(entry.name)}</SHORT-NAME>${portsBlock}\n</${componentTag}>` });
  }
  const packageNames = [...new Set(elements.map(item => item.package))], packages = packageNames.map(name => `<AR-PACKAGE>\n  <SHORT-NAME>${encodeXml(name)}</SHORT-NAME>\n  <ELEMENTS>\n${indent(elements.filter(item => item.package === name).map(item => item.xml).join('\n'), 4)}\n  </ELEMENTS>\n</AR-PACKAGE>`).join('\n');
  const profile = normalizeToolProfile(model.profile), profileComment = profile === 'auto' ? '自动识别' : TOOL_PROFILE_LABELS[profile];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Local Code Studio compatibility profile: ${profileComment} -->\n<AUTOSAR xmlns="http://autosar.org/schema/r4.0">\n  <AR-PACKAGES>\n    <AR-PACKAGE>\n      <SHORT-NAME>LocalCodeStudio</SHORT-NAME>\n      <AR-PACKAGES>\n${indent(packages, 8)}\n      </AR-PACKAGES>\n    </AR-PACKAGE>\n  </AR-PACKAGES>\n</AUTOSAR>\n`;
}
async function loadAutosarWorkspace(project) { const file = project.files.get(WORKSPACE_MODEL_FILE); if (!file) return { version: 1, profile: 'auto', entries: [] }; try { return validateWorkspace(JSON.parse(file.text)); } catch (error) { throw new Error(`AUTOSAR 数据字典配置损坏：${error.message}`); } }
async function saveAutosarWorkspace(project, input) { const model = validateWorkspace(input), changes = [{ path: WORKSPACE_MODEL_FILE, before: project.files.get(WORKSPACE_MODEL_FILE)?.text ?? null, after: JSON.stringify(model, null, 2) + '\n' }, { path: WORKSPACE_FILE, before: project.files.get(WORKSPACE_FILE)?.text ?? null, after: renderWorkspaceArxml(model) }]; await new ChangeManager(project).write(changes, false); const info = await project.scan(); return { workspace: model, analysis: analyzeAutosar(project, [], model.profile), info }; }

module.exports = { analyzeAutosar, parseAutosarFiles, classifyPlatform, detectToolProfile, loadAutosarWorkspace, saveAutosarWorkspace, updateAutosarNode, renderWorkspaceArxml, validateWorkspace, WORKSPACE_FILE };
