import { inject, injectable } from '@theia/core/shared/inversify';
import URI from '@theia/core/lib/common/uri';
import { ConfirmDialog } from '@theia/core/lib/browser/dialogs';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { MonacoWorkspace } from '@theia/monaco/lib/browser/monaco-workspace';
import { StandaloneServices } from '@theia/monaco-editor-core/esm/vs/editor/standalone/browser/standaloneServices.js';
import { ILanguageFeaturesService } from '@theia/monaco-editor-core/esm/vs/editor/common/services/languageFeatures.js';
import { CancellationToken } from '@theia/monaco-editor-core/esm/vs/base/common/cancellation.js';
import { Position as MonacoPosition } from '@theia/monaco-editor-core/esm/vs/editor/common/core/position.js';
import { Range } from '@theia/monaco-editor-core/esm/vs/editor/common/core/range.js';
import { editor } from '@theia/monaco-editor-core';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { MCPFrontendContribution, ToolProvider } from '@theia/ai-mcp-server/lib/browser/mcp-frontend-contribution.js';
import { IdeError, type IdeAdapter, type Position, type TextEdit } from '../../contracts/ide.js';
import { CapabilityService } from '../../capabilities/service.js';
import { inputSchema, jsonSchema, toolName, toolDescription } from '../../mcp-server/tools.js';
import { WorkspaceScope } from '../../permissions/scope.js';

@injectable()
export class TheiaContribution implements MCPFrontendContribution, IdeAdapter {
  readonly id = 'theia-1.77';
  @inject(MonacoWorkspace) protected readonly workspace!: MonacoWorkspace;
  @inject(WorkspaceService) protected readonly folders!: WorkspaceService;
  @inject(WorkspaceTrustService) protected readonly trust!: WorkspaceTrustService;
  @inject(WorkspaceScope) protected readonly scope!: WorkspaceScope;
  private readonly service = new CapabilityService(this);

  getTools(): Tool[] { return [{ name: toolName, description: toolDescription, inputSchema: jsonSchema as Tool['inputSchema'] }]; }
  getTool(name: string): ToolProvider | undefined {
    if (name !== toolName) return;
    return { inputSchema, handler: async raw => {
      // Theia 1.77 serializes frontend arguments as a JSON string.
      const parsed = inputSchema.safeParse(typeof raw === 'string' ? JSON.parse(raw) : raw);
      if (!parsed.success) return { status: 'error', code: 'invalid_request' };
      const request = parsed.data.request;
      if ('uri' in request && request.uri && !await this.validScope(request.uri)) return { status: 'error', code: 'outside_workspace' };
      return this.service.execute(request);
    } };
  }
  async authorize(): Promise<boolean> {
    if (this.folders.tryGetRoots().length !== 1 || !await this.trust.getWorkspaceTrust()) return false;
    // Every call requires local approval, including reads. No agent-supplied approval flag.
    return await new ConfirmDialog({ title: 'DevForge IDE access', msg: 'Allow one MCP operation on loaded documents in this workspace?' }).open() === true;
  }
  private async validScope(uri: string): Promise<boolean> {
    const roots = this.folders.tryGetRoots();
    return roots.length === 1 && this.scope.contains(roots[0].resource.toString(), uri);
  }
  private model(uri: string) {
    const parsed = new URI(uri), roots = this.folders.tryGetRoots();
    if (roots.length !== 1 || parsed.scheme !== 'file' || parsed.authority || parsed.query || parsed.fragment || !roots[0].resource.isEqualOrParent(parsed)) throw new IdeError('outside_workspace', 'Only local files within the single workspace root are allowed');
    const document = this.workspace.getTextDocument(uri);
    if (!document) throw new IdeError('unsupported', 'Open the document in the IDE first; background file loading is disabled');
    return document.textEditorModel;
  }
  snapshot(uri: string) { const m = this.model(uri); return { uri, version: m.getVersionId(), text: m.getValue(), language: m.getLanguageId() }; }
  private get features() { return StandaloneServices.get(ILanguageFeaturesService); }
  supports(uri: string, operation: 'rename' | 'references'): boolean {
    const m = this.model(uri);
    return (operation === 'rename' ? this.features.renameProvider : this.features.referenceProvider).has(m);
  }
  private position(uri: string, p: Position): MonacoPosition {
    const model = this.model(uri), pos = new MonacoPosition(p.line + 1, p.character + 1);
    if (!model.validatePosition(pos).equals(pos)) throw new IdeError('invalid_request', 'Position lies outside the document');
    return pos;
  }
  async references(uri: string, p: Position) {
    const m = this.model(uri), results = [];
    for (const provider of this.features.referenceProvider.ordered(m)) {
      const found = await provider.provideReferences(m, this.position(uri, p), { includeDeclaration: true }, CancellationToken.None);
      if (found) for (const location of found) {
        if (await this.validScope(location.uri.toString())) results.push({ uri: location.uri.toString(), line: location.range.startLineNumber - 1, character: location.range.startColumn - 1 });
      }
    }
    return [...new Map(results.map(r => [JSON.stringify(r), r])).values()];
  }
  async rename(uri: string, p: Position, newName: string): Promise<TextEdit[]> {
    const m = this.model(uri);
    for (const provider of this.features.renameProvider.ordered(m)) {
      const result = await provider.provideRenameEdits(m, this.position(uri, p), newName, CancellationToken.None);
      if (!result) continue;
      if (result.rejectReason) throw new IdeError('provider_rejected', result.rejectReason.slice(0, 200));
      return result.edits.map(edit => {
        if (!('textEdit' in edit) || edit.resource.toString() !== uri || edit.textEdit.insertAsSnippet || edit.textEdit.eol !== undefined) throw new IdeError('unsupported', 'Provider requires cross-document, file, snippet, or EOL edits; nothing was changed');
        if (edit.versionId !== undefined && edit.versionId !== m.getVersionId()) throw new IdeError('conflict', 'Provider edit has a stale version');
        const range = Range.lift(edit.textEdit.range);
        if (!m.validateRange(range).equalsRange(range)) throw new IdeError('invalid_edit', 'Provider range lies outside document');
        return { start: m.getOffsetAt(range.getStartPosition()), end: m.getOffsetAt(range.getEndPosition()), text: edit.textEdit.text };
      });
    }
    throw new IdeError('unsupported', 'No rename provider produced an edit');
  }
  diagnostics(uri: string) {
    const m = this.model(uri);
    return editor.getModelMarkers({ resource: m.uri }).map(d => ({ uri, line: d.startLineNumber - 1, character: d.startColumn - 1, severity: d.severity, message: d.message.slice(0, 300) }));
  }
  async confirm(preview: { uri: string; edits: TextEdit[] }): Promise<boolean> {
    const approved = await new ConfirmDialog({ title: 'Apply DevForge preview?', msg: `${preview.uri}\n${preview.edits.length} edits\n${JSON.stringify(preview.edits).slice(0, 12000)}` }).open();
    return approved === true && await this.trust.getWorkspaceTrust() && await this.validScope(preview.uri);
  }
  apply(uri: string, version: number, edits: TextEdit[]): void {
    const m = this.model(uri);
    if (m.getVersionId() !== version) throw new IdeError('conflict', 'Document version changed');
    const operations = edits.map(e => { const start = m.getPositionAt(e.start), end = m.getPositionAt(e.end); return { range: Range.fromPositions(start, end), text: e.text, forceMoveMarkers: false }; });
    // No await between version comparison and the native, undoable model edit.
    m.pushStackElement();
    m.pushEditOperations(null, operations, () => null);
    m.pushStackElement();
  }
}
