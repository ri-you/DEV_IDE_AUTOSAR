/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeProtocolConfigurations, ProtocolSimulator, encodeSomeIp, decodeSomeIp, encodeDds, decodeDds, encodeDoIp, decodeDoIp, encodeEthernet, decodeEthernet, encodeCan, decodeCan, payloadBuffer, encodeParameters, decodeParameters } = require('../src/core/protocol-simulator.cjs');

test('extracts SOME/IP and DDS simulation configurations from ARXML', () => {
  const xml = `<AUTOSAR><SOMEIP-SERVICE-INTERFACE-DEPLOYMENT><SHORT-NAME>VehicleService</SHORT-NAME><SERVICE-INTERFACE-REF>/Demo/Vehicle_I</SERVICE-INTERFACE-REF><SERVICE-INTERFACE-ID>4660</SERVICE-INTERFACE-ID><MAJOR-VERSION>2</MAJOR-VERSION><SOMEIP-METHOD-DEPLOYMENT><METHOD-REF>/Demo/Vehicle_I/GetSpeed</METHOD-REF><METHOD-ID>17</METHOD-ID></SOMEIP-METHOD-DEPLOYMENT><SOMEIP-EVENT-DEPLOYMENT><EVENT-REF>/Demo/Vehicle_I/SpeedChanged</EVENT-REF><EVENT-ID>32769</EVENT-ID></SOMEIP-EVENT-DEPLOYMENT></SOMEIP-SERVICE-INTERFACE-DEPLOYMENT><DDS-SERVICE-INTERFACE-DEPLOYMENT><SHORT-NAME>VehicleTopic</SHORT-NAME><TOPIC-NAME>VehicleState</TOPIC-NAME><DOMAIN-ID>7</DOMAIN-ID><WRITER-ID>962</WRITER-ID></DDS-SERVICE-INTERFACE-DEPLOYMENT><IPV-4-ADDRESS-SOURCE>127.0.0.1</IPV-4-ADDRESS-SOURCE><UDP-PORT>30500</UDP-PORT></AUTOSAR>`;
  const project = { files: new Map([['deployment.arxml', { path: 'deployment.arxml', text: xml }]]) };
  const result = analyzeProtocolConfigurations(project), someip = result.configurations.find(item => item.protocol === 'someip'), dds = result.configurations.find(item => item.protocol === 'dds');
  assert.equal(someip.serviceId, 0x1234); assert.equal(someip.majorVersion, 2); assert.equal(someip.address, '127.0.0.1'); assert.equal(someip.port, 30500);
  assert.deepEqual(someip.members.map(item => [item.name, item.id, item.kind]), [['GetSpeed', 17, 'method'], ['SpeedChanged', 32769, 'event']]);
  assert.equal(dds.topic, 'VehicleState'); assert.equal(dds.domainId, 7); assert.equal(dds.writerId, 962); assert.equal(dds.source, 'deployment.arxml');
});

test('extracts DoIP, Ethernet, CAN and CAN FD configurations from ARXML', () => {
  const xml = `<AUTOSAR><DO-IP-CONNECTION><SHORT-NAME>Diagnostics</SHORT-NAME><LOGICAL-ADDRESS>3584</LOGICAL-ADDRESS><TARGET-ADDRESS>1</TARGET-ADDRESS><TCP-PORT>13400</TCP-PORT></DO-IP-CONNECTION><ETHERNET-COMMUNICATION-CONNECTOR><SHORT-NAME>Eth0</SHORT-NAME><MAC-ADDRESS>02:11:22:33:44:55</MAC-ADDRESS><VLAN-ID>7</VLAN-ID></ETHERNET-COMMUNICATION-CONNECTOR><CAN-FRAME><SHORT-NAME>VehicleState</SHORT-NAME><CAN-IDENTIFIER>291</CAN-IDENTIFIER></CAN-FRAME><CAN-FRAME><SHORT-NAME>FastState</SHORT-NAME><CAN-IDENTIFIER>292</CAN-IDENTIFIER><CAN-FD-ENABLED>true</CAN-FD-ENABLED><BIT-RATE-SWITCH>true</BIT-RATE-SWITCH></CAN-FRAME></AUTOSAR>`;
  const result = analyzeProtocolConfigurations({ files: new Map([['network.arxml', { path: 'network.arxml', text: xml }]]) });
  assert.equal(result.configurations.find(item => item.protocol === 'doip').port, 13400);
  assert.equal(result.configurations.find(item => item.protocol === 'ethernet').vlanId, 7);
  assert.equal(result.configurations.find(item => item.protocol === 'can').canId, 291);
  assert.equal(result.configurations.find(item => item.protocol === 'canfd').canId, 292);
  assert.deepEqual(Object.keys(result.defaults).sort(), ['can', 'canfd', 'dds', 'doip', 'ethernet', 'someip']);
});

test('encodes and decodes a SOME/IP header and payload', () => {
  const packet = encodeSomeIp({ serviceId: '0x1234', methodId: '0x8001', clientId: 2, sessionId: 3, majorVersion: 4, messageType: '0x02', encoding: 'hex', payload: '01 FF 0A' });
  assert.equal(packet.length, 19);
  assert.deepEqual(decodeSomeIp(packet), { valid: true, serviceId: 0x1234, methodId: 0x8001, length: 11, clientId: 2, sessionId: 3, protocolVersion: 1, interfaceVersion: 4, messageType: 2, returnCode: 0, payload: '01FF0A' });
});

