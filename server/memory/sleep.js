// Remembering, second half: the night. Every step is a small request of its own with its own mark in store.meta(), so a night that is
// interrupted goes on where it was: `seen` (which notes were already compared), `night.steps` (what is left to do). What the model says is
// checked against the notes it was given. A night with nothing new asks the model nothing. Notes made or edited by the user are never
// changed, merged away or reworded here.
import { readPhrase } from './phrases.js';
import { sha256, wrapUntrusted } from '../../shared/util.js';
import { COMPARE, THREADS, PATTERNS, story as storyPart } from './keeper-prompts.js';
import { isKin, stems } from './text.js';
import { cuesOf, flat, isSensitive, line, localDate, longDate, num } from './settle.js';

const PARTS = { who: { kinds: ['fact', 'person', 'pattern'], chars: 800 }, now: { kinds: ['thread', 'fact', 'person'], chars: 500 }, us: { kinds: ['habit', 'own', 'joke'], chars: 500 } };
const FEW = 6; // this many notes need no summary: they are the summary
const THREAD_OVER = 14; // days after its day a thread is over by itself
const LOOK_BACK = 60; // days of diary read for patterns

const mark = (it) => sha256(`${it.text}|${it.at}`).slice(0, 8);
const newest = (it) => it.sources.reduce((t, s) => (s.ts > t ? s.ts : t), '');
const numbered = (list, show) => list.map((x, i) => `[${i + 1}] ${show(x)}`).join('\n');
const pick = (list, n) => (Number.isInteger(n) ? list[n - 1] ?? null : null);

// How much two notes have in common, by their words: only near ones are worth a question.
const COMMON = new Set('with that this from have has his her their who and the for not does wants likes prefers said into about when what'.split(' '));
export const wordsOf = (it) => new Set(flat(`${it.text} ${it.cues.join(' ')} ${it.people.join(' ')}`).split(' ').filter((w) => w.length > 3 && !COMMON.has(w)));
export function near(it, others, max = 5) {
  const mine = wordsOf(it);
  const group = (k) => (k === 'person' ? 'fact' : k);
  return others.filter((o) => o.id !== it.id && group(o.kind) === group(it.kind)).map((o) => ({ o, n: [...wordsOf(o)].filter((w) => mine.has(w)).length }))
    .filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.o);
}

