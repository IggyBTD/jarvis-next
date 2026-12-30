// iCloud Mail and Calendar with an app-specific password (made at account.apple.com; it can be withdrawn there on its own). The tools here
// only read: mail over IMAP (the mailbox is opened with EXAMINE, so nothing is even marked as read), the calendar over CalDAV. Changes are
// in writes/apple.js, with the same two connections. iCloud Drive has no
// public way in, so it is not here. The password is only ever sent to Apple's own hosts below, over TLS.
import { AuthError, loadToken } from '../digest/google.js';
import { clip } from '../../shared/util.js';
import { accountPicker, cut } from './account-pick.js';
import { cleanBody, stripHtml } from './google-tools.js';
import { MAX_FILE } from '../../shared/doc-text.js';
import { span, localIso } from './calendar-span.js';

const IMAP = { host: 'imap.mail.me.com', port: 993, secure: true };
const DAV = 'https://caldav.icloud.com/';
const appleHost = (u) => u.protocol === 'https:' && /(^|\.)icloud\.com$/.test(u.hostname);
const ICLOUD = /@(icloud|me|mac)\.com$/i;
const BODY = 1200, BODY_FULL = 5000;
const DAY = 86_400_000;

// Only the shape Apple gives an app-specific password is taken, so the person's real Apple password is never sent or saved by mistake.
export function tidyApple(t) {
  const letters = t.replace(/[\s-]/g, '').toLowerCase();
  if (!/^[a-z]{16}$/.test(letters)) throw Object.assign(new Error('That is not an app-specific password: it looks like abcd-efgh-ijkl-mnop. Never use your Apple Account password here.'), { status: 400 });
  return letters.match(/.{4}/g).join('-');
}

// ---- mail -------------------------------------------------------------------------------------------------------------------------------
export async function withMailbox({ user, token, imap = IMAP }, fn, { readOnly = true } = {}) {
  const { ImapFlow } = await import('imapflow');
  const c = new ImapFlow({ ...imap, auth: { user, pass: token }, logger: false, disableAutoIdle: true, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000 });
  c.on('error', () => {}); // a dropped connection also rejects the call that is waiting; without a listener it would end the server
  try {
    try { await c.connect(); } catch (e) { throw e.authenticationFailed ? new AuthError('Apple does not accept this app-specific password for Mail.') : new Error(`iCloud Mail could not be reached (${e.code ?? e.message})`); }
    // ponytail: the inbox only; add a folder parameter when archived mail is asked for
    const lock = await c.getMailboxLock('INBOX', { readOnly });
    try { return await fn(c); } finally { lock.release(); }
  } finally { await c.logout().catch(() => {}); c.close(); }
}
export const person = (l) => (l ?? []).map((p) => (p.name ? `${p.name} <${p.address ?? ''}>` : p.address ?? '')).join(', ');
const parts = (n) => (n?.childNodes ? n.childNodes.flatMap(parts) : n ? [n] : []);

const searchMail = (login, { query, unread, max, since }) => withMailbox(login, async (c) => {
  const uids = await c.search({ ...(query ? { text: query } : {}), ...(unread ? { seen: false } : {}), ...(since ? { since } : {}), ...(query || unread ? {} : { all: true }) }, { uid: true });
  const newest = (uids || []).sort((a, b) => b - a).slice(0, max);
  if (!newest.length) return [];
  const got = await c.fetchAll(newest.join(','), { envelope: true, flags: true }, { uid: true });
  return got.sort((a, b) => b.uid - a.uid).map((m) => ({ id: String(m.uid), from: person(m.envelope?.from), subject: m.envelope?.subject ?? '', date: m.envelope?.date?.toISOString?.(), unread: !m.flags?.has('\\Seen') }));
});

// for the digest (server/digest/sources.js)
export const unreadMail = (login, max, since) => searchMail(login, { unread: true, max, since });

