// "Show JARVIS a task" without a screen: what of a recording may be kept, the review, the store, and doing it again through the very questions
// a step of the model's gets. What only a real Windows can show (the hooks, reading the fields) is not tested here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createDesktop } from '../../agent/desktop/manager.js';
import { allowedKey, createWatching, kept } from '../../agent/desktop/watching.js';
import { registerComputerTools } from '../../server/core/computer-tools.js';
import { createShownRoutines, createTeaching, reviewed, stepWords } from '../../server/core/shown-routines.js';
import { cleanState, markTainted, screenOnly, taintOf, askWhenTainted } from '../../server/core/taint.js';
import { makeRig, openClient, startApi } from '../rig.js';

const SECRET = 'hunter2-never-anywhere';
const step = (o) => ({ app: 'Spotify', title: 'Spotify Premium', role: 'Button', name: 'Play', nth: 1, of: 1, kind: 'click', ...o });

// A pretend helper: windows with items, what was done to them, and the events the watching sends
function pretend(windows) {
  const did = [];
  const helper = { did, asked: [], events: new EventEmitter(), running: () => true, stop() {}, async ask(b) {
    helper.asked.push(b);
    if (b.do === 'windows') return windows.map(({ items: _, on: __, ...w }) => w);
    if (['end', 'say', 'tasks', 'teach'].includes(b.do)) return true;
    if (b.do === 'ask') { helper.turn = b.turn; did.push(`ask ${b.say}`); return { picture: 'QUJD' }; }
    helper.turn = b.turn; if (b.turn === helper.esc) throw new Error('The user pressed Esc: they want you to stop.');
    const w = windows.find((x) => x.window === b.window); if (!w) throw new Error('that window is closed');
    if (b.do === 'act') { did.push([b.kind, b.ref ?? null, b.text]); w.on?.(b, w); return true; }
    return { window: w.window, app: w.app, title: w.title, items: w.items.map((i) => ({ ...i })), cut: false };
  } };
  helper.events.on('stopped', (e) => { helper.esc = e.turn; });
  return { helper, did };
}
const spotify = (items) => ({ window: 1, app: 'Spotify', title: 'Spotify Premium', items: items ?? [{ ref: 1, role: 'Edit', name: 'Search', value: '' }, { ref: 2, role: 'Button', name: 'Play' }, { ref: 3, role: 'Button', name: 'Remove from playlist' }, { ref: 4, role: 'ListItem', name: 'Song' }] });
const discord = () => ({ window: 2, app: 'Discord', title: '#general', items: [{ ref: 1, role: 'Edit', name: 'Message', state: ['focused'] }] });

async function record(d, helper, events) {
  await d.run({ do: 'teach', what: 'start' });
  for (const e of events) helper.events.emit('watched', e);
  return d.run({ do: 'teach', what: 'stop' });
}

test('keys: only the few, never with Alt, never a letter on its own', () => {
  for (const k of ['enter', 'tab', 'shift+tab', 'delete', 'f5', 'ctrl+s', 'ctrl+shift+n']) assert.ok(allowedKey(k), k);
  for (const k of ['a', 'shift+a', '7', 'space', 'backspace', 'down', 'esc', 'ctrl+esc', 'alt+f4', 'ctrl+alt+e', 'ctrl+alt+delete', 'ctrl+shift+delete', 'win+r', 'password']) assert.ok(!allowedKey(k), k);
});

test('recording: refused programs and secrets leave no trace, and only what can be found again is a step', async () => {
  const { helper } = pretend([spotify()]), d = createDesktop({ helper, os: 'win32' });
  const out = await record(d, helper, [
    step({ app: 'cmd', title: 'Command Prompt', name: 'leak-terminal' }), step({ app: 'chrome', kind: 'type', role: 'Edit', name: 'leak-browser', value: SECRET }), step({ app: 'App', title: 'JARVIS Next', name: 'leak-own' }), step({ app: 'Bitwarden', kind: 'key', key: 'enter' }),
    step({ kind: 'type', role: 'Edit', name: 'Password', value: SECRET, password: true }), { kind: 'gap', gap: 'secret', app: 'Spotify', title: 'x', value: SECRET, name: SECRET },
    step({ kind: 'key', key: 'a' }), step({ kind: 'key', key: 'ctrl+alt+q' }), step({ name: '', of: 3, nth: 2 }), step({ name: '', role: 'Edit', of: 1 }),
    step({ kind: 'type', role: 'Edit', name: '', of: 1, value: 'lofi' }), step({ x: 120, y: 44, picture: 'QUJD' }), step({ kind: 'double', x: 120 }),
  ]);
  const all = JSON.stringify(out); assert.ok(!all.includes(SECRET) && !/leak|QUJD|"x"|"title"/.test(all), all);
  assert.deepEqual(out.steps.map((s) => [s.kind, s.gap ?? s.thing?.name ?? s.key]), [['gap', 'secret'], ['gap', 'unnamed'], ['type', ''], ['double', 'Play']]);
  assert.ok(!JSON.stringify(helper.asked).includes(SECRET));
  assert.equal((await d.run({ do: 'teach', what: 'take' })).steps, null, 'taken once');
  assert.equal(kept(step({ app: 'explorer' }))?.kind, 'click');
});

