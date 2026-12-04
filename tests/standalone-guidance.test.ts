import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { StandaloneGuidance } from '../apps/vscode-extension/src/standalone.js';

test('standalone signal lifecycle invokes only the user-approved native search', async () => {
  let url = ''; const searches: string[] = [];
  const surface = new StandaloneGuidance(resolve('apps/standalone-ui'), async value => { url = value; }, async query => { searches.push(query); return { status: 'shown' }; });
  try {
    const request = await surface.request('alpha', 'beta') as { requestId: string; status: string };
    assert.equal(request.status, 'accepted');
    const target = new URL(url); const token = new URLSearchParams(target.hash.slice(1)).get('token');
    const origin = target.origin;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: origin };
    assert.equal((await fetch(`${origin}/state`)).status, 403);
    assert.equal((await fetch(`${origin}/state`, { headers: { ...headers, Origin: 'http://evil.example' } })).status, 403);
    assert.equal((await fetch(`${origin}/`)).status, 200, 'The separate surface is served locally');
    const state = await (await fetch(`${origin}/state`, { headers })).json() as { active: { request: { requestId: string } } };
    assert.equal(state.active.request.requestId, request.requestId);
    const send = async (body: object) => (await fetch(`${origin}/action`, { method: 'POST', headers, body: JSON.stringify(body) })).json();
    await send({ type: 'presented', requestId: request.requestId });
    await send({ type: 'act', requestId: request.requestId, action: 'next' });
    assert.deepEqual(searches, [], 'Showing and advancing guidance does not run search');
    await send({ type: 'act', requestId: request.requestId, action: 'open_search' });
    assert.deepEqual(searches, ['alpha']);
    await send({ type: 'act', requestId: request.requestId, action: 'finish' });
    assert.deepEqual(surface.status(request.requestId), { requestId: request.requestId, status: 'completed', search: 'shown' });
  } finally { surface.dispose(); }
});

test('closing the window cancels pending guidance and a later request launches a new window', async () => {
  let url = ''; let launches = 0;
  const surface = new StandaloneGuidance(resolve('apps/standalone-ui'), async value => { url = value; launches++; }, async () => ({ status: 'shown' }));
  try {
    const first = await surface.request('first') as { requestId: string; status: string };
    const second = await surface.request('second') as { requestId: string; status: string };
    assert.equal(second.status, 'queued'); assert.equal(launches, 1);
    const target = new URL(url); const token = new URLSearchParams(target.hash.slice(1)).get('token');
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: target.origin };
    assert.equal((await fetch(`${target.origin}/close`, { method: 'POST', headers, body: '{}' })).status, 200);
    assert.equal((surface.status(first.requestId) as { status: string }).status, 'cancelled');
    assert.equal((surface.status(second.requestId) as { status: string }).status, 'cancelled');
    assert.equal((await surface.request('third') as { status: string }).status, 'accepted');
    assert.equal(launches, 2);
  } finally { surface.dispose(); }
});

test('window launch failure does not report a successful presentation', async () => {
  const surface = new StandaloneGuidance(resolve('apps/standalone-ui'), async () => { throw new Error('no browser'); }, async () => ({ status: 'shown' }));
  try {
    const result = await surface.request('search') as { requestId: string; status: string };
    assert.equal(result.status, 'error');
    assert.equal((surface.status(result.requestId) as { status: string }).status, 'error');
  } finally { surface.dispose(); }
});
