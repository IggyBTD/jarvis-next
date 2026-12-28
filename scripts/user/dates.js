// Dates and clock times: the time between two, a time added or taken away, and the same moment in another time zone.
// Pure except for one thing: "today", "now" and a missing from read this computer's clock, and the answer then says which day was used.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const DAY = 86_400_000, MIN = 60_000;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (n) => String(n).padStart(2, '0');
const utc = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi); // a wall-clock time written down as if it were UTC
const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
const ymd = (t) => { const x = new Date(t); return `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}-${two(x.getUTCDate())}`; };
const hm = (t) => { const x = new Date(t); return `${two(x.getUTCHours())}:${two(x.getUTCMinutes())}`; };
const weekday = (t) => DAYS[new Date(t).getUTCDay()];
const plural = (n, w) => `${n} ${w}${Math.abs(n) === 1 ? '' : 's'}`;

const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
function wall(ms, zone) { // the wall clock of a moment in a zone
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return utc(p.year, p.month, p.day, p.hour, p.minute);
}
const now = () => wall(Date.now(), here);

// -> { t, date: has a date, time: has a clock time }
function moment(name, text) {
  const low = text.toLowerCase();
  if (low === 'now') return { t: now(), date: true, time: true };
  const word = { today: 0, tomorrow: 1, yesterday: -1 };
  const m = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(today|tomorrow|yesterday))?(?:(?:^|[ T]+(?:at )?)(\d{1,2}):(\d{2})(?::00)?)?$/i.exec(text);
  if (!m || !text) throw new Error(`${name}: write "${text.slice(0, 40)}" as YYYY-MM-DD, YYYY-MM-DD HH:MM, HH:MM, today or now`);
  const [, y, mo, d, w, h, mi] = m;
  if (h !== undefined && (Number(h) > 23 || Number(mi) > 59)) throw new Error(`${name}: ${h}:${mi} is not a time on a 24 hour clock`);
  const clock = h === undefined ? 0 : (Number(h) * 60 + Number(mi)) * MIN;
  if (w) return { t: Math.floor(now() / DAY) * DAY + word[w.toLowerCase()] * DAY + clock, date: true, time: h !== undefined };
  if (!y) return { t: clock, date: false, time: true };
  if (Number(y) < 1600) throw new Error(`${name}: years before 1600 are not supported`);
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > daysIn(Number(y), Number(mo))) throw new Error(`${name}: there is no ${text}`);
  return { t: utc(Number(y), Number(mo), Number(d)) + clock, date: true, time: h !== undefined };
}
const show = (m) => (m.date ? `${ymd(m.t)}${m.time ? ` ${hm(m.t)}` : ''}` : hm(m.t));

