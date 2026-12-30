// What JARVIS remembers, as a page to read: the story, the people, what is coming up, what he knows, the diary. Used by the desktop
// (memory-page.js) and the phone (src/mobile/pages.js); `host` is what differs between them:
//   api(path, init) -> json, throws an Error with a sentence; blocked() -> null or { title, text, label, fn } when there is no server to ask;
//   chats() -> [{ id, name }]; openChat(id); say(text): a passing message; ask: ask.js
// An entry opens in place (a <details>), so a list stays a list. Long lists show their beginning, which also keeps a full book fast.
import '../ui/memory.css';
import { icon } from '../icons/index.js';
import { el } from './panel-ui.js';
import { MEMORY_MAX } from '../../shared/memory-limit.js';

const UNDO_MS = 6000;
const FIRST = 8;       // entries of a list before "Show all"
const FIRST_DAYS = 5;  // days of the diary
const FOUND = 30;      // the same while searching
const DAY = 86_400_000;

const time = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : 0; };
const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
const daysFrom = (t) => Math.round((midnight(t) - midnight(Date.now())) / DAY);
const thisYear = (t) => new Date(t).getFullYear() === new Date().getFullYear();
const longDate = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(thisYear(t) ? {} : { year: 'numeric' }) });
const near = (t) => ({ '-1': 'Yesterday', 0: 'Today', 1: 'Tomorrow' })[daysFrom(t)];
const shortDate = (t) => near(t) ?? new Date(t).toLocaleDateString('en-GB', { ...(Math.abs(daysFrom(t)) < 7 ? { weekday: 'short' } : {}), day: 'numeric', month: 'short', ...(thisYear(t) ? {} : { year: 'numeric' }) });
const dayName = (t) => `${near(t) ? `${near(t)}, ` : ''}${new Date(t).toLocaleDateString('en-GB', { ...(near(t) ? {} : { weekday: 'long' }), day: 'numeric', month: 'long', ...(thisYear(t) ? {} : { year: 'numeric' }) })}`;
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/[^.?!]$/, '$&.'); // the server's reasons are written small

