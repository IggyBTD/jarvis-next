// Computer use without a screen: the rules, the manager with a pretend helper, the whole way from the model's call to it and back, and that the
// Windows part compiles (where a C# compiler is). What only a real Windows can show is in HUMAN_TODO.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { isDeed, judge, keyOk, never } from '../../agent/desktop/rules.js';
import { createDesktop, outline } from '../../agent/desktop/manager.js';
import { build, createHelper, sources } from '../../agent/sidecars/desktop-helper.js';
import { registerComputerTools } from '../../server/core/computer-tools.js';
import { cleanState, isWebOnly, markTainted, screenOnly, taintOf } from '../../server/core/taint.js';
import { categoryScores } from '../../server/core/tool-select.js';
import { askWords } from '../../shared/steps.js';
import { ROOT } from '../../server/core/config.js';
import { makeRig } from '../rig.js';

const focus = (w, b) => { const i = w.items.find((x) => (b.ref ? x.ref === b.ref : x.state?.includes('focused'))); return i ? { known: true, role: i.role, name: i.name, password: i.password === true, value: i.value } : { known: true, role: 'List', name: '' }; }; // what has the keyboard
// A pretend Windows: windows with items, and what was done to them
function pretend(windows) {
  const did = [];
  const helper = { did, events: new EventEmitter(), running: () => true, stop() {}, async ask(b) {
    if (b.do === 'windows') return windows.map(({ items: _, on: __, ...w }) => w);
    if (b.do === 'end') { did.push('end'); return true; }
    if (b.do === 'say') { did.push(`say ${b.say}`); return true; }
    if (b.do === 'ask') { helper.turn = b.turn; helper.card = b.card; did.push(`ask ${b.app}: ${b.say}`); return { ...(b.still ? {} : { picture: 'QUJD' }), ...(b.card ? { shown: true } : {}) }; }
    helper.turn = b.turn;
    const w = windows.find((x) => x.window === b.window); if (!w) throw new Error('that window is closed');
    if (b.do === 'at') return w.at ?? null;
    if (b.do === 'focus') return w.focus ?? focus(w, b);
    if (b.do === 'act') { did.push([b.kind, b.ref ?? null, b.text]); w.on?.(b, w, windows); return true; }
    return { window: w.window, app: w.app, title: w.title, items: w.items, cut: false, ...(b.picture ? { picture: 'QUJD' } : {}) };
  } };
  return { helper, did };
}
const spotify = () => ({ window: 1, app: 'Spotify', title: 'Spotify Premium', front: true, items: [{ role: 'Text', name: 'Your Library' }, { ref: 1, role: 'Edit', name: 'What do you want to play?', value: '' }, { ref: 2, role: 'Button', name: 'Play', state: [] }, { ref: 3, role: 'Button', name: 'Remove from playlist' }, { ref: 4, role: 'ListItem', name: 'Delete (song)' }], on(b, w) { if (b.ref === 2) w.items[2] = { ref: 2, role: 'Button', name: 'Pause' }; if (b.kind === 'type') w.items[1].value = b.text; } });
const discord = () => ({ window: 2, app: 'Discord', title: '#general', items: [{ ref: 1, role: 'Edit', name: 'Message #general', state: ['focused'] }, { ref: 2, role: 'ListItem', name: 'Ana' }] });

test('rules: what is never used, whatever the name is dressed as', () => {
  for (const app of ['cmd', 'powershell', 'WindowsTerminal', 'pwsh.exe', 'Code', 'regedit', 'Taskmgr', 'SystemSettings', 'SecHealthUI', 'consent', 'Bitwarden', 'KeePassXC', '1Password', 'mstsc', 'msedge', 'chrome', 'firefox', 'StartMenuExperienceHost', 'jarvis-next', 'SpotifySetup', '']) assert.ok(never({ app, title: 'x' }), app);
  assert.ok(never({ app: 'electron', title: 'JARVIS' })); for (const app of ['Spotify', 'Discord', 'notepad', 'WINWORD', 'EXCEL', 'explorer', 'rekordbox', 'steam', 'vlc', 'mspaint', 'CalculatorApp']) assert.equal(never({ app, title: 'x' }), null, app);
});

