// The free time between appointments: gaps of at least so many minutes, day by day. Pure: it only knows the list it is given.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const DAY = 1440, pad = (n) => String(n).padStart(2, '0');
const clock = (t, k) => { const m = /^(\d{1,2})(?:[:.h](\d{2}))?$/.exec(t.trim()); const v = m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : NaN; if (!(v >= 0 && v <= DAY) || Number(m[2] ?? 0) > 59) throw new Error(`${k}: "${t}" is not a time like 09:30`); return v; };
const dayNo = (t) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(t); const d = m ? Date.UTC(m[1], m[2] - 1, m[3]) : NaN; if (Number.isNaN(d) || new Date(d).toISOString().slice(0, 10) !== t) throw new Error(`"${t}" is not a day like 2026-12-29`); return d / 86400000; };
const nameOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10), week = (n) => new Date(n * 86400000).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
const show = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
function main() {
  const open = clock(arg('day_start') ?? '08:00', 'day_start'), close = clock(arg('day_end') ?? '22:00', 'day_end'), least = number('minutes', 30);
  if (open >= close) throw new Error('day_start must be before day_end');
  if (!(least >= 1)) throw new Error('minutes is the shortest gap that counts');
  const busy = [];
  let day = arg('from') ? dayNo(arg('from')) : null;
  const lead = day;
  for (const raw of (arg('busy') ?? '').split(/[;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const s = raw.replace(/(\d{4}-\d\d-\d\d)T/g, '$1 ').replace(/(\d\d:\d\d):\d\d(?:\.\d+)?/g, '$1');
    if (/T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)/.test(raw)) throw new Error(`"${raw}": give local times without a zone`);
    // 2:00-3:00 pm read as written would be the small hours, and the afternoon free
    if (/(?<![\d:.])(?:0?\d|1[0-2])(?:[:.h]\d{2})?\s*[ap]\.?m(?![a-z])/i.test(s)) throw new Error(`"${raw}": write times with the 24 hour clock, like 14:00-15:00`);
    const m = /^(?:(\d{4}-\d\d-\d\d)\s*)?(?:(all day)|(\d{1,2}(?:[:.h]\d{2})?)\s*(?:-|–|to|until|\/)\s*(?:(\d{4}-\d\d-\d\d)\s+)?(\d{1,2}(?:[:.h]\d{2})?))(?:\s.*)?$/i.exec(s);
    if (!m) throw new Error(`"${raw}": write 2026-12-29 09:00-10:30, or 2026-12-29 all day`);
    if (m[1]) day = dayNo(m[1]); // a line without a day belongs to the day before it
    if (day === null) throw new Error('the first appointment needs its day, like 2026-12-29 09:00-10:30');
    const a = m[2] ? 0 : clock(m[3], 'busy'), b = m[2] ? DAY : clock(m[5], 'busy'), last = m[4] ? dayNo(m[4]) : !m[2] && b < a ? day + 1 : day;
    if (last < day || last - day > 60) throw new Error(`"${raw}": the end is before the start`);
    busy.push([day * DAY + a, last * DAY + b]);
  }
  if (!busy.length && lead === null) throw new Error('give busy, or from and to for the days');
  const first = lead ?? Math.floor(Math.min(...busy.map((b) => b[0])) / DAY), end = arg('to') ? dayNo(arg('to')) : busy.length ? Math.max(first, Math.floor((Math.max(...busy.map((b) => b[1])) - 1) / DAY)) : first;
  if (end < first || end - first > 60) throw new Error('to must be from 0 to 60 days after from');
  busy.sort((x, y) => x[0] - y[0]);
  const clash = busy.slice(1).filter((b, i) => b[0] < Math.max(...busy.slice(0, i + 1).map((x) => x[1]))).length, days = [];
  let total = 0;
  for (let d = first; d <= end; d++) {
    let at = d * DAY + open; const stop = d * DAY + close, free = [], take = (a, b) => { if (b - a >= least) { free.push(`${show(a - d * DAY)}-${show(b - d * DAY)}`); total += b - a; } };
    for (const [a, b] of busy) { if (b <= at || a >= stop || a === b) continue; if (a > at) take(at, a); at = Math.max(at, b); }
    if (at < stop) take(at, stop);
    days.push({ day: `${week(d)} ${nameOf(d)}`, free: free.length ? free : 'nothing' });
  }
  return { between: `${show(open)}-${show(close)}`, at_least_minutes: least, days, free_hours: round(total / 60, 6), ...(clash ? { note: `${clash} appointment${clash === 1 ? ' overlaps' : 's overlap'} another` } : {}) };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
