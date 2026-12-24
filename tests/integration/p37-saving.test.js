// A chat is on disk from its first message on, before the model is asked, and its reply is saved however it ends: finished, stopped, failed,
// or cut off by a server that died. What could not be saved is refused by name (`unsent`), so the app can give the words back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, startApi, openClient } from '../rig.js';
import { waitFor, tmpDir, rmDir } from '../helpers.js';
import { createConversations, fit } from '../../server/core/conversations.js';
import { writeFileAtomic } from '../../shared/util.js';

const dirOf = (r) => path.join(r.cfg.dataDir, 'conversations');
const onDisk = (r, id) => { try { return JSON.parse(fs.readFileSync(path.join(dirOf(r), `${id}.json`), 'utf8')); } catch { return null; } };
const later = (r) => createConversations({ dir: dirOf(r) }); // what the next server finds
const spoken = (list) => list.map((m) => [m.role, m.content]);
async function rigApi(opts) { const r = await makeRig(opts); const api = await startApi(r); return { r, api, close: async () => { await api.close(); await r.close(); } }; }

test('the message is on disk and acknowledged before the model is asked, with its title, folder and page', async () => {
  const t = await rigApi();
  try {
    let atRequest = null;
    t.r.model.setDefault(() => { atRequest ??= onDisk(t.r, 'c-new'); return { content: 'Hello.' }; });
    const c = await openClient(t.api);
    c.send({ type: 'chat.send', id: 'm1', convId: 'c-new', text: 'Remember this', project: 'proj1', code: true });
    const ack = await c.next((m) => m.type === 'chat.saved');
    assert.deepEqual([ack.convId, ack.id], ['c-new', 'm1']);
    await c.next((m) => m.type === 'chat.done');
    assert.deepEqual([atRequest.title, atRequest.project, atRequest.mode, atRequest.messages.length, atRequest.messages[0].content, atRequest.messages[0].id], ['Remember this', 'proj1', 'code', 1, 'Remember this', 'm1']);
    c.send({ type: 'chat.send', convId: 'c-new', text: 'and more', project: 'proj2' });
    await waitFor(() => onDisk(t.r, 'c-new').messages.length === 4);
    assert.equal(onDisk(t.r, 'c-new').project, 'proj1', 'only a new chat takes a folder this way');
    assert.ok(t.r.model.requests.every(({ body }) => body.messages.every((m) => !('id' in m) && !('ended' in m))), 'our own notes do not go to the model');
    await c.close();
  } finally { await t.close(); }
});

test('the client is gone before the first word: the reply is finished and saved', async () => {
  const t = await rigApi();
  try {
    t.r.model.script({ reasoning: 'thinking '.repeat(5), content: 'Done without you.', delayMs: 10 });
    const c = await openClient(t.api);
    c.send({ type: 'chat.send', convId: 'c-gone', text: 'I am off' });
    await c.next((m) => m.type === 'chat.state');
    await c.close();
    await waitFor(() => !t.r.orchestrator.isBusy('c-gone'), { timeout: 8000 });
    assert.deepEqual(spoken(onDisk(t.r, 'c-gone').messages), [['user', 'I am off'], ['assistant', 'Done without you.']]);
    assert.equal('writing' in onDisk(t.r, 'c-gone'), false);
  } finally { await t.close(); }
});

test('a server that dies: what was written so far is there and says it was cut off; a call that never ran has its result', async () => {
  const r = await makeRig({ enableAll: true });
  try {
    r.model.script({ content: 'word '.repeat(400), chunk: 5, delayMs: 20 });
    const turn = r.orchestrator.runTurn({ convId: 'c-dies', text: 'A long one' });
    const first = later(r).get('c-dies'); // died before the first word
    assert.deepEqual(spoken(first.messages), [['user', 'A long one']]);
    assert.match(first.messages[0].ended, /server stopped/);
    await waitFor(() => onDisk(r, 'c-dies').writing?.text, { timeout: 5000 });
    const next = later(r);
    const c = next.get('c-dies');
    assert.deepEqual(c.messages.map((m) => m.role), ['user', 'assistant']);
    assert.match(c.messages[1].content, /^word word/);
    assert.equal(c.messages[1].partial, true);
    assert.match(next.transcript(c).at(-1).ended, /server stopped/);
    r.orchestrator.abort('c-dies');
    await turn;

    r.model.script({ content: 'Closing.', toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] });
    const waits = r.orchestrator.runTurn({ convId: 'c-waits', text: 'Close notes' });
    await waitFor(() => r.gate.pending().length);
    const w = later(r).get('c-waits');
    assert.deepEqual(w.messages.map((m) => m.role), ['user', 'assistant', 'tool']);
    assert.equal(w.messages[2].tool_call_id, w.messages[1].tool_calls[0].id);
    r.gate.denyAll();
    await waits;
  } finally { await r.close(); }
});

