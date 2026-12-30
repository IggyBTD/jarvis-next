// Phrases of his own: "when I say lock me in, open Spotify and play jazz noir". Kept as a habit whose text is `When he says "lock me in": ...`,
// so the Memory page shows it, changes it and forgets it like any other, and one can be written there by hand.
// What stands after the colon is always his own wording, taken by code out of a message he wrote, never the model's: said again, the phrase is
// treated as if he had typed those words, no more. Every step still goes through policy and gate like any other request of his.
import { ownWords, plain, words } from './text.js';
import { MEMORY_MAX } from '../../shared/memory-limit.js';

const MOST = { words: 6, phrase: 60, means: 230 };
const FORM = /^When he says "([^"]{2,60})": (.+)$/;
export const phraseText = (phrase, means) => `When he says "${phrase}": ${means}`;
/** The phrase in a memory, or null. */
export function readPhrase(m) {
  const f = m?.kind === 'habit' ? FORM.exec(m.text) : null;
  return f && { id: m.id, phrase: f[1], means: f[2], sure: m.sure };
}

const ACTS = 'opens?|plays?|starts?|launch(?:es)?|runs?|turns?|sets?|puts?|switch(?:es)?|closes?|quits?|mutes?|locks?|pauses?|stops?|shows?|reads?|sends?|dims?|shuffles?|brings?|gives?|checks?|tells?|search(?:es)?|lowers?|raises?|creates?|adds?|goes?|do'
  + '|abr[ea]s?|abreme|pon|ponme|pongas?|reproduce|reproduzcas?|inicia|lanza|cierra|cierres|silencia|baja|sube|activa|desactiva|apaga|apagues|enciende|bloquea|muestra|lee|busca|quita|para'
  + '|ouvre|ouvres|mets|mettes|lance|lances|joue|joues|ferme|fermes|coupe|baisse|monte|active|desactive|eteins|allume|montre|lis|cherche';
