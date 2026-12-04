// Executed inside the real VS Code extension host via --extensionTestsPath.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const path = require('node:path');

exports.run = async function run() {
  const extension = vscode.extensions.getExtension('eonsofstupid.devforge');
  assert.ok(extension, 'VS Code must discover the DevForge extension manifest');
  const api = await extension.activate();
  assert.ok(extension.isActive, 'DevForge must activate');
  assert.ok(api && typeof api.openExperience === 'function', 'Extension exposes real host operations');
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('devforge.open'), 'DevForge open command is registered');
  assert.ok(commands.includes('devforge.reviewFile'), 'DevForge document review command is registered');
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(process.env.DEVFORGE_TEST_WORKSPACE, 'plan.md')));
  await vscode.window.showTextDocument(document);
  assert.match(document.getText(), /Original content/);
  await vscode.commands.executeCommand('devforge.open');
  const provider = vscode.languages.registerReferenceProvider({ scheme: 'file', language: 'markdown' }, {
    provideReferences(doc) { return [new vscode.Location(doc.uri, new vscode.Position(0, 2))]; }
  });
  try {
    const refs = await api.references(document.uri.toString(), 0, 2);
    assert.equal(refs[0].line, 0, 'Uses the editor reference provider');
  } finally { provider.dispose(); }
  const review = api.reviewDocument(document.uri.toString(), 'Test review');
  for (let attempt = 0; !api.current && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(api.pending, 'Review is pending a local decision');
  await api.onMessage({ type: 'saveDocument', uri: document.uri.toString(), content: '# Revised plan\n\nSaved via DevForge.\n', version: api.current.version, requestId: api.pending.id });
  const outcome = await review;
  assert.equal(outcome.status, 'saved'); assert.equal(outcome.changed, true);
  assert.match(document.getText(), /Saved via DevForge/);
  const fs = require('node:fs/promises');
  assert.match(await fs.readFile(document.uri.fsPath, 'utf8'), /Saved via DevForge/, 'Native save persisted to disk');
  const search = await api.searchInWorkspace('Saved via DevForge', 'Updated');
  assert.equal(search.status, 'shown', 'Opens the native workspace search UI without applying changes');
  await api.bridge.start();
  const config = api.bridge.config;
  const denied = await fetch(config.url, { method: 'POST', body: '{}' });
  assert.equal(denied.status, 403, 'Bridge requires its token');
  const response = await fetch(config.url, { method: 'POST', headers: { ...config.headers, 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'host-test', version: '1' } } }) });
  assert.equal(response.status, 200, 'Actual extension-host MCP initializes');
  const toolResponse = await fetch(config.url, { method: 'POST', headers: { ...config.headers, 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ide_show_learning', arguments: { interactionId: 'did-you-know.undo' } } }) });
  const toolResult = await toolResponse.json();
  assert.equal(toolResult.result.structuredContent.status, 'requested', 'Learning request reached the real extension host');
  const guideResponse = await fetch(config.url, { method: 'POST', headers: { ...config.headers, 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ide_guide_find_replace', arguments: { query: 'Saved via DevForge', replacement: 'Updated' } } }) });
  const guideResult = await guideResponse.json();
  assert.equal(guideResult.result.structuredContent.status, 'requested', 'Guided search request reached the real extension host');
  assert.match(await fs.readFile(document.uri.fsPath, 'utf8'), /Saved via DevForge/, 'Requesting a guide does not edit the file');
  api.bridge.dispose();
  console.log('PASS: VS Code activation, native reference provider, review/save and authenticated extension-host MCP');
};
