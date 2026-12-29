// Undo of the latest computer-use step: when it is offered, what goes back, what refuses, and that the old value goes nowhere. The helper is
// a pretend one as in p42; what the C# does on a real Windows is not shown here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createDesktop } from '../../agent/desktop/manager.js';
import { registerComputerTools } from '../../server/core/computer-tools.js';
import { createComputerUndo } from '../../server/core/computer-undo.js';
import { parseClientMessage, BROADCAST } from '../../server/api/protocol.js';
import { describeCall } from '../../shared/steps.js';
import { makeRig } from '../rig.js';

const OLD = 'old words 4711';
// A pretend Windows that keeps what a thing was, as Undo.cs does
function pretend(windows) {
  const did = [], backs = new Map(); let n = 0;
  const read = (i, how) => (how === 'toggle' ? (i.state.includes('on') ? 'On' : 'Off') : how === 'select' ? i.state.includes('selected') : i.value);
  const helper = { did, events: new EventEmitter(), running: () => true, stop() {}, async ask(b) {
    if (b.do === 'windows') return windows.map(({ items: _, ...w }) => w);
    if (b.do === 'end') { did.push('end'); return true; }
    if (b.do === 'say') return true;
    if (b.do === 'ask') return {};
    const w = windows.find((x) => x.window === b.window); if (!w) throw new Error('that window is closed');
    if (b.do === 'look') return { window: w.window, app: w.app, title: w.title, items: structuredClone(w.items), cut: false };
    if (b.do === 'focus') return { known: true, role: 'List', name: '' };
    const it = w.items.find((i) => i.ref === b.ref);
    if (b.do === 'undo') {
      const u = backs.get(b.key); backs.delete(b.key); if (!u) throw new Error('it cannot be taken back any more');
      if (read(u.it, u.how) !== u.left) throw new Error('it was changed since, so nothing was touched');
      did.push(`undo ${b.say}`);
      if (u.how === 'value' || u.how === 'range') u.it.value = b.was; else if (u.how === 'toggle') u.it.state = [b.was === 'On' ? 'on' : 'off']; else { u.it.state = []; u.other.state = ['selected']; }
      return true;
    }
    did.push(`act ${b.kind} ${b.ref}${b.undo ? ' keep' : ''}`);
    const how = it.role === 'Slider' ? 'range' : b.kind === 'type' ? 'value' : it.role === 'CheckBox' || it.toggles ? 'toggle' : it.role === 'TabItem' ? 'select' : null;
    const before = how && read(it, how), other = how === 'select' ? w.items.find((i) => i.role === it.role && i.state.includes('selected')) : null;
    if (b.kind === 'type') it.value = b.text; else if (how === 'range') it.value = '80'; else if (how === 'toggle') it.state = [before === 'On' ? 'off' : 'on']; else if (how === 'select') { other.state = []; it.state = ['selected']; }
    if (!b.undo || !how) return true;
    const key = `k${++n}`; backs.set(key, { it, how, other, left: read(it, how) });
    return { undo: { key, how, was: how === 'select' ? null : before, name: it.name } };
  } };
  return { helper, did };
}
const player = () => ({ window: 1, app: 'Spotify', title: 'Spotify Premium', items: [{ ref: 1, role: 'Edit', name: 'Search', value: OLD }, { ref: 2, role: 'CheckBox', name: 'Shuffle', state: ['off'] }, { ref: 3, role: 'TabItem', name: 'Albums', state: ['selected'] }, { ref: 4, role: 'TabItem', name: 'Songs', state: [] },
  { ref: 5, role: 'Slider', name: 'Volume', value: '30' }, { ref: 6, role: 'Button', name: 'Play', state: [] }, { ref: 7, role: 'Button', name: 'Unsubscribe', toggles: true, state: [] }, { ref: 8, role: 'Edit', name: 'Pin', password: true }] });
async function open(app = player()) {
  const windows = [app], p = pretend(windows), clock = { t: 1000 }, d = createDesktop({ helper: p.helper, now: () => clock.t }), chat = 'c';
  await d.run({ do: 'confirm', chat, id: (await d.run({ do: 'look', chat, app: app.app })).needs.id });
  const act = async (kind, ref, more = {}) => { const r = await d.run({ do: 'act', chat, kind, ref, turn: 1, ...more }); return r.needs ? d.run({ do: 'confirm', chat, id: r.needs.id }) : r; };
  const offer = async () => (await d.run({ do: 'held', chat })).undo;
  return { ...p, d, chat, windows, clock, act, offer, items: windows[0].items, undo: (more = {}) => d.run({ do: 'undo', chat, turn: 1, ...more }) };
}