const UNIT = { y: 'months', year: 'months', mo: 'months', month: 'months', w: 'days', week: 'days', d: 'days', day: 'days', weekday: 'weekdays', workday: 'weekdays', h: 'min', hr: 'min', hour: 'min', m: 'min', min: 'min', minute: 'min' };
const SIZE = { y: 12, year: 12, w: 7, week: 7, h: 60, hr: 60, hour: 60 };
function span(text) { // "2h16m", "-50 min", "1 month 3 days", "-2 h 15 min" (both taken away)
  const out = { months: 0, days: 0, weekdays: 0, min: 0 };
  let sign = 1, rest = text.toLowerCase().replace(/,|\band\b/g, ' ').trim();
  if (!rest) throw new Error('add is empty');
  while (rest) {
    const m = /^([+-])?\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*/.exec(rest), u = m && [m[3], m[3].replace(/s$/, '')].find((x) => Object.hasOwn(UNIT, x));
    if (!u) throw new Error(`add: cannot read "${rest.slice(0, 40)}", write it like 2 weeks 3 days, -50 min or 10 weekdays`);
    if (m[1]) sign = m[1] === '-' ? -1 : 1;
    let n = sign * Number(m[2]) * (SIZE[u] ?? 1), kind = UNIT[u];
    if (kind === 'days' && !Number.isInteger(n)) { n *= 1440; kind = 'min'; }
    if (kind === 'min') n = Math.round(n * 1e6) / 1e6;
    if (!Number.isInteger(n)) throw new Error(`add: "${m[0].trim()}" is not a whole number of ${kind === 'min' ? 'minutes' : kind}`);
    if (Math.abs(n) > 1e8) throw new Error('add: that is too far away');
    out[kind] += n; rest = rest.slice(m[0].length);
  }
  return out;
}
function addMonths(t, n) {
  const x = new Date(t), all = x.getUTCFullYear() * 12 + x.getUTCMonth() + n, y = Math.floor(all / 12), mo = all - y * 12 + 1;
  const day = Math.min(x.getUTCDate(), daysIn(y, mo));
  return { t: utc(y, mo, day) + (t - Math.floor(t / DAY) * DAY), cut: day !== x.getUTCDate() };
}
const isWork = (t) => { const w = new Date(t).getUTCDay(); return w > 0 && w < 6; };
function weekdaysBetween(a, b) { // Monday to Friday, the first day counted and the last not
  const n = Math.round((b - a) / DAY); let c = Math.floor(n / 7) * 5;
  for (let i = Math.floor(n / 7) * 7; i < n; i++) if (isWork(a + i * DAY)) c += 1;
  return c;
}
const isoWeek = (t) => { const x = Math.floor(t / DAY) * DAY, th = x + (3 - ((new Date(x).getUTCDay() + 6) % 7)) * DAY; return Math.floor((th - utc(new Date(th).getUTCFullYear(), 1, 1)) / (7 * DAY)) + 1; };
const long = (min) => { const h = Math.floor(min / 60), m = min % 60; return [h && plural(h, 'hour'), (m || !h) && plural(m, 'minute')].filter(Boolean).join(' '); };

function between(a, b) {
  if (a.date !== b.date) throw new Error('give both with a date, or both as a time only');
  if (!a.date) { const next = b.t < a.t, min = (b.t + (next ? DAY : 0) - a.t) / MIN; return { from: show(a), to: show(b), minutes: min, duration: long(min), ...(next ? { note: 'to is taken as the next day' } : {}) }; }
  const [lo, hi] = a.t <= b.t ? [a.t, b.t] : [b.t, a.t], sign = a.t <= b.t ? 1 : -1;
  const out = { from: `${weekday(a.t)} ${show(a)}`, to: `${weekday(b.t)} ${show(b)}` };
  if (a.time || b.time) { const min = (hi - lo) / MIN; Object.assign(out, { minutes: sign * min, duration: `${min >= 1440 ? `${plural(Math.floor(min / 1440), 'day')} ` : ''}${long(min % 1440)}` }); }
  const [x, y] = [Math.floor(lo / DAY) * DAY, Math.floor(hi / DAY) * DAY], days = (y - x) / DAY;
  let months = (new Date(y).getUTCFullYear() - new Date(x).getUTCFullYear()) * 12 + new Date(y).getUTCMonth() - new Date(x).getUTCMonth();
  if (addMonths(x, months).t > y) months -= 1;
  const rest = (y - addMonths(x, months).t) / DAY;
  Object.assign(out, { calendar_days: sign * days, weeks: `${plural(Math.floor(days / 7), 'week')} ${plural(days % 7, 'day')}`, months: `${plural(Math.floor(months / 12), 'year')} ${plural(months % 12, 'month')} ${plural(rest, 'day')}`, weekdays: weekdaysBetween(x, y) });
  if (sign < 0) out.note = 'to is before from';
  return out;
}

