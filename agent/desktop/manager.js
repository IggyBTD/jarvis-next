// Computer use on this computer: which program a chat may use, what each step needs, and the text the model gets. The system action `desktop`
// (server/core/computer-tools.js calls it, never the model) ends here. A step that needs the person comes back as { needs } with a number; only
// that number, once, within two minutes, lets the very same step run.
import { createHelper } from '../sidecars/desktop-helper.js';
import { isDeed, judge, never } from './rules.js';
import { createPointing } from './pointing.js';
import { createWatching } from './watching.js';
import { askWords } from '../../shared/steps.js';

const KEEP = 30 * 60_000, FRESH = 120_000; // a program stays allowed for half an hour after its last use in that chat
const UNDO = 10 * 60_000, NOTHING = 'There is nothing to take back: only the latest step can be, for ten minutes, and only a field that was filled, a switch, a choice or a slider. Nothing was changed. Do not try Ctrl+Z.';
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\.exe$/, '').trim();
const settled = (title) => String(title ?? '').replace(/[([]\d+\+?[)\]]|[•●*]/g, '').trim(); // "(3) #general" and "#general" are one window: only the count of new messages changed
const ESC = 'The user pressed Esc: they want you to stop using the computer. Do not go on; say what is done and what is not.';
const q = (s, n = 60) => `"${String(s).length > n ? `${String(s).slice(0, n)}...` : s}"`;
// WINWORD is what Windows calls it; the person calls it Word
const NICE = { winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint', olk: 'Outlook', outlook: 'Outlook', mspaint: 'Paint', notepad: 'Notepad', calculatorapp: 'Calculator', explorer: 'Explorer', vlc: 'VLC', 'ms-teams': 'Teams', obs64: 'OBS', steamwebhelper: 'Steam' };
export const nice = (app) => NICE[plain(app)] ?? String(app).replace(/\.exe$/i, '').replace(/^[a-z]/, (c) => c.toUpperCase());
const ROLE = { Edit: 'field', ListItem: 'row', DataItem: 'row', TreeItem: 'row', TabItem: 'tab', MenuItem: 'menu item', CheckBox: 'checkbox', RadioButton: 'option', ComboBox: 'dropdown', Hyperlink: 'link', Document: 'text area', SplitButton: 'button', HeaderItem: 'column' };

// The window as the model reads it: one line for each thing, a number in front of what can be used
export function outline(items, { find = '', max = 120 } = {}) {
  const words = plain(find).split(/\s+/).filter(Boolean), hit = (i) => words.every((w) => plain(`${i.name} ${i.value ?? ''} ${ROLE[i.role] ?? i.role}`).includes(w)), some = words.length ? items.filter(hit) : items;
  // without a name nothing can be said about it, so it only takes room; a field without one can still be written in
  const useful = some.filter((i) => i.name || i.value || ['Edit', 'Document', 'ComboBox'].includes(i.role));
  const lines = useful.slice(0, max).map((i) => `${i.ref ? `[${i.ref}] ` : ''}${i.ref ? `${ROLE[i.role] ?? i.role.toLowerCase()} ` : ''}${i.name || (i.ref ? '(no name)' : '')}${i.value ? ` = ${q(i.value, 200)}` : ''}${i.state?.length ? ` (${i.state.join(', ')})` : ''}`);
  if (useful.length > max) lines.push(`(${useful.length - max} more: use find with a word, or scroll)`);
  return lines.join('\n') || (words.length ? `nothing here has ${q(find)}` : 'this program shows no list of its buttons and texts: look again with picture');
}

export function createDesktop({ dataDir, runProgram, os = process.platform, helper = createHelper({ dataDir, runProgram, os }), now = Date.now, hotkey, emit, waits }) {
  const chats = new Map(); // chat -> { allowed: Map(app -> until), window, app, title, items, seen }
  const pending = new Map(); // id -> what waits for a yes
  let n = 0, queue = Promise.resolve(), stopped = null;
  let on = null, listed = null; // the chat whose work is on the screen, and the chat whose task list the helper holds
  // One number for each message of each chat: Esc holds for that message alone, also when two chats have as many messages
  const turns = new Map();
  const turnOf = (chat, turn) => { const key = `${chat} ${turn}`; if (!turns.has(key)) { turns.set(key, ++n); if (turns.size > 200) turns.delete(turns.keys().next().value); } return turns.get(key); };
  const listening = new Set(), wake = () => { for (const f of [...listening]) f(); };
  helper.events?.on('stopped', (e) => { stopped = e.turn; wake(); });
  // a click of the person on the card beside his pointer; the helper sends it only for a real press of the mouse
  helper.events?.on('answer', (e) => { const p = pending.get(e.question); if (p && p.answer === undefined && p.until > now()) { p.answer = e.yes === true ? 'approve' : 'deny'; wake(); } });
  const chatOf = (id) => { if (!chats.has(id)) { chats.set(id, { allowed: new Map(), items: [] }); if (chats.size > 50) chats.delete(chats.keys().next().value); } return chats.get(id); };
  const allowed = (c, app) => (c.allowed.get(plain(app)) ?? 0) > now();
  const use = (c, app) => c.allowed.set(plain(app), now() + KEEP);
  const newQuestion = () => `d${++n}-${Math.random().toString(36).slice(2, 10)}`;
  const wait = (kind, chat, body, about, id = newQuestion(), mark = null) => { for (const [k, p] of pending) if (p.until < now()) pending.delete(k); pending.set(id, { kind, chat, body, mark, app: about.app, until: now() + FRESH }); return { needs: { id, kind, ...about, app: nice(about.app) } }; };

  // The question as it stands on the screen. null: it does not fit there whole (a long text, or signs that cannot be seen), so it is read in JARVIS
  function cardOf(id, kind, { app, what, why, text }) {
    const w = askWords(kind === 'app' ? { action: 'computer_use', args: { app } } : { action: 'computer_step', args: { app, step: what } }), note = kind === 'app' ? 'In this chat he can see its windows, click and type there.' : `He asks because ${why}.`;
    if (/[\p{Cf}\p{Co}\p{Cc}]/u.test(`${w.title}${note}${(text ?? '').replace(/\n/g, '')}`) || (text ?? '').length > 240 || (text ?? '').split('\n').length > 4) return null;
    return { id, title: w.title, note, yes: w.yes, no: w.no, ...(text ? { text } : {}) };
  }

  async function windowFor(c, name) {
    const all = await helper.ask({ do: 'windows' }), usable = all.filter((w) => !never(w));
    if (!name) { const back = usable.find((w) => w.window === c.window); if (back) return back; throw new Error('say which program: app'); }
    const want = plain(name), fits = (l) => l.filter((w) => plain(w.app) === want).concat(l.filter((w) => plain(w.app) !== want && (plain(w.app).includes(want) || plain(w.title).includes(want))));
    const [hit] = fits(usable); if (hit) return hit;
    const [no] = fits(all); if (no) throw new Error(`JARVIS does not use ${no.app}. It is ${never(no)}.`);
    throw new Error(`no open window fits ${q(name)}. Open: ${[...new Set(usable.map((w) => w.app))].join(', ') || 'none that JARVIS may use'}. open_app starts a program.`);
  }
  async function look(c, w, { turn, find, picture, say = 'Reading the window' }) {
    const r = await helper.ask({ do: 'look', window: w.window, turn, picture: picture === true, app: nice(w.app), say });
    if (never(r)) throw new Error(`JARVIS does not use ${r.app}. It is ${never(r)}.`); // what came to the front is something else
    Object.assign(c, { window: r.window, app: w.app, title: r.title, items: r.items, seen: turn, look: r.look, files: r.files === true }); use(c, w.app);
    return { app: w.app, window: r.title, list: outline(r.items, { find }), ...(r.other && !never({ app: r.app, title: r.other }) ? { other: `Another window of this program is in front of it: ${q(r.other)}. To use that one, look again with its title as app.` } : {}), ...(r.cut ? { note: 'The window holds more than was read: use find or scroll.' } : {}), ...(r.picture ? { picture: r.picture } : {}) };
  }
  const SAY = { click: ['Clicking', 'click'], double: ['Double clicking', 'double click'], right: ['Right clicking', 'right click'], type: ['Typing in', 'type in'], key: ['Pressing', 'press'], scroll: ['Scrolling', 'scroll'] };

  // mark: what the person saw when they said yes. The step runs only if that is still so.
  async function step(chat, body, { approved = false, mark = null } = {}) {
    const c = chatOf(chat), { kind, ref, text = '', point, turn, words = true, add } = body;
    if (!c.window) throw new Error('look at a program first: computer_look');
    const w = (await helper.ask({ do: 'windows' })).find((x) => x.window === c.window); if (!w) throw new Error('that window is closed: look again');
    const why = never(w); if (why) throw new Error(`JARVIS does not use ${w.app}. It is ${why}.`);
    if (!allowed(c, c.app)) throw new Error('that program is no longer allowed in this chat: look at it again, the user is asked');
    let item = ref ? c.items.find((i) => i.ref === ref) : null;
    if (ref && !item) throw new Error(`there is no ${ref} in the last list: look again`);
    if (!ref && !point && ['click', 'double', 'right'].includes(kind)) throw new Error('say what: ref from the list, or point in a picture');
    if (point) item = await helper.ask({ do: 'at', window: c.window, turn, x: point[0], y: point[1] });
    // a key, and a text for no place in particular, go to what has the keyboard now, whatever the last list said
    let unsure = false;
    if (kind === 'key' || (kind === 'type' && !item)) {
      const f = await helper.ask({ do: 'focus', window: c.window, turn, look: c.look, ...(ref ? { ref } : {}) });
      unsure = f?.known !== true; item = unsure ? null : { role: f.role, name: f.name, password: f.password === true, value: f.value };
    }
    const shownNow = JSON.stringify([settled(w.title), ref && kind !== 'key' ? [c.look, ref] : null, item?.role, item?.name, kind === 'key' || kind === 'type' ? item?.value : null]);
    if (approved && mark !== shownNow) throw new Error('it changed while the question was open, so nothing was done: look again');
    const need = judge({ app: c.app, kind, text, item, words, files: c.files, unsure, title: c.title, mac: w.bundle !== undefined }); // only the Mac's helper gives a bundle
    if (need?.no) throw new Error(need.no);
    const on = kind === 'key' ? ` ${text}` : kind === 'scroll' ? ` ${text || 'down'}` : item?.name ? ` ${String(item.name).slice(0, 40)}` : kind === 'type' ? ' the open field' : ' here', what = `${SAY[kind][0]}${on}`;
    if (need?.ask && !approved) { // the thing is marked on the screen while the person decides, and a picture goes along for when they are not at it
      const id = newQuestion(), about = { app: nice(c.app), window: c.title, what: `${SAY[kind][1]}${on}`, why: need.ask, ...(kind === 'type' ? { text } : {}) }, card = cardOf(id, 'step', about);
      const shown = await helper.ask({ do: 'ask', window: c.window, turn, app: nice(c.app), say: `Wants to ${SAY[kind][1]}${on}`, look: c.look, ...(ref ? { ref } : {}), ...(point ? { x: point[0], y: point[1] } : {}), ...(card ? { card } : {}) }).catch((e) => { if (/pressed Esc/.test(e.message)) throw e; return null; });
      return wait('step', chat, body, { ...about, ...(shown?.picture ? { picture: shown.picture } : {}), ...(shown?.shown ? { onScreen: true } : {}) }, id, shownNow);
    }
    use(c, c.app);
    // Undo is kept only when it is certain how: a thing from the list, no deed, and (for a click) no question before it. The helper says the rest.
    c.undo = null;
    const keep = !!ref && !point && !!item && !isDeed(item) && ((kind === 'click' && !need) || (kind === 'type' && add !== true && !/[\n\t]/.test(text)));
    const before = JSON.stringify(c.items.map((i) => [i.role, i.name, i.value, i.state])), title = c.title;
    const done = await helper.ask({ do: 'act', window: c.window, turn, kind, text, add: add === true, app: nice(c.app), say: what, look: c.look, ...(approved ? { approved: true } : {}), ...(keep ? { undo: true } : {}), ...(ref ? { ref } : {}), ...(point ? { x: point[0], y: point[1] } : {}) });
    if (keep && done?.undo) remember(c, item, done.undo);
    const after = await look(c, { window: c.window, app: c.app }, { turn, say: what }).catch((e) => { if (/closed/.test(e.message)) { c.window = null; return { app: c.app, window: 'closed', list: 'The window closed after this step.' }; } throw e; });
    // said by code, so the model need not guess from the list whether it worked
    const same = title === c.title && before === JSON.stringify(c.items.map((i) => [i.role, i.name, i.value, i.state]));
    return { did: what, ...(same && kind !== 'scroll' ? { changed: 'Nothing in the list changed. It may have had no effect: check before doing it again.' } : {}), ...after };
  }

  // One step of a task the person showed (server/core/computer-tools.js run_shown): the window is looked at afresh, the thing is found by role,
  // name and place, and from there it is the very same step() as any other, with its questions. A yes while showing it is no yes now.
  async function shown(chat, body) {
    const c = chatOf(chat), { app, kind, thing, text, turn, words } = body, w = await windowFor(c, app);
    if (!allowed(c, w.app)) return wait('app', chat, { ...body, app: w.app }, { app: w.app, window: w.title });
    for (const from = now(); ;) {
      const seen = await look(c, w, { turn });
      if (!thing) return step(chat, { kind, text, turn, words });
      const like = c.items.filter((i) => i.ref && i.role === thing.role && (i.name ?? '') === thing.name);
      // one alone is it; among several only the same place among as many as there were is certain
      const hit = like.length === 1 && (thing.name || thing.of === 1) ? like[0] : thing.name && thing.nth && like.length === thing.of ? like[thing.nth - 1] : null;
      if (hit) return step(chat, { kind, ref: hit.ref, text, turn, words });
      if (now() - from >= (waits?.find ?? 3000)) return { missing: { found: like.length }, app: seen.app, window: seen.window, list: seen.list };
      await new Promise((done) => { setTimeout(done, waits?.every ?? 500); });
    }
  }

  // ---- undo: one for each chat, of its latest step. The old value stays here: in no answer, no log and no file.
  // back: what rules.js is asked about the step that takes it back. One that would need a yes or is never done is not offered at all.
  function remember(c, item, { key, how, was, name }) {
    const back = how === 'value' || how === 'range' ? { kind: 'type', text: String(was ?? ''), item: { role: item.role, name } } : { kind: 'click', item: { role: item.role, name } };
    if (judge({ app: c.app, ...back })) return;
    c.undo = { id: newQuestion(), key, was, back, name: String(item.name || ROLE[item.role] || item.role.toLowerCase()).slice(0, 40), app: c.app, window: c.window, until: now() + UNDO };
  }
  // The kept undo while it still holds: in time, its program still open and allowed
  async function held(c) {
    const u = c.undo; if (!u) return null;
    const w = u.until > now() && allowed(c, u.app) ? (await helper.ask({ do: 'windows' })).find((x) => x.window === u.window && x.app === u.app) : null;
    if (!w) c.undo = null;
    return c.undo;
  }
  // press: the person's button, not the model. id: the button holds only for the step it was shown for.
  async function undo(chat, { id, turn, press }) {
    const c = chatOf(chat), was = c.undo;
    if (!was || (press && was.id !== id)) throw new Error(NOTHING);
    const u = await held(c);
    if (!u) throw new Error('it cannot be taken back any more: the program was closed, or ten minutes are over');
    const w = (await helper.ask({ do: 'windows' })).find((x) => x.window === u.window), why = never(w);
    if (why) throw new Error(`JARVIS does not use ${w.app}. It is ${why}.`);
    const need = judge({ app: u.app, ...u.back }); if (need) throw new Error(need.no ?? `taking it back would need a yes (${need.ask}), so it is left to the user`);
    c.undo = null; use(c, u.app); // one try, and taking back cannot be taken back
    const say = `Undoing: ${u.name}`;
    try { await helper.ask({ do: 'undo', window: u.window, turn, key: u.key, was: u.was, app: nice(u.app), say }); } catch (e) { throw press && /pressed Esc/.test(e.message) ? new Error('stopped with Esc') : e; }
    finally { if (press) await helper.ask({ do: 'end' }).catch(() => {}); } // no reply follows a button, so the frame goes at once
    return press ? { undone: true } : { did: say, ...await look(c, { window: u.window, app: u.app }, { turn, say }) };
  }

  async function run({ do: what, chat, id, ...body }) {
    if (stopped !== null && body.turn === stopped && ['look', 'act', 'shown', 'confirm', 'card'].includes(what)) throw new Error(ESC); // also when the helper was started anew since
    if (watching.on() && ['look', 'act', 'shown', 'confirm', 'undo', 'card'].includes(what)) throw new Error('the user is showing JARVIS a task on that computer: nothing is done there until they finish');
    if (['look', 'act', 'shown', 'card', 'confirm'].includes(what)) { // one chat's list never stands beside another chat's work
      if (listed !== null && listed !== chat) { listed = null; if (helper.running()) await helper.ask({ do: 'tasks', tasks: [] }).catch(() => {}); }
      on = chat;
    }
    // the server's, never the model's: it starts no helper, and a list that comes late or for other work is left out
    if (what === 'tasks') { if (!helper.running() || chat !== on) return { taken: false }; await helper.ask({ do: 'tasks', tasks: body.tasks }); listed = chat; return { taken: true }; }
    if (what === 'no') { if (helper.running()) await helper.ask({ do: 'say', say: 'Thinking' }); return { ok: true }; } // the person said no: the mark goes off the thing
    if (what === 'card') { // may he use this program: put on the screen only once the server knows that it has to ask
      const p = pending.get(id); if (!p || p.kind !== 'app' || p.chat !== chat) return { shown: false }; const w = await windowFor(chatOf(chat), p.app);
      return { shown: (await helper.ask({ do: 'ask', still: true, window: w.window, turn: body.turn, app: nice(p.app), say: 'May he use it?', card: cardOf(id, 'app', { app: nice(p.app) }) })).shown === true };
    }
    if (what === 'end') { on = listed = null; if (helper.running()) await helper.ask({ do: 'end' }); return { ended: true }; }
    if (what === 'windows') return { windows: (await helper.ask({ do: 'windows' })).map((w) => ({ app: w.app, title: never(w) ? '' : w.title, // what a browser, a mail or a password manager has open is not his to read here
      ...(w.front ? { front: true } : {}), ...(never(w) ? { off: never(w) } : {}) })) };
    if (what === 'look') { const c = chatOf(chat), w = await windowFor(c, body.app); return allowed(c, w.app) ? look(c, w, body) : wait('app', chat, { ...body, app: w.app }, { app: w.app, window: w.title }); }
    if (what === 'act') return step(chat, body);
    if (what === 'shown') return shown(chat, body);
    if (what === 'undo') return undo(chat, { ...body, id });
    if (what === 'held') { const u = await held(chatOf(chat)); return { undo: u ? { id: u.id, name: u.name, until: u.until } : null }; }
    if (what === 'confirm') {
      const p = pending.get(id); pending.delete(id);
      if (!p || p.until < now() || p.chat !== chat) throw new Error('that question is no longer open: look again');
      if (p.kind === 'step') return step(chat, p.body, { approved: true, mark: p.mark });
      const c = chatOf(chat); use(c, p.app); return p.body.kind ? shown(chat, p.body) : look(c, await windowFor(c, p.app), p.body);
    }
    throw new Error('unknown desktop command');
  }
  // one at a time: there is one screen
  // what the person did about an open question, on this screen: a click on the card, or Esc. Waits for it, outside the queue; {} is not yet.
  function answer({ chat, turn, id }, ms = 20_000) {
    const said = () => (stopped !== null && stopped === turnOf(chat, turn) ? { stopped: true } : pending.get(id)?.chat === chat && pending.get(id).answer ? { answer: pending.get(id).answer } : null);
    return new Promise((resolve) => { const done = (r) => { clearTimeout(timer); listening.delete(look); resolve(r); }, look = () => { const r = said(); if (r) done(r); }, timer = setTimeout(() => done({}), ms); timer.unref?.(); listening.add(look); look(); });
  }
  const pointing = createPointing({ helper, hotkey, emit, waits, name: (a) => (a ? nice(a) : ''), now }); // "Ask about this": the person's own, beside the queue
  const watching = createWatching({ helper, emit, name: nice, os }); // "Show JARVIS a task": the person's own too
  return { run: (b) => (b.do === 'point' ? pointing.command(b) : b.do === 'answer' ? answer(b) : b.do === 'teach' ? watching.command(b) : enqueue({ ...b, ...(b.turn === undefined ? {} : { turn: turnOf(b.chat, b.turn) }) })), startPointing: (o) => pointing.start(o), stop: () => { pointing.stop(); watching.stop(); helper.stop(); } };
  function enqueue(body) { return (queue = queue.catch(() => {}).then(() => run(body))); }
}