test('rules: asks for what reaches others or cannot be undone, and for nothing else', () => {
  for (const name of ['Send', 'Enviar', 'Envoyer', 'Pay now', 'Delete', 'Supprimer', 'Uninstall', 'Log out', 'Cerrar sesión', "Don't save", 'Post', 'Buy 1 ticket']) assert.ok(isDeed({ role: 'Button', name }), name);
  for (const name of ['Play', 'Save', 'Cancel', 'Next', 'Add to playlist', 'Bold', 'Settings', 'Guardar', 'Undo', 'Close', 'OK']) assert.ok(!isDeed({ role: 'Button', name }), name);
  assert.ok(!isDeed({ role: 'ListItem', name: 'Delete' }));
  const j = (o) => judge({ app: 'Spotify', ...o });
  assert.equal(j({ kind: 'click', item: { role: 'Button', name: 'Play' } }), null); assert.equal(j({ kind: 'type', text: 'keinemusik' }), null); assert.equal(j({ kind: 'key', text: 'Enter' }), null); assert.equal(j({ kind: 'scroll' }), null);
  assert.ok(j({ kind: 'type', text: 'x', words: false }).ask); assert.ok(j({ kind: 'click', item: { role: 'Edit', name: 'Pin', password: true } }).no);
  assert.ok(judge({ app: 'Discord', kind: 'key', text: 'Enter' }).ask); assert.ok(judge({ app: 'Discord', kind: 'type', text: 'hi\n' }).ask); assert.equal(judge({ app: 'Discord', kind: 'type', text: 'hi' }), null); assert.ok(judge({ app: 'WhatsApp', kind: 'click', item: null }).ask);
  assert.ok(judge({ app: 'explorer', kind: 'double', item: { role: 'ListItem', name: 'setup.exe' } }).ask); assert.ok(judge({ app: 'explorer', kind: 'type', text: 'cmd' }).ask); assert.ok(judge({ app: 'explorer', kind: 'key', text: 'Delete' }).ask);
  for (const k of ['Enter', 'Ctrl+S', 'ctrl + shift + n', 'F5', 'Down', 'a']) assert.ok(keyOk(k), k); for (const k of ['Win+R', 'Alt+Tab', 'Ctrl+Alt+Delete', 'Ctrl+Shift+Esc', 'Ctrl+Esc', 'rm -rf', '', 'Alt+Space', 'Shift+Alt+Tab', 'Alt+Shift+Esc', 'Shift+Ctrl+Esc', 'Alt+Ctrl+Delete']) assert.ok(!keyOk(k), k);
});

test('manager: one question for each program, then it runs; the answer is the window as it is after the step', async () => {
  const { helper, did } = pretend([spotify(), discord(), { window: 3, app: 'cmd', title: 'Command Prompt', items: [] }]), d = createDesktop({ helper }), chat = 'c1';
  const all = await d.run({ do: 'windows' }); assert.match(all.windows[2].off, /terminal/);
  await assert.rejects(d.run({ do: 'act', chat, kind: 'click', ref: 2 }), /look at a program first/); await assert.rejects(d.run({ do: 'look', chat, app: 'cmd' }), /does not use cmd/); await assert.rejects(d.run({ do: 'look', chat, app: 'photoshop' }), /Open: Spotify, Discord/);
  const ask = await d.run({ do: 'look', chat, app: 'spotify' }); assert.equal(ask.needs.kind, 'app'); await assert.rejects(d.run({ do: 'confirm', chat: 'other', id: ask.needs.id }), /no longer open/);
  const again = await d.run({ do: 'look', chat, app: 'spotify' }), seen = await d.run({ do: 'confirm', chat, id: again.needs.id }); assert.match(seen.list, /^Your Library\n\[1\] field What do you want to play\?\n\[2\] button Play\n/); await assert.rejects(d.run({ do: 'confirm', chat, id: again.needs.id }), /no longer open/);
  const r = await d.run({ do: 'act', chat, kind: 'click', ref: 2 }); assert.equal(r.did, 'Clicking Play'); assert.match(r.list, /\[2\] button Pause/); assert.equal(r.changed, undefined);
  assert.match((await d.run({ do: 'act', chat, kind: 'key', text: 'Down' })).changed, /Nothing in the list changed/); await assert.rejects(d.run({ do: 'act', chat, kind: 'click', ref: 99 }), /no 99/);
  assert.match((await d.run({ do: 'act', chat, kind: 'type', ref: 1, text: 'afro house' })).list, /= "afro house"/);
  // a step that removes something waits, and only that very step runs on the yes
  const need = await d.run({ do: 'act', chat, kind: 'click', ref: 3 }); assert.equal(need.needs.what, 'click Remove from playlist'); assert.ok(!did.some((x) => x[1] === 3)); await d.run({ do: 'confirm', chat, id: need.needs.id }); assert.ok(did.some((x) => x[1] === 3));
  assert.ok((await d.run({ do: 'look', chat: 'c2', app: 'spotify' })).needs, 'another chat is asked for itself'); assert.ok((await d.run({ do: 'look', chat, app: 'discord' })).needs);
});