test('a field, a switch, a choice and a slider each go back once, and the old value is in no answer', async () => {
  const s = await open();
  for (const [kind, ref, more, was, now] of [['type', 1, { text: 'new' }, () => s.items[0].value === OLD, () => s.items[0].value === 'new'], ['click', 2, {}, () => s.items[1].state[0] === 'off', () => s.items[1].state[0] === 'on'],
    ['click', 4, {}, () => s.items[2].state[0] === 'selected' && !s.items[3].state.length, () => s.items[3].state[0] === 'selected'], ['click', 5, {}, () => s.items[4].value === '30', () => s.items[4].value === '80']]) {
    await s.act(kind, ref, more); assert.ok(now()); const o = await s.offer(); assert.deepEqual(Object.keys(o).sort(), ['id', 'name', 'until']); assert.ok(!JSON.stringify(o).includes(OLD));
    const r = await s.undo(); assert.ok(was(), `${kind} ${ref} went back`); assert.equal(r.did, `Undoing: ${s.items[ref - 1].name}`); assert.equal(await s.offer(), null);
    await assert.rejects(s.undo(), /nothing to take back/, 'undoing cannot be undone');
  }
});

test('nothing is offered for a plain click, keys, scrolling, adding, new lines, a deed; a refused step changes nothing', async () => {
  const s = await open();
  const none = async (label, f) => { await s.act('click', 2); assert.ok(await s.offer()); await f(); assert.equal(await s.offer(), null, label); await assert.rejects(s.undo(), /nothing to take back.*Ctrl\+Z/s, label); };
  await none('button', () => s.act('click', 6)); await none('key', () => s.act('key', 6, { text: 'Down' })); await none('scroll', () => s.act('scroll', 6));
  await none('add', () => s.act('type', 1, { text: 'x', add: true })); await none('new line', () => s.act('type', 1, { text: 'a\nb' })); await none('tab', () => s.act('type', 1, { text: 'a\tb' }));
  await none('deed', () => s.act('click', 7));
  await s.act('click', 2); const kept = (await s.offer()).id; await assert.rejects(s.act('type', 8, { text: '1' }), /password/); assert.equal((await s.offer()).id, kept, 'a step that was refused changed nothing');
  assert.ok(s.did.filter((x) => x.startsWith('act click 7')).every((x) => !x.endsWith('keep')), 'the helper is not even asked to remember a deed');
});

test('a step that rules.js would ask about to take back is not offered', async () => {
  const s = await open({ window: 1, app: 'explorer', title: 'Files', items: [{ ref: 1, role: 'Edit', name: 'Name', value: 'a.txt' }] });
  await s.act('type', 1, { text: 'b.txt' }); assert.equal(await s.offer(), null);
});

test('refuses: changed since, ten minutes, closed program, another chat, a newer step, a stale button', async () => {
  const s = await open();
  await s.act('type', 1, { text: 'new' }); s.items[0].value = 'mine'; await assert.rejects(s.undo(), /changed since/); assert.equal(s.items[0].value, 'mine');
  await s.act('click', 2); s.clock.t += 10 * 60_000 + 1; assert.equal(await s.offer(), null); await assert.rejects(s.undo(), /nothing|ten minutes/);
  await s.act('click', 2); await assert.rejects(s.d.run({ do: 'undo', chat: 'other' }), /nothing to take back/);
  const first = (await s.offer()).id; await s.act('click', 4); await assert.rejects(s.undo({ press: true, id: first }), /nothing to take back/); assert.equal(s.items[1].state[0], 'off');
  const app = s.windows.pop(); assert.equal(await s.offer(), null, 'the program was closed'); s.windows.push(app); await assert.rejects(s.undo(), /nothing to take back/);
});

test('the person\'s button: no window is read, and the frame goes at once', async () => {
  const s = await open(); await s.act('click', 2); const { id } = await s.offer(); s.did.length = 0;
  assert.deepEqual(await s.undo({ press: true, id }), { undone: true }); assert.deepEqual(s.did, ['undo Undoing: Shuffle', 'end']);
});

