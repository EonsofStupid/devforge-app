import * as vscode from 'vscode';
import { previewSignalSchema, replayPreviewNudge } from '../../../../packages/interaction/preview-nudge.js';
import type { z } from 'zod';
import { mkdir } from 'node:fs/promises';
import * as path from 'node:path';
import type { DiagnosticStore } from '../../../../packages/workflows/diagnostic-store.js';

type Signal = z.infer<typeof previewSignalSchema>;
type Event = { runId: string; phase: string; outcome: string; at: number; elapsedMs: number; signal?: Signal };
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

/** Developer evidence only: no search terms, file content, paths, or approval authority. */
export class WorkflowDiagnostics implements vscode.Disposable {
  private events: Event[] = [];
  private panel?: vscode.WebviewPanel;
  private writeQueue: Promise<void> = Promise.resolve();
  private store?: DiagnosticStore;
  private readonly ready: Promise<void>;
  private storageStatus = 'Opening local history…';
  constructor(private readonly context: vscode.ExtensionContext) {
    this.ready = this.openStore();
  }
  private async openStore(): Promise<void> {
    try {
      const location = this.context.storageUri;
      if (!location || location.scheme !== 'file') throw new Error('Local workspace storage unavailable');
      await mkdir(location.fsPath, { recursive: true });
      const { SqliteDiagnosticStore } = await import('./sqlite-diagnostic-store.js');
      this.store = new SqliteDiagnosticStore(path.join(location.fsPath, 'workflow-diagnostics.sqlite'));
      this.events = [...this.store.recent(200), ...this.events].slice(-200);
      this.storageStatus = 'Local SQLite history';
    } catch (error) {
      this.store?.close(); this.store = undefined;
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? ` (${error.code})` : '';
      this.storageStatus = `Local history unavailable${code}; events are only in memory.`;
      void vscode.window.showWarningMessage('DevForge could not open its local diagnostic history.');
    }
    this.render();
  }
  record(runId: string, phase: string, outcome: string, started: number, signal?: Signal): void {
    const at = Date.now();
    const event: Event = { runId, phase, outcome, at, elapsedMs: Math.max(0, at - started), ...(signal ? { signal } : {}) };
    this.events.push(event);
    this.events = this.events.slice(-200);
    this.writeQueue = this.writeQueue.then(async () => { await this.ready; this.store?.append(event); }).catch(() => { this.storageStatus = 'Local history write failed; recent events may be missing.'; this.render(); void vscode.window.showWarningMessage('DevForge could not save its local developer history.'); });
    this.render();
  }
  open(): void {
    if (this.panel) { this.panel.reveal(vscode.ViewColumn.Active); return; }
    this.panel = vscode.window.createWebviewPanel('devforge.internal.workflows', 'DevForge: Workflow diagnostics', vscode.ViewColumn.Active, { enableScripts: false });
    this.panel.onDidDispose(() => { this.panel = undefined; });
    this.render();
  }
  async replay(): Promise<void> {
    const available = this.events.filter(event => previewSignalSchema.safeParse(event.signal).success).slice().reverse();
    if (!available.length) { await vscode.window.showInformationMessage('No preview signals are recorded in this workspace yet.'); return; }
    const selected = await vscode.window.showQuickPick(available.map(event => ({ label: `${new Date(event.at).toLocaleString()} — ${event.outcome}`, description: event.runId, event })), { title: 'Replay a recorded preview signal', placeHolder: 'Choose a recorded preview; replay cannot edit files' });
    if (!selected) return;
    const current = replayPreviewNudge(selected.event.signal, false);
    const suppressed = replayPreviewNudge(selected.event.signal, true);
    await vscode.window.showInformationMessage(`Simulation only — guidance enabled: ${current}; guidance suppressed: ${suppressed}. No editor action was run.`);
  }
  private render(): void {
    if (!this.panel) return;
    const events = this.events.slice().reverse();
    const rows = events.map(e => `<li><div class="heading"><strong>${escape(e.phase)}</strong><span class="badge">${escape(e.outcome)}</span></div><div class="details">${escape(new Date(e.at).toLocaleString())} · ${e.elapsedMs} ms since start</div><code>${escape(e.runId)}</code></li>`).join('');
    this.panel.webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font:var(--vscode-font-size) var(--vscode-font-family);color:var(--vscode-foreground);padding:32px;max-width:960px;margin:auto}h1{font-size:1.7em}p,.details,code{color:var(--vscode-descriptionForeground)}.notice{border:1px solid var(--vscode-panel-border);padding:16px;border-radius:6px}ul{list-style:none;padding:0;display:grid;gap:10px}li{border:1px solid var(--vscode-panel-border);background:var(--vscode-editor-background);padding:16px;border-radius:6px}.heading{display:flex;gap:15px;align-items:center;justify-content:space-between}.badge{color:var(--vscode-textLink-foreground)}code{font-size:.85em;overflow-wrap:anywhere}</style><title>DevForge workflow diagnostics</title></head><body><h1>Workflow diagnostics</h1><p>Search and replace · internal build · ${escape(this.storageStatus)}</p><div class="notice">This is diagnostic history, not an approval or a recoverable workflow checkpoint. After a restart, previews must be run again. Model tokens and cost are unavailable.</div><p>To compare a recorded preview signal without changing files, run <strong>DevForge Internal: Replay Preview Guidance</strong> from the Command Palette. Replay is a simulation.</p><h2>Recorded events</h2>${rows ? `<ul>${rows}</ul>` : '<p>No search-and-replace events have been recorded in this workspace yet.</p>'}</body></html>`;
  }
  dispose(): void { this.panel?.dispose(); void this.writeQueue.then(async () => { await this.ready; this.store?.close(); }); }
}
