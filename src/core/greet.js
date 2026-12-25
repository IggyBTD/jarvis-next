// The greeting as the app uses it: greetings.js picks, this keeps what was said and the last facts from the server's
// calendar (GET /api/day). The line never waits for the server: what arrives is for the next time.
import { greeting, dayKey } from './greetings.js';
import { serverMode, serverFetch, onLink, isOnline, getConvId, chatLock } from './server-link.js';
import { getSwitches } from './switches.js';
import { newDraft } from './drafts.js';

const SEEN = 'jarvis.greet', DAY = 'jarvis.day', THREAD = 'jarvis.thread';
const FRESH_MS = 15 * 60_000;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) ?? null; } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };

const allowed = () => serverMode() && getSwitches().internet;
let asked = 0;
async function refresh() {
  if (!allowed() || Date.now() - asked < FRESH_MS) return;
  asked = Date.now();
  try {
    const res = await serverFetch('/day');
    if (!res.ok) throw new Error(String(res.status));
    write(DAY, { at: Date.now(), facts: (await res.json()).facts });
  } catch { asked = 0; } // not reachable yet: asked again next time
}
onLink((e) => { if (e.type === 'status') { refresh(); askThread(); } else if (e.type === 'memory.changed') { askThread(); checkThread(); } });
refresh();

// ---- something to come back to (GET /api/memory/greeting): at most once a day, that line greets the new chat instead ----
let next = null;          // from the server, not on screen yet
let shown = read(THREAD); // { id, text, conv, day }: it was, in that new chat; a reload shows it there again. conv null: held back by a private chat
async function askThread() {
  if (!serverMode() || !isOnline()) return;
  try {
    const res = await serverFetch('/memory/greeting');
    const { thread } = res.ok ? await res.json() : {};
    next = thread?.id && thread.text ? { id: thread.id, text: String(thread.text) } : null;
    if (next) document.dispatchEvent(new CustomEvent('jarvis:follow-up'));
  } catch { /* the usual greeting stands */ }
}
// A follow-up is a line about an earlier chat: not said while the chats are locked, asked for again when they open.
chatLock.onChange((status) => { if (status === 'open') askThread(); if (shown || next) document.dispatchEvent(new CustomEvent('jarvis:follow-up')); });
// Forgotten or over meanwhile: then it is not said again either.
async function checkThread() {
  if (!shown || !isOnline()) return;
  try {
    const res = await serverFetch('/memory');
    if (!res.ok || (await res.json()).items.some((i) => i.id === shown?.id && i.state === 'live')) return;
    shown = null;
    write(THREAD, null);
    document.dispatchEvent(new CustomEvent('jarvis:follow-up'));
  } catch { /* asked again at the next change */ }
}
export const shownThread = () => (shown && newDraft() === 'new-chat' && shown.conv === getConvId() ? shown : null);
// The follow-up that may greet the open chat. One that a private chat held back waits for the next ordinary one, that day.
export const followUp = () => (newDraft() !== 'new-chat' || !serverMode() || chatLock.status !== 'open' ? null : shownThread() ?? (shown && !shown.conv && shown.day === dayKey(new Date()) ? shown : next));
export function holdThread() { if (shownThread()) { shown.conv = null; write(THREAD, shown); } }
// A greeting is on screen, for the person to see. The server is told once, when it was the follow-up.
export function greetingSeen(text) {
  const thread = followUp();
  if (!thread || text !== thread.text || thread.conv) return;
  const told = thread !== next;
  shown = { id: thread.id, text, conv: getConvId(), day: dayKey(new Date()) };
  write(THREAD, shown);
  if (told) return;
  next = null;
  serverFetch(`/memory/greeting/${encodeURIComponent(shown.id)}/seen`, { method: 'POST' }).catch(() => {});
}
document.addEventListener('jarvis:cleared', () => {
  if (shownThread()) holdThread(); // New pressed in an empty chat: the line is still there and goes with the new one (shell.js)
  else askThread();
});

// the last known facts, if they are from today, with the minutes to the next event counted down
function known(now) {
  const c = allowed() && read(DAY);
  if (!c?.facts || dayKey(new Date(c.at)) !== dayKey(now)) return null;
  const { next } = c.facts;
  return { ...c.facts, next: next && { ...next, minutes: next.minutes - Math.round((now - c.at) / 60_000) } };
}

// plain: without a follow-up. A private chat could not answer it.
export function greet({ plain = false } = {}) {
  const thread = plain ? null : followUp();
  if (thread) return thread.text;
  const now = new Date();
  const { text, seen } = greeting({ now, facts: known(now), seen: read(SEEN) ?? {} });
  write(SEEN, seen);
  refresh();
  return text;
}
