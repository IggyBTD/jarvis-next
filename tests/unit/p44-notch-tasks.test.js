// The task list by the notch: what the server sends the helper and when, that it never crosses chats or starts the helper, and (where a C# compiler
// is) the drawing's own sums. How it looks is tests/desktop/preview.cs; on a real Windows it is checked by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createDesktop } from '../../agent/desktop/manager.js';
import { sources } from '../../agent/sidecars/desktop-helper.js';
import { registerComputerTools } from '../../server/core/computer-tools.js';
import { registerTaskList, showTasks } from '../../server/core/task-list.js';
import { ROOT } from '../../server/core/config.js';
import { makeRig } from '../rig.js';

function pretend() {
  const got = [];
  const helper = { got, up: true, events: new EventEmitter(), running: () => helper.up, stop() {}, async ask(b) {
    got.push(b);
    if (b.do === 'windows') return [{ window: 1, app: 'Spotify', title: 'Spotify' }];
    if (b.do === 'tasks' && helper.broken) throw new Error('unknown command');
    if (b.do === 'look') return { window: 1, app: 'Spotify', title: 'Spotify', items: [{ ref: 2, role: 'Button', name: 'Play' }] };
    return b.do === 'ask' ? { shown: true } : true;
  } };
  return { helper, lists: () => got.filter((b) => b.do === 'tasks').map((b) => b.tasks.map((t) => `${t.text}:${t.status}`).join(' ')) };
}
const call = (name, args) => ({ toolCalls: [{ name, arguments: JSON.stringify(args) }] });
// a long job: five steps, the rest still to do unless all are done
const tasks = (...s) => call('set_tasks', { tasks: [...s, ...Array(5 - s.length).fill(s.every((x) => x === 'done') ? 'done' : 'todo')].map((status, i) => ({ text: `step ${i + 1}`, status })) });

async function rig() {
  const r = await makeRig(), p = pretend(), d = createDesktop({ helper: p.helper }), sent = [];
  registerTaskList(r.router); registerComputerTools(r.router);
  r.pc.result('desktop', async (body) => { sent.push(body); try { return { ok: true, data: await d.run(body) }; } catch (e) { return { ok: false, error: e.message }; } });
  const turn = async (convId, ...steps) => {
    for (const s of steps) r.model.script(s); r.model.script({ content: 'ok' });
    const stop = r.approveNext(); const out = await r.orchestrator.runTurn({ convId, text: 'click play in the spotify app on my screen' }); stop();
    assert.equal(out.ok, true, out.error); await new Promise((ok) => { setTimeout(ok, 60); });
  };
  return { r, d, sent, turn, ...p, count: () => sent.filter((b) => b.do === 'tasks').length };
}
const look = call('computer_look', { app: 'spotify' }), click = call('computer_act', { do: 'click', ref: 2 }), scroll = call('computer_act', { do: 'scroll' }), REST = ' step 3:todo step 4:todo step 5:todo';

test('the list goes once he uses a program, again only when it changed, and the change at once', async () => {
  const x = await rig();
  try {
    await x.turn('a', tasks('doing', 'todo'), look, click, click, scroll, tasks('done', 'doing'), scroll);
    assert.deepEqual(x.lists(), [`step 1:doing step 2:todo${REST}`, `step 1:done step 2:doing${REST}`]);
    assert.equal(x.count(), 2, 'no call when nothing changed');
    const order = x.helper.got.map((b) => b.do).filter((w) => ['look', 'act', 'tasks', 'end'].includes(w));
    assert.deepEqual(order, ['look', 'tasks', 'act', 'look', 'act', 'look', 'act', 'look', 'tasks', 'act', 'look', 'end'], 'after the first look, at the tick, before the screen is let go');
    const body = x.sent.find((b) => b.do === 'tasks'); assert.equal(body.chat, 'a'); assert.equal(body.turn, undefined);
  } finally { await x.r.close(); }
});

test('no list, a short job, a list with no computer use, only the windows, or all done: nothing is sent', async () => {
  const x = await rig();
  try {
    await x.turn('a', look, click, click, scroll);
    await x.turn('e', call('set_tasks', { tasks: [1, 2, 3, 4].map((n) => ({ text: `step ${n}` })) }), look, click, click);
    await x.turn('b', tasks('doing', 'todo'));
    await x.turn('c', tasks('doing', 'todo'), call('computer_look', {}));
    await x.turn('d', tasks('done', 'done'), look, click, click, scroll);
    assert.equal(x.count(), 0);
  } finally { await x.r.close(); }
});

test('the list is that of this turn and this chat alone', async () => {
  const x = await rig();
  try {
    await x.turn('a', tasks('doing', 'todo'), look, click, click, scroll);
    await x.turn('b', look, click, click, scroll);
    await x.turn('a', click, scroll, look, click);
    assert.equal(x.count(), 1);
  } finally { await x.r.close(); }
});

test('a helper that cannot show it fails nothing, and is not asked again for the same list', async () => {
  const x = await rig();
  try {
    x.helper.broken = true;
    await x.turn('a', tasks('doing', 'todo'), look, click, click, scroll, scroll);
    assert.equal(x.count(), 1);
    const results = x.r.conversations.get('a').messages.filter((m) => m.role === 'tool');
    assert.equal(results.length, 6); assert.ok(results.every((m) => !/failed|unknown command/.test(m.content)));
  } finally { await x.r.close(); }
});

