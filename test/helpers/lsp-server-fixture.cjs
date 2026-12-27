/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

let buffer = Buffer.alloc(0), configId = 900;
function send(message) {
  const content = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
  const frame = Buffer.concat([Buffer.from(`Content-Length: ${content.length}\r\n\r\n`), content]);
  for (let offset = 0; offset < frame.length; offset += 7) process.stdout.write(frame.subarray(offset, offset + 7));
}
process.stdin.on('data', data => {
  buffer = Buffer.concat([buffer, data]);
  while (true) {
    const end = buffer.indexOf('\r\n\r\n'); if (end < 0) return;
    const length = Number(buffer.subarray(0, end).toString().match(/Content-Length:\s*(\d+)/i)[1]);
    if (buffer.length < end + 4 + length) return;
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length)); buffer = buffer.subarray(end + 4 + length);
    if (message.id === configId && message.result) { send({ method: 'fixture/configured', params: message.result }); continue; }
    if (message.method === 'initialize') { send({ id: message.id, result: { capabilities: { definitionProvider: true } } }); send({ id: configId, method: 'workspace/configuration', params: { items: [{ section: 'java' }] } }); }
    else if (message.method === 'echo') send({ id: message.id, result: message.params });
    else if (message.method === 'fixture-error') send({ id: message.id, error: { code: -32603, message: 'fixture failure' } });
    else if (message.method === 'fixture-exit') process.exit(0);
  }
});
