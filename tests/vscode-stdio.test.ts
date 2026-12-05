import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { McpBridge, type BridgeHost } from '../apps/vscode-extension/src/mcp-bridge.js';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, mkdir, copyFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const discovery = createRequire(import.meta.url)(resolve('apps/vscode-extension/src/bridge-discovery.cjs'));
const relayInstaller = createRequire(import.meta.url)(resolve('apps/vscode-extension/src/relay-install.cjs'));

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

test('existing paired client configuration survives a relay upgrade', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'devforge-upgrade-'));
  const source = join(dir, 'extension-dist'); const storage = join(dir, 'global-storage');
  const file = join(storage, 'bridge.json'); const key = randomBytes(32).toString('hex');
  const bridge = new McpBridge({ async openExperience() {} } as unknown as BridgeHost);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
  Object.assign(env, { DEVFORGE_DISCOVERY_FILE: file, DEVFORGE_PAIRING_KEY: key });
  try {
    await mkdir(source, { recursive: true });
    for (const name of ['stdio-proxy.cjs', 'bridge-discovery.cjs', 'relay-launcher.cjs']) await copyFile(resolve('apps/vscode-extension/src', name), join(source, name));
    const launcher = await relayInstaller.install(source, join(storage, 'relay'));
    await bridge.start(); await discovery.publish(file, key, bridge.config);
    const call = async () => {
      const client = new Client({ name: 'upgrade-test', version: '1' });
      try { await client.connect(new StdioClientTransport({ command: process.execPath, args: [launcher], env, stderr: 'pipe' })); return await client.callTool({ name: 'ide_show', arguments: {} }); }
      finally { await client.close(); }
    };
    assert.equal(((await call()).structuredContent as { status: string }).status, 'shown');
    const before = JSON.parse(await readFile(join(storage, 'relay', 'current.json'), 'utf8'));
    await appendFile(join(source, 'stdio-proxy.cjs'), '\n// Simulated compatible extension update.\n');
    assert.equal(await relayInstaller.install(source, join(storage, 'relay')), launcher);
    const after = JSON.parse(await readFile(join(storage, 'relay', 'current.json'), 'utf8'));
    assert.notEqual(after.release, before.release);
    bridge.dispose(); await bridge.start(); await discovery.publish(file, key, bridge.config);
    assert.equal(((await call()).structuredContent as { status: string }).status, 'shown');
  } finally { bridge.dispose(); await rm(dir, { recursive: true, force: true }); }
});

test('paired relay reconnects after endpoint rotation and rejects tampered discovery', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'devforge-pair-'));
  const file = join(dir, 'bridge.json');
  const key = randomBytes(32).toString('hex');
  let shown = 0;
  const bridge = new McpBridge({ async openExperience() { shown++; } } as unknown as BridgeHost);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
  Object.assign(env, { DEVFORGE_DISCOVERY_FILE: file, DEVFORGE_PAIRING_KEY: key });
  const client = new Client({ name: 'paired-test', version: '1' });
  try {
    await bridge.start();
    const first = bridge.config;
    await discovery.publish(file, key, first);
    const envelope = await readFile(file, 'utf8');
    assert.ok(!envelope.includes(first.headers.Authorization));
    await assert.rejects(() => discovery.read(file, randomBytes(32).toString('hex')));
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('apps/vscode-extension/src/stdio-proxy.cjs')], env, stderr: 'pipe' }));
    assert.equal(((await client.callTool({ name: 'ide_show', arguments: {} })).structuredContent as { status: string }).status, 'shown');
    bridge.dispose(); await bridge.start();
    assert.notEqual(bridge.config.headers.Authorization, first.headers.Authorization);
    await discovery.publish(file, key, bridge.config);
    assert.equal(((await client.callTool({ name: 'ide_show', arguments: {} })).structuredContent as { status: string }).status, 'shown');
    assert.equal(shown, 2);
    await writeFile(file, envelope.replace('"version":1', '"version":2'));
    await assert.rejects(() => discovery.read(file, key));
  } finally { await client.close(); bridge.dispose(); await rm(dir, { recursive: true, force: true }); }
});
