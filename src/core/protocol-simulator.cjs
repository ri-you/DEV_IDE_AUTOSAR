/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const dgram = require('node:dgram');
const net = require('node:net');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const localName = ref => String(ref || '').split('/').filter(Boolean).at(-1) || '';
const decodeXml = input => String(input || '').replace(/&(?:lt|gt|amp|quot|apos);/g, entity => ({ '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&apos;': "'" })[entity] || entity);
function blocks(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...String(xml || '').matchAll(new RegExp(`<(?:(?:[\\w.-]+):)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${escaped}\\s*>`, 'gi'))].map(match => ({ body: match[1], index: match.index }));
}
function value(xml, tags) {
  for (const tag of Array.isArray(tags) ? tags : [tags]) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = String(xml || '').match(new RegExp(`<(?:(?:[\\w.-]+):)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${escaped}\\s*>`, 'i'));
    if (match) return decodeXml(match[1].replace(/<[^>]+>/g, '').trim());
  }
  return '';
}
const lineAt = (text, index) => text.slice(0, index).split('\n').length;
function integer(input, fallback, min = 0, max = 0xffffffff) {
  if (input === '' || input === undefined || input === null) return fallback;
  const parsed = typeof input === 'string' && /^0x/i.test(input) ? Number.parseInt(input.slice(2), 16) : Number(input);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}
