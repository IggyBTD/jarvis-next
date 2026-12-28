// A few facts about the day, for the greeting (GET /api/day): computed here from the connected calendars, so the calendar
// itself never reaches the page. Read only, like the digest; no model. Event titles are other people's text (invitations):
// what leaves is a school subject from a fixed list, or the next event's title cleaned and cut to 40 characters. Nothing is logged.
import { createGoogle } from '../digest/google.js';
import { createMicrosoft } from './microsoft-tools.js';
import { appleLogin, events as appleEvents } from './apple-tools.js';
import { localParts } from './scheduler.js';

const BACK = 21, AHEAD = 22, DAY = 86_400_000, TTL = 15 * 60_000, AGAIN = 60_000;
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const cleanTitle = (s) => [...String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 40).join('').trim();

// ---- exams, holidays, birthdays ------------------------------------------------------------------------------------------------
const SUBJECTS = new Set(('maths math mates matematicas mathematiques physics fisica physique chemistry quimica chimie biology biologia biologie science ciencias history historia histoire '
  + 'geography geografia geographie english ingles anglais spanish espanol espagnol lengua french frances francais philosophy filosofia philosophie economics economia economie '
  + 'computing informatica informatique technology tecnologia dibujo literature literatura latin statistics estadistica lectura').split(' '));
const words = (title) => title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const subjectOf = (title) => { const w = words(String(title)).find((x) => SUBJECTS.has(plain(x))); return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''; };
// not the exam itself (results, revising for it), or an examination of another kind
const NOT_EXAM = /\b(results?|notas|resultados|revision|reviser|review|study(ing)?|estudiar|repas[oa]r?|prep|registration|inscripcion|medic[ao]l?|doctor|medico|dentist[ae]?|eye|blood|sangre|vista|vision|drive|driving|conducir|covid)\b|physical exam/;
const SURE = /\b(exams?|examen(es)?|parcial(es)?|recuperacion|midterms?|selectividad|ebau|evau|partiels?|bac blanc)\b/;
const WEAK = /\b(finals?|control|controle|test|quiz|prueba)\b/; // only next to a school subject: a final, a control and a test are also other things
export function isExam(title) {
  const t = plain(title);
  if (NOT_EXAM.test(t)) return false;
  return SURE.test(t) || /\b(PAU|BAC)\b/.test(String(title)) || (WEAK.test(t) && !!subjectOf(title)); // PAU and BAC in capitals: Pau is also a name
}
const HOLIDAY = /\b(holidays?|vacaciones|vacances|puente|festivo|no school|no hay clase|no lectivo|fin de curso|(winter|summer|easter|christmas|half[- ]term) break)\b/;
const MARKER = /\bfin de curso\b/; // on its own day it is a school day
const MINE = /\b(my birthday|mi cumple(anos)?|mon anniversaire)\b/;

// events: { allDay, start, end, title }. All day: dates, the end exclusive. Timed: instants.
export function findFacts(events, { now, timeZone, partial = false }) {
  const num = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
  const at = (iso) => num(localParts(Date.parse(iso), timeZone).date);
  const today = num(localParts(now, timeZone).date);
  const seen = new Set();
  const list = [];
  for (const e of events) {
    if (!e?.start || seen.has(`${e.start}|${e.title}`)) continue; // the same event in two accounts
    seen.add(`${e.start}|${e.title}`);
    try {
      const from = e.allDay ? num(e.start.slice(0, 10)) : at(e.start);
      const to = e.allDay ? Math.max(from, num((e.end ?? e.start).slice(0, 10)) - 1) : at(new Date(Math.max(Date.parse(e.start), Date.parse(e.end ?? e.start) - 1)).toISOString());
      if (Number.isFinite(from) && Number.isFinite(to)) list.push({ ...e, from, to, title: String(e.title ?? '') });
    } catch { /* an unreadable date: the event is left out */ }
  }

  const exams = list.filter((e) => isExam(e.title));
  const over = (e) => (e.allDay ? e.to < today : Date.parse(e.end ?? e.start) <= now);
  const coming = exams.filter((e) => !over(e)).sort((a, b) => a.from - b.from);
  const done = exams.filter(over).map((e) => e.to).sort((a, b) => b - a)[0];

  // holiday events that touch (or are only a weekend apart) are one stretch
  const stretches = [];
  for (const e of list.filter((x) => (x.allDay || x.to > x.from) && HOLIDAY.test(plain(x.title)) && !(x.to === x.from && MARKER.test(plain(x.title)))).sort((a, b) => a.from - b.from)) {
    const last = stretches.at(-1);
    if (last && e.from <= last.to + 3) last.to = Math.max(last.to, e.to); else stretches.push({ from: e.from, to: e.to });
  }
  const h = stretches.find((s) => s.to >= today);
  const date = (n) => new Date(n * DAY).toISOString().slice(0, 10);

  const timed = list.filter((e) => !e.allDay);
  const next = timed.map((e) => ({ e, minutes: Math.round((Date.parse(e.start) - now) / 60_000) })).filter((x) => x.minutes > 0 && x.minutes <= 180).sort((a, b) => a.minutes - b.minutes)[0];
  return {
    exam: coming.length ? { inDays: Math.max(0, coming[0].from - today), subject: subjectOf(coming[0].title) } : null,
    examsLeft: coming.length,
    examsOverDays: done === undefined ? null : today - done,
    holidays: h ? { state: h.from <= today ? 'on' : 'soon', first: date(h.from), last: date(h.to), long: h.to - h.from >= 3 } : null,
    busy: timed.filter((e) => e.from <= today && e.to >= today).length,
    next: next && cleanTitle(next.e.title) ? { minutes: next.minutes, title: cleanTitle(next.e.title) } : null,
    birthday: list.some((e) => e.from <= today && e.to >= today && MINE.test(plain(e.title))),
    partial,
  };
}

