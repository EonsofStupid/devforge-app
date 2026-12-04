/* The host supplies state and performs actions. This surface never runs IDE commands. */
(() => {
  'use strict';
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  const byId = id => document.getElementById(id);
  const els = Object.fromEntries(['waiting','guide','query','replacement','replacement-row','step-title','step-description','section-label','callout','status','queue','cancel','back','next','progress-1','progress-2','progress-3'].map(id => [id, byId(id)]));
  let current;
  let sending = false;
  let presentAck;

  async function request(path, options = {}) {
    if (!token) throw new Error('This guide is missing its local connection token. Open it again from DevForge.');
    const response = await fetch(path, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : `The local guide connection returned ${response.status}.`);
    return data;
  }
  async function action(type, extra = {}) {
    if (!current || sending) return;
    sending = true; renderButtons();
    try {
      await request('/action', { method: 'POST', body: JSON.stringify({ type, requestId: current.request.requestId, ...extra }) });
      await refresh();
    } catch (error) { if (type === 'presented') presentAck = undefined; els.status.textContent = error instanceof Error ? error.message : 'Could not reach the guide.'; }
    finally { sending = false; renderButtons(); }
  }
  function renderButtons() {
    const disabled = sending || !current || current.phase !== 'presented';
    els.next.disabled = disabled; els.back.disabled = disabled; els.cancel.disabled = disabled;
  }
  function render(snapshot) {
    const active = snapshot && typeof snapshot === 'object' ? snapshot.active : undefined;
    if (!active || !active.request || active.request.pattern !== 'guided.find_replace' || typeof active.request.requestId !== 'string' || typeof active.request.query !== 'string') {
      current = undefined; els.guide.hidden = true; els.waiting.hidden = false; els.queue.textContent = ''; return;
    }
    current = active; els.waiting.hidden = true; els.guide.hidden = false;
    els.status.textContent = typeof snapshot.notice === 'string' ? snapshot.notice : '';
    const step = active.step;
    const n = step === 'explain' ? 1 : step === 'open_search' ? 2 : 3;
    els['progress-1'].classList.toggle('active', n === 1); els['progress-2'].classList.toggle('active', n === 2); els['progress-3'].classList.toggle('active', n === 3);
    els['section-label'].textContent = `STEP ${n} OF 3`;
    els.query.textContent = active.request.query;
    els['replacement-row'].hidden = active.request.replacement === undefined;
    els.replacement.textContent = active.request.replacement === '' ? '(empty text)' : active.request.replacement ?? '';
    els.back.hidden = step === 'explain' || step === 'review';
    if (step === 'explain') {
      els['step-title'].textContent = 'Start with the exact text';
      els['step-description'].textContent = 'An assistant suggested a workspace search. First, check the words below and make sure they express what you want to find.';
      els.callout.textContent = 'Find and Replace matches text. A code-aware rename is a different operation and depends on a language provider.';
      els.next.textContent = 'Continue →';
    } else if (step === 'open_search') {
      els['step-title'].textContent = 'Open your editor’s search';
      els['step-description'].textContent = 'DevForge can open the editor’s native workspace search with these terms. Review matches in the editor before choosing what to change.';
      els.callout.textContent = 'Opening search will not replace text or change your files.';
      els.next.textContent = active.phase === 'awaiting_host' ? 'Opening…' : 'Open native search ↗';
    } else {
      els['step-title'].textContent = 'Review the matches in your editor';
      els['step-description'].textContent = 'The editor reported that it opened the search. Inspect the matches and decide in the editor whether a replacement is appropriate.';
      els.callout.textContent = 'DevForge has not applied a replacement, and opening search does not prove that matches were found.';
      els.next.textContent = 'Done ✓';
    }
    els.queue.textContent = snapshot.queued ? `${snapshot.queued} MORE IN QUEUE` : '';
    renderButtons();
    if (!sending && active.phase === 'awaiting_presentation' && presentAck !== active.request.requestId) {
      presentAck = active.request.requestId;
      action('presented').catch(() => { presentAck = undefined; });
    }
  }
  async function refresh() { const snapshot = await request('/state'); render(snapshot); }
  els.next.addEventListener('click', () => { if (!current) return; const step = current.step; void action('act', { action: step === 'explain' ? 'next' : step === 'open_search' ? 'open_search' : 'finish' }); });
  els.back.addEventListener('click', () => void action('act', { action: 'back' }));
  els.cancel.addEventListener('click', () => void action('act', { action: 'cancel' }));
  // Best-effort close notification. The host must also handle disconnects/timeouts.
  window.addEventListener('pagehide', () => {
    if (!token) return;
    void fetch('/close', { method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: current?.request.requestId }) }).catch(() => {});
  });
  refresh().catch(error => { els.waiting.querySelector('p').textContent = error.message; });
  setInterval(() => { if (!sending) void refresh().catch(() => {}); }, 1000);
})();
