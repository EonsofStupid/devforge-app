// Local MCP stdio-to-HTTP relay. It does not provide filesystem or editor access.
// The VS Code extension owns authorization and all tools.
const readline = require('node:readline');
const fs = require('node:fs/promises');
const path = require('node:path');
const discovery = require('./bridge-discovery.cjs');

const endpoint = process.env.DEVFORGE_MCP_URL || '';
const token = process.env.DEVFORGE_MCP_TOKEN || '';
const discoveryFile = process.env.DEVFORGE_DISCOVERY_FILE || '';
const discoveryDir = process.env.DEVFORGE_DISCOVERY_DIR || '';
const pairingKey = process.env.DEVFORGE_PAIRING_KEY || '';
const paired = !!discoveryFile && /^[0-9a-f]{64}$/.test(pairingKey);
const registered = !!discoveryDir && /^[0-9a-f]{64}$/.test(pairingKey);
if (!registered && !paired && (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/.test(endpoint) || !/^[0-9a-f]{64}$/.test(token))) {
  process.stderr.write('DevForge: invalid local bridge configuration. Copy a fresh configuration from VS Code.\n');
  process.exit(1);
}

let protocolVersion;
async function forward(line) {
  let message;
  try { message = JSON.parse(line); }
  catch { return; }
  if (!message || typeof message !== 'object' || Array.isArray(message)) return;
  const id = message.id;
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
  try {
    if (Buffer.byteLength(line, 'utf8') > 65536) throw new Error('Request exceeds the size limit.');
    const siblingRegistry = paired ? path.join(path.dirname(discoveryFile), 'bridge-registry') : '';
    const migrated = siblingRegistry && await fs.stat(siblingRegistry).then(value => value.isDirectory()).catch(() => false);
    const active = registered || migrated ? await discovery.select(discoveryDir || siblingRegistry, pairingKey, process.cwd()) : paired ? await discovery.read(discoveryFile, pairingKey) : { url: endpoint, headers: { Authorization: `Bearer ${token}` } };
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: active.headers.Authorization };
    if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;
    const response = await fetch(active.url, { method: 'POST', headers, body: line });
    if (response.status === 202 || response.status === 204) return;
    if (!response.ok) throw new Error(`Local bridge returned HTTP ${response.status}.`);
    const answer = await response.json();
    if (message.method === 'initialize' && typeof answer?.result?.protocolVersion === 'string') protocolVersion = answer.result.protocolVersion;
    if (hasId) process.stdout.write(`${JSON.stringify(answer)}\n`);
  } catch (error) {
    if (hasId) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: error instanceof Error ? error.message : 'Local bridge unavailable.' } })}\n`);
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => { void forward(line); });