const place = (z) => {
  const want = z.trim().toLowerCase().replace(/\s+/g, '_');
  const hit = Intl.supportedValuesOf('timeZone').filter((n) => n.toLowerCase() === want || n.toLowerCase().split('/').at(-1) === want);
  if (hit.length === 1) return hit[0];
  const tries = want.includes('/') || want === 'utc' || want === 'gmt' ? [want] : /^[a-z_-]+$/.test(want) ? ['Europe', 'America', 'Asia', 'Africa', 'Australia', 'Pacific', 'Atlantic', 'Indian'].map((r) => `${r}/${want}`) : []; // names the list has under an older spelling
  for (const t of tries) { try { return new Intl.DateTimeFormat('en', { timeZone: t }).resolvedOptions().timeZone; } catch { /* not there */ } }
  throw new Error(`unknown time zone "${z.slice(0, 40)}": give a zone or its city, like America/New_York, New York or UTC`);
};
function zones(m, from, to) {
  const [a, b] = [from ? place(from) : here, place(to)];
  const day = m.date ? m.t : Math.floor(wall(Date.now(), a) / DAY) * DAY + m.t;
  // the moments at which that zone's clock shows this time: one, or two when the clocks go back, or none when they go forward
  const hits = [...new Set([-1, 0, 1].map((k) => { const guess = day + k * DAY; return day - (wall(guess, a) - guess); }))].filter((t) => wall(t, a) === day).sort((x, y) => x - y);
  if (!hits.length) throw new Error(`${ymd(day)} ${hm(day)} does not exist in ${a}: the clocks go forward then`);
  const t = wall(hits[0], b);
  return { from: `${weekday(day)} ${ymd(day)} ${hm(day)}`, zone: a, result: `${weekday(t)} ${ymd(t)} ${hm(t)}`, to_zone: b, hours_ahead: (t - day) / 3_600_000, ...(hits.length > 1 ? { note: 'the clocks go back then, so this time comes twice; the first one is used' } : {}) };
}

function main() {
  const [from, to, add, zone, toZone] = ['from', 'to', 'add', 'zone', 'to_zone'].map(arg);
  if ([to, add, toZone].filter(Boolean).length > 1) throw new Error('give one of to, add or to_zone');
  if (zone && !toZone) throw new Error('zone needs to_zone as well');
  if (toZone && (!from || from.toLowerCase() === 'now')) { const a = zone ? place(zone) : here; return zones({ t: wall(Date.now(), a), date: true }, a, toZone); }
  const a = moment('from', from ?? 'today');
  if (toZone) { if (!a.time) throw new Error('from needs a clock time for another time zone'); return zones(a, zone, toZone); }
  if (to) return between(a, moment('to', to));
  if (add) {
    const s = span(add), m = addMonths(a.t, s.months);
    if (!a.date && (s.months || s.days || s.weekdays)) throw new Error('from is only a time: give it a date to add days');
    let t = m.t + s.days * DAY;
    for (let left = Math.abs(s.weekdays), step = Math.sign(s.weekdays) * DAY; left > 0;) { if (left > 100000) throw new Error('add: that is too far away'); t += step; if (isWork(t)) left -= 1; }
    t += s.min * MIN;
    if (a.date && (!Number.isFinite(t) || t < utc(1600, 1, 1) || t > utc(9999, 12, 31))) throw new Error('add: that is too far away');
    if (!a.date) { const off = Math.floor(t / DAY); return { from: show(a), add, result: hm(t), ...(off ? { note: off === 1 ? 'the next day' : off === -1 ? 'the day before' : `${Math.abs(off)} days ${off > 0 ? 'later' : 'earlier'}` } : {}) }; }
    const r = { t, date: true, time: a.time || s.min !== 0 };
    return { from: `${weekday(a.t)} ${show(a)}`, add, result: `${weekday(t)} ${show(r)}`, ...(m.cut ? { note: 'that month is shorter, so its last day was taken' } : {}) };
  }
  if (!a.date) throw new Error('give to, add or to_zone with a time');
  const y = new Date(a.t).getUTCFullYear(), today = Math.floor(now() / DAY), d = Math.floor(a.t / DAY);
  return { date: show(a), weekday: weekday(a.t), iso_week: isoWeek(a.t), day_of_year: d - utc(y, 1, 1) / DAY + 1, leap_year: daysIn(y, 2) === 29, today: ymd(today * DAY), days_from_today: d - today };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