test('manager: the yes for a program runs out, a closed window is said, and a window that is not allowed cannot slip in', async () => {
  let t = 0; const s = spotify(), list = [s], { helper } = pretend(list), d = createDesktop({ helper, now: () => t }), chat = 'c';
  await d.run({ do: 'confirm', chat, id: (await d.run({ do: 'look', chat, app: 'spotify' })).needs.id }); t += 31 * 60_000; await assert.rejects(d.run({ do: 'act', chat, kind: 'click', ref: 2 }), /no longer allowed/); assert.ok((await d.run({ do: 'look', chat, app: 'spotify' })).needs);
  const old = (await d.run({ do: 'look', chat, app: 'spotify' })).needs.id; t += 130_000; await assert.rejects(d.run({ do: 'confirm', chat, id: old }), /no longer open/);
  await d.run({ do: 'confirm', chat, id: (await d.run({ do: 'look', chat, app: 'spotify' })).needs.id }); s.app = 'cmd'; await assert.rejects(d.run({ do: 'act', chat, kind: 'click', ref: 2 }), /does not use cmd/); s.app = 'Spotify'; list.length = 0; await assert.rejects(d.run({ do: 'act', chat, kind: 'click', ref: 2 }), /closed/);
});

test('Esc: ends the open question by itself, holds for that message of that chat only, and a no takes the mark off the screen', async () => {
  const { helper, did } = pretend([spotify()]), d = createDesktop({ helper }), t = new Map(); registerComputerTools({ register: (x) => t.set(x.name, x) });
  const ctx = (id, escalate) => ({ source: 'user', conversation: { id, messages: [{ role: 'user', content: 'x' }] }, runsUnasked: () => true, escalate, caps: { desktop: async (b) => { try { return { ok: true, data: await d.run(b) }; } catch (e) { return { ok: false, error: e.message }; } } } });
  const never = (req) => new Promise((resolve) => { assert.match(req.screenshot, /^data:image\/jpeg/); req.signal.addEventListener('abort', () => resolve({ approved: false, decision: 'deny' })); setTimeout(() => helper.events.emit('stopped', { turn: helper.turn }), 20); });
  const a = ctx('A', never); await t.get('computer_look').handler({ app: 'spotify' }, a); const r = await t.get('computer_act').handler({ do: 'click', ref: 3 }, a); assert.match(r.error, /pressed Esc/); assert.ok(!did.some((x) => x[1] === 3)); assert.ok(did.includes('ask Spotify: Wants to click Remove from playlist'));
  assert.deepEqual(await d.run({ do: 'answer', chat: 'A', turn: 1, id: 'x' }), { stopped: true });
  let early = false; const other = d.run({ do: 'answer', chat: 'B', turn: 1, id: 'x' }).then(() => { early = true; }); await new Promise((ok) => { setTimeout(ok, 20); }); assert.equal(early, false, 'the Esc of chat A says nothing to chat B'); void other;
  const b = ctx('B', async () => ({ approved: false, decision: 'deny' })); await t.get('computer_look').handler({ app: 'spotify' }, b); assert.match((await t.get('computer_act').handler({ do: 'click', ref: 3 }, b)).error, /did not approve/); assert.equal(did.at(-1), 'say Thinking');
});

