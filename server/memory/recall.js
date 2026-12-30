// What comes to mind. Plain code, no model: the cue words were written when the memory was made (docs/memory-design.md).
// forTurn: the few memories that belong to this message, nothing most of the time. search: the recall tool. always: what is always in mind.
// greetingThread: the one thing to come back to in the greeting.
import { thinkNeed, messageKind } from '../../shared/think-need.js';
import { isTainted, stateOf } from '../core/taint.js';
import { readPhrase } from './phrases.js';
import { plain, ownWords, noBlocks, words, stem, stems, commonWord, isKin, isDelicate, isBadNews, isFirstPerson, whenOf, toDate, ymd, langOf, finder } from './text.js';

const DAY = 86400000;
const MOST = { memories: 4, spoken: 2, chars: 700, always: 1800, before: 900 };
const JOKE_REST = 5; // days
// How much each kind of hit counts, and how much a memory needs to come up. A vivid memory needs one good cue, a faded one two.
const CUE = 1, CUE_PART = 0.8, CUE_HALF = 0.5; // a cue of one word; a word of a longer cue said in full; of one said in part
const WHO = 1.2, NAMED = 0.9; //                  someone in the message: the memory about him, or one he is only part of
const TEXT = 0.4, TEXT_ALONE = 0.6, TEXT_MOST = 1.2; // a word of the text itself; the same for a memory without cues (a note by hand)
const SOON = 0.4; //                              a thread whose day is near
const THRESHOLD = 0.8;
const ENTRY = 1.6; //                             a diary entry needs two cues
const LINGER = 3; //                              for so many messages after it came up a memory stays in mind by itself
const LONG = 12; //                               a message with more subject words than this needs more, they all hit something

