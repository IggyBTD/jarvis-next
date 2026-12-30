// The memory tools of the model: remember, forget, list_memories and recall. What they keep and find is data about the person, never
// instructions, and the router wraps it as such. remember asks first in a chat that has read outside content (core/taint.js), and every
// note it keeps is announced to every client with its whole text and an undo (memory.added), so a planted one is seen at once.
import { stateOf, isTainted } from '../core/taint.js';
import { ownWords, plain, words } from './text.js';
import { MEMORY_MAX } from '../../shared/memory-limit.js';
import { tellsOf } from './store.js';
import { proven, keepPhrase, phraseText } from './phrases.js';

const LIST_MAX = 30;
const LOCKED = 'The chats are locked. They can be opened with the padlock.'; // the sender's window is locked (core/chat-lock.js)
const FOUND_MAX = 8;
const FROM = { memory: 'what I know', diary: 'my diary', chat: 'an old chat' };
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

// Does his message ask to have something kept? English, Spanish and French, without accents. "Do you remember" asks the opposite.
const RECALLS = /\b(?:(?:do|don't|did|can|can't|cannot) (?:you|i)(?: not)? (?:still )?remember|i (?:can't |don't |do not |cannot )remember)\b/g;
const KEEP = /\b(?:remember|don't forget|do not forget|(?:keep|bear) (?:that |this |it )?in mind|memori[sz]e|note (?:that|this|down)|make a note|write (?:that|this|it) down|from now on|recuerda(?!me)|acuerdate|no (?:te )?olvides|apunta|anota|ten (?:en cuenta|presente)|a partir de ahora|de ahora en adelante|retiens|souviens-toi|n'oublie pas|note (?:que|bien)|garde (?:ca )?en (?:tete|memoire)|desormais|a partir de maintenant)\b/;
const asks = (t) => KEEP.test(plain(t).replace(RECALLS, ' '));

// an item by its id, or by a part of its text that only one has
function pick(store, idOrText) {
  const q = String(idOrText ?? '').trim().toLowerCase();
  const byId = store.item(idOrText);
  const hit = byId ? [byId] : q.length >= 3 ? store.items().filter((i) => i.text.toLowerCase().includes(q)) : [];
  if (hit.length === 1) return hit[0];
  return { many: hit.length > 1, error: hit.length ? `more than one fits; use the id: ${hit.slice(0, 5).map((i) => `${i.id} (${i.text.slice(0, 60)})`).join(', ')}` : 'nothing I remember fits that' };
}