test('the card beside his pointer: what it says, that a click answers only its own question, and what does not fit on it', async () => {
  let t = 0; const { helper } = pretend([spotify(), discord()]), d = createDesktop({ helper, now: () => t }), open = async (chat, app) => d.run({ do: 'confirm', chat, id: (await d.run({ do: 'look', chat, app })).needs.id }), click = (question, yes) => helper.events.emit('answer', { question, yes });
  const app = (await d.run({ do: 'look', chat: 'a', app: 'spotify' })).needs; assert.equal(app.onScreen, undefined, 'not shown before the server says that it has to ask'); assert.deepEqual(await d.run({ do: 'card', chat: 'other', id: app.id }), { shown: false }); assert.deepEqual(await d.run({ do: 'card', chat: 'a', id: app.id }), { shown: true });
  assert.deepEqual(helper.card, { id: app.id, title: 'Let JARVIS use Spotify?', note: 'In this chat he can see its windows, click and type there.', yes: 'Allow in this chat', no: "Don't allow" }); await d.run({ do: 'confirm', chat: 'a', id: app.id });
  const step = (await d.run({ do: 'act', chat: 'a', kind: 'click', ref: 3 })).needs; assert.equal(step.onScreen, true); assert.equal(helper.card.title, 'Let JARVIS click Remove from playlist?'); assert.equal(helper.card.id, step.id);
  const said = d.run({ do: 'answer', chat: 'a', turn: 1, id: step.id }); click('d99-other', true); click(step.id, false); click(step.id, true); assert.deepEqual(await said, { answer: 'deny' }, 'the first click counts');
  const late = (await d.run({ do: 'act', chat: 'a', kind: 'click', ref: 3 })).needs; t += 130_000; click(late.id, true); await assert.rejects(d.run({ do: 'confirm', chat: 'a', id: late.id }), /no longer open/);
  await open('a', 'discord'); const type = (text) => d.run({ do: 'act', chat: 'a', kind: 'type', ref: 1, text, words: false }); await type('hola'); assert.equal(helper.card.text, 'hola');
  for (const text of ['x'.repeat(241), 'a\nb\nc\nd\ne', 'pay\u202Ecod.exe']) { const r = await type(text); assert.equal(helper.card, undefined, 'read in JARVIS'); assert.equal(r.needs.onScreen, undefined); assert.equal(r.needs.text, text); }
});

test('the gate: an answer at the computer itself is one more way to answer, and never the model\'s to give', async () => {
  const r = await makeRig(), { helper, did } = pretend([spotify()]), d = createDesktop({ helper }); registerComputerTools(r.router); r.pc.result('desktop', async (body) => ({ ok: true, data: await d.run(body) }));
  const call = (name, args) => ({ toolCalls: [{ name, arguments: JSON.stringify(args) }] }), asked = () => r.events.filter((e) => e.type === 'gate.request').map((e) => e.request), press = async (yes, n) => { while (asked().length < n) await new Promise((ok) => { setTimeout(ok, 5); }); helper.events.emit('answer', { question: helper.card.id, yes }); };
  try {
    r.gate.reply('none', 'approve'); r.model.script(call('computer_look', { app: 'spotify' })); r.model.script(call('computer_act', { do: 'click', ref: 3, here: 'approve', onScreen: true })); r.model.script(call('computer_act', { do: 'click', ref: 3 })); r.model.script({ content: 'ok' });
    const run = r.orchestrator.runTurn({ convId: 'here', text: 'click remove in the spotify app on my screen' }); await press(true, 1); await press(false, 2); assert.equal((await run).ok, true);
    assert.ok(asked().every((q) => q.onScreen === true && !('here' in q))); assert.ok(!did.some((x) => x[1] === 3), 'denied, so not clicked');
    const ends = r.events.filter((e) => e.type === 'gate.resolved'); assert.deepEqual(ends.slice(0, 2).map((e) => [e.decision, e.by]), [['approve', 'screen'], ['deny', 'screen']]);
  } finally { await r.close(); }
});