test('recording: the model cannot use the computer meanwhile, the helper is told what may be watched, and it ends by Esc, time and length', async () => {
  const { helper } = pretend([spotify()]), events = [], d = createDesktop({ helper, os: 'win32', emit: (e) => events.push(e) });
  helper.events.emit('watched', step({})); await d.run({ do: 'teach', what: 'start' });
  await assert.rejects(d.run({ do: 'look', chat: 'c', app: 'spotify' }), /showing JARVIS a task/); await assert.rejects(d.run({ do: 'shown', chat: 'c', app: 'spotify' }), /showing JARVIS a task/);
  helper.events.emit('watch_may', { window: 9, app: 'chrome', title: 'x' }); helper.events.emit('watch_may', { window: 1, app: 'Spotify', title: 'x' });
  assert.deepEqual(helper.asked.filter((b) => b.may).map((b) => [b.may, b.ok]), [[9, false], [1, true]]);
  helper.events.emit('watched', step({})); assert.equal(helper.asked.findLast((b) => b.n !== undefined).n, 1);
  helper.events.emit('watch_end'); assert.deepEqual(events, [{ type: 'teach.ended' }]); helper.events.emit('watched', step({ name: 'after' }));
  const out = await d.run({ do: 'teach', what: 'take' }); assert.equal(out.why, 'esc'); assert.equal(out.steps.length, 1);
  await d.run({ do: 'look', chat: 'c', app: 'spotify' });

  const short = createWatching({ helper: pretend([]).helper, os: 'win32', longest: 20, emit: (e) => events.push(e) });
  await short.command({ what: 'start' }); await new Promise((ok) => { setTimeout(ok, 60); }); assert.equal(short.on(), false); assert.equal((await short.command({ what: 'take' })).why, 'time');
  const p = pretend([]), many = createWatching({ helper: p.helper, os: 'win32' });
  await many.command({ what: 'start' }); for (let i = 0; i < 60; i++) p.helper.events.emit('watched', step({ name: `b${i}` })); await new Promise((ok) => { setImmediate(ok); });
  const full = await many.command({ what: 'take' }); assert.equal(full.steps.length, 40); assert.equal(full.why, 'full');
  await assert.rejects(createWatching({ helper: p.helper, os: 'darwin' }).command({ what: 'start' }), /Windows PC only/);
});

const DRAFT = [{ kind: 'click', app: 'Spotify', thing: { role: 'Button', name: 'Play', nth: 1, of: 1 } }, { kind: 'type', app: 'Spotify', thing: { role: 'Edit', name: 'Search', nth: 1, of: 1 }, value: 'lofi' }, { kind: 'gap', app: 'Spotify', gap: 'secret' }];

test('review: steps can go and typed words change or be asked for, and nothing can be added', () => {
  assert.deepEqual(reviewed(DRAFT, [{ i: 1, value: 'jazz' }, { i: 2 }]).map((s) => [s.kind, s.value]), [['type', 'jazz'], ['gap', undefined]]);
  const [a] = reviewed(DRAFT, [{ i: 1, ask: ' what to play ' }]); assert.equal(a.variable, 'what to play'); assert.equal(a.value, undefined);
  assert.equal(reviewed(DRAFT, [{ i: 0, value: 'x', kind: 'key' }])[0], DRAFT[0]);
  for (const bad of [[], [{ i: 3 }], [{ i: 1 }, { i: 0 }], [{ i: 0 }, { i: 0 }], [{ i: 1, ask: '' }], [{ i: 1, value: 5 }]]) assert.throws(() => reviewed(DRAFT, bad), undefined, JSON.stringify(bad));
  assert.deepEqual(DRAFT.map((s) => stepWords(s)), ['Click Play in Spotify', 'Type "lofi" in Search in Spotify', 'You fill this in yourself (a password field), in Spotify']);
  assert.equal(stepWords(DRAFT[1], { value: false }), 'Type in Search in Spotify');
});