// What must not get lost when two notes become one: names, numbers, the day, and every word that says something ("loves volcanoes").
const details = (it) => new Set([...(it.text.match(/\d+|(?<=\s)\p{Lu}[\p{L}'-]+/gu) ?? []).map(flat), ...(it.at ? [it.at] : [])]);
const covers = (a, b) => { const [d, w] = [details(a), new Set(stems(`${a.text} ${a.cues.join(' ')}`))]; const said = stems(b.text); return said.length > 0 /* of common words only, nothing shows that a says it too */ && [...details(b)].every((x) => d.has(x)) && said.every((x) => w.has(x)); };

// A note that tells of somebody else, or is only a guess, stands by itself in the story: joined with his own notes, "is in the last year of school"
// would become the brother's.
const apart = (it) => it.kind === 'person' || it.kind === 'pattern' || it.people.length > 0 || stems(it.text).some(isKin);

// "Often discusses fencing": what he talks about is no habit of his.
const TOPIC = /^(?:seems to|often) (?:\w+ly )?(?:discuss|mention|ask|talk|speak|interact|use|request|seek|inquire|enquire|engage|focus|refer|bring up|need help|look for|want|show interest|be interested)/i;

export function createSleep({ store, ask, timezone, now, log, learning }) {
  const today = () => localDate(now(), timezone);
  const live = (kind) => store.items({ ...(kind ? { kind } : {}), state: 'live' }).filter((it) => !readPhrase(it)); // his own phrases stay word for word (phrases.js)
  const fixed = (it) => it.by === 'user' || it.pinned;
  const seen = () => store.meta().seen ?? {};
  const see = (it) => store.setMeta({ seen: { ...seen(), [it.id]: mark(it) } });
  const fresh = () => { const s = seen(); return live().filter((it) => s[it.id] !== mark(it)); };
  const freshDays = () => { const s = store.meta().seenDays ?? {}; return store.episodes().filter((e) => s[e.id] !== e.to); };

  // Is a new note the same as one he has, or does it take its place? The old text stays in was[].
  async function compare() {
    for (let it; (it = fresh()[0]);) {
      if (!learning()) return;
      const old = near(it, live().filter((o) => seen()[o.id]));
      if (old.length) {
        const a = await ask(COMPARE, `NEW:\n${wrapUntrusted('note', it.text)}\nOLD:\n${wrapUntrusted('notes', numbered(old, (o) => o.text))}`);
        const other = pick(old, a?.number);
        if (other && store.item(it.id) && store.item(other.id)) join(it, other, a.relation); // either may have been forgotten meanwhile
      }
      const after = store.item(it.id);
      if (after) see(after);
    }
  }
  function join(it, other, relation) {
    let keep; let drop;
    if (relation === 'same') {
      // the one that says everything the other does stays; when neither does, both do
      const [a, b] = [covers(it, other), covers(other, it)];
      if (!a && !b) return;
      [keep, drop] = a && (!b || fixed(it) || (!fixed(other) && it.text.length > other.text.length)) ? [it, other] : [other, it];
    } else if (relation === 'changed') [drop, keep] = newest(it) >= newest(other) ? [it, other] : [other, it]; // what he said last holds, not what was learned last
    // the day of the older one had already come: an exam and then its result, no change of plan
    if (relation === 'changed' && keep.kind === 'thread' && keep.at && keep.at <= localDate(newest(drop), timezone)) return;
    if (!keep || fixed(drop) || (relation === 'changed' && fixed(keep))) return; // his own note stands beside it; he settles that himself
    const r = store.absorb(keep.id, drop.id, { replace: relation === 'changed' });
    if (!r.error) see(r);
  }

  // Threads: over by their date, or because a later diary entry says so.
  async function threads() {
    const days = num(today());
    // one he brought back after it was over stays: its last use is that late
    const back = (t) => !!t.lastUsed && num(localDate(t.lastUsed, timezone)) - num(t.at) > THREAD_OVER;
    for (const t of live('thread')) if (t.at && days - num(t.at) > THREAD_OVER && !back(t)) store.change(t.id, { state: 'done' }, { by: 'jarvis' });
    const open = live('thread').filter((t) => t.sources.length).slice(0, 20);
    const since = open.reduce((a, t) => (newest(t) < a ? newest(t) : a), '9');
    const later = freshDays().filter((e) => e.to > since).slice(-20);
    if (!open.length || !later.length) return;
    const a = await ask(THREADS, `THREADS:\n${wrapUntrusted('threads', numbered(open, (t) => t.text))}\nDIARY:\n${wrapUntrusted('diary', numbered(later, (e) => `${longDate(localDate(e.to, timezone))}: ${e.text}`), { max: 14_000 })}`);
    for (const x of Array.isArray(a?.over) ? a.over : []) {
      const [t, e] = [pick(open, x?.thread), pick(later, x?.entry)];
      if (!t || !e || e.to <= newest(t) || !store.item(t.id)) continue;
      const day = wordsOf({ text: `${e.title} ${e.text}`, cues: e.cues, people: e.people });
      if ([...wordsOf(t)].some((w) => day.has(w))) store.change(t.id, { state: 'done' }, { by: 'jarvis' }); // the entry is at least about the same thing
    }
  }

  async function patterns() {
    if (!freshDays().length) return;
    const from = num(today()) - LOOK_BACK;
    const day = (e) => localDate(e.from, timezone);
    const diary = store.episodes().filter((e) => num(day(e)) >= from).sort((a, b) => a.from.localeCompare(b.from)).slice(-60);
    if (new Set(diary.map(day)).size < 3) return;
    const known = live('pattern');
    const show = (e) => `${new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(e.from))}: ${line(e.text, 240)}${e.mood ? ` Seemed ${e.mood}.` : ''}`;
    const a = await ask(PATTERNS, `DIARY:\n${wrapUntrusted('diary', numbered(diary, show), { max: 20_000 })}\nKNOWN:\n${wrapUntrusted('patterns', known.map((p) => `- ${p.text}`).join('\n') || '(none)')}`);
    for (const x of Array.isArray(a?.patterns) ? a.patterns : []) {
      const of = [...new Set(Array.isArray(x?.entries) ? x.entries : [])].map((n) => pick(diary, n)).filter(Boolean);
      const text = line(x?.text, 200);
      if (new Set(of.map(day)).size < 3 || !/^(?:seems to|often)\b/i.test(text) || TOPIC.test(text)) continue;
      const it = { kind: 'pattern', text, cues: cuesOf(x), people: [], at: null, until: null, strength: 0.4, sure: 'guess', sensitive: of.some((e) => e.sensitive) || isSensitive(text), sources: of.slice(-6).map((e) => ({ convId: e.convId, ts: e.from, quote: e.title })), by: 'jarvis' };
      if (!near(it, known).length && !store.forgottenHas({ text, sources: it.sources })) store.put(it);
    }
  }

  // What is always in mind, one part at a time. Few notes stand as they are; many are put together by the model, and a line it cannot
  // show the notes for, or with a number that is in none of them, is dropped.
  async function story(part) {
    const { kinds, chars } = PARTS[part];
    const day = today();
    const isNow = (it) => it.kind === 'thread' || !!it.until;
    const all = live().filter((it) => kinds.includes(it.kind) && !it.sensitive && !(it.until && it.until < day) && !(it.kind === 'thread' && it.at && it.at < day) && (part === 'us' || isNow(it) === (part === 'now')));
    all.sort((a, b) => (!!b.pinned - !!a.pinned) || (part === 'now' ? String(a.at ?? '9').localeCompare(String(b.at ?? '9')) : (b.vivid ?? b.strength) - (a.vivid ?? a.strength)));
    const own = all.filter(fixed);
    const others = all.filter((it) => !fixed(it) && apart(it)).slice(0, 12);
    const rest = all.filter((it) => !fixed(it) && !apart(it)).slice(0, 40);
    const asIs = (list) => list.map((it) => ({ part, text: it.text, from: [it.id] }));
    const lines = asIs(own);
    if (rest.length <= FEW) lines.push(...asIs(rest));
    else {
      const room = Math.max(200, chars - own.reduce((n, it) => n + it.text.length, 0) - Math.min(chars / 2, others.reduce((n, it) => n + it.text.length + 1, 0)));
      const a = await ask(storyPart(part, room), `NOTES:\n${wrapUntrusted('notes', numbered(rest, (it) => it.text), { max: 14_000 })}`);
      const made = (Array.isArray(a?.lines) ? a.lines : []).map((x) => {
        const from = [...new Set(Array.isArray(x?.from) ? x.from : [])].map((n) => pick(rest, n)).filter(Boolean);
        const text = line(x?.text, 300);
        const given = new Set(from.flatMap((it) => it.text.match(/\d+/g) ?? []));
        return text && from.length && (text.match(/\d+/g) ?? []).every((d) => given.has(d)) ? { part, text, from: from.map((it) => it.id) } : null;
      }).filter(Boolean);
      lines.push(...(made.length ? made : asIs(rest)));
    }
    lines.push(...asIs(others));
    let left = chars;
    const kept = lines.filter((l) => l.text.length < left && (left -= l.text.length + 1) >= 0);
    const order = Object.keys(PARTS);
    store.setStory([...store.story().lines.filter((l) => l.part !== part), ...kept].sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part)));
  }

  const STEPS = { fade: () => { store.fade(); }, compare, threads, patterns, who: () => story('who'), now: () => story('now'), us: () => story('us') };

  /** One night, or the rest of one. True when it is over. */
  async function sleep() {
    if (!learning()) return false;
    let night = store.meta().night;
    if (!night?.steps?.length) {
      const news = fresh().length || freshDays().length;
      night = { steps: news ? Object.keys(STEPS) : ['fade'], days: Object.fromEntries(store.episodes().map((e) => [e.id, e.to])) };
      store.setMeta({ night });
    }
    while (night.steps.length) {
      await STEPS[night.steps[0]]?.();
      if (!learning()) return false;
      night = { ...night, steps: night.steps.slice(1) };
      store.setMeta({ night });
    }
    // the notes and days this night has dealt with; a note that came in meanwhile is not among them, one that was forgotten or faded drops out
    const done = live().filter((it) => seen()[it.id] || it.kind === 'pattern').map((it) => [it.id, seen()[it.id] ?? mark(it)]);
    store.setMeta({ night: null, seen: Object.fromEntries(done), seenDays: night.days, lastSleep: new Date(now()).toISOString(), sleptOn: today() });
    log('memory: the night is done');
    return true;
  }
  return { sleep };
}
