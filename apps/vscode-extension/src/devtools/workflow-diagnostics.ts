import * as vscode from 'vscode';

type Event = { runId: string; phase: string; outcome: string; at: number; elapsedMs: number };
const KEY = 'devforge.internal.workflowDiagnostics.v1';
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

/** Developer evidence only: no search terms, file content, paths, or approval authority. */
export class WorkflowDiagnostics implements vscode.Disposable {
  private events: Event[];
  private panel?: vscode.WebviewPanel;
  private writeQueue: Promise<void> = Promise.resolve();
  constructor(private readonly context: vscode.ExtensionContext) {
    const stored = context.workspaceState.get<unknown>(KEY);
    this.events = Array.isArray(stored) ? stored.filter((e): e is Event => e && typeof e === 'object' && typeof e.runId === 'string' && typeof e.phase === 'string' && typeof e.outcome === 'string' && typeof e.at === 'number' && typeof e.elapsedMs === 'number').slice(-200) : [];
  }
  record(runId: string, phase: string, outcome: string, started: number): void {
    const at = Date.now();
    this.events.push({ runId, phase, outcome, at, elapsedMs: Math.max(0, at - started) });
    this.events = this.events.slice(-200);
    const snapshot = this.events.slice();
    this.writeQueue = this.writeQueue.then(async () => { await this.context.workspaceState.update(KEY, snapshot); }).catch(() => { void vscode.window.showWarningMessage('DevForge could not save its local developer history.'); });
    this.render();
  }
  open(): void {
    if (this.panel) { this.panel.reveal(vscode.ViewColumn.Active); return; }
    this.panel = vscode.window.createWebviewPanel('devforge.internal.workflows', 'DevForge: Workflow diagnostics', vscode.ViewColumn.Active, { enableScripts: false });
    this.panel.onDidDispose(() => { this.panel = undefined; });
    this.render();
  }
  private render(): void {
    if (!this.panel) return;
    const events = this.events.slice().reverse();
    const rows = events.map(e => `<li><div class="heading"><strong>${escape(e.phase)}</strong><span class="badge">${escape(e.outcome)}</span></div><div class="details">${escape(new Date(e.at).toLocaleString())} · ${e.elapsedMs} ms since start</div><code>${escape(e.runId)}</code></li>`).join('');
    this.panel.webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font:var(--vscode-font-size) var(--vscode-font-family);color:var(--vscode-foreground);padding:32px;max-width:960px;margin:auto}h1{font-size:1.7em}p,.details,code{color:var(--vscode-descriptionForeground)}.notice{border:1px solid var(--vscode-panel-border);padding:16px;border-radius:6px}ul{list-style:none;padding:0;display:grid;gap:10px}li{border:1px solid var(--vscode-panel-border);background:var(--vscode-editor-background);padding:16px;border-radius:6px}.heading{display:flex;gap:15px;align-items:center;justify-content:space-between}.badge{color:var(--vscode-textLink-foreground)}code{font-size:.85em;overflow-wrap:anywhere}</style><title>DevForge workflow diagnostics</title></head><body><h1>Workflow diagnostics</h1><p>Search and replace · internal build</p><div class="notice">This is diagnostic history, not an approval or a recoverable workflow checkpoint. After a restart, previews must be run again. Model tokens and cost are unavailable.</div><h2>Recorded events</h2>${rows ? `<ul>${rows}</ul>` : '<p>No search-and-replace events have been recorded in this workspace yet.</p>'}</body></html>`;
  }
  dispose(): void { this.panel?.dispose(); }
}