// ---- the calendars -------------------------------------------------------------------------------------------------------------
const q = encodeURIComponent;
const nearest = (iso) => new Date(Date.parse(iso) + DAY / 2).toISOString().slice(0, 10); // Microsoft gives an all-day event as two midnights

// All calendars of an account, a school's or a subscribed one too: that is where exams are. One that fails is left out; if all do, the account did not answer.
const mine = (ids, fallback) => (ids.length ? ids.slice(0, 10) : [fallback]);
async function every(list, read) {
  const got = await Promise.allSettled(list.map(read)), good = got.filter((r) => r.status === 'fulfilled');
  if (!good.length) throw got[0].reason;
  return good.flatMap((r) => r.value);
}

export function dayReaders({ googleAccounts, googleClientFile, msAccounts, msClientFile, appleAccounts, google = createGoogle, microsoft = createMicrosoft, apple = appleEvents, login = appleLogin }) {
  const of = (accounts, read) => (accounts?.connected() ?? []).map((a) => ({ id: a.id, read: (from, to) => read(a, from, to) }));
  return () => [
    ...of(googleAccounts, async (a, from, to) => {
      const g = google({ clientFile: googleClientFile, tokenFile: a.tokenFile });
      const list = await g.api(g.endpoints.calendar, '/users/me/calendarList?maxResults=100').then((r) => mine((r.items ?? []).filter((c) => (c.selected || c.primary) && !c.id.includes('#')).map((c) => c.id), 'primary'), () => ['primary']); // #: Google's own lists of public holidays and contacts' birthdays
      const items = await every(list, (id) => g.api(g.endpoints.calendar, `/calendars/${q(id)}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${q(from.toISOString())}&timeMax=${q(to.toISOString())}`).then((r) => r.items ?? []));
      return items.filter((e) => e.status !== 'cancelled' && !e.attendees?.some((x) => x.self && x.responseStatus === 'declined'))
        .map((e) => ({ start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, allDay: !e.start?.dateTime, title: e.summary ?? '' }));
    }),
    ...of(msAccounts, async (a, from, to) => {
      const g = microsoft({ clientFile: msClientFile, tokenFile: a.tokenFile, can: a.can });
      const list = await g.api('/me/calendars?$top=50&$select=id').then((r) => mine((r.value ?? []).map((c) => `/me/calendars/${q(c.id)}`), '/me'), () => ['/me']);
      const items = await every(list, (path) => g.api(`${path}/calendarView?startDateTime=${q(from.toISOString())}&endDateTime=${q(to.toISOString())}&$orderby=start/dateTime&$top=250&$select=subject,start,end,isAllDay,isCancelled`, { prefer: 'outlook.timezone="UTC"' }).then((r) => r.value ?? []));
      return items.filter((e) => !e.isCancelled && e.start?.dateTime && e.end?.dateTime).map((e) => {
        const [start, end] = [e.start, e.end].map((t) => `${t.dateTime.slice(0, 19)}Z`);
        return e.isAllDay ? { start: nearest(start), end: nearest(end), allDay: true, title: e.subject ?? '' } : { start, end, allDay: false, title: e.subject ?? '' };
      });
    }),
    ...of(appleAccounts, async (a, from, to) => apple(login(a), (to - from) / DAY, from.getTime())),
  ];
}

/**
 * The route's answer. readers(): one { id, read(from, to) } per connected calendar. What was read is kept 15 minutes, and
 * dropped at once when the connected accounts change. No calendar, the calendar turned off, or none answering: null.
 */
export function createDayFacts({ readers, timeZone, enabled = true, now = Date.now, waitMs = 8000 }) {
  let cache = null;
  async function load(list, t) {
    let slow;
    const late = new Promise((ok) => { slow = setTimeout(ok, waitMs, null); slow.unref?.(); });
    const all = await Promise.all(list.map((r) => Promise.race([Promise.resolve().then(() => r.read(new Date(t - BACK * DAY), new Date(t + AHEAD * DAY))).catch(() => null), late])));
    clearTimeout(slow);
    const got = all.filter(Array.isArray);
    return got.length ? { events: got.flat(), partial: got.length < list.length } : null;
  }
  return async function facts() {
    let list = [];
    try { list = enabled ? readers() : []; } catch { /* an unreadable account list: no facts */ }
    if (!list.length) return null;
    const t = now(), key = list.map((r) => r.id).join();
    if (!cache || cache.key !== key || t - cache.at >= TTL) {
      const mine = cache = { key, at: t, data: load(list, t) };
      mine.data.then((d) => { if (!d) mine.at = t - TTL + AGAIN; }); // nobody answered (the network was not up yet): asked again in a minute, not in 15
    }
    const data = await cache.data;
    try { return data && findFacts(data.events, { now: t, timeZone, partial: data.partial }); } catch { return null; }
  };
}