function endpointDefaults(files, protocol) {
  const text = files.map(file => file.text).join('\n');
  const address = value(text, ['IPV-4-ADDRESS-SOURCE', 'IPV-4-ADDRESS', 'IP-ADDRESS', 'UNICAST-ADDRESS']) || '127.0.0.1';
  const fallbackPorts = { someip: 30490, dds: 7400, doip: 13400, ethernet: 35000, can: 36000, canfd: 36001 };
  const port = integer(value(text, ['UDP-PORT', 'PORT-NUMBER', 'TCP-PORT']), fallbackPorts[protocol] || 35000, 1, 65535);
  return { address, port };
}
function analyzeProtocolConfigurations(project) {
  const files = [...project.files.values()].filter(file => path.extname(file.path).toLowerCase() === '.arxml');
  const configurations = [], warnings = [];
  const someipDefaults = endpointDefaults(files, 'someip'), ddsDefaults = endpointDefaults(files, 'dds'), doipDefaults = endpointDefaults(files, 'doip'), ethernetDefaults = endpointDefaults(files, 'ethernet'), canDefaults = endpointDefaults(files, 'can'), canfdDefaults = endpointDefaults(files, 'canfd');
  for (const file of files) {
    for (const deployment of blocks(file.text, 'SOMEIP-SERVICE-INTERFACE-DEPLOYMENT')) {
      const serviceRef = value(deployment.body, ['SERVICE-INTERFACE-REF', 'SERVICE-INTERFACE-TREF']);
      const methods = blocks(deployment.body, 'SOMEIP-METHOD-DEPLOYMENT').map(item => ({ name: localName(value(item.body, ['METHOD-REF', 'METHOD-TREF'])) || value(item.body, 'SHORT-NAME'), id: integer(value(item.body, 'METHOD-ID'), 0, 0, 0xffff), kind: 'method' }));
      const events = blocks(deployment.body, 'SOMEIP-EVENT-DEPLOYMENT').map(item => ({ name: localName(value(item.body, ['EVENT-REF', 'EVENT-TREF'])) || value(item.body, 'SHORT-NAME'), id: integer(value(item.body, 'EVENT-ID'), 0, 0, 0xffff), kind: 'event' }));
      const serviceId = integer(value(deployment.body, ['SERVICE-INTERFACE-ID', 'SERVICE-ID']), 0, 0, 0xffff);
      configurations.push({
        id: `someip:${file.path}:${deployment.index}`, protocol: 'someip', name: value(deployment.body, 'SHORT-NAME') || localName(serviceRef) || `SOME/IP 0x${serviceId.toString(16)}`,
        source: file.path, line: lineAt(file.text, deployment.index), serviceRef, serviceId, methodId: methods[0]?.id || events[0]?.id || 0,
        majorVersion: integer(value(deployment.body, ['MAJOR-VERSION', 'INTERFACE-VERSION']), 1, 0, 255), minorVersion: integer(value(deployment.body, 'MINOR-VERSION'), 0, 0),
        address: value(deployment.body, ['IPV-4-ADDRESS-SOURCE', 'IPV-4-ADDRESS', 'IP-ADDRESS', 'UNICAST-ADDRESS']) || someipDefaults.address,
        port: integer(value(deployment.body, ['UDP-PORT', 'PORT-NUMBER', 'TCP-PORT']), someipDefaults.port, 1, 65535), transport: value(deployment.body, 'PROTOCOL')?.toUpperCase() === 'TCP' ? 'tcp' : 'udp', members: [...methods, ...events]
      });
    }
    const ddsTags = ['DDS-SERVICE-INTERFACE-DEPLOYMENT', 'DDS-DEPLOYMENT', 'DDS-TOPIC-DEPLOYMENT'];
    for (const tag of ddsTags) for (const deployment of blocks(file.text, tag)) {
      const topic = value(deployment.body, ['TOPIC-NAME', 'DDS-TOPIC-NAME', 'SHORT-NAME']);
      configurations.push({
        id: `dds:${file.path}:${tag}:${deployment.index}`, protocol: 'dds', name: topic || 'DDS Topic', topic,
        source: file.path, line: lineAt(file.text, deployment.index), domainId: integer(value(deployment.body, ['DOMAIN-ID', 'DDS-DOMAIN-ID']), 0, 0, 232),
        writerId: integer(value(deployment.body, ['WRITER-ID', 'DATA-WRITER-ID']), 0x000003c2, 0, 0xffffffff),
        address: value(deployment.body, ['IPV-4-ADDRESS-SOURCE', 'IPV-4-ADDRESS', 'IP-ADDRESS', 'MULTICAST-ADDRESS']) || ddsDefaults.address,
        port: integer(value(deployment.body, ['UDP-PORT', 'PORT-NUMBER']), ddsDefaults.port, 1, 65535), transport: 'udp', members: []
      });
    }
    for (const tag of ['DO-IP-TP-CONFIG', 'DO-IP-CONNECTION', 'DO-IP-LOGICAL-ADDRESS']) for (const deployment of blocks(file.text, tag)) {
      const logicalAddress = integer(value(deployment.body, ['LOGICAL-ADDRESS', 'DO-IP-LOGICAL-ADDRESS', 'SOURCE-ADDRESS']), 0x0e00, 0, 0xffff);
      configurations.push({ id: `doip:${file.path}:${tag}:${deployment.index}`, protocol: 'doip', name: value(deployment.body, 'SHORT-NAME') || `DoIP ${logicalAddress.toString(16)}`, source: file.path, line: lineAt(file.text, deployment.index), protocolVersion: integer(value(deployment.body, 'PROTOCOL-VERSION'), 2, 0, 255), payloadType: integer(value(deployment.body, ['PAYLOAD-TYPE', 'DO-IP-PAYLOAD-TYPE']), 0x8001, 0, 0xffff), sourceAddress: logicalAddress, targetAddress: integer(value(deployment.body, ['TARGET-ADDRESS', 'TARGET-LOGICAL-ADDRESS']), 0x0001, 0, 0xffff), address: value(deployment.body, ['IPV-4-ADDRESS-SOURCE', 'IPV-4-ADDRESS', 'IP-ADDRESS']) || doipDefaults.address, port: integer(value(deployment.body, ['TCP-PORT', 'UDP-PORT', 'PORT-NUMBER']), doipDefaults.port, 1, 65535), transport: value(deployment.body, 'PROTOCOL')?.toUpperCase() === 'UDP' ? 'udp' : 'tcp', members: [] });
    }
    for (const tag of ['ETHERNET-COMMUNICATION-CONNECTOR', 'ETHERNET-PHYSICAL-CHANNEL', 'ETHERNET-CLUSTER']) for (const deployment of blocks(file.text, tag)) {
      configurations.push({ id: `ethernet:${file.path}:${tag}:${deployment.index}`, protocol: 'ethernet', name: value(deployment.body, 'SHORT-NAME') || 'Ethernet', source: file.path, line: lineAt(file.text, deployment.index), sourceMac: value(deployment.body, ['MAC-ADDRESS', 'SOURCE-MAC-ADDRESS']) || '02:00:00:00:00:01', destinationMac: value(deployment.body, ['DESTINATION-MAC-ADDRESS', 'MULTICAST-MAC-ADDRESS']) || 'FF:FF:FF:FF:FF:FF', etherType: integer(value(deployment.body, ['ETHER-TYPE', 'ETHERTYPE']), 0x0800, 0, 0xffff), vlanId: integer(value(deployment.body, ['VLAN-ID', 'VLAN-IDENTIFIER']), 0, 0, 4095), address: value(deployment.body, ['IPV-4-ADDRESS-SOURCE', 'IPV-4-ADDRESS', 'IP-ADDRESS']) || ethernetDefaults.address, port: integer(value(deployment.body, ['UDP-PORT', 'TCP-PORT', 'PORT-NUMBER']), ethernetDefaults.port, 1, 65535), transport: value(deployment.body, 'PROTOCOL')?.toUpperCase() === 'TCP' ? 'tcp' : 'udp', members: [] });
    }
    for (const tag of ['CAN-FRAME', 'CAN-TP-CONFIG', 'CAN-CLUSTER']) for (const deployment of blocks(file.text, tag)) {
      const fd = /CAN[-_ ]?FD|FLEXIBLE-DATA-RATE/i.test(deployment.body) || value(deployment.body, ['CAN-FD-ENABLED', 'FLEXIBLE-DATA-RATE']) === 'true', protocol = fd ? 'canfd' : 'can', defaults = fd ? canfdDefaults : canDefaults;
      const frameRef = value(deployment.body, ['FRAME-REF', 'CAN-FRAME-REF']);
      configurations.push({ id: `${protocol}:${file.path}:${tag}:${deployment.index}`, protocol, name: value(deployment.body, 'SHORT-NAME') || localName(frameRef) || (fd ? 'CAN FD Frame' : 'CAN Frame'), source: file.path, line: lineAt(file.text, deployment.index), canId: integer(value(deployment.body, ['CAN-IDENTIFIER', 'CAN-ID', 'IDENTIFIER']), 0x100, 0, 0x1fffffff), extended: /EXTENDED/i.test(value(deployment.body, ['CAN-ADDRESSING-MODE', 'ADDRESSING-MODE'])), brs: fd && value(deployment.body, ['BIT-RATE-SWITCH', 'BRS']) !== 'false', address: defaults.address, port: defaults.port, transport: 'udp', members: [] });
    }
  }
  if (!configurations.some(item => item.protocol === 'someip') && files.some(file => /SOME[/-]?IP/i.test(file.text))) warnings.push('检测到 SOME/IP 标记，但没有完整的 SOMEIP-SERVICE-INTERFACE-DEPLOYMENT；可在仿真器中手动填写参数。');
  if (!configurations.some(item => item.protocol === 'dds') && files.some(file => /(?:^|[-<])DDS(?:[-/>]|$)/im.test(file.text))) warnings.push('检测到 DDS 标记，但没有可识别的 DDS Deployment；可在仿真器中手动填写参数。');
  return { files: files.map(file => file.path), configurations, warnings, defaults: { someip: { protocol: 'someip', name: '手动 SOME/IP', serviceId: 0x1234, methodId: 1, majorVersion: 1, minorVersion: 0, address: someipDefaults.address, port: someipDefaults.port, transport: 'udp', members: [] }, dds: { protocol: 'dds', name: '手动 DDS/RTPS', topic: '', domainId: 0, writerId: 0x000003c2, address: ddsDefaults.address, port: ddsDefaults.port, transport: 'udp', members: [] }, doip: { protocol: 'doip', name: '手动 DoIP', protocolVersion: 2, payloadType: 0x8001, sourceAddress: 0x0e00, targetAddress: 1, address: doipDefaults.address, port: doipDefaults.port, transport: 'tcp', members: [] }, ethernet: { protocol: 'ethernet', name: '手动 Ethernet', sourceMac: '02:00:00:00:00:01', destinationMac: 'FF:FF:FF:FF:FF:FF', etherType: 0x0800, vlanId: 0, address: ethernetDefaults.address, port: ethernetDefaults.port, transport: 'udp', members: [] }, can: { protocol: 'can', name: '手动 CAN 虚拟总线', canId: 0x100, extended: false, address: canDefaults.address, port: canDefaults.port, transport: 'udp', members: [] }, canfd: { protocol: 'canfd', name: '手动 CAN FD 虚拟总线', canId: 0x100, extended: false, brs: true, address: canfdDefaults.address, port: canfdDefaults.port, transport: 'udp', members: [] } } };
}