test('store: named once, at most fifty, kept on disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-')), s = createShownRoutines({ dataDir: dir });
  const r = s.add('Play lofi', [DRAFT[0]]); assert.throws(() => s.add('play  LOFI', [DRAFT[0]]), /already/); assert.throws(() => s.add('x'.repeat(61), []), /1 to 60/); assert.throws(() => s.add('  ', []), /1 to 60/);
  for (let i = 1; i < 50; i++) s.add(`t${i}`, []); assert.throws(() => s.add('one more', []), /50 tasks/);
  s.rename(r.id, 'Lofi'); assert.throws(() => s.rename(r.id, 't1'), /already/); s.remove(s.find('t2').id);
  const again = createShownRoutines({ dataDir: dir }); assert.equal(again.names().length, 49); assert.equal(again.find('lofi').steps[0].thing.name, 'Play'); assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp'))); fs.rmSync(dir, { recursive: true });
});

// the whole way of a replay: router, gate, audit, the real manager with a pretend helper
async function replaying(windows, waits = { find: 40, every: 10 }) {
  const r = await makeRig(), { helper, did } = pretend(windows), d = createDesktop({ helper, waits });
  const store = createShownRoutines({ dataDir: r.cfg.dataDir });
  registerComputerTools(r.router, r.bus, store);
  r.pc.result('desktop', async (body) => { try { return { ok: true, data: await d.run(body) }; } catch (e) { return { ok: false, error: e.message }; } });
  const asked = () => r.events.filter((e) => e.type === 'gate.request').map((e) => e.request);
  const conversation = { id: 'c', messages: [{ role: 'user', content: 'go' }] };
  const run = (name, values, more = {}) => r.router.invoke({ name: 'run_shown', args: { name, ...(values ? { values } : {}) } }, { target: 'pc', source: 'user', convId: 'c', conversation, ...more });
  return { r, helper, did, store, asked, run, acts: () => did.filter(Array.isArray) };
}
const thing = (role, name, nth = 1, of = 1) => ({ role, name, nth, of });
const click = (name, nth, of) => ({ kind: 'click', app: 'Spotify', thing: thing('Button', name, nth, of) });

test('replay: found by name after the list was reordered; the program is asked for once, what removes is asked for every time', async () => {
  const s = spotify(), t = await replaying([s]);
  try {
    t.store.add('clean up', [click('Play'), click('Remove from playlist')]);
    s.items = [{ ref: 1, role: 'Button', name: 'Remove from playlist' }, { ref: 2, role: 'Text', name: 'x' }, { ref: 3, role: 'Button', name: 'Play' }];
    const stop = t.r.approveNext();
    const out = await t.run('clean up'); assert.equal(out.ok, true, out.content); assert.match(out.data.did, /Click Play in Spotify; Click Remove from playlist/);
    assert.deepEqual(t.acts().map((a) => a[1]), [3, 1]); assert.deepEqual(t.asked().map((q) => [q.action, q.tier]), [['computer_use', 'T2'], ['computer_step', 'T3']]);
    assert.equal((await t.run('clean up')).ok, true); stop(); assert.deepEqual(t.asked().slice(2).map((q) => q.action), ['computer_step'], 'a yes while showing or before is no yes now');
    const lists = () => t.helper.asked.filter((b) => b.do === 'tasks'); assert.equal(lists().length, 0, 'two steps: no list on the screen');
    t.store.add('long one', Array(5).fill(click('Play'))); assert.equal((await t.run('long one')).ok, true);
    assert.ok(lists().some((b) => b.tasks[0].status === 'done' && b.tasks[1].status === 'doing'), 'five: there it is');
    const no = t.r.approveNext('deny'), n = t.acts().length; const denied = await t.run('clean up'); no(); assert.match(denied.content, /did not approve/); assert.equal(t.acts().length, n + 1, 'only the step that needs no yes');
  } finally { await t.r.close(); }
});

