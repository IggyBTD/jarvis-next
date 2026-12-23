// The greeting as the app uses it: greetings.js picks, this keeps what was said and the last facts from the server's
// calendar (GET /api/day). The line never waits for the server: what arrives is for the next time.
import { greeting, dayKey } from './greetings.js';
import { serverMode, serverFetch, onLink } from './server-link.js';
import { getSwitches } from './switches.js';

const SEEN = 'jarvis.greet', DAY = 'jarvis.day';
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
onLink((e) => { if (e.type === 'status') refresh(); });
refresh();

// the last known facts, if they are from today, with the minutes to the next event counted down
function known(now) {
  const c = allowed() && read(DAY);
  if (!c?.facts || dayKey(new Date(c.at)) !== dayKey(now)) return null;
  const { next } = c.facts;
  return { ...c.facts, next: next && { ...next, minutes: next.minutes - Math.round((now - c.at) / 60_000) } };
}

export function greet() {
  const now = new Date();
  const { text, seen } = greeting({ now, facts: known(now), seen: read(SEEN) ?? {} });
  write(SEEN, seen);
  refresh();
  return text;
}