const newest = (i) => Math.max(0, ...(i.sources ?? []).map((s) => time(s.ts)), time(i.lastUsed));
const byWeight = (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || newest(b) - newest(a);
const isGuess = (i) => i.sure === 'guess' || i.kind === 'pattern';

const PARTS = [['who', 'Who you are'], ['now', 'Now'], ['us', 'How you like things done']];
const ADD = [['fact', 'About you'], ['habit', 'How you like things done'], ['person', 'Someone you know']];

export function mountMemory(root, host) {
  let data = null;          // the last answer of GET /memory
  let failed = '';
  let chats = new Map();
  let query = '';
  let only = null;          // ids: the entries one line of the story rests on
  let editing = null;       // the id being edited: nothing is redrawn under the person's hands
  let late = false;         // something changed meanwhile
  const open = new Set();   // entries that are unfolded
  const whole = new Set();  // lists shown to the end
  const going = new Map();  // deleted, and still to be taken back: key -> { timer, send }

  const button = (text, fn, { key, cls = '', pressed } = {}) => {
    const b = el('button', { type: 'button', className: `av-btn ${cls}`.trim(), textContent: text });
    if (key) b.dataset.key = key;
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    b.addEventListener('click', fn);
    return b;
  };

  // ---- the frame: it stays while what is under it is redrawn, so the search field keeps its focus and its words ----
  const lead = el('p', { className: 'mem-lead' });
  const addBtn = button('Add an entry', () => adding(addForm.hidden));
  const search = el('input', { type: 'search', className: 'mem-search', placeholder: 'Search the memory', autocomplete: 'off', spellcheck: false });
  search.setAttribute('aria-label', 'Search the memory');
  const found = el('p', { className: 'mem-found' });
  found.setAttribute('role', 'status');
  const body = el('div', { className: 'mem-body' });
  const addForm = makeAdd();
  root.classList.add('mem');
  root.replaceChildren(el('div', { className: 'mem-head' }, el('h1', { textContent: 'Memory' }), addBtn), lead, addForm, search, found, body);
  let typed = 0;
  search.addEventListener('input', () => { clearTimeout(typed); typed = setTimeout(() => { query = search.value; only = null; whole.delete('found'); paint(); }, 80); });
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape' && search.value) { e.stopPropagation(); search.value = ''; query = ''; paint(); } });

  function makeAdd() {
    const kind = el('select', { className: 'av-select' }, ...ADD.map(([value, text]) => el('option', { value, textContent: text })));
    kind.setAttribute('aria-label', 'What it is about');
    const text = el('textarea', { className: 'mem-field', rows: 2, maxLength: MEMORY_MAX, placeholder: 'One thing, in a plain sentence' });
    text.setAttribute('aria-label', 'What he should remember');
    const wrong = el('p', { className: 'mem-wrong' });
    wrong.setAttribute('role', 'alert');
    const save = el('button', { type: 'submit', className: 'av-btn primary', textContent: 'Add' });
    const form = el('form', { className: 'mem-form', hidden: true }, kind, text, wrong, el('div', { className: 'mem-acts' }, save, button('Cancel', () => { adding(false); addBtn.focus(); })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!text.value.trim()) { text.focus(); return; }
      save.disabled = true;
      wrong.textContent = '';
      try {
        await host.api('/memory/items', { method: 'POST', body: JSON.stringify({ kind: kind.value, text: text.value.trim() }) });
        text.value = '';
        adding(false);
        addBtn.focus();
        host.say('Written down.');
        load();
      } catch (err) { wrong.textContent = sentence(err.message); text.focus(); }
      save.disabled = false;
    });
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); adding(false); addBtn.focus(); } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target === text) { e.preventDefault(); form.requestSubmit(); }
    });
    return form;
  }
  function adding(on) {
    addForm.hidden = !on;
    addBtn.setAttribute('aria-expanded', String(on));
    if (on) addForm.querySelector('textarea').focus();
  }

  // ---- an entry ----
  // Words that qualify it stand behind it in small print; a guess is always marked as one.
  function marks(i, { guess = true } = {}) {
    const out = [];
    if (guess && isGuess(i)) out.push('a guess');
    if (i.sure === 'old') out.push('may no longer hold');
    if (i.sensitive) out.push('he does not bring it up');
    if (i.state === 'done') out.push('over');
    if (i.state === 'archived' && (query || only)) out.push('faded');
    const box = el('span', { className: 'mem-marks', textContent: out.join(', ') });
    if (i.pinned) box.append(el('span', { className: 'mem-pin', title: 'Pinned', role: 'img', ariaLabel: 'Pinned', innerHTML: icon('pin', { size: 14 }) }));
    return box;
  }
  function fold(key, summary, more, cls = '') {
    const d = el('details', { className: `mem-item ${cls}`.trim(), open: open.has(key) }, summary);
    summary.dataset.key = key;
    summary.append(el('span', { className: 'mem-chev', innerHTML: icon('chevron-down', { size: 16 }), ariaHidden: 'true' }));
    const fill = () => { if (d.open && !d.querySelector('.mem-more')) d.append(el('div', { className: 'mem-more' }, ...more())); };
    fill(); // what is folded is not built: a full book has hundreds
    d.addEventListener('toggle', () => { if (d.open) open.add(key); else open.delete(key); fill(); });
    return d;
  }
  const chatLink = (id) => {
    if (!id || !chats.has(id)) return null;
    const b = el('button', { type: 'button', className: 'mem-link', textContent: 'Open the chat', title: chats.get(id) });
    b.addEventListener('click', () => host.openChat(id));
    return b;
  };
  function whereFrom(i) {
    const from = (i.sources ?? []).slice().sort((a, b) => time(b.ts) - time(a.ts));
    const box = el('div', { className: 'mem-from' }, el('h4', { textContent: 'Where from' }));
    if (!from.length) box.append(el('p', { textContent: i.by === 'user' ? 'You had this written down yourself.' : 'He put it together from several chats.' }));
    for (const s of from.slice(0, 3)) {
      const link = chatLink(s.convId);
      box.append(el('p', {}, el('span', { className: 'mem-when', textContent: time(s.ts) ? `${longDate(time(s.ts))}, ${clock(time(s.ts))}` : 'No date' }), ...(s.quote ? [' ', el('q', { textContent: s.quote })] : []), ...(link ? [' ', link] : s.convId ? [' ', el('span', { className: 'mem-gone-chat', textContent: 'The chat is deleted.' })] : [])));
    }
    if (from.length > 3) box.append(el('p', { textContent: `And ${count(from.length - 3, 'earlier time')}.` }));
    return box;
  }
  function item(i, opts = {}) {
    const key = `i:${i.id}`;
    const li = el('li');
    if (going.has(key)) return el('li', {}, gone(key));
    const row = el('span', { className: 'mem-text', textContent: i.text, dir: 'auto' });
    const summary = el('summary', {}, ...(opts.date ? [el('span', { className: 'mem-date', textContent: time(i.at) ? shortDate(time(i.at)) : 'No date' })] : []), row, marks(i, opts));
    li.append(fold(key, summary, () => {
      const acts = [];
      if (i.state === 'archived') acts.push(button('Keep it in mind', () => patch(i, { state: 'live' }), { key: `keep:${i.id}` }));
      acts.push(button('Edit', () => edit(li, i), { key: `edit:${i.id}` }));
      if (i.state !== 'archived') acts.push(button(i.pinned ? 'Unpin' : 'Pin', () => patch(i, { pinned: !i.pinned }), { key: `pin:${i.id}` }));
      if (i.kind === 'thread' && i.state === 'live') acts.push(button('This is over', () => patch(i, { state: 'done' }), { key: `done:${i.id}` }));
      if (!['own', 'joke'].includes(i.kind)) acts.push(button('Do not bring it up', () => patch(i, { sensitive: !i.sensitive }), { key: `quiet:${i.id}`, pressed: !!i.sensitive }));
      acts.push(button('Delete', () => remove(key, `/memory/items/${encodeURIComponent(i.id)}`), { key: `del:${i.id}`, cls: 'danger' }));
      const was = (i.was ?? []).slice().sort((a, b) => time(b.until) - time(a.until));
      return [whereFrom(i),
        ...(was.length ? [el('div', { className: 'mem-from' }, el('h4', { textContent: 'Before' }), ...was.map((w) => el('p', {}, ...(time(w.until) ? [el('span', { className: 'mem-when', textContent: `Until ${longDate(time(w.until))}:` }), ' '] : []), w.text)))] : []),
        el('div', { className: 'mem-acts' }, ...acts)];
    }));
    return li;
  }
  function episode(e) {
    const key = `e:${e.id}`;
    if (going.has(key)) return el('li', {}, gone(key));
    const summary = el('summary', {}, el('span', { className: 'mem-text', dir: 'auto' }, ...(e.title ? [el('b', { textContent: e.title }), ' '] : []), e.text ?? ''));
    return el('li', {}, fold(key, summary, () => {
      const from = time(e.from), to = time(e.to), link = chatLink(e.convId);
      const when = from && to && midnight(from) === midnight(to) ? `${longDate(from)}, ${clock(from)} to ${clock(to)}` : [from, to].filter(Boolean).map(longDate).join(' to ');
      return [
        el('div', { className: 'mem-from' }, el('h4', { textContent: 'Where from' }), el('p', {}, el('span', { className: 'mem-when', textContent: when || 'No date' }), ' ', link ?? el('span', { className: 'mem-gone-chat', textContent: 'The chat is deleted.' }))),
        ...(e.open?.length ? [el('div', { className: 'mem-from' }, el('h4', { textContent: 'Left open' }), ...e.open.map((o) => el('p', { textContent: o })))] : []),
        el('div', { className: 'mem-acts' }, button('Delete', () => remove(key, `/memory/episodes/${encodeURIComponent(e.id)}`), { key: `del:${e.id}`, cls: 'danger' }))];
    }, 'mem-entry'));
  }

  // ---- changing one ----
  async function patch(i, change) {
    try {
      const now = await host.api(`/memory/items/${encodeURIComponent(i.id)}`, { method: 'PATCH', body: JSON.stringify(change) });
      Object.assign(i, change, now?.id === i.id ? now : {});
      paint();
      load();
      return true;
    } catch (e) { host.say(sentence(e.message)); return false; }
  }
  function edit(li, i) {
    editing = i.id;
    const field = el('textarea', { className: 'mem-field', value: i.text, rows: 2, maxLength: MEMORY_MAX });
    field.setAttribute('aria-label', 'Edit this entry');
    const wrong = el('p', { className: 'mem-wrong' });
    wrong.setAttribute('role', 'alert');
    const save = el('button', { type: 'submit', className: 'av-btn primary', textContent: 'Save' });
    const form = el('form', { className: 'mem-form' }, field, wrong, el('div', { className: 'mem-acts' }, save, button('Cancel', () => end())));
    const end = () => { editing = null; paint(`i:${i.id}`); if (late) load(); };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = field.value.trim();
      if (!text || text === i.text) { end(); return; }
      save.disabled = true;
      try {
        const now = await host.api(`/memory/items/${encodeURIComponent(i.id)}`, { method: 'PATCH', body: JSON.stringify({ text }) });
        Object.assign(i, { text }, now?.id === i.id ? now : {});
        late = true;
        end();
      } catch (err) { wrong.textContent = sentence(err.message); save.disabled = false; field.focus(); }
    });
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target === field) { e.preventDefault(); form.requestSubmit(); }
    });
    li.replaceChildren(form);
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }
  // Deleting waits a moment before the server is told, so that it can be taken back. Leaving the page or closing the window tells it at once.
  function remove(key, path) {
    open.delete(key);
    const send = async (last = false) => {
      clearTimeout(going.get(key)?.timer);
      try {
        const sent = host.api(path, { method: 'DELETE', ...(last ? { keepalive: true } : {}) });
        if (last) going.delete(key);
        await sent;
        if (data) { data.items = data.items.filter((i) => `i:${i.id}` !== key); data.episodes = data.episodes.filter((e) => `e:${e.id}` !== key); }
      } catch (e) { host.say(`Not deleted: ${e.message}`); }
      going.delete(key);
      paint();
      load();
    };
    going.set(key, { send, timer: setTimeout(send, UNDO_MS) });
    paint(`undo:${key}`);
  }
  function gone(key) {
    return el('div', { className: 'mem-undo' }, el('span', { textContent: 'Deleted.', role: 'status' }), button('Undo', () => { clearTimeout(going.get(key)?.timer); going.delete(key); paint(key); }, { key: `undo:${key}` }));
  }
  const flush = () => { for (const g of [...going.values()]) g.send(true); };
  window.addEventListener('pagehide', flush);

  // ---- the parts ----
  const section = (title, ...kids) => el('section', { className: 'mem-sec', ariaLabel: title }, el('h2', { textContent: title }), el('div', { className: 'mem-col' }, ...kids));
  // A list, and one button for the rest of it.
  function listOf(id, all, draw, first = FIRST) {
    const max = query || only ? FOUND : first;
    const shown = whole.has(id) ? all : all.slice(0, max);
    const list = el('ul', { className: 'mem-list' }, ...shown.map(draw));
    if (all.length <= max) return [list];
    return [list, button(whole.has(id) ? 'Show less' : `Show all ${all.length}`, () => { if (whole.has(id)) whole.delete(id); else whole.add(id); paint(); }, { key: `all:${id}`, cls: 'mem-all' })];
  }
  const group = (title, id, all, opts) => (all.length ? [el('h3', { textContent: `${title}` }), ...listOf(id, all, (i) => item(i, opts))] : []);

  function story() {
    const lines = data.story?.lines ?? [];
    const about = new Map(data.items.map((i) => [i.id, i]));
    return PARTS.flatMap(([part, title]) => {
      const mine = lines.filter((l) => l.part === part);
      if (!mine.length) return [];
      return [section(title, el('p', { className: 'mem-story' }, ...mine.flatMap((l) => {
        const ids = (l.from ?? []).filter((id) => about.has(id));
        if (!ids.length) return [l.text, ' '];
        const a = el('a', { href: '#', textContent: l.text, title: 'Show the entries this rests on' }); // a link and not a button: it wraps with the sentence
        a.dataset.key = `line:${ids.join()}`;
        a.addEventListener('click', (e) => { e.preventDefault(); only = new Set(ids); search.value = query = ''; paint(); found.querySelector('button')?.focus(); });
        return [a, ' '];
      })))];
    });
  }
  function people(items) {
    const by = new Map();
    for (const i of items) { const name = i.people?.[0] ?? ''; by.set(name, [...(by.get(name) ?? []), i]); }
    const names = [...by].sort((a, b) => Number(!a[0]) - Number(!b[0]) || a[0].localeCompare(b[0]));
    return names.length ? [section('People', ...listOf('people', names, ([name, mine]) => el('li', { className: 'mem-person' }, el('h3', { textContent: name || 'Others' }), ...listOf(`p:${name}`, mine.sort(byWeight), (i) => item(i), 4))))] : [];
  }
  function diary(episodes) {
    const days = new Map();
    for (const e of episodes.slice().sort((a, b) => time(b.to) - time(a.to))) { const d = midnight(time(e.to) || time(e.from)); days.set(d, [...(days.get(d) ?? []), e]); }
    return days.size ? [section('Diary', ...listOf('diary', [...days], ([d, mine]) => el('li', { className: 'mem-day' }, el('h3', { textContent: dayName(d) }), el('ul', { className: 'mem-list' }, ...mine.map(episode))), FIRST_DAYS))] : [];
  }
  function book(items, episodes) {
    const live = items.filter((i) => i.state !== 'archived' && i.state !== 'done').sort(byWeight);
    const faded = items.filter((i) => i.state === 'archived' || i.state === 'done').sort(byWeight);
    const of = (kind) => live.filter((i) => i.kind === kind);
    const threads = of('thread').sort((a, b) => (time(a.at) || Infinity) - (time(b.at) || Infinity));
    const knows = [
      ...group('About you', 'fact', live.filter((i) => i.kind === 'fact' && !isGuess(i))),
      ...group('Habits', 'habit', live.filter((i) => i.kind === 'habit' && !isGuess(i))),
      ...group('Guesses', 'guess', live.filter((i) => ['fact', 'habit', 'pattern'].includes(i.kind) && isGuess(i)), { guess: false }),
      ...group('His opinions', 'own', of('own'), { guess: false }),
      ...group('Running jokes', 'joke', of('joke'), { guess: false }),
    ];
    const old = faded.length ? listOf('faded', faded, (i) => item(i)) : [];
    return [
      ...people(of('person')),
      ...(threads.length ? [section('Coming up', ...listOf('thread', threads, (i) => item(i, { date: true })))] : []),
      ...(knows.length ? [section('What he knows', ...knows)] : []),
      ...diary(episodes),
      ...(!faded.length ? [] : query || only ? [section('Faded', ...old)] : [section('Faded', el('details', { className: 'mem-faded', open: open.has('faded'), ontoggle(e) { if (e.target !== this) return; if (this.open) open.add('faded'); else open.delete('faded'); } }, el('summary', { innerHTML: `${count(faded.length, 'entry', 'entries')}${icon('chevron-down', { size: 16 })}` }), el('p', { className: 'mem-note', textContent: 'He no longer thinks of these by himself. He finds them when you ask.' }), ...old))]),
    ];
  }

  function controls() {
    const { learn, forward } = data.settings ?? {};
    const toggle = (name, on, text, sub) => {
      const box = el('input', { type: 'checkbox', checked: !!on, id: `mem-${name}` });
      box.setAttribute('role', 'switch');
      box.dataset.key = `set:${name}`;
      box.addEventListener('change', async () => {
        try { await host.api('/memory/settings', { method: 'PUT', body: JSON.stringify({ [name]: box.checked }) }); data.settings = { ...data.settings, [name]: box.checked }; paintLead(); } catch (e) { box.checked = !box.checked; host.say(sentence(e.message)); }
      });
      return el('div', { className: 'mem-row' }, el('label', { htmlFor: box.id }, el('span', { textContent: text }), el('span', { className: 'mem-note', textContent: sub })), box);
    };
    const rows = [
      toggle('learn', learn, 'Learn from our chats', 'He writes a chat down once it has been quiet for ten minutes, and puts everything in order at night. Only what you type or say counts, not files, mail or web pages.'),
      toggle('forward', forward, 'Bring things up himself', 'One line a day at most, in the greeting of a new chat. Never about health, family, money or anything else that is delicate.'),
    ];
    if (data.items.length || data.episodes.length || data.story?.lines?.length || Number(data.status?.waiting)) rows.push(el('div', { className: 'mem-row' }, el('div', {}, el('span', { textContent: 'Forget everything' }), el('span', { className: 'mem-note', textContent: 'The whole book goes, and what he has not read yet. Your chats stay. You are asked three times.' })), Object.assign(button('Forget', forgetAll, { key: 'forget', cls: 'danger' }), { ariaLabel: 'Forget everything' })));
    return section('Settings', ...rows);
  }
  async function forgetAll() {
    const n = (kinds) => data.items.filter((i) => kinds.includes(i.kind)).length;
    const lost = [data.story?.lines?.length && 'the story', n(['fact', 'habit', 'pattern', 'own', 'joke']) && count(n(['fact', 'habit', 'pattern', 'own', 'joke']), 'thing he knows', 'things he knows'), n(['person']) && count(n(['person']), 'entry about people', 'entries about people'), n(['thread']) && count(n(['thread']), 'thing to come back to', 'things to come back to'), data.episodes.length && count(data.episodes.length, 'diary entry', 'diary entries')].filter(Boolean);
    const list = lost.length > 1 ? `${lost.slice(0, -1).join(', ')} and ${lost.at(-1)}` : lost[0];
    // three boxes, each with one thing to know; Cancel or Esc in any of them ends it with nothing changed
    const steps = [
      { title: 'Forget everything?', text: list ? `JARVIS loses ${list}, also what you wrote here yourself.` : 'JARVIS has nothing written down yet, but there are chats he has still to read.', action: 'Continue' },
      { title: 'Unread chats are forgotten too', text: 'Everything you have said until now counts as forgotten, also in chats he has not learned from yet. He will not learn it later or look it up. Your chats stay in the list, and inside an old chat he can still read that chat. What you say from now on he can learn again.', action: 'Continue' },
      { title: 'This cannot be undone', text: 'There is no copy and no way back. Type FORGET to confirm.', action: 'Forget everything', type: 'FORGET' },
    ];
    for (const [i, s] of steps.entries()) if (!await host.ask({ ...s, note: `Step ${i + 1} of ${steps.length}. Nothing has been forgotten yet.`, danger: true })) return;
    for (const g of going.values()) clearTimeout(g.timer);
    going.clear();
    try { await host.api('/memory', { method: 'DELETE', body: JSON.stringify({ all: true }) }); open.clear(); whole.clear(); search.value = query = ''; only = null; host.say('Everything is forgotten, unread chats too.'); } catch (e) { host.say(`Nothing was forgotten: ${e.message}`); }
    await load();
    addBtn.focus();
  }

  // ---- drawing ----
  function paintLead() {
    const { status = {}, settings = {}, story: s } = data;
    const at = time(status.lastSleep) || time(s?.at);
    const waiting = Number(status.waiting) || 0;
    lead.textContent = [
      settings.learn === false ? 'Learning is off: he keeps what is here and writes nothing new.' : at ? `Last put in order ${near(at)?.toLowerCase() ?? `on ${longDate(at)}`} at ${clock(at)}.` : 'He has not put this in order yet. He does so at night.',
      settings.learn !== false && waiting ? `${count(waiting, 'chat is', 'chats are')} still to be written down.` : '',
    ].filter(Boolean).join(' ');
  }
  function message({ title, text, label, fn }) {
    return section(title, el('p', { className: 'mem-story', textContent: text }), ...(label ? [button(label, fn, { cls: 'mem-all' })] : []));
  }
  function matches(q) {
    const words = plain(q).split(/\s+/).filter(Boolean);
    const has = (...fields) => { const all = plain(fields.flat().join(' ')); return words.every((w) => all.includes(w)); };
    return {
      items: data.items.filter((i) => has(i.text, i.cues ?? [], i.people ?? [], (i.was ?? []).map((w) => w.text), (i.sources ?? []).map((s) => s.quote))),
      episodes: data.episodes.filter((e) => has(e.title, e.text, e.people ?? [], e.cues ?? [], e.open ?? [])),
    };
  }
  function paint(focus = null) {
    if (editing) { late = true; return; }
    const keep = focus ?? (body.contains(document.activeElement) ? document.activeElement.dataset.key : null);
    const blocked = host.blocked();
    const ready = !blocked && !!data;
    const empty = ready && !data.items.length && !data.episodes.length && !data.story?.lines?.length;
    search.hidden = !ready || empty;
    addBtn.hidden = !ready;
    lead.hidden = !ready || empty;
    if (!ready) addForm.hidden = true;
    found.replaceChildren();
    if (blocked || (failed && !data)) {
      body.replaceChildren(message(blocked ?? { title: 'The memory could not be read', text: failed, label: 'Try again', fn: load }));
      return;
    }
    if (!data) { body.replaceChildren(el('p', { className: 'mem-note', textContent: 'Opening the book...' })); return; }
    paintLead();
    if (empty) {
      body.replaceChildren(message({
        title: 'Nothing is written here yet',
        text: data.settings?.learn === false
          ? 'Learning is off, so this stays empty until you switch it on below or add an entry yourself.'
          : 'Talk to JARVIS as usual. Once a chat has been quiet for ten minutes he writes down what is worth keeping, and at night he puts it in order. All of it stays on your PC.',
      }), controls());
    } else if (query.trim() || only) {
      const hit = only ? { items: data.items.filter((i) => only.has(i.id)), episodes: [] } : matches(query);
      const n = hit.items.length + hit.episodes.length;
      found.append(only ? 'What that line rests on.' : n ? `${count(n, 'entry', 'entries')} found.` : 'Nothing found. He may not have written it down, or in other words.');
      if (only) found.append(' ', button('Back to the whole book', () => { const back = `line:${[...only].join()}`; only = null; paint(back); }));
      body.replaceChildren(...book(hit.items, hit.episodes));
    } else body.replaceChildren(...story(), ...book(data.items, data.episodes), controls());
    if (!keep) return;
    const again = [...body.querySelectorAll('[data-key]')].find((n) => n.dataset.key === keep);
    if (again && again !== document.activeElement) again.focus({ preventScroll: !focus });
  }

  let asked = 0;
  async function load() {
    const mine = ++asked;
    late = false;
    if (!host.blocked()) {
      try {
        const [now, list] = await Promise.all([host.api('/memory'), host.chats().catch(() => [])]);
        if (mine !== asked) return;
        data = { settings: {}, status: {}, story: null, ...now, items: now.items ?? [], episodes: now.episodes ?? [] };
        chats = new Map(list.map((c) => [c.id, c.name]));
        failed = '';
      } catch (e) { if (mine !== asked) return; failed = e.message; }
    }
    paint();
  }
  paint();
  // load: read it again (the page was opened, or something changed). leave: the page is left.
  return { load, leave: flush };
}
