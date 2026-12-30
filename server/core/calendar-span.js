// The days a calendar tool looks at: from now on, or from a day the model names, which can lie in the past.
export function span(day, days, now) {
  let at = now;
  if (day !== undefined) {
    const [y, m, d] = String(day).split('-').map(Number), local = new Date(y, m - 1, d); // the start of that day on the home server's clock, which is the user's
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || local.getMonth() !== m - 1 || local.getDate() !== d) throw new Error(`"${day}" is not a day: write 2026-12-24.`);
    at = local.getTime();
  }
  const to = new Date(at); to.setDate(to.getDate() + days);
  return { from: new Date(at), to };
}

// Microsoft gives an all-day event as two midnights of the event's own zone, told in UTC (23:00 the day before): the nearest day is meant.
export const nearest = (iso) => new Date(Date.parse(iso) + 43_200_000).toISOString().slice(0, 10);

// A moment as the user's clock shows it, with the offset (2026-12-24T15:00:00+01:00), which is how Google's calendar says it too.
export function localIso(ms, timeZone) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  const wall = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
  const off = Math.round((Date.parse(`${wall}Z`) - ms) / 60_000), two = (n) => String(Math.floor(n)).padStart(2, '0');
  return `${wall}${off < 0 ? '-' : '+'}${two(Math.abs(off) / 60)}:${two(Math.abs(off) % 60)}`;
}
