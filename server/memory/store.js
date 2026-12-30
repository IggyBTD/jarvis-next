// What JARVIS remembers, on disk as readable JSON under data/memory/: items.json (one thing he knows each), episodes.json (the diary) and
// state.json (the story, the tombstones, how far each chat has been read, the settings). docs/memory-design.md is the contract.
// Every write goes to a temporary file first; a damaged file is set aside, never written over. state.json has a spare copy, state.backup.json: it
// holds what must not be lost, the switches and the marks of what was forgotten.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic, readJson, newId, sha256 } from '../../shared/util.js';
import { plain, words, stems, secretIn, isDelicate, toDate } from './text.js';
import { MEMORY_MAX } from '../../shared/memory-limit.js';

// ---- how strong a memory is ---------------------------------------------------------------------------------------------------
// vivid = strength x 0.5 ^ (days since it was last used / half-life), half-life = 14 days x (1 + uses) x 20 ^ strength
// `strength` is how important it was when learned (0 to 1), `uses` the number of days on which it came up again. A small detail (0.3) heard
// once is gone in two months, an ordinary thing (0.5) in about five, an important one (0.9) in nearly two years; every use makes it last longer.
export const HALF_LIFE_DAYS = 14;
export const IMPORTANCE = 20; //  how many times longer the most important thing lasts than one of no importance
export const USE_GAIN = 0.05; //  what one more day of use adds to strength
export const FLOOR = 0.1; //      below this it is archived: only the recall tool finds it
const DAY = 86400000;
export const forever = (i) => i.pinned || i.by === 'user';
export function vividOf(i, now) {
  if (forever(i)) return i.strength;
  const due = i.kind === 'thread' ? +(toDate(i.at) ?? 0) : 0; // a thread does not fade before its day
  const days = Math.max(0, now - Math.max(due, +new Date(i.lastUsed ?? i.created))) / DAY;
  return i.strength * 0.5 ** (days / (HALF_LIFE_DAYS * (1 + i.uses) * IMPORTANCE ** i.strength));
}

const KINDS = ['fact', 'habit', 'person', 'pattern', 'thread', 'own', 'joke'];
const MOST = { text: MEMORY_MAX, cues: 24, cue: 50, people: 8, sources: 12, quote: 160, was: 8, story: 1800, forgotten: 5000 };
// one line, no control characters, so a memory cannot draw a structure of its own in the prompt
const line = (t, max) => String(t ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const num = (v, or) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : or);
const arr = (v) => (Array.isArray(v) ? v : []);
const day = (v) => (toDate(v) ? String(v) : null);
const lines = (v, count, max) => { const seen = new Set(); return arr(v).map((x) => line(x, max)).filter((x) => x && !seen.has(plain(x)) && seen.add(plain(x))).slice(0, count); };
const sourcesOf = (v) => arr(v).filter((s) => s && typeof s.convId === 'string' && typeof s.ts === 'string').map((s) => ({ convId: s.convId, ts: s.ts, quote: line(s.quote, MOST.quote) }));
const refOf = (s) => `${s.convId}|${s.ts}`;
const joinSources = (a, b) => { const seen = new Set(); const all = [...a, ...b].filter((s) => !seen.has(refOf(s)) && seen.add(refOf(s))); return all.length > MOST.sources ? [all[0], ...all.slice(1 - MOST.sources)] : all; };
const bare = (t) => words(t).join(' ');
const hashOf = (t) => sha256(bare(t));

function clean(p, created) {
  const by = p.by === 'user' ? 'user' : 'jarvis';
  return {
    id: p.id, kind: p.kind, text: line(p.text, MOST.text), cues: lines(p.cues, MOST.cues, MOST.cue), people: lines(p.people, MOST.people, 60), at: day(p.at), until: day(p.until),
    strength: num(p.strength, by === 'user' ? 0.9 : 0.5), uses: Number.isInteger(p.uses) && p.uses > 0 ? p.uses : 0, lastUsed: p.lastUsed ?? null, created: p.created ?? created,
    sure: ['told', 'guess', 'old'].includes(p.sure) ? p.sure : p.kind === 'pattern' ? 'guess' : 'told', sensitive: p.sensitive === true, sources: sourcesOf(p.sources).slice(-MOST.sources),
    was: arr(p.was).map((w) => ({ text: line(w?.text, MOST.text), until: w?.until ?? null })).filter((w) => w.text).slice(-MOST.was), pinned: p.pinned === true, by,
    state: ['live', 'archived', 'done'].includes(p.state) ? p.state : 'live', ...(p.ask ? { ask: line(p.ask, 160) } : {}), ...(p.asked ? { asked: p.asked } : {}),
  };
}
function cleanEpisode(e) {
  return { id: e.id, convId: String(e.convId ?? ''), from: day(e.from), to: day(e.to), title: line(e.title, 80), text: line(e.text, 500), mood: line(e.mood, 60), open: lines(e.open, 8, 200), people: lines(e.people, MOST.people, 60), cues: lines(e.cues, MOST.cues, MOST.cue), strength: num(e.strength, 0.5), sensitive: e.sensitive === true, tainted: e.tainted === true };
}
const NO_SECRETS = { error: 'that looks like a password, a code or an account or identity number; those are never kept' };
const holdsSecret = (...texts) => texts.flat().some((t) => t && secretIn(t));

