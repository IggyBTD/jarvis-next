// What JARVIS has been used for, kept as small per-day counts in this browser's storage:
// messages sent, tokens written (token-days.js says what counts), which hours, which model. Nothing about the content is stored.
// With the server, tokens come from its saved chats (measured where a reply kept its stats, else estimated from the text).
// Without it they are counted live, and chats saved before that are estimated once.
import { onEvent } from './llm-client.js';
import { listSessions, loadSession } from './sessions.js';
import { serverMode } from './server-link.js';
import { chatDays, dayKey } from './token-days.js';

const KEY = 'jarvis.usage';
let store = { days: {}, seeded: false };
try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (s?.days) store = s; } catch { /* storage blocked */ }

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage blocked */ } };
const dayOf = (key) => (store.days[key] ??= { m: 0, h: Array(24).fill(0), mo: {} }); // o: measured tokens, e: estimated
const model = (day, name) => (day.mo[name] ??= { r: 0 });
const changed = () => document.dispatchEvent(new CustomEvent('jarvis:usage'));

// a message of the user's goes to the model
document.addEventListener('jarvis:message-sent', () => {
  const now = new Date();
  const d = dayOf(dayKey(now));
  d.m += 1;
  d.h[now.getHours()] += 1;
  save();
  changed();
});

// a reply came back: its tokens and the model that wrote it
onEvent((e) => {
  if (e.type !== 'stats') return;
  const tokens = e.stats.completionTokens ?? 0;
  const d = dayOf(dayKey());
  d.o = (d.o ?? 0) + tokens;
  const mo = model(d, e.model.split('/').pop());
  mo.r += 1;
  mo.o = (mo.o ?? 0) + tokens;
  save();
  changed();
});

async function seed() {
  if (store.seeded) return;
  let sessions;
  try { sessions = await listSessions(); } catch { return; } // no session store (a plain browser): try again later
  if (!Array.isArray(sessions)) return;
  sessions.forEach((s) => {
    if (!s.updated) return;
    const when = new Date(s.updated);
    const d = dayOf(dayKey(when));
    d.m += s.messages ?? 0;
    d.h[when.getHours()] += s.messages ?? 0;
  });
  store.seeded = true;
  save();
}
seed();

// Brings the token counts up to date with the saved chats. With the server each chat is read again only when it has changed
// (so what the phone or a schedule did counts too), and a deleted chat keeps its count.
let syncing = false;
async function syncTokens(sessions) {
  const server = serverMode();
  if (syncing || (!server && store.estimated)) return;
  syncing = true;
  let touched = false;
  for (const s of sessions) {
    if (server && store.chats?.[s.id]?.u === s.updated) continue;
    let days;
    try { days = chatDays(await loadSession(s.id), s.updated); } catch { continue; }
    if (server) (store.chats ??= {})[s.id] = { u: s.updated, d: days };
    else Object.entries(days).forEach(([k, [o, e]]) => { const d = dayOf(k); d.e = (d.e ?? 0) + o + e; });
    touched = true;
  }
  if (!server) store.estimated = true;
  syncing = false;
  if (touched) { save(); changed(); }
}

// Without the server, chats saved before counting began are estimated at start, before any new reply could be counted twice.
if (!serverMode()) listSessions().then((list) => syncTokens(list ?? [])).catch(() => {});

// Tokens of every day, from both places: { day: [measured, estimated] }.
function tokenDays() {
  const out = {};
  const add = (k, o, e) => { const t = (out[k] ??= [0, 0]); t[0] += o; t[1] += e; };
  Object.entries(store.days).forEach(([k, d]) => add(k, d.o ?? 0, d.e ?? 0));
  Object.values(store.chats ?? {}).forEach((c) => Object.entries(c.d).forEach(([k, [o, e]]) => add(k, o, e)));
  return out;
}

const RANGES = { all: Infinity, '30d': 30, '7d': 7 };

// Numbers for one range: totals, the favourite model, the busiest hour and day, and the tokens per day for the heat map.
// A count with `est` true is partly an estimate and must be shown as one.
export async function summarise(range = 'all') {
  const span = RANGES[range] ?? Infinity;
  const from = Number.isFinite(span) ? Date.now() - span * 86400000 : 0;
  const within = (k) => new Date(`${k}T12:00:00`).getTime() >= from;
  const counted = tokenDays();
  const keys = [...new Set([...Object.keys(store.days), ...Object.keys(counted)])].filter(within).sort();
  const perDay = (key) => { const [o, e] = counted[key] ?? [0, 0]; return { n: o + e, est: e > 0 }; };
  const hours = Array(24).fill(0);
  const models = {};
  let messages = 0;
  let tokens = 0;
  let est = false;
  let busiest = null;
  for (const k of keys) {
    const d = store.days[k];
    const t = perDay(k);
    tokens += t.n;
    est ||= t.est;
    if (t.n && (!busiest || t.n > busiest.n)) busiest = { day: k, ...t };
    if (!d) continue;
    messages += d.m;
    d.h.forEach((n, i) => { hours[i] += n; });
    Object.entries(d.mo).forEach(([name, v]) => { const m = (models[name] ??= { r: 0, o: 0 }); m.r += v.r; m.o += v.o ?? 0; });
  }
  let sessions = 0;
  try {
    const list = (await listSessions()) ?? [];
    sessions = list.filter((s) => (s.updated ?? 0) >= from).length;
    syncTokens(list); // not awaited: paint now, again when the counts are in
  } catch { /* no session store */ }
  const peak = hours.some((n) => n) ? hours.indexOf(Math.max(...hours)) : null;
  const ranked = Object.entries(models).sort((a, b) => b[1].o - a[1].o || b[1].r - a[1].r);
  return {
    sessions, messages, tokens, est, busiest, perDay,
    activeDays: keys.filter((k) => store.days[k]?.m || perDay(k).n).length,
    peak, favourite: ranked[0]?.[0] ?? null, models: ranked,
  };
}
export { dayKey };
