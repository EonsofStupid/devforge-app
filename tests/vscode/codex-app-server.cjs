// Optional real Codex protocol integration; never runs a model or alters user config.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs/promises');

module.exports = async function verifyCodex({ api, workspace, standaloneUrl }) {
  const relay = await api.pairedRelayConfig();
  const codexHome = path.join(workspace, '..', 'codex-integration-home');
  await fs.mkdir(codexHome, { recursive: true });
  const args = ['app-server', '-c', `mcp_servers.devforge.command=${JSON.stringify(relay.command)}`,
    '-c', `mcp_servers.devforge.args=${JSON.stringify(relay.args)}`,
    '-c', 'mcp_servers.devforge.env_vars=["ELECTRON_RUN_AS_NODE","DEVFORGE_DISCOVERY_DIR","DEVFORGE_PAIRING_KEY"]',
    '-c', 'mcp_servers.devforge.startup_timeout_sec=30'];
  const child = spawn(process.env.DEVFORGE_TEST_CODEX_EXE, args, { cwd: workspace, env: { ...process.env, ...relay.env, CODEX_HOME: codexHome }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const pending = new Map(); let sequence = 0; let stderr = '';
  child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-4000); });
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', line => { try { const value = JSON.parse(line); const found = pending.get(value.id); if (found) { pending.delete(value.id); clearTimeout(found.timer); value.error ? found.reject(new Error(JSON.stringify(value.error))) : found.resolve(value.result); } } catch {} });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence; const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Codex ${method} timed out.`)); }, 30000);
    pending.set(id, { resolve, reject, timer }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  try {
    await rpc('initialize', { clientInfo: { name: 'devforge-integration-test', version: '1' }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }) + '\n');
    const started = await rpc('thread/start', { cwd: workspace, ephemeral: true });
    const threadId = started.thread.id;
    const inventory = await rpc('mcpServerStatus/list', { threadId, serverName: 'devforge' });
    assert.ok(inventory.data.some(server => server.name === 'devforge' && server.tools.ide_preview_workspace_replace), 'Codex discovers the real DevForge tool');
    const call = async (tool, arguments_) => rpc('mcpServer/tool/call', { threadId, server: 'devforge', tool, arguments: arguments_ });
    const native = (await call('ide_execute_intent', { request: { intent: 'find_replace', query: 'Reviewed', replacement: 'Proven', scope: 'second.md' } })).structuredContent;
    if (process.env.DEVFORGE_VSCODE_DEV_ROOT) {
      assert.equal(native.status, 'awaiting_review');
      assert.equal(native.route, 'ide_native_search_review');
      await api.nativeSearchReview.onMessage({ type: 'cancel', id: native.requestId });
      assert.equal((await call('ide_native_search_status', { requestId: native.requestId })).structuredContent.status, 'cancelled');
    } else {
      assert.deepEqual(native, { status: 'requested', route: 'ide_find_replace', results: 'unavailable', replacement: 'not_applied', nativeReview: 'unavailable' });
    }
    const startedReview = (await call('ide_preview_workspace_replace', { query: 'Reviewed', replacement: 'Proven', scope: 'second.md' })).structuredContent;
    assert.equal(startedReview.status, 'awaiting_review');
    await api.onMessage({ type: 'replaceApply', id: startedReview.requestId });
    assert.equal((await call('ide_workspace_replace_status', { requestId: startedReview.requestId })).structuredContent.status, 'applied');
    console.log('PASS: Installed Codex app-server discovered, invoked, and received the DevForge replacement outcome');
  } catch (error) { throw new Error(`Codex app-server integration failed: ${error.message}. ${stderr.slice(-1000)}`); }
  finally { for (const value of pending.values()) clearTimeout(value.timer); lines.close(); child.kill(); }
};