test('encodes an RTPS DATA submessage and recovers its writer and payload', () => {
  const packet = encodeDds({ writerId: '0x000003C2', sequenceNumber: 9, encoding: 'text', payload: 'speed=42' });
  const decoded = decodeDds(packet);
  assert.equal(packet.toString('ascii', 0, 4), 'RTPS'); assert.equal(decoded.valid, true); assert.equal(decoded.protocolVersion, '2.3'); assert.equal(decoded.writerId, 0x000003c2); assert.equal(decoded.sequenceNumber, 9); assert.equal(Buffer.from(decoded.payload, 'hex').toString(), 'speed=42');
  assert.equal(payloadBuffer('AA bb:01', 'hex').toString('hex'), 'aabb01'); assert.throws(() => payloadBuffer('ABC', 'hex'), /完整的字节/);
});

test('serializes and parses manually configured typed parameters in order', () => {
  const parameters = [{ name: 'speed', type: 'uint16', value: '258' }, { name: 'valid', type: 'boolean', value: 'true' }, { name: 'label', type: 'string', value: 'EV' }, { name: 'tail', type: 'bytes', value: 'AA FF' }];
  const encoded = encodeParameters(parameters, 'big');
  assert.equal(encoded.toString('hex'), '010201000000024556aaff');
  const decoded = decodeParameters(encoded, parameters.map(({ name, type }) => ({ name, type })), 'big');
  assert.deepEqual(decoded.values, [{ name: 'speed', type: 'uint16', value: 258 }, { name: 'valid', type: 'boolean', value: true }, { name: 'label', type: 'string', value: 'EV' }, { name: 'tail', type: 'bytes', value: 'AAFF' }]);
  assert.equal(decoded.remaining, '');
  assert.equal(decodeParameters(encodeParameters([{ name: 'temperature', type: 'float32', value: '12.5' }], 'little'), [{ name: 'temperature', type: 'float32' }], 'little').values[0].value, 12.5);
});

test('sends and receives SOME/IP over the real UDP loopback interface', async t => {
  let receive;
  const received = new Promise(resolve => { receive = resolve; });
  const simulator = new ProtocolSimulator(event => { if (event.type === 'received') receive(event); });
  t.after(() => simulator.close());
  const state = await simulator.start({ protocol: 'someip', bindAddress: '127.0.0.1', bindPort: 0 });
  assert.equal(state.listening, true); assert.ok(state.port > 0);
  await simulator.send({ protocol: 'someip', address: '127.0.0.1', port: state.port, serviceId: 0x2222, methodId: 9, encoding: 'hex', payload: 'CA FE' });
  const event = await Promise.race([received, new Promise((_, reject) => setTimeout(() => reject(new Error('UDP loopback timeout')), 1000))]);
  assert.equal(event.decoded.serviceId, 0x2222); assert.equal(event.decoded.methodId, 9); assert.equal(event.decoded.payload, 'CAFE');
});

test('encodes and decodes DoIP diagnostic messages', () => {
  const packet = encodeDoIp({ protocol: 'doip', protocolVersion: 2, payloadType: 0x8001, sourceAddress: 0x0e00, targetAddress: 0x0001, encoding: 'hex', payload: '22 F1 90' });
  assert.deepEqual(decodeDoIp(packet), { valid: true, protocolVersion: 2, inverseVersion: 0xfd, payloadType: 0x8001, length: 7, sourceAddress: 0x0e00, targetAddress: 1, payload: '22F190' });
});

test('encodes Ethernet VLAN frames and CAN/CAN FD virtual bus frames', () => {
  const ethernet = decodeEthernet(encodeEthernet({ protocol: 'ethernet', destinationMac: '01:02:03:04:05:06', sourceMac: '0A:0B:0C:0D:0E:0F', etherType: 0x0800, vlanId: 42, encoding: 'hex', payload: 'DE AD' }));
  assert.deepEqual(ethernet, { valid: true, destinationMac: '01:02:03:04:05:06', sourceMac: '0A:0B:0C:0D:0E:0F', etherType: 0x0800, vlanId: 42, payload: 'DEAD' });
  const can = decodeCan(encodeCan({ protocol: 'can', canId: 0x321, encoding: 'hex', payload: '01 02 03' })); assert.equal(can.canFd, false); assert.equal(can.canId, 0x321); assert.equal(can.dlc, 3); assert.equal(can.payload, '010203');
  const canFd = decodeCan(encodeCan({ protocol: 'canfd', canId: 0x18daf110, extended: true, brs: true, encoding: 'hex', payload: '00 '.repeat(12) })); assert.equal(canFd.canFd, true); assert.equal(canFd.extended, true); assert.equal(canFd.brs, true); assert.equal(canFd.dlc, 9); assert.equal(canFd.length, 12);
  assert.throws(() => encodeCan({ protocol: 'can', canId: 1, encoding: 'hex', payload: '00 '.repeat(9) }), /最多 8 字节/);
});

test('sends and receives DoIP over a real TCP loopback connection', async t => {
  let receive; const received = new Promise(resolve => { receive = resolve; });
  const simulator = new ProtocolSimulator(event => { if (event.type === 'received') receive(event); }); t.after(() => simulator.close());
  const state = await simulator.start({ protocol: 'doip', transport: 'tcp', bindAddress: '127.0.0.1', bindPort: 0 });
  await simulator.send({ protocol: 'doip', transport: 'tcp', address: '127.0.0.1', port: state.port, payloadType: 0x8001, sourceAddress: 0x0e00, targetAddress: 1, encoding: 'hex', payload: '10 03' });
  const event = await Promise.race([received, new Promise((_, reject) => setTimeout(() => reject(new Error('DoIP TCP timeout')), 1000))]); assert.equal(event.decoded.valid, true); assert.equal(event.decoded.payload, '1003');
});