const ACT = new RegExp(`^(?:${ACTS})$`);
const TEACH = /(?:^|\s)(?:(?:when(?:ever)?|if|(?:every|each|any) ?time)\s+i\s+(?:say|tell you|type|write)|(?:cuando|si|cada vez que)\s+(?:yo\s+)?(?:te\s+)?(?:diga|digo|escriba|escribo)|(?:quand|si|lorsque|chaque fois que)\s+je\s+(?:te\s+)?(?:dis|dirai|[ée]cris))\s*:?\s+/iu;
const NOT_TEACHING = /\b(?:what|why|how|who|does|did|do you|happens?|people|she|he|they|hates?|imagine|suppose|pretend|que pasa|por que|pourquoi|imagina|imagine)\b/;
const JOIN = /^(?:[\s,:;.\u2013\u2014-]+|(?:then|it means|that means|means|which means|i mean|i(?: would|'d) like you to|i want (?:you|jarvis|it) to|you (?:should|can|must|need to|have to)|you|it should|it|please|just|and|also|now|can you|could you|will you|i need you to|like|jarvis|entonces|significa|quiero que|debes|tienes que|por favor|tambi[eé]n|t[uú]|que|y|alors|[çc]a veut dire|je veux que tu|tu dois|tu|s'il te pla[iî]t|que|et)(?![\p{L}']))+/iu;
const SPLIT = /\s*[,;:]\s*|\s+(?=(?:then|it means|that means|i want|i'd like|i would like|you should|you must|please|entonces|significa|quiero|alors|[çc]a veut dire|je veux)\s)/iu;
// What he teaches is an order to JARVIS, so it begins with one. "it opens Spotify" is the one other shape, and only for a verb that works a
// device, set off from the phrase, after "say": "when I write code it shows errors" only tells what happens.
const THIRD = /^(?:opens|plays|starts|launches|runs|turns|sets|puts|switches|closes|quits|mutes|locks|pauses|stops|shows|reads|sends|dims|shuffles|brings|gives|checks|tells|searches|lowers|raises|creates|adds|goes)$/;
const DEVICE = /^(?:opens|plays|starts|launches|turns|sets|puts|switches|closes|mutes|locks|pauses|dims|shuffles|lowers|raises)$/;
// Without a comma the phrase ends where the verb starts. One that ends in somebody ("goodbye they", "bedtime the kids", "hola mi jefe") is the
// subject of a story, and one that ends half a sentence ("I will not") is no phrase.
const SOMEBODY = /(?:\s(?:he|she|they|we|i|se|people|kids|children|il|elle|ils|elles|el|ella|ellos|ellas|will|would|can|could|should|must|to|not|cannot|don't|won't|can't|and|y|et)|\s(?:the|my|his|her|their|our|your)\s+\p{L}+s|\s(?:mi|mis|su|sus|mon|ma|mes|ses)\s+\p{L}+)$/u;

const NEVER = new Set(['stop', 'yes', 'no', 'ok', 'okay', 'hi', 'hello', 'hey', 'thanks', 'jarvis', 'please', 'si', 'hola', 'gracias', 'para', 'vale', 'oui', 'non', 'merci', 'salut', 'bonjour']);

const bare = (s) => words(s).join(' ');
const AROUND = /^(?:(?:hey|ok|okay|oye|jarvis|please|sir|por favor|s il te plait|can you|could you)\s+)+|(?:\s+(?:jarvis|please|now|sir|por favor|ahora|maintenant|s il te plait))+$/g;
/** A phrase as it is compared: no case, accents or punctuation, and without "hey JARVIS" and "please" around it. */
const core = (s) => bare(plain(s)).replace(AROUND, '').trim() || bare(plain(s));
const acts = (s) => words(plain(s)).slice(0, 4).some((w) => ACT.test(w));

function phraseOf(raw) {
  const p = raw.replace(/["“”«»<>]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:like|hey|jarvis)[\s,]+)+/i, '').replace(/[\s.,;:!?]+$/, '');
  const n = core(p).split(' ').length;
  return p.length < 2 || p.length > MOST.phrase || n > MOST.words || core(p).length < 3 || NEVER.has(core(p)) ? null : p;
}
function meansOf(raw) {
  const good = [];
  for (const s of raw.replace(/[<>"“”«»]/g, ' ').replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/)) { if (/\?\s*$/.test(s)) break; good.push(s); } // "Got it?" and what else he asks
  const m = good.join(' ').replace(JOIN, '').replace(/[\s.,;:]+$/, '');
  return acts(m) && m.length <= MOST.means && words(m).length > 1 ? m : null; // too long to keep whole: left to the model, never cut
}
/** The meaning in a message that teaches, only when it is an order. apart: set off from the phrase; said: he says it, not types it. */
function orderOf(raw, { apart, said }) {
  const m = meansOf(raw);
  if (!m) return null;
  const [first, next, ...rest] = words(plain(m));
  if (!ACT.test(first) || (first === 'do' && ['you', 'i', 'we', 'they'].includes(next))) return null;
  if (!THIRD.test(first)) return m;
  const itDoes = /\bit\W*$/i.test(raw.slice(0, raw.indexOf(m))) && apart && said && DEVICE.test(first);
  const happens = !next || next === 'to' || /ing$/.test(next) || (first === 'turns' && ![next, ...rest.slice(0, 3)].some((w) => /^(?:on|off|up|down)$/.test(w)));
  return itDoes && !happens ? m : null;
}

/** What this message teaches: { phrase, means } in his own words, or null. */
export function taught(text) {
  const own = ownWords(text);
  for (const part of own.split(/\n+/)) {
    const t = TEACH.exec(part);
    if (!t) continue;
    const before = part.slice(0, t.index).split(/(?<=[.!?…])\s+/).at(-1).trim(), after = part.slice(t.index + t[0].length).trim().replace(/^like\s+/i, '');
    if (NOT_TEACHING.test(plain(before))) continue;
    const quoted = /^(?:["“”«]\s*([^"“”«»]+?)\s*["”“»]|['‘](.+?)['’](?=[\s,:;.]|$))/u.exec(after);
    let phrase = null, means = null;
    const said = !/(?:type|write|escrib|[ée]cris)/iu.test(t[0]);
    if (quoted) { phrase = phraseOf(quoted[1] ?? quoted[2]); means = orderOf(after.slice(quoted[0].length), { apart: true, said }); }
    else {
      const rest = after.replace(/^(?:(?:hey|ok|okay)[\s,]+)?jarvis[\s,]+/i, '');
      const cut = SPLIT.exec(rest);
      if (cut && cut.index) { phrase = phraseOf(rest.slice(0, cut.index)); means = orderOf(rest.slice(cut.index), { apart: /[,;:]/.test(cut[0]), said }); }
      if (!phrase || !means) { // dictated, without a comma: his words turn into an order at the first verb after the first word
        const w = rest.split(/\s+/), at = w.findIndex((x, i) => i > 0 && i <= MOST.words && ACT.test(bare(plain(x))));
        const head = w.slice(0, at).join(' '); // with a comma or a full stop in it, it was not dictated in one breath
        if (at > 0 && !/[,;:.!?]/.test(head) && !SOMEBODY.test(plain(head))) { phrase = phraseOf(head); means = orderOf(w.slice(at).join(' '), { apart: false, said }); }
      }
    }
    // "open Spotify when I say lock me in"
    if (!means && acts(before)) { phrase = phraseOf(quoted ? quoted[1] ?? quoted[2] : after.split(/(?<=[.!?…])\s+/)[0]); means = orderOf(before, { apart: true, said }); }
    if (phrase && means) return { phrase, means };
  }
  return null;
}

/** The phrase of his that this message is, or holds. exact: it is the phrase and nothing else. */
export function phraseIn(text, items) {
  const t = core(ownWords(text));
  if (!t || t.split(' ').length > MOST.words + 5) return null;
  const all = items.map(readPhrase).filter(Boolean).map((p) => ({ ...p, core: core(p.phrase) })).filter((p) => p.core).sort((a, b) => b.core.length - a.core.length);
  const same = all.find((p) => p.core === t);
  if (same) return { ...same, exact: true };
  const inside = all.find((p) => p.core.includes(' ') && ` ${t} `.includes(` ${p.core} `));
  return inside ? { ...inside, exact: false } : null;
}

/** Keeps a phrase, or gives the one he had a new meaning. by 'jarvis': gathered from a chat, never over one he taught himself. */
export function keepPhrase(store, { phrase, means }, { by = 'user', sources = [] } = {}) {
  const had = store.items({ kind: 'habit' }).find((m) => core(readPhrase(m)?.phrase ?? '') === core(phrase));
  const text = phraseText(phrase, means);
  if (text.length > MEMORY_MAX) return { error: 'that phrase and its meaning are too long to keep whole' };
  if (had && by !== 'user') return { ...had, repeated: true };
  if (had && had.text === text && had.state === 'live') return { ...had, repeated: true };
  if (had) return store.change(had.id, { text, state: 'live', sources: [...had.sources, ...sources] }, { by });
  return store.put({ kind: 'habit', text, by, sure: by === 'user' ? 'told' : 'guess', strength: by === 'user' ? 0.9 : 0.6, sources });
}

/** His phrase and his explanation as the model reads them out of a chat, or of a call: kept only when both are words of his. */
export function proven(x, mine) {
  if (typeof x?.phrase !== 'string') return null;
  const phrase = phraseOf(x.phrase), at = phrase ? mine.findIndex((m) => core(m) === core(phrase)) : -1;
  if (at === -1) return null;
  const said = mine.slice(at + 1).find((m) => typeof x.means === 'string' && bare(x.means).length > 5 && ` ${bare(m)} `.includes(` ${bare(x.means)} `));
  const means = said ? meansOf(x.means) : null;
  return means && { phrase, means };
}

/** Is there a short phrase in the chat that JARVIS had to ask about and that was then explained? Only then the model is asked. all: [{ role, text }] */
export const explained = (all) => all.some((m, i) => m.role === 'user' && !/\?/.test(m.text) && bare(m.text) && core(m.text).split(' ').length <= MOST.words
  && all[i + 1]?.role === 'assistant' && /\?/.test(all[i + 1].text) && all.slice(i + 2, i + 5).some((n) => n.role === 'user' && words(plain(n.text)).some((w) => ACT.test(w))));

/** What goes with the message in which he says it. */
export const phraseNote = (p) => (p.exact
  ? `[This is a phrase of the user's own. By "${p.phrase}" he means, in his own words: "${p.means}". Do exactly that now, every part of it, as if he had typed it. Do not ask what it means.${p.sure === 'told' ? '' : ' You gathered this yourself from an earlier chat, so say in a few words what you took it to mean.'}]`
  : `[The user has a phrase of his own, "${p.phrase}". By it he means, in his own words: "${p.means}". If he is saying it now, do that, with what he adds or changes. If he only talks about it, do not.]`);
export const taughtNote = (p) => `[He has just taught you a phrase of his own: "${p.phrase}" means "${p.means}". It is kept already, so do not call remember. Confirm it in one short sentence. Do not do it now unless he asks.]`;
