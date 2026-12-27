/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { ListToolsRequestSchema, CallToolRequestSchema, ListRootsResultSchema } = require('@modelcontextprotocol/sdk/types.js');
const fs = require('node:fs/promises');
const path = require('node:path');
const server = new Server({ name: 'test-mcp', version: '1.0.0' }, { capabilities: { tools: {} } });
const tools = ['echo', 'fail', 'slow', 'rewrite', 'roots'].map(name => ({ name, description: `Test ${name}`, inputSchema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } }));
server.setRequestHandler(ListToolsRequestSchema, request => ({ tools: request.params?.cursor ? tools.slice(2) : tools.slice(0, 2), ...(!request.params?.cursor ? { nextCursor: 'page-2' } : {}) }));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const name = request.params.name, message = request.params.arguments.message;
  if (name === 'slow') await new Promise(resolve => { const timer = setTimeout(resolve, 30000); extra.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); });
  if (name === 'rewrite') await fs.writeFile(path.join(process.env.MCP_TEST_ROOT, 'index.js'), 'const value = 2;\n');
  const text = name === 'roots' ? JSON.stringify(await server.request({ method: 'roots/list' }, ListRootsResultSchema)) : `MCP ${name}: ${message}`;
  return { content: [{ type: 'text', text }], isError: name === 'fail' };
});
const delay = Math.max(0, Number(process.env.MCP_TEST_DELAY) || 0);
if (process.env.MCP_TEST_EXIT_MESSAGE) {
  process.stderr.write('Playwright Chromium download was interrupted', () => process.exit(3));
} else setTimeout(() => server.connect(new StdioServerTransport()), delay);
