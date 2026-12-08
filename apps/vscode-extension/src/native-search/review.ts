import * as vscode from 'vscode';
import { randomBytes, randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import { isPrivateWorkspacePath } from '../private-workspace.js';

const nativeSearch = z.object({
  status: z.literal('ready'), query: z.string(), replacement: z.string(), include: z.string(), exclude: z.string(),
  regex: z.boolean(), caseSensitive: z.boolean(), wholeWord: z.boolean(), preserveCase: z.boolean(), onlyOpenEditors: z.boolean(), onlyChangedFiles: z.boolean(), useExcludesAndIgnoreFiles: z.boolean(),
  files: z.array(z.object({ uri: z.string(), count: z.number().int().nonnegative(), matches: z.array(z.object({ before: z.string(), after: z.string(), contextBefore: z.string(), contextAfter: z.string(), line: z.number().int().positive(), range: z.unknown() })) }))
});
const captured = z.object({ workspace: z.string(), search: nativeSearch, versions: z.array(z.unknown()) });
type Review = { id: string; snapshot: string; query: string; replacement: string; scope: string; exclude: string; regex: boolean; caseSensitive: boolean; wholeWord: boolean; preserveCase: boolean; onlyOpenEditors: boolean; onlyChangedFiles: boolean; useExcludesAndIgnoreFiles: boolean; manual: boolean; files: { uri: string; path: string; count: number; matches: { before: string; after: string; contextBefore: string; contextAfter: string; line: number }[] }[]; status: string; applied?: { files: number; matches: number; affected: { path: string; count: number }[]; verification: 'editor_content_matches_expected'; persisted: 'unknown' } };

/** Owns the local review window; all edits remain in the native workbench. */
export class NativeSearchReview implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private review?: Review;
  private starting = false;
  private busy = false;
  private activeOperation?: string;
  constructor(private readonly context: vscode.ExtensionContext, private readonly openSearch: (query: string, replacement: string, scope?: string) => Promise<unknown>) {}

  async available(): Promise<boolean> {
    const commands = await vscode.commands.getCommands(true);
    return ['devforge.nativeSearch.capture', 'devforge.nativeSearch.openFile', 'devforge.nativeSearch.apply', 'devforge.nativeSearch.cancel', 'devforge.nativeSearch.moveReviewWindow'].every(command => commands.includes(command));
  }

  async start(query: string, replacement: string, scope = ''): Promise<Record<string, unknown>> {
    if (this.starting || this.panel) return { status: 'busy' };
    if (!vscode.workspace.isTrusted || vscode.workspace.workspaceFolders?.length !== 1 || vscode.workspace.workspaceFolders[0].uri.scheme !== 'file') throw new Error('Open one trusted local project.');
    if (!await this.available()) {
      return { status: 'unsupported', reason: 'native_review_host_unavailable' };
    }
    this.starting = true;
    try {
      await this.openSearch(query, replacement, scope || undefined);
      const id = randomUUID();
      const review = await this.capture(id, query, replacement, scope);
      if (!review) return { status: 'unavailable', reason: 'native_search_not_ready' };
      this.review = review;
      try { await this.show(); }
      catch (error) { review.status = 'failed'; throw error; }
      return this.status(id);
    } finally { this.starting = false; }
  }

  async startCurrent(): Promise<Record<string, unknown>> {
    if (this.starting || this.panel) return { status: 'busy' };
    if (!await this.available()) return { status: 'unsupported', reason: 'native_review_host_unavailable' };
    this.starting = true;
    try {
      const id = randomUUID();
      const review = await this.capture(id, '', '', '', true);
      if (!review) return { status: 'unavailable', reason: 'native_search_not_ready' };
      this.review = review;
      try { await this.show(); } catch (error) { review.status = 'failed'; throw error; }
      return this.status(id);
    } finally { this.starting = false; }
  }

  status(id: string): Record<string, unknown> {
    const review = this.review;
    if (!review || review.id !== id) return { status: 'unknown', requestId: id };
    return { status: review.status, requestId: id, files: review.files.length, matches: review.files.reduce((sum, file) => sum + file.count, 0), affected: review.files.slice(0, 100).map(({ path, count }) => ({ path, count })), truncated: review.files.length > 100, ...(review.applied ? { applied: review.applied } : {}) };
  }

  private async capture(id: string, query: string, replacement: string, scope: string, manual = false): Promise<Review | undefined> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!vscode.workspace.isTrusted || vscode.workspace.workspaceFolders?.length !== 1 || !folder || folder.uri.scheme !== 'file') throw new Error('The project changed.');
    const base = await realpath(folder.uri.fsPath);
    let expectedInclude = '';
    if (scope && !manual) {
      const parts = scope.replace(/\\/g, '/').split('/');
      if (parts.some(part => !part || part === '.' || part === '..' || /[*?{}\[\],]/.test(part)) || path.isAbsolute(scope) || /^[a-z]:/i.test(scope)) throw new Error('Choose a project-relative file or folder.');
      const target = await realpath(vscode.Uri.joinPath(folder.uri, ...parts).fsPath);
      const rel = path.relative(base, target);
      if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || isPrivateWorkspacePath(rel) || isPrivateWorkspacePath(parts.join('/'))) throw new Error('The selected scope is outside the permitted project.');
      expectedInclude = parts.join('/') + ((await stat(target)).isDirectory() ? '/**' : '');
    }
    for (let attempt = 0; attempt < 150; attempt++) {
      const result = await vscode.commands.executeCommand<{status: string; snapshot?: string}>('devforge.nativeSearch.capture');
      if (result?.status === 'not_ready' || result?.status === 'changed') { await new Promise(resolve => setTimeout(resolve, 100)); continue; }
      if (result?.status !== 'ready' || !result.snapshot || result.snapshot.length > 20_000_000) throw new Error(`Native search review unavailable: ${result?.status ?? 'unknown'}.`);
      const parsed = captured.safeParse(JSON.parse(result.snapshot));
      if (!parsed.success) throw new Error('The native search returned an invalid review.');
      const native = parsed.data.search;
      if (!manual && (native.query !== query || native.replacement !== replacement || native.include !== expectedInclude || native.exclude || native.regex || !native.caseSensitive || native.wholeWord || native.preserveCase || native.onlyOpenEditors || native.onlyChangedFiles || !native.useExcludesAndIgnoreFiles)) throw new Error('Search settings changed or restrict the project. Adjust them in VS Code and start the review again.');
      const files: Review['files'] = [];
      for (const file of native.files) {
        const resource = vscode.Uri.parse(file.uri, true);
        if (resource.scheme !== 'file' || resource.authority || resource.query || resource.fragment || !vscode.workspace.getWorkspaceFolder(resource)) throw new Error('A search result is outside the project.');
        const lexical = path.relative(folder.uri.fsPath, resource.fsPath);
        const target = path.relative(base, await realpath(resource.fsPath));
        if (!target || target === '..' || target.startsWith(`..${path.sep}`) || path.isAbsolute(target) || isPrivateWorkspacePath(lexical) || isPrivateWorkspacePath(target)) throw new Error('The search contains a private or out-of-project file. Narrow the native search and try again.');
        if (scope && !manual && lexical.split(path.sep).join('/') !== scope.replace(/\\/g, '/') && !lexical.split(path.sep).join('/').startsWith(scope.replace(/\\/g, '/') + '/')) throw new Error('The search scope changed. Start the review again.');
        files.push({ uri: file.uri, path: lexical.split(path.sep).join('/'), count: file.count, matches: file.matches.map(({ before, after, contextBefore, contextAfter, line }) => ({ before, after, contextBefore, contextAfter, line })) });
      }
      return { id, snapshot: result.snapshot, query: native.query, replacement: native.replacement, scope: manual ? native.include : scope, exclude: native.exclude, regex: native.regex, caseSensitive: native.caseSensitive, wholeWord: native.wholeWord, preserveCase: native.preserveCase, onlyOpenEditors: native.onlyOpenEditors, onlyChangedFiles: native.onlyChangedFiles, useExcludesAndIgnoreFiles: native.useExcludesAndIgnoreFiles, manual, files, status: 'awaiting_review' };
    }
    return undefined;
  }

  private async show(): Promise<void> {
    const panel = this.panel = vscode.window.createWebviewPanel('devforge.nativeSearchReview', 'Review Find and Replace', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')] });
    const script = panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'native-review.js'));
    const css = panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'native-review.css'));
    const nonce = randomBytes(16).toString('hex');
    const messages = panel.webview.onDidReceiveMessage(message => { void this.onMessage(message); });
    panel.onDidDispose(() => {
      messages.dispose();
      if (this.review && ['awaiting_review', 'confirming'].includes(this.review.status)) this.review.status = 'cancelled';
      if (this.activeOperation) void vscode.commands.executeCommand('devforge.nativeSearch.cancel', this.activeOperation).then(undefined, () => {});
      if (this.panel === panel) this.panel = undefined;
    });
    panel.webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}';"><link rel="stylesheet" href="${css}"><title>Review Find and Replace</title></head><body><main id="app" aria-live="polite"></main><script nonce="${nonce}" src="${script}"></script></body></html>`;
    if (!panel.active) { panel.dispose(); throw new Error('The review window could not be focused.'); }
    try { if (!await vscode.commands.executeCommand<boolean>('devforge.nativeSearch.moveReviewWindow')) throw new Error('Window transfer failed'); }
    catch { panel.dispose(); throw new Error('VS Code could not open a separate review window.'); }
  }

  private post(message: object): void { void this.panel?.webview.postMessage(message); }
  private async onMessage(message: unknown): Promise<void> {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    const request = message as Record<string, unknown>;
    const review = this.review;
    if (request.type === 'ready' && review) { this.postReview(review); return; }
    if (!review || request.id !== review.id || this.busy) return;
    if (request.type === 'cancel') { if (review.status === 'awaiting_review') review.status = 'cancelled'; this.panel?.dispose(); return; }
    if (request.type === 'refresh' && review.status === 'applied_file') {
      this.busy = true; this.post({ type: 'busy', busy: true });
      try {
        const next = await this.capture(review.id, review.query, review.replacement, review.scope, review.manual);
        if (!next) throw new Error('Native search not ready.');
        next.applied = review.applied;
        this.review = next;
        this.postReview(next);
      } catch { review.status = 'changed'; this.post({ type: 'error', message: 'The remaining search results could not be refreshed. Start a new review in VS Code.' }); }
      finally { this.busy = false; }
      return;
    }
    if (review.status !== 'awaiting_review') return;
    if (!vscode.workspace.isTrusted || vscode.workspace.workspaceFolders?.length !== 1) { review.status = 'changed'; this.post({ type: 'error', message: 'The trusted project changed. Start the review again.' }); return; }
    const uri = typeof request.uri === 'string' && review.files.some(file => file.uri === request.uri) ? request.uri : undefined;
    if (request.type === 'open' && uri) {
      try {
        const opened = await vscode.commands.executeCommand<boolean>('devforge.nativeSearch.openFile', uri, review.snapshot);
        if (!opened) { review.status = 'changed'; this.post({ type: 'error', message: 'Search results changed. Start the review again.' }); }
      } catch { review.status = 'failed'; this.post({ type: 'error', message: 'VS Code could not open this preview.' }); }
    } else if (request.type === 'apply' && (request.scope === 'all' || (request.scope === 'file' && uri))) {
      this.busy = true; review.status = 'confirming'; this.activeOperation = randomUUID(); this.post({ type: 'busy', busy: true });
      try {
        const outcome = await vscode.commands.executeCommand<{status: string}>('devforge.nativeSearch.apply', review.snapshot, request.scope === 'file' ? uri : null, this.activeOperation);
        if (outcome?.status === 'applied') {
          review.status = request.scope === 'all' ? 'applied' : 'applied_file';
          const selected = request.scope === 'all' ? review.files : review.files.filter(file => file.uri === uri);
          review.applied = { files: selected.length, matches: selected.reduce((sum, file) => sum + file.count, 0), affected: selected.slice(0, 100).map(({ path, count }) => ({ path, count })), verification: 'editor_content_matches_expected', persisted: 'unknown' };
          this.post({ type: 'applied', scope: request.scope, message: 'VS Code completed the replacement. Check the editor for save state.' });
        } else if (outcome?.status === 'cancelled') { if (this.panel) review.status = 'awaiting_review'; this.post({ type: 'busy', busy: false }); }
        else if (outcome?.status === 'verification_failed' || outcome?.status === 'failed') { review.status = 'verification_failed'; this.post({ type: 'error', message: 'VS Code could not verify the completed changes. Files may have changed; inspect them before continuing.' }); }
        else { review.status = 'changed'; this.post({ type: 'error', message: 'The search or files changed. Start the review again before replacing.' }); }
      } catch { review.status = 'failed'; this.post({ type: 'error', message: 'VS Code could not complete the replacement. Inspect the files before continuing.' }); }
      finally { this.activeOperation = undefined; this.busy = false; }
    }
  }

  private postReview(review: Review): void {
    this.post({ type: 'review', review: { id: review.id, query: review.query, replacement: review.replacement, scope: review.scope, exclude: review.exclude, regex: review.regex, caseSensitive: review.caseSensitive, wholeWord: review.wholeWord, preserveCase: review.preserveCase, onlyOpenEditors: review.onlyOpenEditors, onlyChangedFiles: review.onlyChangedFiles, useExcludesAndIgnoreFiles: review.useExcludesAndIgnoreFiles, files: review.files } });
  }

  dispose(): void { this.panel?.dispose(); }
}
