// Remembering, first half: a chat that has been quiet for ten minutes is read once more by the local model, which writes its diary entry and
// notes what the user said about himself. Only at the queue's `idle` priority: any request of the user aborts it and it starts again later
// (the pattern of server/core/chat-names.js). The model proposes, this file decides: a note is kept only when its quote is really in a message
// the user wrote himself. The second half, the night, is sleep.js. No words of the user in the log, ever.
import { wrapUntrusted } from '../../shared/util.js';
import { isSmallTalk } from '../../shared/chat-name.js';
import { thinkNeed } from '../../shared/think-need.js';
import { isLoaded } from '../core/chat-names.js';
import { PreemptedError } from '../core/llm-queue.js';
import { localParts } from '../core/scheduler.js';
import { isTainted, stateOf } from '../core/taint.js';
import { taught, explained, proven, keepPhrase, readPhrase } from './phrases.js';
import { ITEMS, PHRASES, DIARY, DIARY_OWN, CHECK, FOLLOW_UP, UPDATES } from './keeper-prompts.js';
import { createSleep, wordsOf } from './sleep.js';
import { isDelicate, isKin, langOf, ownWords, stems } from './text.js';

export { ownWords }; // only what he says as himself: the same rule for learning and for recall

const MIN = 60_000;
const DAY = 86_400_000;
const QUIET_CHAT = 10 * MIN; // a chat is over
const QUIET_NIGHT = 20 * MIN; // nobody is there
const NIGHT = 180; // 03:00 local
const CHUNK = 7000; // characters of chat in one request

