import { z } from 'zod';
import { IdeError, type IdeAdapter, type TextEdit } from '../contracts/ide.js';

const uri = z.string().min(1).max(4096);
const position = z.object({ line: z.number().int().min(0), character: z.number().int().min(0) }).strict();
export const requestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('capabilities'), uri: uri.optional() }).strict(),
  z.object({ operation: z.literal('symbol.references'), uri, position }).strict(),
  z.object({ operation: z.literal('symbol.rename.preview'), uri, position, newName: z.string().min(1).max(256) }).strict(),
  z.object({ operation: z.literal('text.search'), uri, literal: z.string().min(1).max(4096) }).strict(),
  z.object({ operation: z.literal('text.replace.preview'), uri, literal: z.string().min(1).max(4096), replacement: z.string().max(4096) }).strict(),
  z.object({ operation: z.literal('code.diagnostics'), uri }).strict(),
  z.object({ operation: z.literal('edit.apply'), changeId: z.string().uuid() }).strict(),
  z.object({ operation: z.literal('workspace.move'), uri, target: uri }).strict()
]);
export type Request = z.infer<typeof requestSchema>;
interface Plan { uri: string; version: number; before: string; edits: TextEdit[]; expires: number }
const LIMIT = 100;

export function literalEdits(text: string, literal: string, replacement: string): TextEdit[] {
  if (!literal) throw new IdeError('invalid_request', 'Empty literal');
  const edits: TextEdit[] = [];
  for (let start = text.indexOf(literal); start !== -1; start = text.indexOf(literal, start + literal.length)) {
    edits.push({ start, end: start + literal.length, text: replacement });
    if (edits.length > 1000) throw new IdeError('limit_exceeded', 'More than 1000 matches; narrow the request');
  }
  return edits;
}
export function validateEdits(text: string, edits: TextEdit[]): TextEdit[] {
  if (edits.length > 1000) throw new IdeError('limit_exceeded', 'Too many edits');
  const sorted = edits.map(e => ({ ...e })).sort((a, b) => a.start - b.start || a.end - b.end);
  let end = -1;
  for (const edit of sorted) {
    if (!Number.isInteger(edit.start) || !Number.isInteger(edit.end) || edit.start < 0 || edit.end < edit.start || edit.end > text.length || edit.start <= end) {
      throw new IdeError('invalid_edit', 'Invalid or overlapping provider edits');
    }
    // Adjacent non-empty edits are valid; two inserts at the same offset are not.
    end = edit.end === edit.start ? edit.end : edit.end - 1;
  }
  if (sorted.reduce((n, e) => n + e.text.length, 0) > 200_000) throw new IdeError('limit_exceeded', 'Edit payload too large');
  return sorted;
}

export class CapabilityService {
  private readonly plans = new Map<string, Plan>();
  constructor(private readonly adapter: IdeAdapter, private readonly now = () => Date.now()) {}

  async execute(input: unknown): Promise<Record<string, unknown>> {
    try {
      const request = requestSchema.parse(input);
      if (!await this.adapter.authorize()) throw new IdeError('permission_denied', 'IDE access was not granted');
      for (const [id, plan] of this.plans) if (plan.expires <= this.now()) this.plans.delete(id);
      return await this.dispatch(request);
    } catch (error) {
      return { status: 'error', code: error instanceof IdeError ? error.code : error instanceof z.ZodError ? 'invalid_request' : 'provider_error',
        message: error instanceof IdeError ? error.message : error instanceof z.ZodError ? 'Request does not match the contract' : 'IDE provider failed; inspect IDE logs' };
    }
  }

