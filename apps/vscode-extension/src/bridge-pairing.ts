import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import discovery from './bridge-discovery.cjs';
import relayInstaller from './relay-install.cjs';
import { McpBridge } from './mcp-bridge.js';

/** Owns pairing state and endpoint announcements for the local VS Code host. */
export class BridgePairing {
  private pairing?: Promise<{ file: string; key: string }>;

  constructor(private readonly context: vscode.ExtensionContext, private readonly bridge: McpBridge) {}

  private async credentials(): Promise<{ file: string; key: string }> {
    if (!vscode.workspace.isTrusted) throw new Error('Trust the workspace before starting the DevForge bridge.');
    if (!this.pairing) this.pairing = (async () => {
      let key = await this.context.secrets.get('devforge.localPairingKey');
      if (!key || !/^[0-9a-f]{64}$/.test(key)) {
        key = randomBytes(32).toString('hex');
        await this.context.secrets.store('devforge.localPairingKey', key);
      }
      return { file: vscode.Uri.joinPath(this.context.globalStorageUri, 'bridge-v1.json').fsPath, key };
    })();
    try { return await this.pairing; }
    catch (error) { this.pairing = undefined; throw error; }
  }

  async start(): Promise<void> {
    const pairing = await this.credentials();
    await this.installRelay();
    await this.bridge.start();
    await discovery.publish(pairing.file, pairing.key, this.bridge.config);
  }

  async relayConfig(): Promise<{ command: string; args: string[]; env: Record<string, string> }> {
    const pairing = await this.credentials();
    await this.start();
    return {
      command: process.execPath,
      args: [vscode.Uri.joinPath(this.context.globalStorageUri, 'relay', 'relay-launcher.cjs').fsPath],
      env: { ELECTRON_RUN_AS_NODE: '1', DEVFORGE_DISCOVERY_FILE: pairing.file, DEVFORGE_PAIRING_KEY: pairing.key }
    };
  }

  private async installRelay(): Promise<void> {
    const source = vscode.Uri.joinPath(this.context.extensionUri, 'dist').fsPath;
    const target = vscode.Uri.joinPath(this.context.globalStorageUri, 'relay').fsPath;
    await relayInstaller.install(source, target);
  }
}
