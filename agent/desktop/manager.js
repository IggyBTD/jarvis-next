// Computer use on this computer: which program a chat may use, what each step needs, and the text the model gets. The system action `desktop`
// (server/core/computer-tools.js calls it, never the model) ends here. A step that needs the person comes back as { needs } with a number; only
// that number, once, within two minutes, lets the very same step run.
import { createHelper } from '../sidecars/desktop-helper.js';
import { judge, never } from './rules.js';
import { createPointing } from './pointing.js';
import { askWords } from '../../shared/steps.js';

const KEEP = 30 * 60_000, FRESH = 120_000; // a program stays allowed for half an hour after its last use in that chat
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\.exe$/, '').trim();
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
  const wait = (kind, chat, body, about, id = newQuestion()) => { for (const [k, p] of pending) if (p.until < now()) pending.delete(k); pending.set(id, { kind, chat, body, app: about.app, until: now() + FRESH }); return { needs: { id, kind, ...about, app: nice(about.app) } }; };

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
    Object.assign(c, { window: r.window, app: w.app, title: r.title, items: r.items, seen: turn }); use(c, w.app);
    return { app: w.app, window: r.title, list: outline(r.items, { find }), ...(r.cut ? { note: 'The window holds more than was read: use find or scroll.' } : {}), ...(r.picture ? { picture: r.picture } : {}) };
  }
  const SAY = { click: ['Clicking', 'click'], double: ['Double clicking', 'double click'], right: ['Right clicking', 'right click'], type: ['Typing in', 'type in'], key: ['Pressing', 'press'], scroll: ['Scrolling', 'scroll'] };

  async function step(chat, body, { approved = false } = {}) {
    const c = chatOf(chat), { kind, ref, text = '', point, turn, words = true, add } = body;
    if (!c.window) throw new Error('look at a program first: computer_look');
    const w = (await helper.ask({ do: 'windows' })).find((x) => x.window === c.window); if (!w) throw new Error('that window is closed: look again');
    const why = never(w); if (why) throw new Error(`JARVIS does not use ${w.app}. It is ${why}.`);
    if (!allowed(c, c.app)) throw new Error('that program is no longer allowed in this chat: look at it again, the user is asked');
    let item = ref ? c.items.find((i) => i.ref === ref) : null;
    if (ref && !item) throw new Error(`there is no ${ref} in the last list: look again`);
    if (!ref && !point && ['click', 'double', 'right'].includes(kind)) throw new Error('say what: ref from the list, or point in a picture');
    if (point) item = await helper.ask({ do: 'at', window: c.window, turn, x: point[0], y: point[1] });
    if (!item && ['type', 'key'].includes(kind)) item = c.items.find((i) => i.state?.includes('focused')) ?? null;
    const need = judge({ app: c.app, kind, text, item, words, mac: w.bundle !== undefined }); // only the Mac's helper gives a bundle
    if (need?.no) throw new Error(need.no);
    const on = kind === 'key' ? ` ${text}` : kind === 'scroll' ? ` ${text || 'down'}` : item?.name ? ` ${String(item.name).slice(0, 40)}` : kind === 'type' ? ' the open field' : ' here', what = `${SAY[kind][0]}${on}`;
    if (need?.ask && !approved) { // the thing is marked on the screen while the person decides, and a picture goes along for when they are not at it
      const id = newQuestion(), about = { app: nice(c.app), window: c.title, what: `${SAY[kind][1]}${on}`, why: need.ask, ...(kind === 'type' ? { text } : {}) }, card = cardOf(id, 'step', about);
      const shown = await helper.ask({ do: 'ask', window: c.window, turn, app: nice(c.app), say: `Wants to ${SAY[kind][1]}${on}`, ...(ref ? { ref } : {}), ...(card ? { card } : {}) }).catch((e) => { if (/pressed Esc/.test(e.message)) throw e; return null; });
      return wait('step', chat, body, { ...about, ...(shown?.picture ? { picture: shown.picture } : {}), ...(shown?.shown ? { onScreen: true } : {}) }, id);
    }
    use(c, c.app);
    const before = JSON.stringify(c.items.map((i) => [i.role, i.name, i.value, i.state])), title = c.title;
    await helper.ask({ do: 'act', window: c.window, turn, kind, text, add: add === true, app: nice(c.app), say: what, ...(ref ? { ref } : {}), ...(point ? { x: point[0], y: point[1] } : {}) });
    const after = await look(c, { window: c.window, app: c.app }, { turn, say: what }).catch((e) => { if (/closed/.test(e.message)) { c.window = null; return { app: c.app, window: 'closed', list: 'The window closed after this step.' }; } throw e; });
    // said by code, so the model need not guess from the list whether it worked
    const same = title === c.title && before === JSON.stringify(c.items.map((i) => [i.role, i.name, i.value, i.state]));
    return { did: what, ...(same && kind !== 'scroll' ? { changed: 'Nothing in the list changed. It may have had no effect: check before doing it again.' } : {}), ...after };
  }

  async function run({ do: what, chat, id, ...body }) {
    if (['look', 'act', 'card', 'confirm'].includes(what)) { // one chat's list never stands beside another chat's work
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
    if (what === 'windows') return { windows: (await helper.ask({ do: 'windows' })).map((w) => ({ app: w.app, title: w.title, ...(w.front ? { front: true } : {}), ...(never(w) ? { off: never(w) } : {}) })) };
    if (what === 'look') { const c = chatOf(chat), w = await windowFor(c, body.app); return allowed(c, w.app) ? look(c, w, body) : wait('app', chat, { ...body, app: w.app }, { app: w.app, window: w.title }); }
    if (what === 'act') return step(chat, body);
    if (what === 'confirm') {
      const p = pending.get(id); pending.delete(id);
      if (!p || p.until < now() || p.chat !== chat) throw new Error('that question is no longer open: look again');
      if (p.kind === 'step') return step(chat, p.body, { approved: true });
      const c = chatOf(chat); use(c, p.app); return look(c, await windowFor(c, p.app), p.body);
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
  return { run: (b) => (b.do === 'point' ? pointing.command(b) : b.do === 'answer' ? answer(b) : enqueue({ ...b, ...(b.turn === undefined ? {} : { turn: turnOf(b.chat, b.turn) }) })), startPointing: (o) => pointing.start(o), stop: () => { pointing.stop(); helper.stop(); } };
  function enqueue(body) { return (queue = queue.catch(() => {}).then(() => run(body))); }
}