const readMails = (login, ids, limit) => withMailbox(login, async (c) => {
  const out = [];
  for (const id of ids) {
    const m = await c.fetchOne(id, { envelope: true, bodyStructure: true }, { uid: true });
    if (!m) { out.push({ id, error: 'not found' }); continue; }
    const all = parts(m.bodyStructure);
    const inline = all.filter((p) => p.disposition !== 'attachment');
    const body = inline.find((p) => p.type === 'text/plain') ?? inline.find((p) => p.type === 'text/html');
    let text = '';
    if (body) {
      const { content } = await c.download(id, body.part ?? '1', { uid: true, maxBytes: 200_000 });
      const chunks = [];
      for await (const x of content) chunks.push(x);
      text = Buffer.concat(chunks).toString('utf8');
      if (body.type === 'text/html') text = stripHtml(text);
    }
    out.push({ id, from: person(m.envelope?.from), to: person(m.envelope?.to), cc: person(m.envelope?.cc), subject: m.envelope?.subject ?? '', date: m.envelope?.date?.toISOString?.(),
      attachments: all.map((p) => p.dispositionParameters?.filename ?? p.parameters?.name).filter(Boolean), body: clip(cleanBody(text), limit) });
  }
  return out;
});

// one file of a mail, for mail_attachment (attachment-tools.js)
const fileOf = (login, id, choose) => withMailbox(login, async (c) => {
  const m = await c.fetchOne(id, { bodyStructure: true }, { uid: true });
  if (!m) throw Object.assign(new Error('no mail with that id'), { status: 404 });
  const x = choose(parts(m.bodyStructure).map((p) => ({ key: p.part ?? '1', name: p.dispositionParameters?.filename ?? p.parameters?.name, size: p.size ?? 0, mime: p.type ?? '' })).filter((p) => p.name));
  const { content } = await c.download(id, x.key, { uid: true, maxBytes: MAX_FILE });
  const chunks = [];
  for await (const b of content) chunks.push(b);
  return { ...x, bytes: Buffer.concat(chunks) };
});

// ---- calendar --------------------------------------------------------------------------------------------------------------------------
export const unxml = (s) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'g'))].map((m) => m[1]);
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';
const propfind = (props) => `<?xml version="1.0" encoding="utf-8"?><d:propfind ${NS}><d:prop>${props}</d:prop></d:propfind>`;

export function dav({ user, token, fetchImpl = fetch, davUrl = DAV, hostOk = appleHost }) {
  return async (method, href, base, depth, body, more = {}) => {
    const url = new URL(href, base ?? davUrl);
    if (!hostOk(url)) throw new Error('the calendar server pointed to an address outside iCloud');
    const res = await fetchImpl(url, { method, headers: { authorization: `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`, depth: String(depth), 'content-type': 'application/xml; charset=utf-8', ...more }, body, signal: AbortSignal.timeout(20_000) });
    if (res.status === 401) throw new AuthError('Apple does not accept this app-specific password for Calendar.');
    if (!res.ok) throw Object.assign(new Error(res.status === 412 ? 'the event was changed somewhere else in the meantime' : `iCloud Calendar answered ${res.status}`), { status: res.status });
    return { xml: await res.text(), url: res.url || url.href, tag: res.headers?.get('etag') };
  };
}
// who this is, and where the calendars are
async function principal(login) {
  const ask = dav(login);
  const a = await ask('PROPFIND', '', undefined, 0, propfind('<d:current-user-principal/>'));
  const me = tags(tags(a.xml, 'current-user-principal')[0] ?? '', 'href')[0];
  if (!me) throw new Error('iCloud Calendar did not say who this is');
  const b = await ask('PROPFIND', unxml(me).trim(), a.url, 0, propfind('<c:calendar-home-set/><c:calendar-user-address-set/>'));
  return { ask, home: unxml(tags(tags(b.xml, 'calendar-home-set')[0] ?? '', 'href')[0] ?? '').trim(), at: b.url,
    addresses: tags(tags(b.xml, 'calendar-user-address-set')[0] ?? '', 'href').map((h) => unxml(h).trim()).filter((h) => /^mailto:/i.test(h)).map((h) => decodeURIComponent(h.slice(7))) };
}

