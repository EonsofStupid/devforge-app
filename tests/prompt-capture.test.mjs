import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { recordPrompt } from '../.ai/capture/record-prompt.mjs';

test('preserves each received prompt and prevents paths escaping the project', async t => {
  const temporaryRoot = await realpath(os.tmpdir());
  const project = await mkdtemp(path.join(temporaryRoot, 'devforge-capture-'));
  t.after(async () => {
    const target = await realpath(project);
    assert.ok(path.relative(temporaryRoot, target).startsWith('devforge-capture-'));
    await rm(target, { recursive: true, force: true });
  });
  const subdir = path.join(project, 'src');
  await mkdir(subdir);
  const event = { hook_event_name: 'UserPromptSubmit', session_id: '../session', turn_id: '../turn',
    cwd: subdir, prompt: 'Original wording\nwith a second line', additional: { preserved: true } };
  assert.deepEqual(await recordPrompt(project, event), { status: 'recorded', coverage: 'received-prompt-only' });
  await recordPrompt(project, event);
  const chats = path.join(project, '.ai', 'chats');
  const sessions = await readdir(chats);
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^[a-f0-9]{64}$/);
  const files = await readdir(path.join(chats, sessions[0]));
  assert.equal(files.length, 2);
  const saved = JSON.parse(await readFile(path.join(chats, sessions[0], files[0]), 'utf8'));
  assert.deepEqual(saved.raw, event);
  await assert.rejects(recordPrompt(project, { ...event, cwd: temporaryRoot }), /outside the project/);
  await assert.rejects(recordPrompt(project, { ...event, prompt: null }), /Invalid prompt event/);
});

test('refuses a linked capture directory', async t => {
  if (process.platform === 'win32') return t.skip('creating directory links requires Windows privileges');
  const temporaryRoot = await realpath(os.tmpdir());
  const project = await mkdtemp(path.join(temporaryRoot, 'devforge-capture-'));
  t.after(async () => {
    const target = await realpath(project);
    assert.ok(path.relative(temporaryRoot, target).startsWith('devforge-capture-'));
    await rm(target, { recursive: true, force: true });
  });
  await symlink(temporaryRoot, path.join(project, '.ai'), 'dir');
  await assert.rejects(recordPrompt(project, { hook_event_name: 'UserPromptSubmit', session_id: 's',
    turn_id: 't', cwd: project, prompt: 'hello' }), /real directory/);
});