test('replay: stops at what is missing, doubled or the person\'s to do, and says where', async () => {
  const s = spotify(), t = await replaying([s]);
  try {
    const stop = t.r.approveNext();
    t.store.add('gone', [click('Play'), click('Shuffle'), click('Play')]);
    let out = await t.run('gone'); assert.match(out.data.stopped, /step 2 of 3 \(Click Shuffle in Spotify\): there is no Button named "Shuffle"/); assert.match(out.data.list, /\[2\] button Play/); assert.equal(t.acts().length, 1);
    s.items = [{ ref: 1, role: 'Button', name: 'Play' }, { ref: 2, role: 'Button', name: 'Play' }];
    t.store.add('which', [click('Play')]); out = await t.run('which'); assert.match(out.data.stopped, /2 things fit/); assert.equal(t.acts().length, 1);
    t.store.add('second', [click('Play', 2, 2)]); assert.equal((await t.run('second')).ok, true); assert.deepEqual(t.acts().at(-1).slice(0, 2), ['click', 2], 'the same place among as many');
    s.items.push({ ref: 3, role: 'Button', name: 'Play' }); out = await t.run('second'); assert.match(out.data.stopped, /3 things fit/);
    t.store.add('secret', [{ kind: 'gap', app: 'Spotify', gap: 'secret' }, click('Play')]); out = await t.run('secret'); assert.match(out.data.stopped, /step 1 of 2/); assert.match(out.data.left, /password.*Click Play/);
    s.app = 'cmd'; out = await t.run('which'); assert.match(out.data.stopped, /does not use|no open window/); stop();
  } finally { await t.r.close(); }
});

test('replay: what appears within three seconds is waited for, and Esc ends it', async () => {
  const s = spotify([{ ref: 1, role: 'Button', name: 'Open' }]); s.on = (b) => { if (b.ref === 1) setTimeout(() => s.items.push({ ref: 2, role: 'Button', name: 'Later' }), 40); };
  const t = await replaying([s], { find: 2000, every: 10 });
  try {
    const stop = t.r.approveNext();
    t.store.add('wait', [click('Open'), click('Later')]); assert.equal((await t.run('wait')).ok, true); assert.equal(t.acts().length, 2);
    t.store.add('esc', [click('Never there'), click('Open')]); const going = t.run('esc'); await new Promise((ok) => { setTimeout(ok, 100); }); t.helper.events.emit('stopped', { turn: t.helper.turn });
    const out = await going; assert.equal(out.ok, false); assert.match(out.content, /pressed Esc/); assert.equal(t.acts().length, 2); stop();
  } finally { await t.r.close(); }
});

test('replay in a tainted chat: saved words are the person\'s, the model\'s own ask, and neither is logged', async () => {
  const s = spotify(), t = await replaying([s, discord()]);
  try {
    const stop = t.r.approveNext();
    const type = (more) => ({ kind: 'type', app: 'Spotify', thing: thing('Edit', 'Search'), ...more });
    t.store.add('saved', [type({ value: SECRET })]); t.store.add('asks', [type({ variable: 'song' })]);
    const tainted = { tainted: true };
    assert.equal((await t.run('saved', undefined, tainted)).ok, true); assert.deepEqual(t.asked().map((q) => q.action), ['computer_use'], 'no question for the person\'s own words');
    assert.match((await t.run('asks')).content, /asks each time for: song/);
    assert.equal((await t.run('asks', { song: 'from-the-mail' }, tainted)).ok, true); let last = t.asked().at(-1); assert.deepEqual([last.action, last.args.text], ['computer_step', 'from-the-mail']);
    let n = t.asked().length; assert.equal((await t.run('asks', { song: 'jazz' }, { tainted: true, taintScreen: 'Spotify' })).ok, true); assert.equal(t.asked().length, n, 'the chat read only this program');
    assert.equal((await t.run('asks', { song: 'jazz' }, { tainted: true, taintScreen: 'Discord' })).ok, true); assert.equal(t.asked().length, n + 1);
    // sending is asked for with saved words too, and the log holds neither
    t.store.add('send', [{ kind: 'type', app: 'Discord', thing: thing('Edit', 'Message'), value: `${SECRET}\n` }, { kind: 'key', app: 'Discord', key: 'enter' }]);
    n = t.asked().length; assert.equal((await t.run('send')).ok, true); assert.deepEqual(t.asked().slice(n).map((q) => q.action), ['computer_use', 'computer_step', 'computer_step']);
    stop();
    const logs = fs.readdirSync(path.join(t.r.cfg.dataDir, 'audit')).map((f) => fs.readFileSync(path.join(t.r.cfg.dataDir, 'audit', f), 'utf8')).join('');
    assert.ok(logs.includes('run_shown') && logs.includes('computer_step')); for (const word of [SECRET, 'from-the-mail', 'jazz']) assert.ok(!logs.includes(word), logs.split('\n').filter((l) => l.includes(word)).join('\n'));
    assert.equal(screenOnly(markTainted(cleanState(), taintOf('run_shown', { ok: true, data: { app: 'Spotify' } }), 'now')), 'Spotify'); assert.equal(askWhenTainted('run_shown', { name: 'saved' }), null);
    const job = await t.r.router.invoke({ name: 'run_shown', args: { name: 'saved' } }, { target: 'pc', source: 'scheduled', job: 'digest' }); assert.equal(job.ok, false);
  } finally { await t.r.close(); }
});

