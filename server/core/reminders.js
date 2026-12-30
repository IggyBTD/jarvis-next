// Timers and reminders, kept on the server (so they survive the client closing) in data/reminders.json. A reminder that fires
// while no client is connected is kept and delivered at the next hello. Times are whole minutes.
import path from 'node:path';
import { readListToChange, writeJsonAtomic, newId, clip } from '../../shared/util.js';
import { localParts } from './scheduler.js';

// "2026-10-18 21:30" in the schedule timezone -> epoch ms (null if it is not a real time). Works across DST by searching
// for the instant whose local reading matches, not by adding an offset.
export function localToMs(text, timeZone) {
  const m = String(text).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) return null;
  const want = `${m[1]}-${m[2]}-${m[3]}`;
  const wantMin = Number(m[4]) * 60 + Number(m[5]);
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  for (let h = -14 * 60; h <= 14 * 60; h += 30) {
    for (const adj of [0, 15]) {
      const t = guess + (h + adj) * 60_000;
      const p = localParts(t, timeZone);
      if (p.date === want && p.minutes === wantMin) return t;
    }
  }
  return null;
}

// The next time of a repeating reminder, at the same time on the clock (also when summer time changes), and on the day of the month it began on.
export const EVERY = ['day', 'weekday', 'week', 'month'];
export function nextTime({ at, first = at, every }, now, timeZone) {
  const p = localParts(first, timeZone), clock = `${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}`, [y, m, d] = p.date.split('-').map(Number);
  // begins just before the time looked for, not at the first one: a reminder a year old would walk through every day of it
  const span = (every === 'month' ? 31 : every === 'week' ? 7 : 1) * 86_400_000;
  const from = Math.max(1, Math.floor((Math.max(at, now) - first) / span) - 1);
  for (let n = from; n < from + 40_000; n++) {
    const day = every === 'month' ? new Date(Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()))) : new Date(Date.UTC(y, m - 1, d + n * (every === 'week' ? 7 : 1)));
    if (every === 'weekday' && [0, 6].includes(day.getUTCDay())) continue;
    let t = localToMs(`${day.toISOString().slice(0, 10)} ${clock}`, timeZone);
    if (t === null) t = localToMs(`${day.toISOString().slice(0, 10)} ${String(Math.floor(p.minutes / 60) + 1).padStart(2, '0')}:${clock.slice(3)}`, timeZone); // the hour that is skipped in spring
    if (t !== null && t > Math.max(at, now)) return t;
  }
  throw new Error('no next time');
}

export function createReminders({ dataDir, bus, clientCount, timezone, now = Date.now }) {
  const file = path.join(dataDir, 'reminders.json');
  let items = readListToChange(file);
  const save = () => { try { writeJsonAtomic(file, items); } catch (e) { console.error(`[reminders] cannot save: ${e.message}`); } };
  const fire = (r) => { bus.publish('reminder.fire', { id: r.id, text: r.text, when: new Date(r.at).toISOString(), kind: r.kind }); };

  return {
    add({ text, at, kind = 'reminder', every }) { const r = { id: newId('r-').slice(0, 12), text: clip(text, 300), at, kind, state: 'pending', ...(every ? { every, first: at } : {}) }; items.push(r); save(); return r; },
    addInMinutes(minutes, label) { return this.add({ text: label || `Timer: ${minutes} min`, at: now() + minutes * 60_000, kind: 'timer' }); },
    // called by the scheduler job and on a short interval
    tick() {
      let changed = false;
      for (const r of items) if (r.state === 'pending' && r.at <= now()) {
        changed = true;
        if (r.every) { // this time goes out as a reminder of its own, and the repeating one moves on
          const once = { id: newId('r-').slice(0, 12), text: r.text, at: r.at, kind: r.kind, state: 'missed' };
          const older = items.findIndex((x) => x.state === 'missed' && x.of === r.id); if (older >= 0) items.splice(older, 1); // a week away brings one back, not seven
          items.push({ ...once, of: r.id }); if (clientCount() > 0) { items.at(-1).state = 'done'; fire(once); }
          r.at = nextTime(r, now(), timezone);
          continue;
        }
        if (clientCount() > 0) { r.state = 'done'; fire(r); } else r.state = 'missed';
      }
      // what was delivered is not kept for good: a daily one would add a row every day
      const kept = items.filter((r) => r.state !== 'done' || r.at > now() - 7 * 86_400_000);
      if (kept.length !== items.length) { items = kept; changed = true; }
      if (changed) save();
      return changed;
    },
    deliverMissed() { for (const r of items.filter((x) => x.state === 'missed')) { r.state = 'done'; fire(r); } save(); },
    missedFor: () => items.filter((r) => r.state === 'missed').map((r) => ({ id: r.id, text: r.text, when: new Date(r.at).toISOString() })),
    dismiss(id) { items = items.filter((r) => r.id !== id); save(); },
    list: () => items.filter((r) => r.state === 'pending').map((r) => ({ id: r.id, kind: r.kind, text: r.text, at: new Date(r.at).toISOString(), ...(r.every ? { every: r.every } : {}) })),
    timezone,
  };
}

// The model-facing time tools (internal contract entries in actions.json: they run here, not on an agent).
export function registerTimeTools(router, { reminders, scheduler, timezone, now = Date.now }) {
  const reg = (name, handler) => router.register({ name, handler });
  reg('set_timer', ({ minutes, label }) => { const r = reminders.addInMinutes(minutes, label); return { id: r.id, firesAt: new Date(r.at).toISOString() }; });
  reg('set_reminder', ({ when, text, every }) => {
    const at = localToMs(when, timezone);
    if (at === null) return { error: `"${when}" is not a time. Use YYYY-MM-DD HH:MM in ${timezone}.` };
    if (at <= now()) return { error: 'that time has already passed' };
    const r = reminders.add({ text, at, every });
    return { id: r.id, firesAt: new Date(r.at).toISOString(), ...(every ? { every } : {}) };
  });
  reg('cancel_reminder', ({ id, text }) => {
    const all = reminders.list(), want = (text ?? '').trim().toLowerCase(), hit = id ? all.filter((r) => r.id === id) : want ? all.filter((r) => r.text.toLowerCase().includes(want)) : all.length === 1 ? all : [];
    if (hit.length === 1) { reminders.dismiss(hit[0].id); return { cancelled: hit[0] }; }
    const show = (l) => l.map((r) => `${r.id} (${r.text}, ${r.at})`).join('; ');
    return { error: !all.length ? 'there is no timer or reminder to cancel' : hit.length ? `several fit, give the id: ${show(hit)}` : `none fits. There is: ${show(all)}` };
  });
  reg('list_schedules', () => ({ reminders: reminders.list(), jobs: scheduler?.list() ?? [] }));
}
