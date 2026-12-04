import * as http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { GuidanceRuntime, type GuidanceAction, type GuidanceOutcome } from '../../../packages/interaction/guidance-runtime.js';

/** A separately rendered local surface. The host owns this transport and its native actions. */
export class StandaloneGuidance {
  private readonly runtime = new GuidanceRuntime(['ui.guided_find_replace', 'ide.find_in_files']);
  private readonly secret = randomBytes(32).toString('hex');
  private readonly outcomes = new Map<string, Record<string, unknown>>();
  private server?: http.Server;
  private port?: number;
  private starting?: Promise<void>;
  private windowRequested = false;
  private notice?: string;
  constructor(private readonly assets: string, private readonly launch: (url: string) => Promise<void>, private readonly openSearch: (query: string, replacement?: string) => Promise<{status: 'shown'}>) {}

  private remember(id: string, value: Record<string, unknown>): void {
    this.outcomes.set(id, value);
    if (this.outcomes.size > 256) this.outcomes.delete(this.outcomes.keys().next().value!);
  }
  private record(outcome?: GuidanceOutcome): void { if (outcome) this.remember(outcome.requestId, outcome); }
  status(requestId: string): Record<string, unknown> {
    const session = this.runtime.snapshot().active;
    if (session?.request.requestId === requestId) return { requestId, status: 'active', step: session.step, phase: session.phase };
    return this.outcomes.get(requestId) ?? { requestId, status: 'unknown' };
  }
  async request(query: string, replacement?: string): Promise<Record<string, unknown>> {
    await this.start();
    const requestId = randomUUID();
    const value = this.runtime.request({ requestId, pattern: 'guided.find_replace', query, replacement });
    if (value.status !== 'accepted' && value.status !== 'queued') return value;
    this.remember(requestId, { requestId, status: value.status });
    if (!this.windowRequested) {
      this.windowRequested = true;
      try { await this.launch(`http://127.0.0.1:${this.port}/#token=${this.secret}`); }
      catch {
        this.windowRequested = false;
        while (this.runtime.snapshot().active) { const aborted = this.runtime.abort(this.runtime.snapshot().active!.request.requestId); this.record('outcome' in aborted ? aborted.outcome : undefined); }
        this.remember(requestId, { requestId, status: 'error', reason: 'The standalone window could not be opened.' });
        return { requestId, status: 'error', reason: 'The standalone window could not be opened.' };
      }
    }
    return { requestId, status: value.status };
  }
  private async start(): Promise<void> {
    if (this.server) return;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const server = http.createServer((req, res) => { void this.handle(req, res); });
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
      this.server = server; this.port = (server.address() as {port: number}).port;
    })();
    try { await this.starting; } finally { this.starting = undefined; }
  }
  private authorized(req: http.IncomingMessage): boolean {
    const supplied = Buffer.from(req.headers.authorization ?? ''); const expected = Buffer.from(`Bearer ${this.secret}`);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }
  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const host = `127.0.0.1:${this.port}`;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) { res.writeHead(403).end(); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    const staticFiles: Record<string, [string, string]> = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'] };
    try {
      if (req.method === 'GET' && req.url && staticFiles[req.url]) {
        const [file, type] = staticFiles[req.url]; res.writeHead(200, { 'Content-Type': type }); res.end(await readFile(path.join(this.assets, file))); return;
      }
      if (!this.authorized(req)) { res.writeHead(403).end(); return; }
      if (req.method === 'GET' && req.url === '/state') { this.json(res, 200, { ...this.runtime.snapshot(), notice: this.notice }); return; }
      if (req.method === 'POST' && req.url === '/close') {
        this.windowRequested = false;
        while (this.runtime.snapshot().active) { const closed = this.runtime.abort(this.runtime.snapshot().active!.request.requestId); this.record('outcome' in closed ? closed.outcome : undefined); }
        this.json(res, 200, { status: 'closed' }); return;
      }
      if (req.method === 'POST' && req.url === '/action') {
        let size = 0; const chunks: Buffer[] = [];
        for await (const chunk of req) { const data = Buffer.from(chunk); size += data.length; if (size > 4096) { res.writeHead(413).end(); return; } chunks.push(data); }
        let data: Record<string, unknown>; try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end(); return; }
        if (!data || typeof data !== 'object' || typeof data.requestId !== 'string') { res.writeHead(400).end(); return; }
        let response;
        if (data.type === 'presented' && Object.keys(data).length === 2) response = this.runtime.presented(data.requestId);
        else if (data.type === 'act' && Object.keys(data).length === 3 && ['next', 'back', 'open_search', 'finish', 'cancel'].includes(String(data.action))) response = this.runtime.act(data.requestId, data.action as GuidanceAction);
        else { res.writeHead(400).end(); return; }
        if ('outcome' in response) this.record(response.outcome);
        if ('effect' in response && response.effect) {
          try { await this.openSearch(response.effect.query, response.effect.replacement); response = this.runtime.hostResult(data.requestId, 'shown'); this.notice = undefined; }
          catch { response = this.runtime.hostResult(data.requestId, 'error'); this.notice = 'The editor could not open workspace search. You can try again or cancel.'; }
        }
        this.json(res, 200, { result: response, ...this.runtime.snapshot(), notice: this.notice }); return;
      }
      res.writeHead(404).end();
    } catch { if (!res.headersSent) res.writeHead(500).end(); else res.end(); }
  }
  private json(res: http.ServerResponse, status: number, data: object): void { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }
  dispose(): void { this.server?.closeAllConnections(); this.server?.close(); this.server = undefined; this.port = undefined; }
}