test('stopped, failed: the reason stays with the chat; queued behind another: saved while it waits', async () => {
  const r = await makeRig();
  try {
    r.model.script({ content: 'slow '.repeat(200), chunk: 5, delayMs: 10 });
    const a = r.orchestrator.runTurn({ convId: 'c-stop', text: 'one' });
    await waitFor(() => r.events.some((e) => e.type === 'chat.delta'));
    r.model.script({ status: 400, message: 'broken on purpose' });
    const b = r.orchestrator.runTurn({ convId: 'c-fail', text: 'two' });
    await waitFor(() => r.events.some((e) => e.type === 'chat.phase' && e.phase === 'queued'));
    assert.deepEqual(spoken(onDisk(r, 'c-fail').messages), [['user', 'two']]);
    r.orchestrator.abort('c-stop');
    await a; await b;
    const stopped = onDisk(r, 'c-stop').messages.at(-1);
    assert.deepEqual([stopped.role, stopped.partial, stopped.ended], ['assistant', true, 'Stopped']);
    const failed = onDisk(r, 'c-fail').messages;
    assert.equal(failed.length, 1);
    assert.match(failed[0].ended, /broken on purpose/);
  } finally { await r.close(); }
});

test('refused messages come back by name and leave no chat behind', async () => {
  const t = await rigApi();
  try {
    const c = await openClient(t.api);
    t.r.model.script({ content: 'z'.repeat(300), chunk: 1, delayMs: 5 });
    c.send({ type: 'chat.send', convId: 'c-busy', text: 'first' });
    await c.next((m) => m.type === 'chat.delta');
    c.send({ type: 'chat.send', id: 'm2', convId: 'c-busy', text: 'too soon' });
    const busy = await c.next((m) => m.type === 'chat.error' && m.id === 'm2');
    assert.equal(busy.unsent, true);
    c.send({ type: 'chat.abort', convId: 'c-busy' });
    c.send({ type: 'chat.send', id: 'm3', convId: 'c-pic', text: 'look', images: ['img-0.png'] });
    assert.equal((await c.next((m) => m.type === 'chat.error' && m.id === 'm3')).unsent, true);
    assert.equal(onDisk(t.r, 'c-pic'), null);
    // the disk refuses: the message is not half kept
    fs.mkdirSync(path.join(dirOf(t.r), 'c-disk.json.files'), { recursive: true });
    const real = fs.renameSync;
    fs.renameSync = (from, to) => { if (String(to).endsWith('c-disk.json')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); return real(from, to); };
    try {
      c.send({ type: 'chat.send', id: 'm4', convId: 'c-disk', text: 'no room' });
      const e = await c.next((m) => m.type === 'chat.error' && m.id === 'm4');
      assert.deepEqual([e.unsent, /disk full/.test(e.reason)], [true, true]);
    } finally { fs.renameSync = real; }
    assert.equal(t.r.conversations.get('c-disk').messages.length, 0);
    await c.close();
  } finally { await t.close(); }
});

test('hello for a chat that is being answered brings all of it and only what this round has written', async () => {
  const t = await rigApi();
  try {
    t.r.model.script({ content: 'First I look.', toolCalls: [{ name: 'get_volume', arguments: {} }] }, { content: 'And now the answer '.repeat(20), chunk: 4, delayMs: 10 });
    t.r.orchestrator.runTurn({ convId: 'c-open', text: 'How loud' });
    await waitFor(() => t.r.events.some((e) => e.type === 'chat.delta' && /now/.test(e.text)));
    const c = await openClient(t.api);
    c.messages.length = 0;
    c.send({ type: 'hello', clientId: 'x', convId: 'c-open' });
    const st = await c.next((m) => m.type === 'state');
    assert.deepEqual(st.conversation.messages.map((m) => m.role), ['user', 'assistant', 'tool']);
    assert.match(st.conversation.streaming.text, /^And now/);
    assert.ok(st.running.includes('c-open'));
    t.r.orchestrator.abort('c-open');
    await c.close();
    await waitFor(() => !t.r.orchestrator.isBusy('c-open'));
  } finally { await t.close(); }
});

test('files: a chat deleted while it is answered stays deleted, a damaged file is set aside, a locked one is not taken for an empty chat', async () => {
  const r = await makeRig();
  const dir = tmpDir('saving');
  try {
    r.model.script({ content: 'x'.repeat(100), chunk: 2, delayMs: 10 });
    const turn = r.orchestrator.runTurn({ convId: 'c-del', text: 'delete me' });
    await waitFor(() => r.events.some((e) => e.type === 'chat.delta'));
    r.conversations.remove('c-del');
    await turn;
    assert.equal(onDisk(r, 'c-del'), null);

    const c = createConversations({ dir });
    fs.writeFileSync(path.join(dir, 'c-bad.json'), '{"id": "c-bad", "mess');
    c.addUser(c.ensure('c-bad'), { text: 'new words' });
    assert.ok(fs.existsSync(path.join(dir, 'c-bad.json.damaged')));
    const real = fs.readFileSync;
    fs.readFileSync = (f, ...a) => { if (String(f).endsWith('c-bad.json')) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return real(f, ...a); };
    try { assert.throws(() => createConversations({ dir }).ensure('c-bad'), /locked/); } finally { fs.readFileSync = real; }

    // a scanner holds the file for a moment: the write waits for it
    let refusals = 2;
    const rename = fs.renameSync;
    fs.renameSync = (...a) => { if (refusals-- > 0) throw Object.assign(new Error('held'), { code: 'EPERM' }); return rename(...a); };
    try { writeFileAtomic(path.join(dir, 'held.txt'), 'kept'); } finally { fs.renameSync = rename; }
    assert.equal(fs.readFileSync(path.join(dir, 'held.txt'), 'utf8'), 'kept');
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);
    assert.deepEqual(fit([{ role: 'user', content: 'a', id: 'm', ended: 'x' }], 1000), [{ role: 'user', content: 'a' }]);
  } finally { await r.close(); rmDir(dir); }
});