// ---- small text helpers ----------------------------------------------------------------------------------------------------------------
/** Lower case, no accents, no punctuation: how a quote is compared with the message. */
export const flat = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const holds = (text, quote) => { const q = flat(quote); return q.length >= 6 && q.includes(' ') && ` ${flat(text)} `.includes(` ${q} `); };
export const line = (s, n) => { // one line of plain text for a memory; a cut ends at a word
  const t = String(s ?? '').replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…`;
};
export const cuesOf = (x) => [...new Set([x.subject === undefined ? [] : [x.subject].flat(), x.cues_en, x.cues_es, x.cues_fr].flatMap((c) => (Array.isArray(c) ? c : [])).filter((c) => typeof c === 'string').map((c) => line(c, 40).toLowerCase()).filter((c) => c.length > 1))].slice(0, 18);

/** The model's answer as an object. A cut or untidy answer keeps the entries that are whole; null when there is nothing to use. */
export function readJson(answer) {
  const s = String(answer ?? '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  const from = s.indexOf('{');
  if (from === -1) return null;
  try { const j = JSON.parse(s.slice(from, s.lastIndexOf('}') + 1)); return j && typeof j === 'object' ? j : null; } catch { /* below */ }
  const key = /^\{\s*"(\w+)"\s*:\s*\[/.exec(s.slice(from));
  if (!key) return null;
  const whole = [];
  for (const m of s.slice(from + key[0].length).matchAll(/\{[^{}]*\}/g)) { try { whole.push(JSON.parse(m[0])); } catch { /* the broken one */ } }
  return whole.length ? { [key[1]]: whole } : null;
}

// Never raised by him (docs/memory-design.md, Tact 3). The model's flag is enough, or the store's own words, or one of these: doctors, love, money, belief.
const PRIVATE = /\b(?:doctor|physio\w*|clinic|injur\w*|medic[oa]|fisio\w*|clinica|medecin|kine|clinique|pregnan\w*|girlfriend|boyfriend|in love|salary|sued|pray\w*|church|mosque|faith|novi[oa]|sueldo|embaraza\w*|copine|copain|salaire)\b/;
export const isSensitive = (...texts) => isDelicate(texts.join(' ')) || PRIVATE.test(flat(texts.join(' ')));

const HYPO = /^\W*(?:(?:and|but|y|pero|et|mais)\s+)?(?:if|imagine|suppose|supposing|pretend|what if|let's say|say i|si(?!,)|imagina|imaginemos|supón|supongamos|supposons|imaginons|mettons)(?![\p{L}])/iu;
const sentenceOf = (text, quote) => text.split(/(?<=[.!?…])\s+|\n+/).find((s) => holds(s, quote)) ?? '';
const LAUGH = /\b(?:ha(?:ha)+h?|ja(?:ja)+|lo+l|lmao|rofl|mdr+|ptdr|xd+|he(?:he)+|ji(?:ji)+|good one|made me laugh|that s funny|very funny|que bueno|me parto|muy bueno|tr(?:op|es) drole)\b/;
const laughed = (t) => LAUGH.test(flat(t)) || /[😂🤣😆😹]/u.test(t);

// ---- days ------------------------------------------------------------------------------------------------------------------------------
export const num = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const longDate = (date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T00:00:00Z`));
export const localDate = (ts, timezone) => localParts(new Date(ts).getTime(), timezone).date;
const NAMES = [['monday', 'lunes', 'lundi'], ['tuesday', 'martes', 'mardi'], ['wednesday', 'miercoles', 'mercredi'], ['thursday', 'jueves', 'jeudi'], ['friday', 'viernes', 'vendredi'], ['saturday', 'sabado', 'samedi'], ['sunday', 'domingo', 'dimanche']];
const MONTHS = [['january', 'enero', 'janvier', 'jan'], ['february', 'febrero', 'fevrier', 'feb'], ['march', 'marzo', 'mars'], ['april', 'abril', 'avril', 'apr'], ['may', 'mayo', 'mai'], ['june', 'junio', 'juin', 'jun'], ['july', 'julio', 'juillet', 'jul'], ['august', 'agosto', 'aout', 'aug'], ['september', 'septiembre', 'septembre', 'sept', 'sep'], ['october', 'octubre', 'octobre', 'oct'], ['november', 'noviembre', 'novembre', 'nov'], ['december', 'diciembre', 'decembre', 'dec']];
const COUNT = [['a', 'an', 'one', 'un', 'una', 'une'], ['two', 'dos', 'deux', 'a couple of'], ['three', 'tres', 'trois'], ['four', 'cuatro', 'quatre'], ['five', 'cinco', 'cinq'], ['six', 'seis'], ['seven', 'siete', 'sept'], ['eight', 'ocho', 'huit'], ['nine', 'nueve', 'neuf'], ['ten', 'diez', 'dix']];
const index = (table) => new Map(table.flatMap((row, i) => row.map((w) => [w, i])));
const [DAYS, MONTH, COUNTS] = [NAMES, MONTHS, COUNT].map(index);
const any = (map) => [...map.keys()].join('|');
const RE = {
  after: /\b(?:day after tomorrow|pasado manana|apres demain)\b/, tomorrow: /\b(?:tomorrow|demain|(?<!\bla )manana)\b/, yesterday: /\b(?:yesterday|last night|ayer|anoche|hier)\b/,
  today: /\b(?:today|tonight|this (?:morning|afternoon|evening)|hoy|esta (?:tarde|noche|manana)|aujourd hui|ce (?:soir|matin)|cet apres midi)\b/,
  span: new RegExp(`\\b(?:in|within|dentro de|en|dans)\\s+(\\d{1,3}|${any(COUNTS)})\\s+(day|dia|jour|week|semana|semaine)`),
  dayMonth: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|er)?\\s+(?:of |de |d )?(${any(MONTH)})\\b(?:\\s+(?:de |del )?(\\d{4}))?`), monthDay: new RegExp(`\\b(${any(MONTH)})\\s+(?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s+(\\d{4}))?`),
  weekday: new RegExp(`\\b(${any(DAYS)})\\b`), weekAfter: /\b(?:next week|semana (?:que viene|proxima)|proxima semana|semaine prochaine)\b/, last: /\b(?:last|pasad[oa]|derni[a-z]+)\b/, next: /\bnext\b/,
};
const CLOCK = /(?<![\p{L}\p{N}])(?:at|a las?|[àa])\s+\d{1,2}\.\d{2}(?![\d./])|(?<![\d./])\d{1,2}\.\d{2}\s*(?:[ap]\.?m|h)(?![\p{L}\p{N}])/giu;
/**
 * The day that words like "on Friday", "el 14 de enero" or "demain" mean when they were written at `ts`: 'YYYY-MM-DD', or null when they
 * name none for certain ("next Friday" can be two days in English, "next week" is none).
 */
export function resolveDay(words, ts, timezone) {
  const w = flat(words);
  if (!w) return null;
  const said = num(localDate(ts, timezone));
  const real = (y, m, d) => { const t = new Date(Date.UTC(y, m, d)); return t.getUTCMonth() === m && t.getUTCDate() === d ? t.getTime() / DAY : null; };
  const near = (m, d, year) => { // no year: the coming one, unless it was only just
    if (year) return real(Number(year), m, d);
    const y = new Date(said * DAY).getUTCFullYear();
    return [y - 1, y, y + 1].map((x) => real(x, m, d)).find((n) => n !== null && n >= said - 30) ?? null;
  };
  let m;
  let n = null;
  const written = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(words);
  // "at 9.05" is a time of day, not the 9th of May; "Friday 9.45" has no such month and leaves the day to the other words
  const slashed = /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?\b/.exec(String(words).replace(CLOCK, ' '));
  const onDay = slashed && near(slashed[2] - 1, +slashed[1], slashed[3]); // day first, as in Europe
  if (written) n = real(+written[1], written[2] - 1, +written[3]);
  else if (slashed && (onDay !== null || slashed[3] || slashed[0].includes('/'))) n = onDay;
  else if ((m = RE.dayMonth.exec(w))) n = near(MONTH.get(m[2]), +m[1], m[3]);
  else if ((m = RE.monthDay.exec(w))) n = near(MONTH.get(m[1]), +m[2], m[3]);
  else if (RE.after.test(w)) n = said + 2;
  else if (RE.tomorrow.test(w)) n = said + 1;
  else if (RE.yesterday.test(w)) n = said - 1;
  else if ((m = RE.span.exec(w))) n = said + (/^\d/.test(m[1]) ? +m[1] : COUNTS.get(m[1]) + 1) * (/^(?:day|dia|jour)/.test(m[2]) ? 1 : 7);
  else if ((m = RE.weekday.exec(w))) {
    const today = (new Date(said * DAY).getUTCDay() + 6) % 7;
    const day = DAYS.get(m[1]);
    if (RE.weekAfter.test(w)) n = said - today + 7 + day;
    else if (RE.last.test(w)) n = said - (((today - day + 7) % 7) || 7);
    else if (!RE.next.test(w)) n = said + (((day - today + 7) % 7) || 7);
  } else if (RE.today.test(w)) n = said;
  else if ((m = /^(?:(?:on|by|the|el|le|dia|para|pour) )*(\d{1,2})(?:st|nd|rd|th)?$/.exec(w))) { // "le 24": the coming one
    const [y, mo] = localDate(ts, timezone).split('-').map(Number);
    n = [0, 1, 2].map((k) => real(y + Math.floor((mo - 1 + k) / 12), (mo - 1 + k) % 12, +m[1])).find((d) => d !== null && d >= said) ?? null;
  }
  return n === null ? null : iso(n);
}
const RELATIVE = /\b(?:(?:on )?(?:the day after tomorrow|tomorrow|yesterday|today|tonight)|(?:(?:this|next|last|on|coming) )*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:this|next|last) (?:week|month|year|weekend|summer|term)|in (?:a|an|\w+) (?:days?|weeks?|months?))\b/i;

// ---- one note of the model, checked ----------------------------------------------------------------------------------------------------
const WRITTEN = /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,? )?(?:(?:the )?\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:january|february|march|april|may|june|july|august|september|october|november|december)|(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}(?:st|nd|rd|th)?)\b(?:,? \d{4})?/i;
const PAST = /\b(?:was|were|had|did|went|began|left|got|became|quit|broke|lost|won|met|bought|sold|\w{3,}ed)\b/i;
const SOMEONE = /\b(?:friend|partner|boss|colleague|teacher|tutor|coach|neighbou?r|flatmate|roommate|classmate|teammate|family|relative|niece|nephew|son|child|children|kids?|baby|in-law|landlord|landlady|doctor)s?\b/i;
const HIS = /\b(?:my|our|mi|mis|nuestr[oa]s?|mon|ma|mes|notre|nos)\b/;
const LANGUAGE = { en: 'English', es: 'Spanish', fr: 'French' };
const STRENGTH = { years: 0.6, months: 0.5, weeks: 0.4 };
/** The item to keep, or null. `mine`: the user's messages of this piece, [{ n, ts, text }] with only his own words in text. */
export function checkItem(x, { mine, convId, timezone }) {
  if (!x || typeof x !== 'object' || typeof x.quote !== 'string' || typeof x.text !== 'string') return null;
  if (!['fact', 'plan', 'preference', 'correction'].includes(x.said_as) || !STRENGTH[x.true_for]) return null;
  if (x.about !== 'USER' && x.about !== 'family or friend of USER' && !(x.kind === 'person' && HIS.test(flat(x.quote)))) return null; // "my sister" is no stranger, whatever the model ticked
  if (!['fact', 'habit', 'person', 'thread'].includes(x.kind)) return null;
  const from = [...mine].sort((a, b) => (b.n === x.message) - (a.n === x.message)).find((m) => holds(m.text, x.quote)); // the model counts badly, the words decide
  if (!from || HYPO.test(sentenceOf(from.text, x.quote))) return null;
  if (readPhrase({ kind: 'habit', text: x.text }) || taught(from.text)) return null; // a phrase of his is kept in his own words (phrases.js), never in the model's
  let kind = x.kind;
  // the day may stand in another message than the proof ("it is on the 28th" ... "all right, I am going"): counted from the message that names it
  const named = typeof x.when === 'string' && flat(x.when) ? [from, ...mine.filter((m) => m !== from).reverse()].find((m) => ` ${flat(m.text)} `.includes(` ${flat(x.when)} `)) : null;
  const when = named ? x.when : '';
  const today = localDate(from.ts, timezone);
  let text = line(x.text, 300).replace(/^(?:the )?user(?:'s)?\s+/i, '').replace(/^he\s+/i, '');
  let day = resolveDay(when, named?.ts ?? from.ts, timezone);
  if (kind !== 'thread' && RE.weekday.test(flat(when)) && !RE.last.test(flat(when)) && PAST.test(text)) day = null; // "started on Monday": last Monday or next, his words stay
  let said = text; // the same with his words for the day: what the check reads
  const vague = /\bDATE\b/.test(text) || RELATIVE.test(text);
  if (day) {
    const every = /\b(?:birthday|anniversary|born)\b/i.test(text) && !/\d{4}/.test(when); // comes back each year: no year
    const date = every ? longDate(day).slice(0, -5) : longDate(day);
    // the model does not always leave the place open for the day: "on Thursday 3 December", "tomorrow", or nothing at all
    if (!/\bDATE\b/.test(text)) text = WRITTEN.test(text) ? text.replace(WRITTEN, 'DATE') : RELATIVE.test(text) ? text.replace(RELATIVE, 'on DATE') : day >= today ? `${text.replace(/ (?:on )?the \d{1,2}(?:st|nd|rd|th)\b/i, '').replace(/\.$/, '')} on DATE.` : text;
    said = text;
    text = text.replace(/\bDATE\b/, date);
  }
  // a day he did not name exactly: his own words for it, and when he said them
  text = text.replace(/\s*\b(?:(?:on|in|by|until|for|from|at)\s+)?DATE\b/g, '');
  if (vague && !day && kind !== 'habit') text = `${text.replace(/\.$/, '')} (${when ? `"${line(when, 40)}", ` : ''}said on ${longDate(today)}).`;
  text = line(text, 300).replace(/^./, (c) => c.toUpperCase());
  if (flat(text).split(' ').length < 2) return null;
  // a note about somebody else says who, or it would read as his own ("Is fond of volcanoes")
  if ((x.kind === 'person' || x.about !== 'USER') && !stems(text).some(isKin) && !SOMEONE.test(text) && !(Array.isArray(x.people) && x.people.some((n) => typeof n === 'string' && flat(n) && flat(text).includes(flat(n))))) return null;
  const at = kind === 'thread' && day && day >= today ? day : null;
  if (kind === 'thread' && day && day < today) kind = 'fact'; // it was: nothing to come back to
  said = said.replace(/(?:\b(?:on|in|by|until|for|from|at)\s+)?\bDATE\b/g, when);
  const known = ` ${flat(mine.map((m) => m.text).join(' '))} `;
  return {
    context: named && named !== from ? named.text : '', // the message that names the day, when it is not the one of the proof
    kind, text, said, cues: cuesOf(x), people: (Array.isArray(x.people) ? x.people : []).filter((p) => typeof p === 'string' && flat(p) && known.includes(` ${flat(p)} `)).map((p) => line(p, 40)).slice(0, 6),
    at, until: x.true_for === 'years' ? null : iso(num(at ?? today) + (x.true_for === 'weeks' ? 21 : 120)), strength: STRENGTH[x.true_for],
    sure: 'told', sensitive: x.sensitive !== false || isSensitive(text, x.quote), sources: [{ convId, ts: from.ts, quote: line(x.quote, 160) }], by: 'jarvis',
  };
}

// What the check is asked about JARVIS's own words. Advice with no decision behind it ("sleep early") is not worth a memory.
const CLAIM = { 'a decision of USER': 'USER had to choose between things, and JARVIS advised him which', 'a disagreement with USER': 'JARVIS disagreed with USER', 'a mistake of JARVIS': 'JARVIS admitted a mistake', 'a prediction': 'JARVIS predicted how something will turn out', joke: 'A joke in the chat' };
const CHOICE = /\b(?:should (?:i|we)|shall (?:i|we)|whether|decid\w*|choos\w*|worth it|torn between|deberia\w*|debo|decid\w*|elegir|elijo|merece la pena|vale la pena|devrai\w*|dois je|hesit\w*|chois\w*|vaut (?:la peine|le coup|mieux))\b/;
// JARVIS's advice, disagreements, predictions and mistakes, and a joke that landed. `all`: the messages of the piece in order, [{ role, ts, text }].
export function checkOwn(x, kind, { all, convId }) {
  if (!x || typeof x.quote !== 'string' || typeof x.text !== 'string') return null;
  const i = all.findIndex((m) => (kind === 'joke' || m.role === 'assistant') && holds(m.text, x.quote));
  if (i === -1 || (kind === 'own' && !Object.hasOwn(CLAIM, x.about))) return null;
  if (x.about === 'a decision of USER' && !all.some((m) => m.role === 'user' && CHOICE.test(flat(m.text)))) return null;
  if (kind === 'joke') { // he laughed, or used the words again: seen by code
    const later = all.slice(i + 1).filter((m) => m.role === 'user');
    const q = flat(x.quote).split(' ');
    const pairs = q.slice(1).map((w, k) => `${q[k]} ${w}`).filter((p) => p.length >= 10);
    if (!later.slice(0, 1).some((m) => laughed(m.text)) && !later.some((m) => pairs.some((p) => ` ${flat(m.text)} `.includes(` ${p} `)))) return null;
  }
  const text = line(x.text, 300);
  if (kind === 'own' && !/^(?:advised|disagreed|predicted|got wrong|thinks (?!(?:that )?(?:he|she|him|his|user|the user)\b))/i.test(text)) return null; // what he guessed about the user is no opinion of his
  return flat(text).split(' ').length < 4 ? null : { kind, text, said: `${CLAIM[kind === 'joke' ? 'joke' : x.about]}: ${text}`, cues: cuesOf(x), people: [], at: null, until: null, strength: 0.4, sure: 'told', sensitive: isSensitive(text, x.quote), sources: [{ convId, ts: all[i].ts, quote: line(x.quote, 160) }], by: 'jarvis' };
}

// ---- the keeper ------------------------------------------------------------------------------------------------------------------------
const FIRST_PERSON = /\b(?:i|im|my|me|mine|we|us|our|yo|mi|mis|soy|estoy|tengo|voy|vamos|vivo|trabajo|juego|toco|estudio|odio|on (?:part|va|a|fait|dine|mange|habite)|nuestr[oa]s?|je|j|mon|ma|mes|moi|nous|notre|nos|always|never|siempre|nunca|toujours|jamais)\b/;
const UNSAID = /^(?:(?:he|she|jarvis|the user)\b.{0,30}\b(?:not|never)|no)\b.{0,20}\b(?:specif|provid|elaborat|stat|mention|tell|clarif|further|response)/i; // "He did not specify...": the model fills space with what did not happen
const sentences = (t) => String(t ?? '').split(/(?<=[.!?])\s+/).map((x) => line(x, 300)).filter((x) => x && !UNSAID.test(x));
const TO_COME = /\b(?:approach\w*|upcoming|coming up|soon|tomorrow|ahead|forget|remember|acerca|pronto|manana|olvid\w*|recuerd\w*|approche|bientot|demain|oubli\w*|rappel\w*)\b/; // a follow-up is said on the day or after it
// Supported, with words that are really in the chat (or were in the entry so far).
const BACK = /\b(?:this|that|these|those|it|them)\b/i; // a sentence that leans on the one before goes with it
const contrary = (a, i) => a.lines.find((x) => x?.number === i + 1)?.verdict === 'opposite'; // the contrary stays refused
const proved = (x, p, goesOn) => x?.verdict === 'supported' && ([...p.all.map((m) => m.text), p.mine.map((m) => m.text).join(' '), goesOn?.text ?? ''].some((t) => holds(t, x.proof)) || p.mine.some((m) => flat(x.proof) && flat(m.text) === flat(x.proof)));
/** His sentences about himself: in the first person, and more than a question, or with a day in them. */
export const ofHimself = (mine, timezone) => mine.filter((m) => !trivial(m.text)).flatMap((m) => m.text.split(/(?<=[.!?…])\s+|\n+/).filter((s) => FIRST_PERSON.test(flat(s)) && flat(s).split(' ').length > 3 && !HYPO.test(s) && (!/\?\s*$/.test(s) || resolveDay(s, m.ts, timezone)))).slice(0, 8);
const trivial = (text) => isSmallTalk(text) || !flat(text) || (thinkNeed(text) === 'none' && !FIRST_PERSON.test(flat(text))); // "pause the music" teaches nothing

export function createKeeper({ llm, queue, conversations, store, bus, timezone, now = Date.now, log = () => {}, tickMs = MIN }) {
  const clock = () => new Date(now()).getTime();
  const quiet = new Map(); // chats with something new -> when they were last touched
  const busy = new Set(); // chats being answered
  const tries = new Map(); // a piece of chat whose answer could not be read -> how often
  let draft = { key: '' }; // what an interrupted piece had already found, so that it is not asked again
  const failed = new Map(); // a chat that could not be learned from -> { n: how often in a row, until: not before then }
  let lastTouch = clock();
  let working = null;
  let pause = 0;
  let timer = null;
  let off = null;
  let run = new AbortController(); // ends what is under way: the server stops, or everything is forgotten
  let era = 0; // one more each time everything is forgotten; what was asked of the model before that is never written down
  let workEra = 0;

  // One small request. Throws PreemptedError when somebody wants the model.
  async function ask({ system, format, max }, data) {
    const over = () => { if (workEra !== era) throw Object.assign(new Error('everything was forgotten'), { name: 'AbortError' }); };
    over();
    const answer = await queue.run('idle', async (signal) => {
      if (busy.size) throw new PreemptedError();
      if (!(await isLoaded(llm))) throw Object.assign(new Error('no model is loaded'), { name: 'NotLoaded' });
      const r = await llm.chat({ messages: [{ role: 'system', content: system }, { role: 'user', content: data }], tools: null, use: 'digest', signal, maxTokens: max, quiet: true, format });
      return readJson(r.content);
    }, { signal: run.signal });
    over();
    return answer;
  }
  const learning = () => store.settings().learn !== false;

  // The next piece of the chat: its messages from `from` on, as many as fit.
  function piece(conv, from) {
    const tainted = isTainted(stateOf(conv));
    const all = [];
    const about = from === 0 ? store.item(conv.followUp ?? '') : null; // the chat opened with JARVIS asking after a thread: "it went well" is the answer to that
    if (about?.kind === 'thread') all.push({ role: 'assistant', ts: conv.messages[0].ts, text: `Sir, may I ask after this: ${about.text}${about.ask ? ` ${about.ask}` : ''}` });
    let size = 0;
    let to = from;
    let hidden = from > 0 && store.forgottenHas({ sources: [{ convId: conv.id, ts: conv.messages[from - 1].ts }] }); // the reply to something forgotten can stand first
    let cut = false;
    for (; to < conv.messages.length && size < CHUNK; to++) {
      const m = conv.messages[to];
      if (typeof m.content !== 'string') continue;
      if (m.role === 'user') hidden = store.forgottenHas({ sources: [{ convId: conv.id, ts: m.ts }] }); // he had this forgotten: not read again, nor the reply to it
      if (hidden || (m.role === 'assistant' && cut)) continue; // the reply to a pasted text tells what is in it
      const text = m.role === 'user' ? ownWords(m.content) : m.role === 'assistant' && !tainted && m.origin !== 'claude-code' ? m.content.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim() : '';
      if (!text) continue;
      if (m.role === 'user') cut = flat(m.content).length - flat(text).length > 20;
      all.push({ role: m.role, ts: m.ts, text, cut: m.role === 'user' && cut });
      size += m.role === 'user' ? text.length : Math.min(text.length, 400);
    }
    const mine = all.filter((m) => m.role === 'user').map((m, i) => ({ ...m, n: i + 1 }));
    let n = 0;
    const head = (m) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(m.ts));
    const shown = all.map((m) => (m.role === 'user' ? `[${++n}] USER (${head(m)}): ${m.text}${m.cut ? ' [here was a text that is not about USER]' : ''}` : `JARVIS: ${line(m.text, 400)}`)).join('\n');
    return { all, mine, shown, to, tainted, about: about?.kind === 'thread' ? about : null };
  }

  /** Learns from what is new in a chat. True when there is nothing left to do for it. */
  async function settle(convId) {
    for (;;) {
      if (!learning()) return false;
      const conv = conversations.peek(convId);
      if (!conv || conv.private) return true;
      const from = Math.min(store.cursor(convId) ?? 0, conv.messages.length);
      if (from >= conv.messages.length) return true;
      if (busy.has(convId)) return false;
      const p = piece(conv, from);
      const key = `${convId}:${from}:${p.to}`;
      if (draft.key !== key) draft = { key };
      const d = draft;
      const data = wrapUntrusted('chat', p.shown, { max: 20_000 });
      // "Lock me in." "What shall I do, sir?" "Open Spotify, jazz noir": a phrase of his, for the next time. Asked only of a chat that has that shape.
      if (!d.phrases && explained(p.all)) {
        const a = await ask(PHRASES, `${data}\n\nWhich phrase of his own did USER explain? Usually none: then an empty list.`);
        if (!conversations.peek(convId) || !learning()) return true;
        d.phrases = true;
        for (const x of Array.isArray(a?.phrases) ? a.phrases.slice(0, 2) : []) {
          const own = x?.again === 'every time he says it' ? proven(x, p.mine.map((m) => m.text)) : null;
          if (own) keepPhrase(store, own, { by: 'jarvis', sources: [{ convId, ts: p.mine.at(-1).ts, quote: own.phrase }] });
        }
      }
      if (p.mine.every((m) => trivial(m.text))) { store.setCursor(convId, p.to); continue; }

      const before = store.episodes({ convId }).at(-1);
      const goesOn = before && Date.parse(p.all[0].ts) - Date.parse(before.to) < DAY / 4 ? before : null; // the same sitting: its entry is written again, for the whole of it
      d.items ??= await ask(ITEMS, `${data}\n\nWrite down what USER said about himself that is worth keeping, or an empty list.`);
      const checked = (a) => (Array.isArray(a?.items) ? a.items.map((x) => checkItem(x, { mine: p.mine, convId, timezone })).filter(Boolean) : null);
      if (!d.found) {
        let found = checked(d.items);
        const about = found && !found.length ? ofHimself(p.mine, timezone) : [];
        // Nothing found, though he spoke of himself: asked once more, about those sentences only. The model passes over a plan that comes with a question.
        if (about.length) found = checked(await ask(ITEMS, `${data}\n\nLook again at these sentences of USER:\n${wrapUntrusted('sentences', about.map((t) => `- ${t}`).join('\n'))}\n\nDoes he say something about his own life in them that is worth knowing in some weeks: a plan with a day, what he regularly does, the people around him? Note it. A passing state, a wish of the moment or a question is still nothing: then an empty list.`)) ?? found;
        d.found = found;
      }
      d.diary ??= await ask(p.tainted ? DIARY : DIARY_OWN, `${goesOn ? `The entry so far:\n${wrapUntrusted('entry', `${goesOn.title}. ${goesOn.text}`)}\n\nThe chat went on:\n` : ''}${data}\n\n${goesOn ? 'Write one entry for all of it, the entry so far included.' : 'Write the entry.'}`);
      // every line once more against the chat: a note or a sentence that is not in it, or says the contrary, goes
      const enough = tries.has(key); // the second time round, what could be read is enough
      if (enough && !d.checked && (!d.found || typeof d.diary?.text !== 'string')) log('memory: an answer of the model could not be read twice, a piece of a chat is only half remembered');
      if (typeof d.diary?.text !== 'string') d.diary = enough ? {} : null;
      if (enough) d.found ??= [];
      if (d.found && d.diary && !d.checked) {
        const own = p.tainted ? [] : [['own', d.diary.counsel], ['joke', d.diary.jokes]].flatMap(([kind, list]) => (Array.isArray(list) ? list : []).map((x) => checkOwn(x, kind, { all: p.all, convId }))).filter(Boolean);
        const notes = [...d.found, ...own];
        const said = sentences(d.diary.text);
        const open = (Array.isArray(d.diary.open) ? d.diary.open : []).filter((o) => typeof o === 'string' && o.trim()).map((o) => line(o, 100)).slice(0, 3);
        const lines = [`This chat is about: ${line(d.diary.title, 80)}`, ...said, ...notes.map((it) => (it.kind === 'own' || it.kind === 'joke' ? it.said : `About USER: ${it.said}`)), ...open.map((o) => `Left unfinished or undecided in the chat: ${o}`)];
        const a = await ask(CHECK, `${goesOn ? `Checked before, and true:\n${wrapUntrusted('entry', goesOn.text)}\n\n` : ''}${data}\n\nLINES:\n${wrapUntrusted('lines', lines.map((l, i) => `${i + 1}. ${l}`).join('\n'))}`);
        const good = Array.isArray(a?.lines) ? lines.map((_, i) => proved(a.lines.find((x) => x?.number === i + 1), p, goesOn)) : null;
        // a note already has its quote: one that was refused, or passed over, is asked about once more by itself
        const first = 1 + said.length;
        const again = good ? notes.map((_, i) => first + i).filter((i) => !good[i] && !contrary(a, i)) : [];
        if (again.length) {
          const b = await ask(CHECK, `${data}\n\nLINES:\n${wrapUntrusted('lines', again.map((i, k) => `${k + 1}. ${lines[i]}`).join('\n'))}`);
          if (Array.isArray(b?.lines)) again.forEach((i, k) => { good[i] = proved(b.lines.find((x) => x?.number === k + 1), p, goesOn); });
        }
        if (good) { d.checked = true; d.kept = notes.filter((_, i) => good[1 + said.length + i]); d.title = good[0] ? line(d.diary.title, 80) : ''; d.text = said.filter((s, i) => good[1 + i] && !(i && !good[i] && BACK.test(s))).join(' '); d.open = open.filter((_, i) => good[1 + said.length + notes.length + i]); }
      }
      // Earlier notes this piece makes untrue ("the engine turns at last"): no new note says that, so they are asked about by themselves.
      const old = d.updates || !d.checked ? [] : outdatable(p);
      if (old.length) {
        const a = await ask(UPDATES, `NOTES:\n${wrapUntrusted('notes', old.map((it, i) => `${i + 1}. ${it.text}`).join('\n'))}\n\n${data}`);
        const said = (Array.isArray(a?.updates) ? a.updates : []).map((x) => {
          const it = old[x?.note - 1];
          const from = typeof x?.quote === 'string' ? [...p.mine].sort((u, v) => (v.n === x.message) - (u.n === x.message)).find((m) => holds(m.text, x.quote)) : null;
          const text = line(x?.text, 300).replace(/^./, (c) => c.toUpperCase());
          return it && from && !HYPO.test(sentenceOf(from.text, x.quote)) && flat(text).split(' ').length > 1 && flat(text) !== flat(it.text) ? { id: it.id, was: it.text, text, from, quote: x.quote } : null;
        }).filter(Boolean);
        if (said.length) {
          // the check reads what was true before, or "owns a kayak" has no proof in a chat that only says it was repaired
          const b = await ask(CHECK, `Checked before, and true then:\n${wrapUntrusted('entry', said.map((u) => u.was).join(' '))}\n\n${data}\n\nLINES:\n${wrapUntrusted('lines', said.map((u, i) => `${i + 1}. About USER: ${u.text}`).join('\n'))}`);
          if (Array.isArray(b?.lines)) d.updates = said.filter((_, i) => { const v = b.lines.find((x) => x?.number === i + 1); return v?.verdict !== 'opposite' && v?.verdict === 'supported'; });
        }
      }
      for (const it of d.kept ?? []) {
        if (!it.at || it.sensitive || it.ask !== undefined) continue;
        const said = await ask(FOLLOW_UP, `NOTE:\n${wrapUntrusted('note', it.text)}\nHIS WORDS:\n${wrapUntrusted('chat', `${it.context ? `${it.context}\n` : ''}${it.sources[0].quote}`)}\n\nWrite the sentence in ${LANGUAGE[langOf(it.context || it.sources[0].quote)] ?? 'English'}.`);
        const s = line(said?.ask, 161);
        it.ask = flat(s).split(' ').length > 2 && s.length <= 160 && !/\d/.test(s) && !TO_COME.test(flat(s)) ? s : ''; // '' = the store's own plain sentence
      }

      // the answers took a while: the chat may be gone, or he may have turned learning off
      if (conversations.peek(convId)?.createdAt !== conv.createdAt || !learning() || workEra !== era) { draft = { key: '' }; return true; }
      if (!d.checked) {
        tries.set(key, (tries.get(key) ?? 0) + 1);
        if (tries.get(key) < 2) return false; // once more, later
        log('memory: the check of a piece of a chat could not be read twice, nothing of it is kept');
      }
      tries.delete(key);
      draft = { key: '' };
      keep(conv, p, d, goesOn);
      store.setCursor(convId, p.to);
    }
  }

  // Notes of his own life, learned before this piece, that share a word with what he says in it. Notes he wrote or pinned stay his.
  function outdatable(p) {
    const told = wordsOf({ text: p.mine.map((m) => m.text).join(' '), cues: [], people: [] });
    const since = p.mine[0]?.ts ?? '';
    return store.items({ state: 'live' })
      .filter((it) => ['fact', 'person', 'thread', 'habit'].includes(it.kind) && it.by !== 'user' && !it.pinned && !readPhrase(it) && it.sources.every((s) => s.ts < since))
      .map((it) => ({ it, n: [...wordsOf(it)].filter((w) => told.has(w)).length }))
      .filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 8).map((x) => x.it);
  }

  // kept, title, text: what stood the check; nothing of it when the check could not be read
  function keep(conv, p, { kept = [], title = '', text: checked = '', open = [], diary, updates = [] }, goesOn) {
    const convId = conv.id;
    for (const u of updates) {
      const it = store.item(u.id); // the old words go to was[]
      if (it) store.change(u.id, { text: u.text, sources: [...it.sources, { convId, ts: u.from.ts, quote: line(u.quote, 160) }] }, { by: 'jarvis' });
    }
    const today = localDate(clock(), timezone);
    for (const it of kept) if (!(it.until && it.until < today) /* an old chat, read late */ && !store.forgottenHas({ text: it.text, sources: it.sources })) store.put(it);
    const name = title || goesOn?.title || (conv.manual ? line(conv.title, 80) : line(p.mine.find((m) => !m.cut)?.text ?? 'Work on a text', 60)); // never the chat's own title: it can be the start of a pasted text
    if (p.about && store.item(p.about.id)?.state === 'live' && p.about.at && p.about.at <= today) { // he told how it went
      const told = wordsOf({ text: `${checked} ${kept.map((it) => it.text).join(' ')}`, cues: [], people: [] });
      if ([...wordsOf({ text: p.about.text, cues: [], people: [] })].filter((w) => told.has(w)).length > 1) store.change(p.about.id, { state: 'done' }, { by: 'jarvis' });
    }
    const plain = kept.filter((it) => it.kind !== 'own' && it.kind !== 'joke').map((it) => it.text).join(' ');
    const text = line(checked || goesOn?.text || (plain ? `What he said of himself: ${plain}` : title ? `Talked about: ${title}.` : ''), 500);
    if (!text || (goesOn && !store.episodes({ convId }).some((e) => e.id === goesOn.id))) return; // he deleted the entry meanwhile
    const words = ` ${flat(p.mine.map((m) => m.text).join(' '))} `;
    const names = (Array.isArray(diary?.people) ? diary.people : []).filter((x) => typeof x === 'string' && flat(x) && words.includes(` ${flat(x)} `)).map((x) => line(x, 40));
    const union = (a, b, n) => [...new Set([...(a ?? []), ...b])].slice(0, n);
    store.putEpisode({
      ...(goesOn ? { id: goesOn.id } : {}), convId, from: goesOn?.from ?? p.all[0].ts, to: p.all.at(-1).ts, title: name, text,
      mood: p.mine.some((m) => holds(m.text, diary?.mood_quote)) ? line(diary.mood, 30).toLowerCase() : goesOn?.mood ?? '',
      open,
      people: union(goesOn?.people, names, 8), cues: union(goesOn?.cues, cuesOf(diary ?? {}), 24), strength: goesOn?.strength ?? 0.5,
      sensitive: diary?.sensitive !== false || !!goesOn?.sensitive || isSensitive(text), tainted: p.tainted || !!goesOn?.tainted,
    });
  }

  const night = createSleep({ store, ask, timezone, now: clock, log, learning });

  // A chat or the night, one at a time; whatever stopped it, it is tried again at a later tick.
  async function work(job, onFail) {
    if (working) return false;
    workEra = era;
    working = job();
    try { return await working; } catch (e) {
      if (e instanceof PreemptedError || e.name === 'AbortError') return false;
      pause = clock() + 5 * MIN;
      if (e.name !== 'NotLoaded') onFail?.();
      if (e.name !== 'NotLoaded') log(`memory: ${e.name} while remembering, again in 5 minutes`); // the message could hold his words
      return false;
    } finally { working = null; }
  }
  // A chat that fails waits longer each time (a day at most) and goes behind the others, so it cannot hold them or the night up for ever. It is
  // never given up on: the fault may be the model server's, and then nothing of his may be lost.
  const holdBack = (id) => { const n = (failed.get(id)?.n ?? 0) + 1; failed.set(id, { n, until: clock() + Math.min(5 * MIN * 2 ** n, 24 * 60 * MIN) }); };
  const settleOne = (id) => work(async () => {
    const seen = quiet.get(id);
    const done = await settle(id);
    if (done) failed.delete(id);
    if (done && quiet.get(id) === seen) quiet.delete(id);
    return done;
  }, () => holdBack(id));
  const sleepNow = () => work(() => night.sleep());

  async function tick() {
    if (working || busy.size || !learning() || clock() < pause) return;
    const due = [...quiet].filter(([id, t]) => clock() - t >= QUIET_CHAT && clock() >= (failed.get(id)?.until ?? 0))
      .sort((a, b) => (failed.get(a[0])?.n ?? 0) - (failed.get(b[0])?.n ?? 0) || a[1] - b[1]); // oldest first, so what is new comes last
    for (const [id] of due) if (!(await settleOne(id)) || busy.size) return;
    const { date, minutes } = localParts(clock(), timezone);
    if (minutes >= NIGHT && clock() - lastTouch >= QUIET_NIGHT && store.meta().sleptOn !== date) await sleepNow();
  }

  function heard(m) {
    if (m.type === 'chat.state' && m.running) { busy.add(m.convId); lastTouch = clock(); return; }
    if (m.type === 'chat.state') busy.delete(m.convId);
    else if (m.type !== 'chat.done') return; // the coding agent's replies have no chat.state
    lastTouch = clock();
    const conv = conversations.peek(m.convId);
    if (!conv || conv.private) { quiet.delete(m.convId); return; }
    if (learning()) quiet.set(m.convId, lastTouch);
    else store.setCursor(m.convId, conv.messages.length); // said while learning was off: not learned later either
  }

  return {
    start() {
      off ??= bus.subscribe(heard);
      for (const c of conversations.list()) if (!c.private && !quiet.has(c.id)) quiet.set(c.id, Date.parse(c.updatedAt) || 0); // chats from before; those already settled cost nothing
      timer ??= setInterval(() => { tick().catch((e) => log(`memory: ${e.name}`)); }, tickMs);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = null; off?.(); off = null; run.abort(); },
    // Everything goes: what he knows, what he is learning at this moment, and what was said up to now in chats he has not read yet.
    forgetAll() {
      era += 1;
      run.abort();
      run = new AbortController();
      draft = { key: '' };
      tries.clear();
      failed.clear();
      store.clear();
      quiet.clear();
    },
    settle: settleOne,
    sleep: sleepNow,
    tick, // for tests, with idle()
    idle: () => !working && !quiet.size,
    status: () => ({ learning: !!working, lastSleep: store.meta().lastSleep ?? null, waiting: quiet.size }),
  };
}