test('no step waits for it, and what was not taken is sent again', async () => {
  const signal = new AbortController().signal, ctx = { signal, actions: 4 }, seen = [];
  showTasks(ctx); const registered = []; registerTaskList({ register: (t) => registered.push(t) });
  registered[0].handler({ tasks: ['one', 'two', 'three', 'four', 'five'] }, ctx);
  showTasks(ctx, (l) => { seen.push(l); return new Promise(() => {}); }); // never answers: this returns all the same
  assert.equal(seen.length, 1);
  const other = { signal: new AbortController().signal, actions: 12 };
  registered[0].handler({ tasks: ['one', 'two', 'three'] }, other);
  let n = 0; const refused = () => { n += 1; return Promise.resolve({ ok: true, data: { taken: false } }); };
  showTasks(other, refused); await null; await new Promise((ok) => { setTimeout(ok, 5); }); showTasks(other, refused);
  assert.equal(n, 2);
});

test('the manager: starts no helper, leaves out a late list, and takes one chat\'s list away before another\'s work', async () => {
  const p = pretend(), d = createDesktop({ helper: p.helper }), list = [{ text: 'x', status: 'todo' }], send = (chat) => d.run({ do: 'tasks', chat, tasks: list });
  assert.deepEqual(await send('a'), { taken: false }, 'nothing of this chat is on the screen');
  const ask = await d.run({ do: 'look', chat: 'a', app: 'spotify' }); await d.run({ do: 'confirm', chat: 'a', id: ask.needs.id });
  p.helper.up = false; assert.deepEqual(await send('a'), { taken: false }); p.helper.up = true;
  assert.deepEqual(await send('b'), { taken: false });
  assert.deepEqual(await send('a'), { taken: true });
  await d.run({ do: 'look', chat: 'b', app: 'spotify' }); assert.deepEqual(p.lists(), ['x:todo', ''], 'cleared for chat b');
  await d.run({ do: 'end' }); assert.deepEqual(await send('b'), { taken: false }, 'late, after the turn ended');
});

const PROBE = `using System; using System.Drawing;
public static class Probe {
  static int H(Job j, bool foot) { using (var b = Art.Notch("Spotify", "Clicking Play", "Esc", "stop", Mood.Working, foot, 1, 1, j)) return b.Height; }
  static Job Of(int n, int done) { var t = new string[n]; var s = new int[n]; for (int i = 0; i < n; i++) { t[i] = "step " + i; s[i] = i < done ? Job.DONE : Job.TODO; } return new Job(t, s); }
  public static void Main() {
    Console.WriteLine("heights " + H(null, false) + " " + H(Of(3, 3), false) + " " + H(Of(3, 1), false) + " " + H(Of(3, 1), true));
    Console.WriteLine("rows " + string.Join(",", Art.Rows(Of(9, 0))) + " / " + string.Join(",", Art.Rows(Of(9, 5))) + " / " + string.Join(",", Art.Rows(Of(9, 8))) + " / " + string.Join(",", Art.Rows(Of(2, 0))));
    var s = new Rectangle(0, 0, 1000, 700); var top = new Rectangle(400, 0, 200, 54); var foot = new Rectangle(400, 646, 200, 54); var size = new Size(300, 150);
    Console.WriteLine("hang " + Art.Hang(size, top, s, false, Rectangle.Empty, 1).Y + " " + Art.Hang(size, foot, s, true, Rectangle.Empty, 1).Y + " " + Art.Hang(size, top, s, false, new Rectangle(500, 100, 40, 20), 1).IsEmpty + " " + Art.Hang(size, top, s, false, new Rectangle(500, 400, 40, 20), 1).IsEmpty + " " + Art.Hang(new Size(300, 800), top, s, false, Rectangle.Empty, 1).IsEmpty);
    using (var f = new Font(FontFamily.GenericSansSerif, 12, FontStyle.Regular, GraphicsUnit.Pixel)) Console.WriteLine("fit " + Art.Fit("short", f, 200) + "|" + Art.Fit("a very long name of a task that cannot fit", f, 80).Replace("\u2026", "~"));
  }
}`;

test('the drawing: a second row only while something is open, six rows around the current one, never over the target, cut with an ellipsis', { skip: spawnSync('mcs', ['--version']).status !== 0 && 'no C# compiler here' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs44-')), run = (file, args, env) => { const r = spawnSync(file, args, { encoding: 'utf8', env: { ...process.env, ...env } }); assert.equal(r.status, 0, r.stderr || r.stdout); return r.stdout; };
  try {
    fs.writeFileSync(`${dir}/probe.cs`, PROBE); run('mcs', ['-langversion:5', '-target:library', `-out:${dir}/uia.dll`, path.join(ROOT, 'tests/desktop/uia-stubs.cs')]);
    run('mcs', ['-langversion:5', '-main:Probe', `-out:${dir}/probe.exe`, `-r:${dir}/uia.dll`, '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-r:System.Web.Extensions.dll', ...sources(), `${dir}/probe.cs`]);
    const out = run('mono', [`${dir}/probe.exe`], { MONO_PATH: dir }).trim().split('\n');
    assert.equal(out[0], 'heights 36 36 54 54');
    assert.equal(out[1], 'rows 0,1,2,3,4,5 / 3,4,5,6,7,8 / 3,4,5,6,7,8 / 0,1');
    assert.equal(out[2], 'hang 60 490 True False True');
    assert.match(out[3], /^fit short\|a .{3,}~$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