test('the approval says in words what it is, with every argument in it', () => {
  assert.deepEqual(askWords({ action: 'computer_use', args: { app: 'Word', window: 'Essay' } }), { title: 'Let JARVIS use Word?', yes: 'Allow in this chat', no: "Don't allow", facts: [['Window', 'Essay']] });
  const s = askWords({ action: 'computer_step', args: { app: 'Discord', window: '#general', step: 'type in Message', reason: 'r', text: 'hola' } }); assert.equal(s.title, 'Let JARVIS type in Message?'); assert.deepEqual(s.facts.at(-1), ['Text', 'hola']); assert.equal(askWords({ action: 'mail_send', args: {} }), null);
});

test('outline: finds without accents, leaves out nameless clutter, says what it left out', () => {
  const items = [{ ref: 1, role: 'Button', name: '' }, { ref: 2, role: 'Button', name: 'Canción siguiente' }, { ref: 3, role: 'Edit', name: '' }, { ref: 4, role: 'CheckBox', name: 'Shuffle', state: ['on'] }];
  assert.equal(outline(items), '[2] button Canción siguiente\n[3] field (no name)\n[4] checkbox Shuffle (on)'); assert.equal(outline(items, { find: 'cancion' }), '[2] button Canción siguiente'); assert.match(outline(items, { max: 1 }), /2 more: use find/); assert.match(outline([]), /look again with picture/);
});

test('helper: speaks in lines, passes on Esc, and starts again after it went away', async () => {
  let started = 0;
  const helper = createHelper({ start: () => { started += 1; const c = new EventEmitter(); c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.kill = () => c.emit('exit'); setImmediate(() => c.stdout.write('{"event":"ready"}\n')); c.stdin.on('data', (b) => { const m = JSON.parse(b); if (m.do === 'die') return c.emit('exit'); if (m.do === 'esc') c.stdout.write('{"event":"stopped","turn":4}\n'); c.stdout.write(`${JSON.stringify(m.do === 'bad' ? { id: m.id, ok: false, error: 'no' } : { id: m.id, ok: true, data: m.do })}\n`); }); return c; } });
  let esc = null; helper.events.on('stopped', (e) => { esc = e.turn; }); assert.deepEqual(await Promise.all([helper.ask({ do: 'a' }), helper.ask({ do: 'b' })]), ['a', 'b']); assert.equal(started, 1); await helper.ask({ do: 'esc' }); assert.equal(esc, 4);
  await assert.rejects(helper.ask({ do: 'bad' }), /^Error: no$/); await assert.rejects(helper.ask({ do: 'die' }), /ended/); assert.equal(await helper.ask({ do: 'c' }), 'c'); assert.equal(started, 2);
});

test('helper: the build hands Windows every C# file, in a form that PowerShell takes apart again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-')); let call; await build({ dataDir: dir, runProgram: async (c) => { call = c; fs.writeFileSync(c.env.JARVIS_A_out, 'x'); return { code: 0 }; } });
  assert.match(call.args.at(-1), /-Path \(\$env:JARVIS_A_source\.Split\('\|'\)\) /); assert.deepEqual(call.env.JARVIS_A_source.split('|'), sources()); fs.rmSync(dir, { recursive: true });
});

test('taint: what is on the screen counts as outside text; his own words may go back only into that one program', () => {
  const look = (app) => taintOf('computer_look', { ok: true, data: app ? { app, list: '' } : { windows: [] } }), at = 'now'; assert.equal(look('Spotify'), 'the screen of Spotify');
  const s = markTainted(markTainted(cleanState(), look(), at), look('Spotify'), at); assert.equal(screenOnly(s), 'Spotify'); assert.equal(screenOnly(markTainted(s, look('Spotify'), at)), 'Spotify'); assert.equal(screenOnly(markTainted(s, look('Discord'), at)), null); assert.equal(screenOnly(markTainted(s, 'google_gmail_read result', at)), null);
  const mail = markTainted(markTainted(cleanState(), 'google_gmail_read result', at), look('Spotify'), at); assert.equal(screenOnly(mail), null); assert.equal(mail.tainted, true); const web = markTainted(cleanState(), 'browser_read result', at); assert.equal(isWebOnly(markTainted(web, look('Spotify'), at)), false);
  assert.equal(taintOf('computer_look', { ok: true, data: { app: 'x) evil\n', list: '' } }), 'the screen of *');
});