function payloadBuffer(payload, encoding = 'hex') {
  if (Buffer.isBuffer(payload)) return payload;
  const text = String(payload || '');
  if (encoding === 'text') return Buffer.from(text, 'utf8');
  const compact = text.replace(/[\s:_-]/g, '');
  if (compact && (!/^[0-9a-f]+$/i.test(compact) || compact.length % 2)) throw new Error('十六进制载荷必须由完整的字节组成，例如 01 FF 0A');
  return Buffer.from(compact, 'hex');
}
const PARAMETER_TYPES = new Set(['uint8', 'int8', 'uint16', 'int16', 'uint32', 'int32', 'float32', 'float64', 'boolean', 'string', 'bytes']);
function normalizedParameters(parameters) {
  if (parameters === undefined || parameters === null) return [];
  if (!Array.isArray(parameters) || parameters.length > 128) throw new Error('自定义参数最多 128 项');
  return parameters.map((parameter, index) => {
    if (!parameter || !PARAMETER_TYPES.has(parameter.type)) throw new Error(`第 ${index + 1} 个参数类型无效`);
    const name = String(parameter.name || `parameter${index + 1}`).trim(); if (!name || name.length > 80) throw new Error(`第 ${index + 1} 个参数名称无效`);
    return { name, type: parameter.type, value: parameter.value ?? '' };
  });
}
function encodeParameters(parameters, byteOrder = 'big') {
  const little = byteOrder === 'little', parts = [];
  for (const parameter of normalizedParameters(parameters)) {
    const type = parameter.type, raw = parameter.value;
    if (type === 'bytes') { parts.push(payloadBuffer(raw, 'hex')); continue; }
    if (type === 'string') { const data = Buffer.from(String(raw), 'utf8'), length = Buffer.alloc(4); little ? length.writeUInt32LE(data.length) : length.writeUInt32BE(data.length); parts.push(length, data); continue; }
    const sizes = { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8, boolean: 1 }, buffer = Buffer.alloc(sizes[type]);
    const numeric = type === 'boolean' ? (/^(?:true|1)$/i.test(String(raw)) ? 1 : 0) : Number(raw);
    if (!Number.isFinite(numeric)) throw new Error(`参数 ${parameter.name} 不是有效数值`);
    if (type === 'uint8') buffer.writeUInt8(numeric); else if (type === 'int8') buffer.writeInt8(numeric); else if (type === 'uint16') little ? buffer.writeUInt16LE(numeric) : buffer.writeUInt16BE(numeric); else if (type === 'int16') little ? buffer.writeInt16LE(numeric) : buffer.writeInt16BE(numeric); else if (type === 'uint32') little ? buffer.writeUInt32LE(numeric) : buffer.writeUInt32BE(numeric); else if (type === 'int32') little ? buffer.writeInt32LE(numeric) : buffer.writeInt32BE(numeric); else if (type === 'float32') little ? buffer.writeFloatLE(numeric) : buffer.writeFloatBE(numeric); else if (type === 'float64') little ? buffer.writeDoubleLE(numeric) : buffer.writeDoubleBE(numeric); else buffer.writeUInt8(numeric);
    parts.push(buffer);
  }
  return Buffer.concat(parts);
}
function decodeParameters(payload, parameters, byteOrder = 'big') {
  const buffer = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || '').replace(/\s/g, ''), 'hex'), little = byteOrder === 'little', values = []; let offset = 0;
  const need = (size, name) => { if (offset + size > buffer.length) throw new Error(`参数 ${name} 所需 ${size} 字节，剩余 ${buffer.length - offset} 字节`); };
  for (const parameter of normalizedParameters(parameters)) {
    const { name, type } = parameter; let result;
    if (type === 'bytes') { result = buffer.subarray(offset).toString('hex').toUpperCase(); offset = buffer.length; }
    else if (type === 'string') { need(4, name); const length = little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset); offset += 4; need(length, name); result = buffer.subarray(offset, offset + length).toString('utf8'); offset += length; }
    else { const sizes = { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8, boolean: 1 }, size = sizes[type]; need(size, name);
      if (type === 'uint8') result = buffer.readUInt8(offset); else if (type === 'int8') result = buffer.readInt8(offset); else if (type === 'uint16') result = little ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset); else if (type === 'int16') result = little ? buffer.readInt16LE(offset) : buffer.readInt16BE(offset); else if (type === 'uint32') result = little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset); else if (type === 'int32') result = little ? buffer.readInt32LE(offset) : buffer.readInt32BE(offset); else if (type === 'float32') result = little ? buffer.readFloatLE(offset) : buffer.readFloatBE(offset); else if (type === 'float64') result = little ? buffer.readDoubleLE(offset) : buffer.readDoubleBE(offset); else result = Boolean(buffer.readUInt8(offset)); offset += size;
    }
    values.push({ name, type, value: result });
  }
  return { values, consumed: offset, remaining: buffer.subarray(offset).toString('hex').toUpperCase() };
}
const requestPayload = input => Array.isArray(input.parameters) && input.parameters.length ? encodeParameters(input.parameters, input.byteOrder) : payloadBuffer(input.payload, input.encoding);
function encodeSomeIp(input) {
  const payload = requestPayload(input), buffer = Buffer.alloc(16 + payload.length);
  buffer.writeUInt16BE(integer(input.serviceId, 0, 0, 0xffff), 0); buffer.writeUInt16BE(integer(input.methodId, 0, 0, 0xffff), 2);
  buffer.writeUInt32BE(payload.length + 8, 4); buffer.writeUInt16BE(integer(input.clientId, 1, 0, 0xffff), 8); buffer.writeUInt16BE(integer(input.sessionId, 1, 0, 0xffff), 10);
  buffer[12] = 1; buffer[13] = integer(input.majorVersion, 1, 0, 255); buffer[14] = integer(input.messageType, 0, 0, 255); buffer[15] = 0; payload.copy(buffer, 16); return buffer;
}
function decodeSomeIp(buffer) {
  if (buffer.length < 16) return { valid: false, error: 'SOME/IP 报文不足 16 字节', payload: buffer.toString('hex') };
  const declared = buffer.readUInt32BE(4), payloadLength = Math.max(0, Math.min(buffer.length - 16, declared - 8));
  return { valid: declared >= 8 && declared + 8 <= buffer.length, serviceId: buffer.readUInt16BE(0), methodId: buffer.readUInt16BE(2), length: declared, clientId: buffer.readUInt16BE(8), sessionId: buffer.readUInt16BE(10), protocolVersion: buffer[12], interfaceVersion: buffer[13], messageType: buffer[14], returnCode: buffer[15], payload: buffer.subarray(16, 16 + payloadLength).toString('hex').toUpperCase() };
}
function encodeDds(input) {
  const payload = requestPayload(input), guid = randomBytes(12), bodyLength = 24 + payload.length, buffer = Buffer.alloc(24 + bodyLength);
  buffer.write('RTPS', 0, 'ascii'); buffer[4] = 2; buffer[5] = 3; buffer[6] = 0x01; buffer[7] = 0x0f; guid.copy(buffer, 8);
  buffer[20] = 0x15; buffer[21] = 0x05; buffer.writeUInt16LE(bodyLength, 22); buffer.writeUInt16LE(0, 24); buffer.writeUInt16LE(16, 26);
  buffer.writeUInt32BE(0, 28); buffer.writeUInt32BE(integer(input.writerId, 0x000003c2), 32); buffer.writeInt32LE(0, 36); buffer.writeUInt32LE(integer(input.sequenceNumber, 1, 1), 40);
  buffer.writeUInt16BE(0x0001, 44); buffer.writeUInt16BE(0, 46); payload.copy(buffer, 48); return buffer;
}
function decodeDds(buffer) {
  if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'RTPS') return { valid: false, error: '不是有效的 RTPS 报文', payload: buffer.toString('hex').toUpperCase() };
  const result = { valid: true, protocolVersion: `${buffer[4]}.${buffer[5]}`, vendorId: buffer.subarray(6, 8).toString('hex').toUpperCase(), guidPrefix: buffer.subarray(8, 20).toString('hex').toUpperCase(), payload: '' };
  for (let offset = 20; offset + 4 <= buffer.length;) {
    const id = buffer[offset], little = Boolean(buffer[offset + 1] & 1), length = little ? buffer.readUInt16LE(offset + 2) : buffer.readUInt16BE(offset + 2), end = length ? Math.min(buffer.length, offset + 4 + length) : buffer.length;
    if (id === 0x15 && end >= offset + 28) { result.writerId = buffer.readUInt32BE(offset + 12); result.sequenceNumber = little ? buffer.readUInt32LE(offset + 20) : buffer.readUInt32BE(offset + 20); result.payload = buffer.subarray(offset + 28, end).toString('hex').toUpperCase(); break; }
    offset = end > offset + 4 ? end : offset + 4;
  }
  return result;
}
function encodeDoIp(input) {
  let payload = requestPayload(input); const payloadType = integer(input.payloadType, 0x8001, 0, 0xffff);
  if (payloadType === 0x8001) { const diagnostic = Buffer.alloc(4 + payload.length); diagnostic.writeUInt16BE(integer(input.sourceAddress, 0x0e00, 0, 0xffff), 0); diagnostic.writeUInt16BE(integer(input.targetAddress, 1, 0, 0xffff), 2); payload.copy(diagnostic, 4); payload = diagnostic; }
  const buffer = Buffer.alloc(8 + payload.length), version = integer(input.protocolVersion, 2, 0, 255); buffer[0] = version; buffer[1] = version ^ 0xff; buffer.writeUInt16BE(payloadType, 2); buffer.writeUInt32BE(payload.length, 4); payload.copy(buffer, 8); return buffer;
}
function decodeDoIp(buffer) {
  if (buffer.length < 8) return { valid: false, error: 'DoIP 报文不足 8 字节', payload: buffer.toString('hex').toUpperCase() };
  const protocolVersion = buffer[0], inverseVersion = buffer[1], payloadType = buffer.readUInt16BE(2), length = buffer.readUInt32BE(4), end = Math.min(buffer.length, 8 + length), result = { valid: (protocolVersion ^ inverseVersion) === 0xff && 8 + length <= buffer.length, protocolVersion, inverseVersion, payloadType, length };
  if (payloadType === 0x8001 && end >= 12) { result.sourceAddress = buffer.readUInt16BE(8); result.targetAddress = buffer.readUInt16BE(10); result.payload = buffer.subarray(12, end).toString('hex').toUpperCase(); } else result.payload = buffer.subarray(8, end).toString('hex').toUpperCase();
  return result;
}
function macBytes(input, field) {
  const compact = String(input || '').replace(/[:-]/g, ''); if (!/^[0-9a-f]{12}$/i.test(compact)) throw new Error(`${field} 必须是 6 字节 MAC 地址`); return Buffer.from(compact, 'hex');
}
const formatMac = buffer => [...buffer].map(byte => byte.toString(16).padStart(2, '0')).join(':').toUpperCase();
function encodeEthernet(input) {
  const payload = requestPayload(input), vlanId = integer(input.vlanId, 0, 0, 4095), tagged = vlanId > 0, buffer = Buffer.alloc((tagged ? 18 : 14) + payload.length);
  macBytes(input.destinationMac, '目标 MAC').copy(buffer, 0); macBytes(input.sourceMac, '源 MAC').copy(buffer, 6);
  if (tagged) { buffer.writeUInt16BE(0x8100, 12); buffer.writeUInt16BE(vlanId, 14); buffer.writeUInt16BE(integer(input.etherType, 0x0800, 0, 0xffff), 16); } else buffer.writeUInt16BE(integer(input.etherType, 0x0800, 0, 0xffff), 12);
  payload.copy(buffer, tagged ? 18 : 14); return buffer;
}
function decodeEthernet(buffer) {
  if (buffer.length < 14) return { valid: false, error: 'Ethernet 帧不足 14 字节', payload: buffer.toString('hex').toUpperCase() };
  let etherType = buffer.readUInt16BE(12), offset = 14, vlanId = 0; if (etherType === 0x8100 && buffer.length >= 18) { vlanId = buffer.readUInt16BE(14) & 0x0fff; etherType = buffer.readUInt16BE(16); offset = 18; }
  return { valid: true, destinationMac: formatMac(buffer.subarray(0, 6)), sourceMac: formatMac(buffer.subarray(6, 12)), etherType, vlanId, payload: buffer.subarray(offset).toString('hex').toUpperCase() };
}
const canDlc = length => length <= 8 ? length : [12, 16, 20, 24, 32, 48, 64].findIndex(size => length <= size) + 9;
function encodeCan(input) {
  const payload = requestPayload(input), fd = input.protocol === 'canfd', limit = fd ? 64 : 8; if (payload.length > limit) throw new Error(`${fd ? 'CAN FD' : 'CAN'} 数据最多 ${limit} 字节`);
  const buffer = Buffer.alloc(14 + payload.length), extended = Boolean(input.extended), identifier = integer(input.canId, 0x100, 0, extended ? 0x1fffffff : 0x7ff); buffer.write('LCAN', 0, 'ascii'); buffer[4] = 1; buffer[5] = (fd ? 1 : 0) | (extended ? 2 : 0) | (fd && input.brs ? 4 : 0) | (input.rtr ? 8 : 0); buffer[6] = canDlc(payload.length); buffer[7] = 0; buffer.writeUInt32BE(identifier, 8); buffer.writeUInt16BE(payload.length, 12); payload.copy(buffer, 14); return buffer;
}
function decodeCan(buffer) {
  if (buffer.length < 14 || buffer.toString('ascii', 0, 4) !== 'LCAN') return { valid: false, error: '不是有效的 Local Code CAN 虚拟总线报文', payload: buffer.toString('hex').toUpperCase() };
  const flags = buffer[5], length = buffer.readUInt16BE(12), end = Math.min(buffer.length, 14 + length); return { valid: 14 + length <= buffer.length, canFd: Boolean(flags & 1), extended: Boolean(flags & 2), brs: Boolean(flags & 4), rtr: Boolean(flags & 8), dlc: buffer[6], canId: buffer.readUInt32BE(8), length, payload: buffer.subarray(14, end).toString('hex').toUpperCase() };
}
function encodePacket(input, sequence) { return input.protocol === 'someip' ? encodeSomeIp(input) : input.protocol === 'dds' ? encodeDds({ ...input, sequenceNumber: sequence }) : input.protocol === 'doip' ? encodeDoIp(input) : input.protocol === 'ethernet' ? encodeEthernet(input) : encodeCan(input); }
function decodePacket(protocol, buffer) { return protocol === 'someip' ? decodeSomeIp(buffer) : protocol === 'dds' ? decodeDds(buffer) : protocol === 'doip' ? decodeDoIp(buffer) : protocol === 'ethernet' ? decodeEthernet(buffer) : decodeCan(buffer); }
function validateNetwork(input, allowZero = false) {
  if (!input || !['someip', 'dds', 'doip', 'ethernet', 'can', 'canfd'].includes(input.protocol)) throw new Error('不支持的仿真协议');
  const address = String(input.address || '').trim(); if (!address || address.length > 255) throw new Error('目标地址无效');
  const port = integer(input.port, -1, allowZero ? 0 : 1, 65535); if (port < (allowZero ? 0 : 1)) throw new Error('端口必须在 1 到 65535 之间');
  return { address, port };
}
class ProtocolSimulator {
  constructor(onEvent = () => {}) { this.onEvent = onEvent; this.socket = null; this.listening = null; this.sequence = 1; this.connections = new Set(); }
  state() { return this.listening ? { listening: true, ...this.listening } : { listening: false }; }
  received(input, message, remote) {
    const decoded = decodePacket(input.protocol, message);
    if (input.protocol === 'someip' && input.filterMatching && (decoded.serviceId !== integer(input.serviceId, 0) || decoded.methodId !== integer(input.methodId, 0))) return;
    if (['can', 'canfd'].includes(input.protocol) && input.filterMatching && decoded.canId !== integer(input.canId, 0)) return;
    if (input.parameters?.length && decoded.payload !== undefined) { try { decoded.parameters = decodeParameters(decoded.payload, input.parameters, input.byteOrder); } catch (error) { decoded.parameterError = error.message; } }
    this.onEvent({ type: 'received', at: Date.now(), protocol: input.protocol, transport: input.transport || 'udp', remote, bytes: message.length, hex: message.toString('hex').toUpperCase(), decoded });
  }
  async start(input) {
    await this.stop(); const { address, port } = validateNetwork({ ...input, address: input.bindAddress || input.address || '0.0.0.0', port: input.bindPort ?? input.port }, true);
    const transport = input.transport === 'tcp' ? 'tcp' : 'udp';
    if (transport === 'tcp') {
      const server = net.createServer(connection => { this.connections.add(connection); let pending = Buffer.alloc(0); connection.on('data', data => { pending = Buffer.concat([pending, data]); if (input.protocol === 'doip') { while (pending.length >= 8) { const length = pending.readUInt32BE(4) + 8; if (pending.length < length) break; this.received(input, pending.subarray(0, length), { address: connection.remoteAddress, port: connection.remotePort }); pending = pending.subarray(length); } } else { this.received(input, pending, { address: connection.remoteAddress, port: connection.remotePort }); pending = Buffer.alloc(0); } }); connection.on('close', () => this.connections.delete(connection)); connection.on('error', error => this.onEvent({ type: 'error', at: Date.now(), message: error.message })); });
      this.socket = server; server.on('error', error => this.onEvent({ type: 'error', at: Date.now(), message: error.message }));
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, address, () => { server.removeListener('error', reject); resolve(); }); });
      const bound = server.address(); this.listening = { protocol: input.protocol, transport, address: bound.address, port: bound.port }; this.onEvent({ type: 'listening', at: Date.now(), ...this.listening }); return this.state();
    }
    const socket = dgram.createSocket(address.includes(':') ? 'udp6' : 'udp4'); this.socket = socket;
    socket.on('message', (message, remote) => this.received(input, message, remote));
    socket.on('error', error => this.onEvent({ type: 'error', at: Date.now(), message: error.message }));
    await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(port, address, () => { socket.removeListener('error', reject); resolve(); }); });
    const bound = socket.address(); this.listening = { protocol: input.protocol, transport, address: bound.address, port: bound.port }; this.onEvent({ type: 'listening', at: Date.now(), ...this.listening }); return this.state();
  }
  async send(input) {
    const target = validateNetwork(input), message = encodePacket(input, this.sequence++), transport = input.transport === 'tcp' ? 'tcp' : 'udp';
    if (transport === 'tcp') await new Promise((resolve, reject) => { const socket = net.createConnection({ host: target.address, port: target.port }, () => socket.end(message)); socket.once('error', reject); socket.once('close', hadError => hadError ? undefined : resolve()); });
    else { const socket = this.socket && this.listening?.transport === 'udp' ? this.socket : dgram.createSocket(target.address.includes(':') ? 'udp6' : 'udp4'); await new Promise((resolve, reject) => socket.send(message, target.port, target.address, error => error ? reject(error) : resolve())); if (socket !== this.socket) socket.close(); }
    const decoded = decodePacket(input.protocol, message); if (input.parameters?.length) decoded.parameters = decodeParameters(decoded.payload, input.parameters, input.byteOrder);
    const event = { type: 'sent', at: Date.now(), protocol: input.protocol, transport, remote: target, bytes: message.length, hex: message.toString('hex').toUpperCase(), decoded }; this.onEvent(event); return event;
  }
  async stop() { const socket = this.socket; this.socket = null; this.listening = null; for (const connection of this.connections) connection.destroy(); this.connections.clear(); if (socket) await new Promise(resolve => { try { socket.close(resolve); } catch { resolve(); } }); return this.state(); }
  close() { return this.stop(); }
}

module.exports = { analyzeProtocolConfigurations, ProtocolSimulator, encodeSomeIp, decodeSomeIp, encodeDds, decodeDds, encodeDoIp, decodeDoIp, encodeEthernet, decodeEthernet, encodeCan, decodeCan, payloadBuffer, encodeParameters, decodeParameters };