// The events of one calendar file between two moments, repeats worked out (iCloud sends the rule, not the days).
export async function occurrences(ics, from, to) {
  const ICAL = (await import('ical.js')).default;
  const cal = new ICAL.Component(ICAL.parse(ics));
  for (const z of cal.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(z);
  const all = cal.getAllSubcomponents('vevent');
  const out = [];
  const add = (item, start, end) => {
    const s = start.toJSDate(), e = (end ?? start).toJSDate();
    if (item.component.getFirstPropertyValue('status') === 'CANCELLED' || s >= to || (e <= from && s < from)) return;
    out.push({ start: start.isDate ? start.toString() : s.toISOString(), end: end ? (end.isDate ? end.toString() : e.toISOString()) : undefined, allDay: start.isDate, title: item.summary || '(no title)', location: item.location ?? '' });
  };
  const masters = all.filter((v) => !v.hasProperty('recurrence-id'));
  if (!masters.length) for (const v of all) { const ev = new ICAL.Event(v, { exceptions: [] }); add(ev, ev.startDate, ev.endDate); } // only moved single days of a series were sent
  for (const v of masters) {
    const ev = new ICAL.Event(v);
    if (!ev.isRecurring()) { add(ev, ev.startDate, ev.endDate); continue; }
    const it = ev.iterator();
    // a day moved out of its place can lie before or after where it was: a week on both sides covers it
    for (let n = it.next(), i = 0; n && i < 20_000 && n.toJSDate() < new Date(to.getTime() + 7 * DAY); n = it.next(), i++) {
      if (n.toJSDate() < new Date(from.getTime() - 40 * DAY)) continue;
      const o = ev.getOccurrenceDetails(n);
      add(o.item, o.startDate, o.endDate);
    }
  }
  return out;
}

// the calendars that hold events; writable: not one that is only subscribed to or shared for reading
export async function calendarsOf(login) {
  const { ask, home, at } = await principal(login);
  if (!home) return { ask, calendars: [] };
  const list = await ask('PROPFIND', home, at, 1, propfind('<d:resourcetype/><d:displayname/><d:current-user-privilege-set/><c:supported-calendar-component-set/>'));
  const may = (r) => { const p = tags(r, 'current-user-privilege-set')[0]; return p === undefined || /<(?:[\w-]+:)?(all|write|write-content|bind)\s*\/?>/.test(p); };
  const calendars = tags(list.xml, 'response').filter((r) => /<(?:[\w-]+:)?calendar(?:\s[^>]*)?\/?>/.test(tags(r, 'resourcetype')[0] ?? '') && (!/supported-calendar-component-set/.test(r) || /name=["']VEVENT["']/.test(r)))
    .map((r) => ({ href: new URL(unxml(tags(r, 'href')[0] ?? '').trim(), list.url).href, name: unxml(tags(r, 'displayname')[0] ?? ''), writable: may(r) }));
  return { ask, calendars };
}

const stamp = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
export async function events(login, days, now, day) {
  const { from, to } = span(day, days, now);
  const { ask, calendars } = await calendarsOf(login);
  const query = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query ${NS}><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${stamp(from)}" end="${stamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const read = await Promise.allSettled(calendars.map(async (cal) => {
    const r = await ask('REPORT', cal.href, undefined, 1, query);
    // id: the address of the event on Apple's server, which is what a change needs
    const lists = await Promise.all(tags(r.xml, 'response').map(async (x) => { const id = new URL(unxml(tags(x, 'href')[0] ?? '').trim(), r.url).href; return (await occurrences(unxml(tags(x, 'calendar-data')[0] ?? ''), from, to)).map((e) => ({ id, ...e })); }).map((p) => p.catch(() => []))); // one unreadable event does not hide the rest
    return lists.flat().map((e) => ({ ...e, calendar: cal.name }));
  }));
  // one calendar that does not answer leaves the others; the list then says there is more than it holds
  const found = read.filter((r) => r.status === 'fulfilled');
  if (read.length && !found.length) throw read[0].reason;
  return cut(found.flatMap((r) => r.value), found.length < read.length);
}

// ---- connecting and the tools ------------------------------------------------------------------------------------------------------------
// Calendar signs in with the Apple Account address, Mail with the @icloud.com one, which the calendar server names. Either is enough.
export async function checkApple({ token, user, mailUser }, opts = {}) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user ?? '')) throw new AuthError('Give the email address of the Apple Account.');
  let addresses = [];
  let calendar = null, mail = null;
  try { ({ addresses } = await principal({ user, token, ...opts })); } catch (e) { calendar = e; }
  const names = [...new Set([mailUser, ...[user, ...addresses].filter((a) => ICLOUD.test(a)).flatMap((a) => [a, a.split('@')[0]])].filter(Boolean))].slice(0, 4);
  let works = null;
  for (const n of names) { try { await withMailbox({ user: n, token, ...opts }, async () => {}); works = n; break; } catch (e) { mail = e; if (!(e instanceof AuthError)) break; } }
  if (!works) mail ??= new AuthError('No iCloud Mail address belongs to this Apple Account.');
  if (calendar && !works) throw calendar instanceof AuthError && mail instanceof AuthError ? new AuthError('Apple does not accept this address with this app-specific password.') : [calendar, mail].find((e) => !(e instanceof AuthError));
  return { email: user, keep: { mailUser: works, calendar: !calendar }, note: !works ? 'Calendar only: this Apple Account has no iCloud Mail that answers.' : calendar ? 'Mail only: the calendar did not answer.' : undefined };
}

export function appleLogin(a, opts = {}) {
  let t = null;
  try { t = loadToken(a.tokenFile); } catch { /* unreadable */ }
  if (!t?.token) throw new AuthError('The saved Apple password cannot be read.');
  return { ...t, ...opts };
}
export const mailLogin = (l) => { if (!l.mailUser) throw new Error('this Apple Account has no iCloud Mail connected'); return { ...l, user: l.mailUser }; };

export function registerAppleTools(router, { accounts, opts = {}, now = Date.now, timeZone }) {
  const { gather, firstOf } = accountPicker({ service: 'Apple', accounts, clientFor: (a) => appleLogin(a, opts) });
  const reg = (name, handler) => router.register({ name, handler, available: () => accounts.connected().length > 0 });
  // whether the words given for the account fit more than one (two can be "Personal"): then they say nothing about an id
  const several = (account) => { const w = account?.trim().toLowerCase(); return accounts.connected().filter((a) => !w || [a.name, a.email, a.kind].some((x) => x?.toLowerCase() === w)).length > 1; };

  const local = (t, allDay) => (t && !allDay && timeZone ? localIso(Date.parse(t), timeZone) : t);
  reg('apple_calendar_events', ({ account, days = 7, from }) => gather(account, async (l, who) => { const list = await events(l, days, now(), from); return cut(list.map((e) => ({ account: who, ...e, start: local(e.start, e.allDay), end: local(e.end, e.allDay) })), list.more); })
    .then(({ items, ...r }) => ({ ...r, ...(items.length > 100 ? { more: true } : {}), items: items.sort((x, y) => Date.parse(x.start) - Date.parse(y.start)).slice(0, 100) })));
  reg('apple_mail_search', ({ account, query, max = 10, unread }) => gather(account, async (l, who) => (await searchMail(mailLogin(l), { query, unread, max })).map((m) => ({ account: who, ...m }))));
  reg('apple_mail_read', async ({ account, id, ids, full }) => {
    const want = ids?.length ? ids : id ? [id] : null;
    if (!want) throw new Error('Give an id, or ids to read several mails at once.');
    const limit = full ? Math.min(BODY_FULL, Math.floor(12_000 / want.length)) : BODY;
    // the number of a mail means nothing in another mailbox, so with several accounts the model has to say which
    if (several(account)) throw new Error('Several Apple accounts are connected: say which account the ids came from, by its address.');
    const got = await firstOf(account, async (l, who) => (await readMails(mailLogin(l), want, limit)).map((m) => ({ account: who, ...m })));
    if (!ids?.length && got[0].error) throw new Error('no mail with that id');
    return ids?.length ? { items: got } : got[0];
  });
  return { attachment: (account, id, choose) => { if (several(account)) throw new Error('Several Apple accounts are connected: say which account the id came from, by its address.'); return firstOf(account, (l) => fileOf(mailLogin(l), id, choose)); } };
}
