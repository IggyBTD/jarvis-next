// The pages the person has visited in their own tabs of the JARVIS window (decision W-26). Kept in this window's own storage, on this computer
// only: nothing here is sent to the server or the model, and nothing is logged. A web page has no way to this storage.
export const MAX = 5000;
const AGAIN = 30 * 60e3; // the newest page once more within this time is the same visit (the app was loaded again, or a second tab)

const SECRET = /^(code|key|sig|sid|otp|pwd|pass|auth|jwt|ticket|session|sessionid|oobcode|apikey|api[_-]key)$|(token|secret|password|passwd|signature)$|^reset/i;
const ONCE = /reset|recover|forgot|passw|verify|confirm|invite|activate|magic/i; // links that let whoever has them in

/** The address as it may be kept, or null when the page is not one to keep. */
export function cleanAddress(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; // about:, data:, error pages of the engine
  u.username = ''; u.password = '';
  const tail = u.search + u.hash, once = ONCE.test(u.pathname + tail);
  if (once) { const parts = u.pathname.split('/'), from = parts.findIndex((p) => ONCE.test(p)); if (from >= 0) u.pathname = parts.filter((p, i) => i <= from || !(p.length >= 16 && /\d/.test(p))).join('/'); }
  if (once || tail.length > 1500 || /eyJ[\w-]{8,}\./.test(tail) || [...tail.matchAll(/[?&#;/]([^=&#?;/]+)=/g)].some((m) => SECRET.test(m[1]))) { u.search = ''; u.hash = ''; }
  return u.href.length > 2000 ? u.origin : u.href;
}

export const siteOf = (url) => new URL(url).host.replace(/^www\./, '');
export const empty = () => ({ list: [], icons: {} }); // list: { u, t, at }, newest first. icons: one for each site

/** One tab as the window reports it. seen: what each tab showed last. -> whether the history changed */
export function visit(h, tab, seen, at = Date.now()) {
  if (tab.side !== 'you' || tab.loading || tab.fresh) return false;
  const u = cleanAddress(tab.url);
  if (!u) { delete seen[tab.id]; return false; }
  const site = siteOf(u), title = (tab.title ?? '').trim().slice(0, 300);
  const old = seen[tab.id] === u || (h.list[0]?.u === u && at - h.list[0].at < AGAIN) ? h.list.find((e) => e.u === u) : null;
  // the engine's page for "did not open" has the site's name for a title and no icon
  if (!tab.icon && (!title || title.replace(/^www\./, '') === site)) { if (old && at - old.at < 10e3) { h.list.splice(h.list.indexOf(old), 1); delete seen[tab.id]; return true; } return false; }
  let changed = false;
  if (tab.icon?.startsWith('data:image/') && tab.icon.length < 20000 && h.icons[site] !== tab.icon) { h.icons[site] = tab.icon; changed = true; }
  if (old) { if (title && old.t !== title) { old.t = title; changed = true; } }
  else if (seen[tab.id] !== u) { h.list.unshift({ u, t: title, at }); h.list.length = Math.min(h.list.length, MAX); changed = true; } // (removed by hand: not put back)
  seen[tab.id] = u;
  return changed;
}

const has = (q) => { const words = q.toLowerCase().split(/\s+/).filter(Boolean); return (e) => { const s = `${e.t} ${e.u}`.toLowerCase(); return words.every((w) => s.includes(w)); }; };

/** For the address field: pages that match, the most visited and then the newest first. */
export function suggest(list, typed, most = 6) {
  if (!typed.trim()) return [];
  const pages = new Map();
  for (const e of list.filter(has(typed))) { const p = pages.get(e.u); if (p) p.n++; else pages.set(e.u, { ...e, n: 1 }); }
  return [...pages.values()].sort((a, b) => b.n - a.n || b.at - a.at).slice(0, most);
}

export function dayName(at, now = Date.now()) {
  const d = new Date(at), back = (n) => { const x = new Date(now); x.setDate(x.getDate() - n); return x.toDateString(); };
  if (d.toDateString() === back(0)) return 'Today';
  if (d.toDateString() === back(1)) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}
/** -> [[day, entries]], newest first */
export function byDay(list, typed = '', now = Date.now()) {
  const days = new Map();
  for (const e of list.filter(has(typed))) { const d = dayName(e.at, now); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
  return [...days];
}

// ---- kept: one record in IndexedDB (localStorage is shared with the app's settings and is too small to fill) ------------------------------------
export const history = empty();
let db = null;
const store = (mode, run) => new Promise((done, failed) => { const t = db.transaction('h', mode), r = run(t.objectStore('h')); t.oncomplete = () => done(r.result); t.onerror = t.onabort = () => failed(t.error); });
const ready = typeof indexedDB === 'undefined' ? Promise.resolve() : new Promise((done, failed) => { const r = indexedDB.open('jarvis.browser-history'); r.onupgradeneeded = () => r.result.createObjectStore('h'); r.onsuccess = () => done(r.result); r.onerror = () => failed(r.error); })
  .then(async (d) => { db = d; Object.assign(history, await store('readonly', (s) => s.get('all'))); }).catch(() => {}); // no storage: the history lasts as long as the window
function save() {
  const sites = new Set(history.list.map((e) => siteOf(e.u)));
  history.icons = Object.fromEntries(Object.entries(history.icons).filter(([s]) => sites.has(s)));
  if (db) store('readwrite', (s) => s.put(history, 'all')).catch(() => {});
}

// what each tab showed last, kept over a reload of the app's page so it is not counted twice
const seen = (() => { try { return JSON.parse(sessionStorage.getItem('jarvis.history.seen')) ?? {}; } catch { return {}; } })();
export const record = (tabs) => ready.then(() => {
  let changed = false;
  for (const t of tabs) changed = visit(history, t, seen) || changed;
  try { sessionStorage.setItem('jarvis.history.seen', JSON.stringify(seen)); } catch { /* storage blocked */ }
  if (changed) save();
});
export const remove = (entries) => { const gone = new Set(entries); history.list = history.list.filter((e) => !gone.has(e)); save(); };
export const clear = () => { Object.assign(history, empty()); save(); };
export const loaded = () => ready;