// The same thing said again: nothing in the new text that is not in the old one, and nothing that turns it around (not, before, a number, a day).
const TURNS = /^(?:\d+|not|no|never|nor|without|don|doesn|didn|isn|wasn|won|before|after|more|less|was|were|used|will|last|next|old|new|first|sin|nunca|antes|despues|mas|menos|era|ya|pas|ne|sans|jamais|avant|apres|plus|moins|etait|\p{L}*day|lunes|martes|miercoles|jueves|viernes|sabado|domingo|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/u;
const turns = (t) => words(t).filter((w) => TURNS.test(w)).sort().join(' ');
export function sameThing(oldText, newText, people = 0) {
  if (bare(oldText) === bare(newText)) return true;
  const a = stems(oldText), b = stems(newText);
  if (b.length < 2 || b.length < a.length * 0.7 || !b.every((s) => a.includes(s)) || turns(oldText) !== turns(newText)) return false;
  return people < 2 || a.filter((s) => b.includes(s)).join() === b.join(); // "Ana owes Luis" is not "Luis owes Ana"
}

// Does a text tell of this memory? texts: the memory and its earlier versions. Two of its subject words, or its one; a memory of common words only
// has none, and then only its whole text counts: "none of nothing" would be every entry and every message.
export function tellsOf(texts, cues = []) {
  const about = stems([...texts, ...cues].join(' ')), whole = texts.map(bare).filter(Boolean);
  return (text) => {
    if (!about.length) return whole.some((w) => ` ${bare(text)} `.includes(` ${w} `));
    const says = new Set(stems(text));
    return about.filter((s) => says.has(s)).length >= Math.min(2, about.length);
  };
}

export function createStore({ dataDir, now = () => new Date(), onChange = () => {}, log = () => {} }) {
  const dir = path.join(dataDir, 'memory');
  const old = path.join(dataDir, 'memory.json'); // the notes from before
  const file = (n) => path.join(dir, `${n}.json`);
  const iso = () => now().toISOString();
  fs.mkdirSync(dir, { recursive: true });

  const aside = (n) => fs.copyFileSync(file(n), path.join(dir, `${n}.damaged-${+now()}.json`));
  // Only a file that is not there is an empty one. One that cannot be read (locked) throws: starting empty would write over it.
  function load(n, empty, ok) {
    let raw;
    try { raw = fs.readFileSync(file(n), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty; throw e; }
    try { const j = JSON.parse(raw.replace(/^\uFEFF/, '')); if (ok(j)) return j; } catch { /* damaged */ } // some editors put a mark in front
    aside(n);
    return empty;
  }
  function loadList(n, make) {
    const raw = load(n, [], Array.isArray);
    const good = raw.map(make).filter(Boolean);
    if (good.length < raw.length) aside(n);
    return good;
  }
  const okId = (x) => x && typeof x === 'object' && typeof x.id === 'string' && typeof x.text === 'string';
  let items = loadList('items', (i) => (okId(i) && KINDS.includes(i.kind) ? clean(i, iso()) : null));
  let episodes = loadList('episodes', (e) => (okId(e) ? cleanEpisode(e) : null));
  const blank = () => ({ story: { at: null, lines: [] }, forgotten: { refs: [], texts: [] }, cursors: {}, settings: { learn: true, forward: true }, meta: {}, tookOver: false });
  // Without the file or its spare, on a memory that was in use: the switches and the marks are unknown. So he does not learn until he is told to,
  // and nothing said until now is learned (the chats would all be read again).
  const whole = (j) => !!j && typeof j.settings === 'object' && Array.isArray(j.forgotten?.refs) && Array.isArray(j.forgotten?.texts);
  function loadState() {
    const inUse = ['state', 'state.backup', 'items', 'episodes'].some((n) => fs.existsSync(file(n)));
    const main = load('state', null, whole);
    if (main) return { ...blank(), ...main };
    const spare = load('state.backup', null, whole);
    if (!spare && !inUse) return blank();
    log(spare ? 'memory: state.json is damaged or gone, its spare copy is used' : 'memory: state.json and its spare are damaged or gone; learning is off');
    const next = spare ? { ...blank(), ...spare } : { ...blank(), tookOver: true, settings: { learn: false, forward: false }, forgotten: { refs: [], texts: [], before: iso() } };
    writeJsonAtomic(file('state'), next);
    writeJsonAtomic(file('state.backup'), next);
    return next;
  }
  let state = loadState();

  // Written first, then kept in memory: when the disk refuses, both stay as they were and the caller hears of it.
  const keepItems = (next) => { writeJsonAtomic(file('items'), next); items = next; };
  const keepEpisodes = (next) => { writeJsonAtomic(file('episodes'), next); episodes = next; };
  // The spare first, so it is never behind. Not for meta alone (the time of the last word, on every message): nothing is lost with that.
  const keepState = (patch) => { const next = { ...state, ...patch }; if (Object.keys(patch).some((k) => k !== 'meta')) writeJsonAtomic(file('state.backup'), next); writeJsonAtomic(file('state'), next); state = next; };
  const swap = (i) => keepItems(items.map((x) => (x.id === i.id ? i : x)));
  const show = (i) => ({ ...structuredClone(i), vivid: Math.round(vividOf(i, now()) * 1000) / 1000 });
  const find = (id) => items.find((i) => i.id === id);
  const noItem = { error: 'no such memory' };
  const kept = { error: 'the user keeps this one himself' };
  const gone = { error: 'the user had this forgotten' };

  // before: when he had everything forgotten. All he said until then counts as forgotten, read or not, in every chat; a message without a readable time too.
  const saidBefore = (ts) => !!state.forgotten.before && !(Date.parse(ts) > Date.parse(state.forgotten.before));
  const forgottenHas = ({ text, sources } = {}) => (!!text && state.forgotten.texts.includes(hashOf(text))) || arr(sources).some((s) => s && (saidBefore(s.ts) || state.forgotten.refs.includes(refOf(s))));
  const forget = (texts, sources) => ({
    ...state.forgotten,
    refs: [...new Set([...state.forgotten.refs, ...sources.map(refOf)])].slice(-MOST.forgotten), texts: [...new Set([...state.forgotten.texts, ...texts.map(hashOf)])].slice(-MOST.forgotten),
  });
  const storyWithout = (id) => ({ ...state.story, lines: state.story.lines.filter((l) => !l.from.includes(id)) });
  const used = (i) => ({ ...i, state: i.state === 'archived' ? 'live' : i.state, lastUsed: iso(), ...(i.lastUsed?.slice(0, 10) === iso().slice(0, 10) ? {} : { uses: i.uses + 1, strength: Math.min(1, i.strength + USE_GAIN) }) });

  const store = {
    items: ({ kind, state: st } = {}) => items.filter((i) => (!kind || i.kind === kind) && (!st || i.state === st)).map(show),
    item: (id) => { const i = find(id); return i ? show(i) : null; },
    episodes: ({ convId } = {}) => structuredClone(episodes.filter((e) => !convId || e.convId === convId)),
    story: () => structuredClone(state.story),
    forgottenHas,

    put(p) {
      if (!p || !KINDS.includes(p.kind)) return { error: `kind must be one of ${KINDS.join(', ')}` };
      const i = clean({ ...p, id: newId('m-').slice(0, 14), uses: 0, lastUsed: null, created: iso(), was: [], state: 'live', asked: null }, iso());
      if (!i.text) return { error: 'nothing to remember' };
      if (holdsSecret(p.text, i.ask, i.cues, i.people, arr(p.sources).map((s) => s?.quote))) return NO_SECRETS; // the whole text, not only the part that is kept
      if (i.by !== 'user' && !state.settings.learn) return { error: 'learning is turned off' };
      if (i.by !== 'user' && forgottenHas({ text: i.text, sources: p.sources })) return gone;
      if (isDelicate(i.text)) i.sensitive = true; // whatever the model said
      // what he writes himself is only there already in the same words: "has the job" must not count as said by "left the job"
      const twin = items.find((x) => x.kind === i.kind && (x.kind !== 'thread' || !x.at || !i.at || x.at === i.at) && (i.by === 'user' ? bare(x.text) === bare(i.text) : sameThing(x.text, i.text, new Set([...x.people, ...i.people]).size)));
      if (twin) {
        const n = { ...used(twin), state: 'live', cues: lines([...twin.cues, ...i.cues], MOST.cues, MOST.cue), people: lines([...twin.people, ...i.people], MOST.people, 60), sources: joinSources(twin.sources, i.sources), at: twin.at ?? i.at, until: i.until ?? twin.until,
          strength: Math.max(i.strength, used(twin).strength), sure: i.sure === 'told' ? 'told' : twin.sure, sensitive: twin.sensitive || i.sensitive, pinned: twin.pinned || i.pinned, by: i.by === 'user' ? 'user' : twin.by };
        swap(n);
        onChange();
        return { ...show(n), repeated: true };
      }
      keepItems([...items, i]);
      onChange();
      return show(i);
    },

    change(id, patch, { by = 'jarvis' } = {}) {
      const i = find(id);
      if (!i) return noItem;
      const p = Object.fromEntries(['text', 'kind', 'cues', 'people', 'at', 'until', 'strength', 'sure', 'sensitive', 'sources', 'pinned', 'state', 'ask', 'asked'].filter((k) => patch?.[k] !== undefined).map((k) => [k, patch[k]]));
      if (p.kind && !KINDS.includes(p.kind)) return { error: 'no such kind' };
      const n = clean({ ...i, ...p }, i.created);
      if (!n.text) return { error: 'a memory needs a text' };
      const reworded = n.text !== i.text;
      if (by !== 'user' && forever(i) && (reworded || n.kind !== i.kind || n.pinned !== i.pinned || (n.state !== i.state && !(i.kind === 'thread' && n.state === 'done')))) return kept;
      if (holdsSecret(p.text, n.ask, n.cues, n.people, n.sources.map((s) => s.quote))) return NO_SECRETS;
      if (reworded && by !== 'user' && forgottenHas({ text: n.text })) return gone;
      if (reworded) {
        n.was = [...i.was, { text: i.text, until: iso() }].slice(-MOST.was);
        if (by === 'user') Object.assign(n, { by: 'user', sure: 'told', strength: Math.max(n.strength, 0.9) });
        if (isDelicate(n.text) && p.sensitive !== false) n.sensitive = true;
      }
      if (by === 'user' && i.state !== 'live' && n.state === 'live') n.lastUsed = iso(); // "Keep it in mind": fresh, or it fades again this night
      swap(n);
      if (by === 'user' && (reworded || n.state !== 'live')) keepState({ story: storyWithout(id) }); // until the night rewrites it
      onChange();
      return show(n);
    },

    // Two memories that are one: the second goes into the first and leaves no tombstone. replace: the second is the newer truth.
    absorb(keepId, dropId, { replace = false } = {}) {
      const k = find(keepId), d = find(dropId);
      if (!k || !d || k === d) return noItem;
      if (forever(d) || (replace && forever(k))) return kept;
      const n = clean({ ...k, cues: [...k.cues, ...d.cues], people: [...k.people, ...d.people], sources: joinSources(k.sources, d.sources), strength: Math.max(k.strength, d.strength), uses: k.uses + d.uses, sensitive: k.sensitive || d.sensitive,
        lastUsed: [k.lastUsed, d.lastUsed].filter(Boolean).sort().at(-1) ?? null, ...(replace ? { text: d.text, at: d.at, until: d.until, sure: d.sure, was: [...k.was, ...d.was, { text: k.text, until: iso() }] } : {}) }, k.created);
      keepItems(items.filter((x) => x !== d).map((x) => (x === k ? n : x)));
      keepState({ story: { ...state.story, lines: state.story.lines.map((l) => ({ ...l, from: [...new Set(l.from.map((f) => (f === dropId ? keepId : f)))] })) } });
      onChange();
      return show(n);
    },

    // Really gone: the item, its earlier versions, its story lines, the old note it came from, and the diary entries of its chats that tell of it.
    // What stays is a mark that says "not this again"; the recall tool passes over the messages marked (recall.js).
    // asked: the messages in which he asked for it, marked like the ones it was learned from.
    remove(id, { asked = [] } = {}) {
      const i = find(id);
      if (!i) return noItem;
      const texts = [i.text, ...i.was.map((w) => w.text)], same = new Set(texts.map(bare));
      const tells = tellsOf(texts, i.cues), marked = [...i.sources, ...sourcesOf(asked)], from = new Set(marked.map((s) => s.convId));
      const entries = episodes.filter((e) => from.has(e.convId) && tells([e.title, e.text, ...e.cues, ...e.open].join(' ')));
      keepState({ story: storyWithout(id), forgotten: forget([...texts, ...entries.map((e) => e.text)], marked) });
      keepItems(items.filter((x) => x !== i));
      if (entries.length) keepEpisodes(episodes.filter((e) => !entries.includes(e)));
      const notes = readJson(old);
      if (Array.isArray(notes) && notes.some((n) => same.has(bare(n?.text)))) writeJsonAtomic(old, notes.filter((n) => !same.has(bare(n?.text))));
      onChange();
      return { forgotten: i.text };
    },

    // With the id of an entry it replaces that one. A deleted entry is not taken back in the same words.
    putEpisode(e) {
      if (!e || typeof e.convId !== 'string') return { error: 'a diary entry needs its chat' };
      const n = cleanEpisode({ ...e, id: typeof e.id === 'string' ? e.id : newId('e-').slice(0, 14) });
      if (!n.text) return { error: 'an empty diary entry' };
      if (holdsSecret(e.text, n.title, n.open, n.cues)) return NO_SECRETS;
      if (forgottenHas({ text: n.text })) return gone;
      if (isDelicate(n.text)) n.sensitive = true;
      keepEpisodes(episodes.some((x) => x.id === n.id) ? episodes.map((x) => (x.id === n.id ? n : x)) : [...episodes, n]);
      onChange();
      return structuredClone(n);
    },
    removeEpisode(id) {
      const e = episodes.find((x) => x.id === id);
      if (!e) return { error: 'no such diary entry' };
      keepState({ forgotten: forget([e.text], []) });
      keepEpisodes(episodes.filter((x) => x !== e));
      onChange();
      return { forgotten: e.title || e.text };
    },

    setStory(next) {
      let left = MOST.story;
      const good = arr(next).filter((l) => l && ['who', 'now', 'us'].includes(l.part)).map((l) => ({ part: l.part, text: line(l.text, 400), from: arr(l.from).filter((id) => find(id)?.state === 'live') }))
        .filter((l) => l.text && l.from.length && !secretIn(l.text) && (left -= l.text.length + 1) >= 0);
      keepState({ story: { at: iso(), lines: good } });
      onChange();
      return store.story();
    },
    // It came to mind: fresh again. Does not tell the interface, nothing it shows has changed.
    touch(ids) {
      const hit = new Set(arr(ids).filter(find));
      if (hit.size) keepItems(items.map((i) => (hit.has(i.id) ? used(i) : i)));
    },
    fade() {
      const t = now(), faded = new Set(items.filter((i) => i.state === 'live' && !forever(i) && vividOf(i, t) < FLOOR));
      if (faded.size) { keepItems(items.map((i) => (faded.has(i) ? { ...i, state: 'archived' } : i))); onChange(); }
      return { archived: faded.size };
    },
    // Everything he knows, files set aside included, and everything said up to now that he has not read yet (`before`).
    // How far each chat was read stays. keeper.forgetAll() calls this: it also stops what is being learned at this moment.
    clear() {
      const forgotten = forget([...items.flatMap((i) => [i.text, ...i.was.map((w) => w.text)]), ...episodes.map((e) => e.text)], items.flatMap((i) => i.sources));
      for (const f of fs.readdirSync(dir)) if (/\.(?:damaged-\d+\.json|tmp)$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
      fs.rmSync(old, { force: true });
      keepState({ ...blank(), forgotten: { ...forgotten, before: iso() }, cursors: state.cursors, settings: state.settings, tookOver: true });
      keepItems([]);
      keepEpisodes([]);
      onChange();
    },

    cursor: (convId) => (Object.hasOwn(state.cursors, convId) ? state.cursors[convId] : 0),
    setCursor(convId, n) { keepState({ cursors: { ...state.cursors, [convId]: n } }); },
    settings: () => ({ ...state.settings }),
    setSettings(patch) {
      const s = { ...state.settings };
      for (const k of ['learn', 'forward']) if (typeof patch?.[k] === 'boolean') s[k] = patch[k];
      keepState({ settings: s });
      onChange();
      return { ...s };
    },
    meta: () => structuredClone(state.meta),
    setMeta(patch) { keepState({ meta: Object.fromEntries(Object.entries({ ...state.meta, ...patch }).filter(([, v]) => v !== null && v !== undefined)) }); return store.meta(); },
  };

  if (!state.tookOver) {
    for (const n of arr(readJson(old))) if (typeof n?.text === 'string') { const r = store.put({ kind: 'fact', text: n.text, by: 'user' }); if (r.id && !r.repeated && toDate(n.at)) swap({ ...find(r.id), created: n.at }); }
    keepState({ tookOver: true });
  }
  return store;
}
