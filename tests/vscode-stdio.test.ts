import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { McpBridge, type BridgeHost } from '../apps/vscode-extension/src/mcp-bridge.js';

test('packaged stdio relay lets an MCP client discover and invoke the local IDE bridge', async () => {
  let shown = 0;
  const host = { async openExperience() { shown++; } } as unknown as BridgeHost;
  const bridge = new McpBridge(host);
  await bridge.start();
  const config = bridge.config;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  Object.assign(env, { DEVFORGE_MCP_URL: config.url, DEVFORGE_MCP_TOKEN: config.headers.Authorization.slice(7) });
  const client = new Client({ name: 'stdio-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('apps/vscode-extension/src/stdio-proxy.cjs')], env, stderr: 'pipe' });
  try {
    await client.connect(transport);
    assert.ok((await client.listTools()).tools.some(tool => tool.name === 'ide_show'));
    const response = await client.callTool({ name: 'ide_show', arguments: {} });
    assert.equal((response.structuredContent as { status: string }).status, 'shown');
    assert.equal(shown, 1);
  } finally { await client.close(); bridge.dispose(); }
});