// The messages of this chat that tell of the thing to be forgotten: the one that asks for it, and every earlier one that names it, or whose
// reply does. They are passed over from then on, or the diary of this very chat would write down what he wanted gone.
function askedIn(conv, item) {
  const tells = tellsOf([item.text, ...item.was.map((w) => w.text)]);
  const last = conv.messages.findLast((m) => m.role === 'user');
  const found = new Set();
  let asked = null;
  for (const m of conv.messages) {
    if (m.role === 'user') asked = m;
    if (asked && (m === last || (['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && tells(m.content)))) found.add(asked.ts);
  }
  return [...found].map((ts) => ({ convId: conv.id, ts }));
}

// The person removes something, by a tool or on the Memory page: gone from disk, from every chat's prompt and from every open app.
export function forgetItem({ mind, bus, id, asked = [] }) {
  const r = mind.store.remove(id, { asked });
  if (r.error) return r;
  mind.refresh();
  bus?.publish('memory.removed', { id });
  return r;
}

export function registerMemoryTools(router, { mind, conversations, bus = null }) {
  const { store, recall } = mind;
  const reg = (name, handler, extra = {}) => router.register({ name, handler, ...extra });

  reg('remember', ({ text, phrase }, ctx) => {
    const conv = ctx?.conversation;
    const said = conv?.private ? null : conv?.messages.findLast((m) => m.role === 'user'); // of a private chat only what he was asked to keep, not the words around it
    // a phrase of his that he has just explained: kept in his words, not in the model's
    const mine = phrase && conv ? conv.messages.filter((m) => m.role === 'user' && typeof m.content === 'string').map((m) => ownWords(m.content)) : [];
    const own = mine.length ? proven({ phrase, means: text }, mine) ?? proven({ phrase, means: mine.at(-1) }, mine) : null;
    if (phrase && !own) return { error: 'a phrase is kept only when the user said it as a message of its own and then said what to do. Ask him: "When you say it, what shall I do?"' };
    // Without his asking, the switches hold for the model too: nothing in a private chat or with learning off, nothing he had forgotten. A phrase
    // he explains in this very message is his teaching it (PH-02), which works with learning off like one taught outright.
    const newest = ownWords(conv?.messages.findLast((m) => m.role === 'user')?.content ?? '');
    if (!asks(newest)) {
      const teaching = own && ` ${words(newest).join(' ')} `.includes(` ${words(own.means).join(' ')} `);
      if (conv?.private) return { error: 'this is a private chat: nothing is kept unless he asks you to remember it' };
      if (!teaching && !store.settings().learn) return { error: 'learning is turned off: nothing is kept unless he asks you to remember it' };
      if (!teaching && store.forgottenHas({ text: own ? phraseText(own.phrase, own.means) : text })) return { error: 'the user had this forgotten' };
    }
    if (!own && String(text ?? '').trim().length > MEMORY_MAX) return { error: `too long to keep whole: at most ${MEMORY_MAX} characters` };
    const r = own ? keepPhrase(store, own, { sources: said ? [{ convId: conv.id, ts: said.ts, quote: own.phrase }] : [] }) : store.put({ kind: 'fact', text, by: 'user', sure: 'told', sources: said ? [{ convId: conv.id, ts: said.ts, quote: said.content.replace(/<attached-file[\s\S]*/, '').slice(0, 160) }] : [] });
    if (r.error) return { error: r.error };
    if (r.repeated) return { id: r.id, saved: true, note: 'already remembered' };
    bus?.publish('memory.added', { id: r.id, text: r.text, convId: ctx?.convId ?? null });
    return { id: r.id, saved: true };
  });

  reg('forget', ({ note }, ctx) => {
    let item = pick(store, note);
    if (ctx?.chatsLocked && item.error && item.many) item = { error: 'more than one fits; say it more exactly. The chats are locked, so they are not listed here.' }; // else this would read the memory out
    const r = item.error ? item : forgetItem({ mind, bus, id: item.id, asked: ctx?.conversation ? askedIn(ctx.conversation, item) : [] });
    return r.error ? { error: r.error } : { forgotten: ctx?.chatsLocked ? note : item.text };
  });

  // strongest first; private matters are only counted, because he does not bring those up himself
  reg('list_memories', (_, ctx) => {
    if (ctx?.chatsLocked) return { error: LOCKED };
    const live = store.items({ state: 'live' });
    const open = live.filter((i) => !i.sensitive).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.vivid - a.vivid);
    return {
      count: live.length,
      ...(open.length > LIST_MAX ? { not_shown: open.length - LIST_MAX } : {}),
      ...(live.length > open.length ? { private_not_shown: live.length - open.length } : {}),
      notes: open.slice(0, LIST_MAX).map(({ id, text }) => ({ id, text })),
    };
  });

  // clean says whether this may go into a chat without tainting it (core/taint.js, MEM-04): only when every line is a memory, which holds
  // nothing but the person's own checked words, or comes from a chat that is still there and never read anything from outside.
  reg('recall', ({ query, from, to }, ctx) => {
    if (ctx?.chatsLocked) return { error: LOCKED };
    if ([from, to].some((d) => d && !isDate(d))) return { error: 'from and to are dates like 2026-03-31' };
    const chat = (r) => (r.convId ? conversations.peek(r.convId) : null);
    const hits = recall.search(query, { limit: FOUND_MAX, from: from || null, to: to || null })
      .filter((r) => r.type === 'memory' || (!chat(r)?.private && r.convId !== ctx?.convId)); // this chat is in front of him already
    const clean = hits.every((r) => { if (r.type === 'memory') return true; const c = chat(r); return !!c && !isTainted(stateOf(c)); });
    return { clean, found: hits.map(({ type, when, text, sure }) => ({ from: FROM[type], when, text, ...(sure ? { sure } : {}) })) };
  }, { render: ({ clean: _, ...seen }) => JSON.stringify(seen) });
}