  private async dispatch(r: Request): Promise<Record<string, unknown>> {
    if (r.operation === 'capabilities') {
      if (r.uri) this.adapter.snapshot(r.uri);
      return { status: 'ok', contractVersion: 1, adapter: this.adapter.id, scope: 'single-loaded-document',
        operations: { 'text.search': true, 'text.replace.preview': true, 'code.diagnostics': true, 'edit.apply': true,
          'symbol.references': r.uri ? this.adapter.supports(r.uri, 'references') : 'per-document',
          'symbol.rename.preview': r.uri ? this.adapter.supports(r.uri, 'rename') : 'per-document',
          'workspace.move': false, 'code.actions': false },
        limitations: ['No cross-document edits', 'No disk-save guarantee', 'No shell execution', 'No recursive workspace search'],
        resultLimit: LIMIT, previewTtlMs: 300000 };
    }
    if (r.operation === 'workspace.move') throw new IdeError('unsupported', 'Move with import updates is not implemented; no filesystem fallback');
    if (r.operation === 'edit.apply') {
      const plan = this.plans.get(r.changeId);
      if (!plan) throw new IdeError('unknown_change', 'Preview expired, was used, or belongs to another IDE window');
      this.plans.delete(r.changeId); // one attempt, including denial or conflict
      if (!await this.adapter.confirm({ uri: plan.uri, edits: plan.edits })) throw new IdeError('permission_denied', 'Edit declined');
      const current = this.adapter.snapshot(plan.uri);
      if (plan.expires <= this.now() || current.version !== plan.version || current.text !== plan.before) throw new IdeError('conflict', 'Document changed or preview expired; request a new preview');
      this.adapter.apply(plan.uri, plan.version, plan.edits);
      return { status: 'applied', changeId: r.changeId, filesChanged: plan.edits.length ? 1 : 0, editsApplied: plan.edits.length, persisted: false };
    }
    const document = this.adapter.snapshot(r.uri);
    if (document.text.length > 1_000_000) throw new IdeError('limit_exceeded', 'Document exceeds one million UTF-16 units');
    if (r.operation === 'code.diagnostics') {
      const diagnostics = this.adapter.diagnostics(r.uri);
      return { status: 'ok', total: diagnostics.length, diagnostics: diagnostics.slice(0, LIMIT), truncated: diagnostics.length > LIMIT, verification: 'current-marker-snapshot' };
    }
    if (r.operation === 'symbol.references') {
      if (!this.adapter.supports(r.uri, 'references')) throw new IdeError('unsupported', 'No reference provider for this document');
      const locations = await this.adapter.references(r.uri, r.position);
      return { status: 'ok', total: locations.length, locations: locations.slice(0, LIMIT), truncated: locations.length > LIMIT };
    }
    if (r.operation === 'text.search') {
      const matches = literalEdits(document.text, r.literal, '');
      return { status: 'ok', total: matches.length, matches: matches.slice(0, LIMIT).map(({ start, end }) => ({ start, end })), truncated: matches.length > LIMIT };
    }
    if (r.operation === 'symbol.rename.preview' && !this.adapter.supports(r.uri, 'rename')) throw new IdeError('unsupported', 'No semantic rename provider for this document');
    const edits = validateEdits(document.text, r.operation === 'symbol.rename.preview'
      ? await this.adapter.rename(r.uri, r.position, r.newName)
      : literalEdits(document.text, r.literal, r.replacement));
    const afterProvider = this.adapter.snapshot(r.uri);
    if (afterProvider.version !== document.version || afterProvider.text !== document.text) throw new IdeError('conflict', 'Document changed while planning');
    if (this.plans.size >= 16) this.plans.delete(this.plans.keys().next().value!);
    const changeId = crypto.randomUUID();
    this.plans.set(changeId, { uri: r.uri, version: document.version, before: document.text, edits, expires: this.now() + 300000 });
    return { status: 'preview', changeId, version: document.version, filesChanged: edits.length ? 1 : 0, editCount: edits.length,
      edits: edits.slice(0, 20).map(e => ({ ...e, text: e.text.slice(0, 160) })), truncated: edits.length > 20 || edits.some(e => e.text.length > 160) };
  }
}