test('over the server: the button is offered after the reply, goes through router and audit, and the model is told once', async () => {
  const r = await makeRig(), p = pretend([player()]), d = createDesktop({ helper: p.helper });
  registerComputerTools(r.router, r.bus); r.pc.result('desktop', async (body) => { try { return { ok: true, data: await d.run(body) }; } catch (e) { return { ok: false, error: e.message }; } });
  const undo = createComputerUndo({ bus: r.bus, router: r.router, conversations: r.conversations, orchestrator: r.orchestrator, everyMs: 3_600_000 });
  const stop = r.approveNext(), call = (name, args) => ({ toolCalls: [{ name, arguments: JSON.stringify(args) }] }), offers = () => r.events.filter((e) => e.type === 'computer.offer');
  const turn = async (...calls) => { for (const c of calls) r.model.script(c); r.model.script({ content: 'ok' }); const out = await r.orchestrator.runTurn({ convId: 'u', text: 'click in the spotify app on my screen' }); assert.equal(out.ok, true, out.error); };
  const items = async () => (await p.helper.ask({ do: 'look', window: 1 })).items;
  try {
    await turn(call('computer_look', { app: 'spotify' }), call('computer_act', { do: 'type', ref: 1, text: 'new' }));
    assert.equal(offers().filter((e) => e.offer).length, 1, 'only once the reply is over'); assert.equal(offers().at(-1).offer.name, 'Search'); assert.ok(BROADCAST.has('computer.offer'));
    assert.ok(parseClientMessage(JSON.stringify({ type: 'computer.undo', convId: 'u', offer: offers().at(-1).offer.id })).ok);
    assert.equal((await undo.press('u', 'd0-stale')).ok, false);
    const requests = r.model.requests.length;
    assert.deepEqual(await undo.press('u', offers().at(-1).offer.id), { ok: true, message: 'Undone' }); assert.equal((await items())[0].value, OLD);
    assert.equal(offers().at(-1).offer, null); assert.equal(r.model.requests.length, requests, 'the model is not asked for the press');
    const note = r.conversations.get('u').messages.at(-1); assert.equal(note.role, 'system'); assert.match(note.content, /pressed Undo.*taken back/); assert.ok(!note.content.includes(OLD));
    const line = r.audit.tail(1)[0]; assert.deepEqual([line.action, line.source, line.outcome, line.args], ['computer_act', 'click', 'ok', { do: 'undo' }]);
    await turn(); assert.match(JSON.stringify(r.model.requests.at(-1).body.messages), /pressed Undo/);

    // the model's own undo, alone; with anything else it is refused
    await turn(call('computer_act', { do: 'click', ref: 2 }), call('computer_act', { do: 'undo', ref: 2 })); assert.match(r.conversations.get('u').messages.findLast((m) => m.role === 'tool').content, /takes nothing else/); assert.equal((await items())[1].state[0], 'on');
    await turn(call('computer_act', { do: 'undo' })); assert.equal((await items())[1].state[0], 'off'); assert.match(r.conversations.get('u').messages.findLast((m) => m.role === 'tool').content, /Undoing: Shuffle/); assert.equal(offers().at(-1).offer, null);
    // a failed press says why, and the model hears that it did not happen
    await turn(call('computer_act', { do: 'click', ref: 2 })); const id = offers().at(-1).offer.id; await p.helper.ask({ do: 'act', window: 1, kind: 'click', ref: 2 }); // the person switched it back themselves
    assert.match((await undo.press('u', id)).message, /^Not undone: .*changed since/); assert.match(r.conversations.get('u').messages.at(-1).content, /could not be taken back/);
    // the button goes when the program does
    await turn(call('computer_act', { do: 'click', ref: 2 })); assert.ok(offers().at(-1).offer); p.helper.ask = ((ask) => (b) => (b.do === 'windows' ? Promise.resolve([]) : ask(b)))(p.helper.ask); await undo.check(); assert.equal(offers().at(-1).offer, null);
    const log = fs.readdirSync(r.cfg.dataDir, { recursive: true }).map((f) => path.join(r.cfg.dataDir, f)).filter((f) => /audit/.test(f) && fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('');
    assert.ok(log.includes('computer_act') && !log.includes(OLD));
  } finally { stop(); undo.stop(); await r.close(); }
});

test('the step says in words that it takes back', () => { assert.deepEqual(describeCall('computer_act', { do: 'undo' }), { doing: 'Undoing the last step', did: 'Undid the last step' }); });
