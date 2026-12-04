import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('standalone guide reports presentation and follows host state through a user-controlled search', async () => {
  const ids = ['waiting','guide','query','replacement','replacement-row','step-title','step-description','section-label','callout','status','queue','cancel','back','next','progress-1','progress-2','progress-3'];
  const elements = Object.fromEntries(ids.map(id => [id, { textContent: '', hidden: false, disabled: false, classList: { toggle() {} }, addEventListener(type, listener) { this[type] = listener; }, querySelector() { return { textContent: '' }; } }]));
  const callbacks = {};
  const requestId = 'e3b0c442-98fc-4c14-9afb-f4c8996fb924';
  let state = { active: { request: { requestId, pattern: 'guided.find_replace', query: '<script>alert(1)</script>', replacement: 'after' }, step: 'explain', phase: 'awaiting_presentation' }, queued: 0 };
  const messages = [];
  const fetch = async (path, options = {}) => {
    assert.equal(options.headers.Authorization, 'Bearer fixture-secret');
    if (path === '/action') {
      const message = JSON.parse(options.body); messages.push(message);
      assert.equal(message.requestId, requestId);
      if (message.type === 'presented') state.active.phase = 'presented';
      else if (message.action === 'next') state.active.step = 'open_search';
      else if (message.action === 'open_search') state.active.step = 'review';
      else if (message.action === 'finish') state = { queued: 0 };
    } else if (path === '/close') messages.push({ type: 'close', ...JSON.parse(options.body), keepalive: options.keepalive });
    return { ok: true, async json() { return structuredClone(state); } };
  };
  const context = vm.createContext({ document: { getElementById: id => elements[id] }, location: { hash: '#token=fixture-secret' }, window: { addEventListener(type, listener) { callbacks[type] = listener; } }, URLSearchParams, fetch, setInterval() {} });
  vm.runInContext(await readFile(new URL('./app.js', import.meta.url), 'utf8'), context);
  const waitFor = async predicate => { for (let i = 0; i < 50; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error('UI action did not settle'); };
  await waitFor(() => state.active.phase === 'presented' && !elements.next.disabled);
  assert.equal(elements.query.textContent, '<script>alert(1)</script>', 'Untrusted terms remain literal text');
  elements.next.click(); await waitFor(() => state.active.step === 'open_search' && !elements.next.disabled);
  elements.next.click(); await waitFor(() => state.active.step === 'review' && !elements.next.disabled);
  assert.deepEqual(messages.map(message => message.action || message.type), ['presented', 'next', 'open_search']);
  callbacks.pagehide(); await waitFor(() => messages.some(message => message.type === 'close'));
  assert.equal(messages.at(-1).keepalive, true);
  elements.next.click(); await waitFor(() => !state.active);
  assert.ok(messages.some(message => message.action === 'finish'));
});