test('the model is offered it only when a task is saved and named or spoken of, and has nothing that records', async () => {
  const t = await replaying([spotify()]);
  try {
    const names = (text) => t.r.router.toolDefs('pc', { text, kept: {}, turn: 1 }).names;
    assert.ok(!names('do the task I showed you').includes('run_shown'), 'none saved');
    t.store.add('Friday set', [click('Play')]);
    for (const q of ['do the task I showed you', 'can you do the friday set?', 'haz lo que te enseñé']) assert.ok(names(q).includes('run_shown'), q);
    assert.ok(!names('what did I do on friday').includes('run_shown'));
    assert.ok(!t.r.router.toolDefs('mac', { text: 'friday set', kept: {}, turn: 1 }).names.includes('run_shown'));
    const def = t.r.router.toolDefs('pc', { text: 'friday set', kept: {}, turn: 1 }).tools.find((x) => x.function.name === 'run_shown'); assert.match(def.function.description, /Saved: "Friday set"\./); assert.ok(!def.function.description.includes('Play'));
    assert.ok(!t.r.cfg.actions.actions.some((a) => !a.system && /teach|record_task/.test(a.name)));
    assert.equal((await t.r.router.invoke({ name: 'desktop', args: { do: 'teach', what: 'start' } }, { target: 'pc', source: 'user' })).ok, false);
  } finally { await t.r.close(); }
});

test('over the socket: only a window on this PC starts it; the draft comes back, is saved, and only name and length are logged', async () => {
  const r = await makeRig(), { helper } = pretend([spotify()]);
  let teaching; const d = createDesktop({ helper, os: 'win32', emit: (e) => teaching.on('pc', e) });
  r.pc.result('desktop', async (body) => { try { return { ok: true, data: await d.run(body) }; } catch (e) { return { ok: false, error: e.message }; } });
  const store = createShownRoutines({ dataDir: r.cfg.dataDir }); teaching = createTeaching({ router: r.router, store, machines: r.cfg.machines.machines });
  const api = await startApi(r, { teaching });
  try {
    const away = await openClient(api, { headers: { 'x-forwarded-for': '100.1.2.3' } }), app = await openClient(api);
    for (const type of ['teach.start', 'teach.list', 'teach.save']) { const id = `a-${type}`; away.send({ type, id, ...(type === 'teach.start' ? { name: 'x' } : type === 'teach.save' ? { keep: [] } : {}) }); assert.equal((await away.next((m) => m.id === id)).type, 'error', type); }
    assert.equal(helper.asked.length, 0);
    app.send({ type: 'teach.start', id: '1', name: 'Play lofi' }); assert.equal((await app.next((m) => m.id === '1')).recording, 'Play lofi');
    helper.events.emit('watched', step({})); helper.events.emit('watched', step({ kind: 'type', role: 'Edit', name: 'Search', value: SECRET }));
    helper.events.emit('watch_end');
    const state = await app.next((m) => m.type === 'teach.state' && m.draft); assert.equal(state.recording, null); assert.deepEqual(state.draft.steps.map((s) => s.kind), ['click', 'type']); assert.equal(state.draft.steps[1].value, SECRET);
    app.send({ type: 'teach.save', id: '2', keep: [{ i: 0 }, { i: 1 }] }); const saved = await app.next((m) => m.id === '2'); assert.equal(saved.draft, null); assert.deepEqual(saved.routines.map((x) => [x.name, x.steps]), [['Play lofi', 2]]);
    assert.ok(!away.messages.some((m) => m.type === 'teach.state'));
    app.send({ type: 'teach.rename', id: '3', task: saved.routines[0].id, name: 'Lofi' }); await app.next((m) => m.id === '3'); app.send({ type: 'teach.delete', id: '4', task: saved.routines[0].id }); assert.deepEqual((await app.next((m) => m.id === '4')).routines, []);
    await new Promise((ok) => { setTimeout(ok, 30); });
    const logs = fs.readdirSync(path.join(r.cfg.dataDir, 'audit')).map((f) => fs.readFileSync(path.join(r.cfg.dataDir, 'audit', f), 'utf8')).join('');
    assert.ok(logs.includes('record_task') && logs.includes('Play lofi') && !logs.includes(SECRET) && !logs.includes('Search'));
    await away.close(); await app.close();
  } finally { await api.close(); await r.close(); }
});