// "tell me about Marta" is an action for think-need.js but a question here
const ASKS = /(?:^|[ ,.])(?:tell me|give me|(?:find|suggest|recommend|pick) (?:me )?(?:an?|some)|buscame una?|recomiendame|trouve-moi une?|conseille-moi|remind me (?:what|who|when|where|how|why)|(?:do you )?remember (?:what|who|when|where|how|the|my|that)|dime|dame|cuentame|recuerdame (?:que|quien|cuando|donde|como)|(?:te )?(?:acuerdas|recuerdas)|dis-moi|donne-moi|raconte-moi|rappelle-moi (?:ce|qui|quand|ou|comment)|tu te (?:souviens|rappelles))(?![\p{L}])/u;
// A question about the world, not about him: one word in common with a memory is chance ("what food do penguins eat")
const WORLD = /^[¿¡ ]*(?:hey |ok )?(?:jarvis[, ]+)?(?:what|which|why|explain|how (?:does|do|did|many|much)|que|cual(?:es)?|por que|explica|explicame|quels?|quelles?|pourquoi|qu'est-ce|explique|explique-moi)\b/;
// "when was my driving test": he asks for the memory itself, so it need not be vivid, and a thread that is over counts too
const ASKS_OWN = /^[¿¡ ]*(?:hey |ok )?(?:jarvis[, ]+)?(?:(?:when|where|who|what|which)(?:'s| is| was| are| were| did)|(?:cuando|donde|quien|cual|como) (?:es|era|fue|esta|estaba|se llama(?:ba)?|tuve|tengo)|(?:quand|ou|qui|quel(?:le)?|comment) (?:est|etait|a eu|s'appel(?:le|ait)|c'etait))(?![\p{L}])/u;
const PLANS = /\b(?:do i have|have i got|(?:what's|what is|what do i have|anything) .*(?:on|planned|coming up)|am i (?:free|busy)|my (?:plans|schedule)|que tengo|tengo algo|estoy libre|mis planes|qu'est-ce que j'ai|j'ai quoi|suis-je libre|mes plans)\b/;
// Names that are also words: only with a capital inside a sentence
const WORD_NAMES = new Set('will may mark rose grace hope joy art bill sol mar paz luz rosa pilar angel dolores claire aime marine pierre june april summer faith dawn max ray victor'.split(' '));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayName = (v, now) => { const d = toDate(v); return !d ? '' : ymd(d) === ymd(now) ? 'today' : ymd(d) === ymd(new Date(+now - DAY)) ? 'yesterday' : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`; };
const toldAt = (i) => i.sources.at(-1)?.ts ?? i.created;

export function createRecall({ store, conversations = null, now = () => new Date() }) {
  // chat -> { n: its messages so far, in: Map(id -> the message it last came with) }. What came to mind is in no stored message, so this is all that
  // tells what he still has in mind. ponytail: in memory only; after a restart he has to be put in mind of it again.
  const given = new Map();
  const index = new Map(); // id -> what a memory can be recognised by, kept until its words change

  function lookOf(m) {
    const key = JSON.stringify([m.text, m.cues, m.people]);
    const had = index.get(m.id);
    if (had?.key === key) return had;
    const names = new Set(m.people.flatMap(words).filter((w) => w.length > 2 && !isKin(stem(w)) && (!commonWord(w) || WORD_NAMES.has(w))));
    const kin = new Set(m.people.flatMap(words).map(stem).filter(isKin));
    const nameStems = new Set([...names].map(stem));
    const look = { key, names, kin, nameStems, cues: m.cues.map(stems).filter((c) => c.length), text: new Set(stems(m.text)), capitals: new Set((m.text.match(/(?<=\S\s)\p{Lu}[\p{L}]+/gu) ?? []).flatMap(stems)) };
    index.set(m.id, look);
    return look;
  }

  function readMessage(text) {
    const own = ownWords(text), t = plain(own), all = new Set(words(own));
    const marked = new Set((own.match(/(?<=[\p{L},]\s)\p{Lu}\p{L}+/gu) ?? []).flatMap(words));
    return { own, t, about: new Set(stems(own)), named: (n) => all.has(n) && (!WORD_NAMES.has(n) || marked.has(n)), when: whenOf(own, now(), { ahead: true }) };
  }

  // How much this message is about this memory: { score, subjects (hits that are not people), person }
  function match(m, q) {
    const look = lookOf(m), hits = new Map(), cueless = !look.cues.length;
    let person = [...look.names].some(q.named) || [...look.kin].some((k) => q.about.has(k));
    const add = (s, w) => { if (isKin(s)) person = true; else if (!look.nameStems.has(s)) hits.set(s, Math.max(hits.get(s) ?? 0, w)); };
    for (const cue of look.cues) {
      const hit = cue.filter((s) => q.about.has(s));
      for (const s of hit) add(s, cue.length === 1 ? CUE : hit.length === cue.length ? CUE_PART : CUE_HALF);
    }
    let inText = 0;
    for (const s of look.text) if (q.about.has(s) && !hits.has(s) && !look.nameStems.has(s) && (cueless || !isKin(s))) { if (isKin(s)) person = true; else { inText += cueless ? (look.capitals.has(s) ? CUE : TEXT_ALONE) : TEXT; hits.set(s, 0); } }
    let score = [...hits.values()].reduce((a, b) => a + b, 0) + Math.min(TEXT_MOST, inText) + (person ? (m.kind === 'person' || cueless ? WHO : NAMED) : 0);
    const at = m.kind === 'thread' ? toDate(m.at) : null;
    if (at && q.when && at >= q.when.from && at < q.when.to && (score || PLANS.test(q.t))) score += score ? SOON : WHO;
    else if (at && score && Math.abs(at - now()) < 3 * DAY) score += SOON;
    return { score, subjects: hits.size, person, hasPeople: look.names.size + look.kin.size > 0 };
  }
  // A delicate memory only when he speaks of the matter himself: the subject in his message, and it is about that person or about him.
  const clearlyAbout = (m, r, q) => r.subjects > 0 && (r.person || (!r.hasPeople && isFirstPerson(q.own))) && (isDelicate(q.own) || r.subjects > 1);

  function say(m) {
    const t = now(), at = toldAt(m), until = toDate(m.until);
    const old = m.sure === 'old' || (until && +until + DAY <= +t);
    const how = m.kind === 'joke' ? 'a shared joke' : m.kind === 'own' ? `your own words, ${dayName(at, t)}` : m.kind === 'thread' && m.at ? `due ${dayName(m.at, t)}` : old ? `may no longer hold, from ${dayName(at, t)}` : m.sure === 'guess' ? 'you believe so, not certain' : `he said so, ${dayName(at, t)}`;
    const before = m.was?.at(-1);
    return `- ${m.text} (${how}${before ? `; until ${dayName(before.until, t)}: ${before.text}` : ''})`;
  }
  const sayEntry = (e) => `- ${dayName(e.to ?? e.from, now()) || 'Earlier'}, from your diary (your summary, not his words): ${e.text}`;

  function forTurn({ text, convId = '', kind, need, voice = false, tainted = false, locked = false } = {}) {
    const nothing = { ids: [], text: '' };
    const chat = given.get(convId) ?? { n: 0, in: new Map() };
    chat.n += 1;
    given.set(convId, chat);
    const q = readMessage(text);
    const k = kind ?? messageKind(q.own);
    if (!q.t || k === 'danger') return nothing;
    if (k === 'chat' || ((need ?? thinkNeed(q.own)) === 'none' && k !== 'fact' && k !== 'serious' && k !== 'counsel' && !ASKS.test(q.t))) return nothing; // small talk, a plain command
    const world = WORLD.test(q.t) && !isFirstPerson(q.own);
    const direct = ASKS_OWN.test(q.t) && isFirstPerson(q.own);
    const bad = k === 'serious' || k === 'counsel' || isBadNews(q.own);
    const bar = THRESHOLD * (1 + 0.35 * Math.log2(Math.max(1, q.about.size / LONG)));
    const had = chat.in;
    const live = store.items().filter((m) => !readPhrase(m) /* said, not brought to mind */ && (m.state === 'live' || (direct && m.state === 'done')) && !(locked && ['thread', 'own', 'joke'].includes(m.kind)) && !(m.sources.length && m.sources.every((s) => s.convId === convId))); // what he said in this very chat is still there
    const may = (m, r) => (!world || r.person || r.subjects !== 1) && (!m.sensitive || (!tainted && clearlyAbout(m, r, q))) && (m.kind !== 'joke' || (!bad && now() - new Date(m.lastUsed ?? 0) >= JOKE_REST * DAY));
    const found = (!q.about.size && !q.when ? [] : live).map((m) => { const r = match(m, q); return { m, r, score: r.score * (direct ? 1 : 0.6 + 0.4 * m.vivid) }; }).filter(({ m, r, score }) => score >= bar && may(m, r)).sort((a, b) => b.score - a.score || b.m.vivid - a.m.vivid);
    const picked = found.slice(0, MOST.memories).map(({ m }) => ({ id: m.id, line: say(m) }));
    // one step on: something else about the same person
    const first = found.find((f) => f.r.person);
    if (first && found.length < MOST.memories) {
      const { names, kin } = lookOf(first.m);
      const beside = live.filter((m) => !m.sensitive && !['joke', 'thread'].includes(m.kind) && m.state === 'live' && m.vivid >= 0.4 && !found.some((f) => f.m.id === m.id) && ([...lookOf(m).names].some((n) => names.has(n) && (q.named(n) || names.size === 1)) || [...lookOf(m).kin].some((n) => kin.has(n) && q.about.has(n)))).sort((a, b) => b.vivid - a.vivid)[0];
      if (beside) picked.push({ id: beside.id, line: say(beside) });
    }
    // the diary is a summary: what he said himself always goes before it
    const entry = picked.length || locked || (!q.about.size && !q.when) ? null : store.episodes().filter((e) => e.convId !== convId).map((e) => { const m = { ...e, kind: 'episode' }; const r = match(m, q); return { m, r, score: r.score }; }).filter(({ m, r, score }) => score >= ENTRY * bar / THRESHOLD && r.subjects > 1 && may(m, r)).sort((a, b) => b.score - a.score)[0];
    if (entry) picked.push({ id: entry.m.id, line: sayEntry(entry.m) });

    // Like a person he does not lose it with the next sentence: "another one?" after a recipe for his sister is still about her. Not beside a
    // question about the world, and nothing delicate or funny: those need his word for them each time.
    if (!world) {
      const ago = (id) => chat.n - (had.get(id) ?? -Infinity);
      const still = live.filter((m) => ago(m.id) <= LINGER && !m.sensitive && m.kind !== 'joke' && !picked.some((p) => p.id === m.id)).sort((a, b) => ago(a.id) - ago(b.id));
      picked.push(...still.map((m) => ({ id: m.id, line: say(m), still: true })));
    }

    const out = [];
    let left = voice ? MOST.chars / 2 : MOST.chars;
    for (const p of picked) {
      if (had.has(p.id)) p.line += ' [in mind since before in this chat: go by it, do not tell him again]';
      if (out.length < (voice ? MOST.spoken : MOST.memories) && p.line.length + 1 <= left) { out.push(p); left -= p.line.length + 1; }
    }
    if (!out.length) return nothing;
    const ids = out.map((p) => p.id);
    const fresh = ids.filter((id) => !had.has(id)); // one chat makes a memory stronger once, however long it stays with one subject
    for (const p of out) if (!p.still) had.set(p.id, chat.n);
    if (fresh.length) try { store.touch(fresh); } catch { /* the disk refuses: the reply matters more than the wear of a memory */ }
    return { ids, text: out.map((p) => p.line).join('\n') };
  }

  // ---- the recall tool ----------------------------------------------------------------------------------------------------------
  // The words of old chats, read once and again only when a chat changed. Never a private chat, a tool's output, an attached file or
  // Claude Code's replies; in a tainted chat only what the user wrote.
  const chats = new Map(); // id -> { stamp, said: [{ role, ts, asked, raw, text }] }
  function saidInChats() {
    if (!conversations) return [];
    const rows = conversations.list();
    const ids = new Set(rows.map((r) => r.id));
    for (const id of chats.keys()) if (!ids.has(id)) chats.delete(id);
    for (const row of rows) {
      const stamp = `${row.updatedAt} ${row.messages}`;
      if (chats.get(row.id)?.stamp === stamp) continue;
      let c = null;
      try { c = (conversations.peek ?? conversations.get)(row.id); } catch { /* it cannot be read now: next time */ }
      if (!c) { chats.delete(row.id); continue; }
      const roles = c.private || row.private ? [] : isTainted(stateOf(c)) ? ['user'] : ['user', 'assistant'];
      let asked = null; // the message a reply belongs to
      const said = c.messages.map((m) => { if (m.role === 'user') asked = m.ts; return { ...m, asked }; }).filter((m) => roles.includes(m.role) && typeof m.content === 'string' && m.origin !== 'claude-code').map((m) => { const raw = (m.role === 'user' ? ownWords : noBlocks)(m.content).replace(/\s+/g, ' '); return { role: m.role, ts: m.ts, asked: m.asked, raw, text: plain(raw) }; }).filter((m) => m.text);
      chats.set(row.id, { stamp, said });
    }
    return [...chats].flatMap(([convId, c]) => c.said.map((m) => ({ ...m, convId })));
  }
  const cutAround = (raw, at) => { const from = Math.max(0, at - 80); return `${from ? '...' : ''}${raw.slice(from, from + 260)}${raw.length > from + 260 ? '...' : ''}`; };

  function search(query, { limit = 8, from = null, to = null } = {}) {
    const t = now(), said = whenOf(query, t);
    const lower = toDate(from) ?? said?.from ?? null;
    const upper = to ? (/^\d{4}-\d\d-\d\d$/.test(to) ? new Date(+toDate(to) + DAY - 1) : toDate(to)) : said && !from ? said.to : null; // a bare day counts whole
    const ahead = lower && lower > t; // "the exam next week": what was said about it was said before
    const inside = (v) => { const d = toDate(v); return !!d && (!lower || d >= lower) && (!upper || d < upper); };
    const about = stems(said ? said.rest : query);
    if (!about.length && !lower && !upper) return [];
    const docs = [];
    for (const i of store.items()) {
      if ((lower || upper) && ![toldAt(i), i.at, i.created].some(inside) && !(ahead && !i.at)) continue;
      docs.push({ type: 'memory', id: i.id, when: i.kind === 'thread' && i.at ? i.at : toldAt(i), sure: i.sure, vivid: i.vivid, raw: i.text, text: plain([i.text, ...i.cues, ...i.people, ...i.was.map((w) => w.text)].join(' ; ')), show: `${i.text}${i.was.length ? ` (before: ${i.was.at(-1).text})` : ''}` });
    }
    for (const e of store.episodes()) if (!(lower || upper) || ahead || inside(e.to) || inside(e.from)) docs.push({ type: 'diary', id: e.id, convId: e.convId, when: e.to ?? e.from, sure: 'guess', raw: e.text, text: plain([e.title, e.text, ...e.cues, ...e.people, ...e.open].join(' ; ')), show: `${e.title ? `${e.title}: ` : ''}${e.text}` });
    if (about.length) for (const m of saidInChats()) if (!(lower || upper) || ahead || inside(m.ts)) docs.push({ type: 'chat', convId: m.convId, when: m.ts, sure: 'told', raw: m.raw, text: m.text, role: m.role, asked: m.asked });

    const score = new Float64Array(docs.length), place = new Int32Array(docs.length).fill(-1);
    let total = 0;
    for (const s of about) {
      const find = finder(s), at = docs.map((d) => find(d.text)), n = at.filter((x) => x >= 0).length;
      const weight = n ? Math.log(1 + docs.length / (1 + n)) + 0.1 : 1; // a rare word says more, one that is nowhere little
      total += weight;
      at.forEach((x, i) => { if (x >= 0) { score[i] += weight; if (place[i] < 0) place[i] = x; } });
    }
    const perChat = new Map();
    const notForgotten = ({ d }) => d.type !== 'chat' || !store.forgottenHas({ sources: [{ convId: d.convId, ts: d.asked ?? d.when }] }); // what he had forgotten, and the reply to it
    const all = docs.map((d, i) => ({ d, at: place[i], fit: total ? score[i] / total : 0.5 }));
    const fits = all.filter((x) => x.fit >= 0.5).filter(notForgotten)
      .sort((a, b) => rank(b, t) - rank(a, t) || String(b.d.when).localeCompare(String(a.d.when)))
      .filter(({ d }) => d.type !== 'chat' || (perChat.set(d.convId, (perChat.get(d.convId) ?? 0) + 1).get(d.convId) <= 2));
    // The diary is a summary and may leave out the day or the names: his own best line from that chat stands under it
    const his = (x, convId) => x.d.type === 'chat' && x.d.role === 'user' && x.d.convId === convId;
    const best = fits.flatMap((x) => {
      if (x.d.type !== 'diary' || fits.some((y) => his(y, x.d.convId))) return [x];
      const line = all.filter((y) => his(y, x.d.convId) && y.fit > 0 && notForgotten(y)).sort((a, b) => b.fit - a.fit)[0];
      return line ? [x, line] : [x];
    }).slice(0, Math.min(20, Math.max(1, limit)));
    // brought back on purpose: the memory that answered best is fresh again
    if (best[0]?.d.type === 'memory' && about.length) try { store.touch([best[0].d.id]); } catch { /* as above */ }
    return best.map(({ d, at }) => ({ type: d.type, when: d.when, text: d.type === 'chat' ? `${d.role === 'user' ? 'He said' : 'You said'}: ${cutAround(d.raw, at)}` : d.show, sure: d.sure, ...(d.id ? { id: d.id } : {}), ...(d.convId ? { convId: d.convId } : {}) }));
  }
  // what he knows before what was said once, his words before JARVIS's, and a little for being recent
  const rank = ({ d, fit }, t) => fit + (d.type === 'memory' ? 0.25 + 0.1 * d.vivid : d.type === 'diary' ? 0.15 : d.role === 'user' ? 0.05 : 0) + 0.1 / (1 + Math.max(0, t - (toDate(d.when) ?? 0)) / (90 * DAY));

  // ---- always in mind -----------------------------------------------------------------------------------------------------------
  // The story of last night, plus what the user asked for by hand since. Before the first night the strongest things he knows. Nothing delicate.
  // locked: as with a message (C-06), nothing of what is coming up or of what was said between them. The facts about him stay.
  function always({ locked = false } = {}) {
    const live = store.items({ state: 'live' }).filter((i) => !(locked && ['thread', 'own', 'joke'].includes(i.kind))), byId = new Map(store.items({ state: 'live' }).map((i) => [i.id, i]));
    const { lines } = store.story();
    const hides = (l) => byId.get(l)?.sensitive || (locked && ['thread', 'own', 'joke'].includes(byId.get(l)?.kind));
    const told = lines.filter((l) => !l.from.some(hides) && !(locked && l.part === 'now'));
    const inStory = new Set(told.flatMap((l) => l.from));
    const rest = live.filter((i) => !i.sensitive && !inStory.has(i.id) && !['joke', 'thread'].includes(i.kind)).sort((a, b) => b.pinned - a.pinned || (b.by === 'user') - (a.by === 'user') || b.vivid - a.vivid);
    const own = rest.filter((i) => i.pinned || i.by === 'user'), other = lines.length ? [] : rest.filter((i) => !own.includes(i) && i.sure === 'told');
    const out = [];
    let left = MOST.always;
    const part = (head, texts, max = left) => {
      let room = Math.min(left, max) - head.length - 2;
      const fits = texts.filter((x) => (room >= x.length + 3 ? ((room -= x.length + 3), true) : false));
      if (fits.length) { out.push(`${head}\n${fits.map((x) => `- ${x}`).join('\n')}`); left -= out.at(-1).length + 1; }
    };
    const texts = (p) => told.filter((l) => l.part === p).map((l) => l.text);
    part('Who he is:', texts('who'));
    part('Now:', texts('now'));
    part('Between you:', texts('us'));
    part(told.length ? 'He also asked you to remember:' : 'What you know of him:', [...own, ...other.filter(() => !told.length)].map((i) => i.text), told.length || own.length ? left : MOST.before);
    return out.join('\n');
  }

  // ---- the greeting -------------------------------------------------------------------------------------------------------------
  const EVENT = /\b(?:exam|paper|test|mock|match|game|interview|appointment|presentation|trip|flight|party|dinner|concert|race|meeting|examen|partido|entrevista|cita|presentacion|viaje|vuelo|fiesta|cena|concierto|carrera|reunion|entretien|rendez-vous|voyage|vol|fete|diner|course|controle)s?\b/;
  const ASK = {
    en: (s, event, when) => (event ? `${s}: that was ${when}, sir. How did it go?` : `${s}: that was due ${when}, sir. Is it settled?`),
    es: (s, event, when) => (event ? `${s}: fue ${when}, señor. ¿Qué tal fue?` : `${s}: era para ${when}, señor. ¿Está resuelto?`),
    fr: (s, event, when) => (event ? `${s} : c'était ${when}, monsieur. Comment cela s'est-il passé ?` : `${s} : c'était pour ${when}, monsieur. Est-ce réglé ?`),
  };
  const WHEN = { en: ['today', 'yesterday', 'the other day'], es: ['hoy', 'ayer', 'el otro día'], fr: ["aujourd'hui", 'hier', "l'autre jour"] };
  const daysAgo = (at, t) => Math.round((toDate(ymd(t)) - toDate(ymd(at))) / DAY);

  function greetingThread({ now: t = now() } = {}) {
    const time = new Date(t);
    if (!store.settings().forward || store.meta().greetedOn === ymd(time)) return null;
    const due = store.items({ kind: 'thread', state: 'live' }).filter((i) => {
      const at = toDate(i.at);
      if (!at || i.sensitive || i.asked || isDelicate(`${i.text} ${i.ask ?? ''}`)) return false;
      const ready = /^\d{4}-\d\d-\d\d$/.test(i.at) ? +at + 17 * 3600000 : +at; // a day without an hour is over in the late afternoon
      return ready <= +time && daysAgo(at, time) <= 4; // later than that the moment has passed
    }).sort((a, b) => String(b.at).localeCompare(String(a.at)) || b.vivid - a.vivid)[0];
    if (!due) return null;
    if (due.ask) return { id: due.id, text: due.ask };
    const lang = langOf(due.text), subject = due.cues[0] ?? due.text.replace(/[.!?]+$/, '');
    return { id: due.id, text: ASK[lang](subject[0].toUpperCase() + subject.slice(1), EVENT.test(plain(subject)), WHEN[lang][Math.min(2, daysAgo(toDate(due.at), time))]) };
  }
  // It was shown: never again this one, and nothing else today.
  function greetingSeen(id) {
    const t = now();
    if (store.item(id)?.kind !== 'thread') return { error: 'no such thread' };
    store.change(id, { asked: t.toISOString() });
    store.setMeta({ greetedOn: ymd(t) });
    return { ok: true };
  }

  return { forTurn, search, always, greetingThread, greetingSeen };
}