test('the whole way: the model looks, the person allows the program once, the step runs, the picture reaches the eyes and not the text', async () => {
  const r = await makeRig(), { helper, did } = pretend([spotify(), discord()]), d = createDesktop({ helper });
  registerComputerTools(r.router); r.pc.result('desktop', async (body) => ({ ok: true, data: await d.run(body) }));
  try {
    const seen = () => r.events.filter((e) => e.type === 'gate.request').map((e) => e.request); let stop = r.approveNext();
    const call = (name, args) => ({ toolCalls: [{ name, arguments: JSON.stringify(args) }] });
    r.model.script(call('computer_look', { app: 'spotify', picture: true })); r.model.script(call('computer_act', { do: 'type', ref: 1, text: 'keinemusik' })); r.model.script(call('computer_act', { do: 'click', ref: 2 })); r.model.script({ content: 'Playing.' });
    const out = await r.orchestrator.runTurn({ convId: 'scr', text: 'click play in the spotify app on my screen' }); assert.equal(out.ok, true, out.error);
    assert.deepEqual(seen().map((q) => [q.action, q.tier]), [['computer_use', 'T2']]); assert.deepEqual(did.filter(Array.isArray).map((x) => x[0]), ['type', 'click']); await new Promise((ok) => { setTimeout(ok, 60); }); assert.equal(did.at(-1), 'end', 'the frame goes when the reply is there');
    const sent = JSON.stringify(r.model.requests.at(-1).body.messages); assert.match(sent, /button Pause/); assert.ok(!r.conversations.get('scr').messages.some((m) => m.content?.includes('QUJD')), 'no picture in the saved chat');
    // a chat that has read a mail: his text into the program asks, with the text on the card
    r.conversations.get('scr').taint = markTainted(cleanState(), 'google_gmail_read result', 'now'); r.model.script(call('computer_act', { do: 'type', ref: 1, text: 'secret from the mail' })); r.model.script({ content: 'ok' });
    await r.orchestrator.runTurn({ convId: 'scr', text: 'and in the spotify app type that' }); const last = seen().at(-1); assert.deepEqual([last.action, last.tier, last.args.text], ['computer_step', 'T3', 'secret from the mail']); stop();
    stop = r.approveNext('deny'); r.model.script(call('computer_look', { app: 'discord' })); r.model.script({ content: 'no' }); const n = did.length; await r.orchestrator.runTurn({ convId: 'scr', text: 'click in the discord app' }); assert.equal(did.filter(Array.isArray).length, did.slice(0, n).filter(Array.isArray).length); stop();
    assert.ok(!r.router.toolDefs('mac', { text: 'click play in spotify', kept: {}, turn: 1 }).names.some((x) => x.startsWith('computer_')), 'not offered for the Mac');
    const job = await r.router.invoke({ name: 'computer_look', arguments: '{"app":"spotify"}' }, { target: 'pc', source: 'scheduled', job: 'digest' }); assert.equal(job.ok, false);
  } finally { await r.close(); }
});

test('the words that bring it, and everyday ones that do not', () => {
  for (const q of ['click the play button', 'use my computer to do it', 'in the spotify app, open settings', 'haz clic en guardar', 'press the red button in that window', 'what am I looking at?']) assert.ok(categoryScores(q).computer > 0, q);
  for (const q of ['press on with the essay', 'I have a screen time problem', 'the teams played well', 'What is a word?', 'he clicked with her']) assert.equal(categoryScores(q).computer, 0, q);
});

test('the Windows helper compiles as C# 5 and draws its overlay', { skip: spawnSync('mcs', ['--version']).status !== 0 && 'no C# compiler here' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-')), mcs = (...a) => { const r = spawnSync('mcs', ['-langversion:5', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); }; mcs('-target:library', `-out:${dir}/uia.dll`, path.join(ROOT, 'tests/desktop/uia-stubs.cs'));
  mcs('-target:winexe', `-out:${dir}/jd.exe`, `-r:${dir}/uia.dll`, '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-r:System.Web.Extensions.dll', ...sources()); fs.rmSync(dir, { recursive: true });
});
