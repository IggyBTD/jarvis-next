// Changes in iCloud Mail (SMTP to send, IMAP for the rest; the inbox only) and the iCloud calendar (CalDAV). account-writes.js decides, asks
// and calls these. The app-specific password goes to Apple's own hosts only, over TLS.
import { withMailbox, mailLogin, person, calendarsOf, dav } from '../apple-tools.js';
import { AuthError } from '../../digest/google.js';
import { mime } from './mime.js';
import { noAnswer } from './outcome.js';

const SMTP = { host: 'smtp.mail.me.com', port: 587, secure: false, requireTLS: true };
const ICLOUD = /@(icloud|me|mac)\.com$/i;
// the address mail is sent from: SMTP wants the whole @icloud.com one, while IMAP may have been happy with the part before the @
const addressOf = (l) => (l.mailUser.includes('@') ? l.mailUser : ICLOUD.test(l.user ?? '') ? l.user : `${l.mailUser}@icloud.com`);
const change = (l, fn) => withMailbox(mailLogin(l), fn, { readOnly: false });
async function folder(c, use) {
  const hit = (await c.list()).find((b) => b.specialUse === use);
  if (!hit) throw new Error(`iCloud Mail has no ${use.slice(1)} folder.`);
  return hit.path;
}
const FLAGS = { mark_read: ['messageFlagsAdd', '\\Seen'], mark_unread: ['messageFlagsRemove', '\\Seen'], star: ['messageFlagsAdd', '\\Flagged'], unstar: ['messageFlagsRemove', '\\Flagged'] };

export const mail = {
  original: (l, id) => withMailbox(mailLogin(l), async (c) => {
    const m = await c.fetchOne(id, { envelope: true, headers: ['references'] }, { uid: true });
    if (!m) throw new Error('no mail with that id');
    return { subject: m.envelope?.subject ?? '', from: person(m.envelope?.from), messageId: m.envelope?.messageId, references: m.headers?.toString().replace(/^references:/i, '').replace(/\s+/g, ' ').trim() };
  }),
  async send(l, message, { about, draft }) {
    const from = addressOf(l), m = { ...message, from };
    const raw = await mime(m, { about, keepBcc: draft });
    if (draft) { await change(l, async (c) => { await c.append(await folder(c, '\\Drafts'), raw, ['\\Draft', '\\Seen']); }); return {}; }
    const { default: nodemailer } = await import('nodemailer');
    const t = nodemailer.createTransport({ ...SMTP, ...l.smtp, auth: { user: from, pass: l.token }, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 30_000 });
    let r;
    try { r = await t.sendMail({ envelope: { from, to: [...m.to, ...m.cc, ...m.bcc] }, raw }); } catch (e) {
      // lost on the way after the connection stood: it may be out (account-writes.js says so)
      if (noAnswer(e) && !/^(Connection timeout|Greeting never received)$/.test(e.message)) throw e;
      throw e.code === 'EAUTH' ? new AuthError('Apple does not accept this app-specific password for sending mail.') : new Error(`iCloud Mail did not send it (${e.response ?? e.code ?? e.message})`);
    } finally { t.close(); }
    // Apple's server only passes the mail on: the copy in Sent is ours to make. The mail is out, so a failure here is a note, not an error.
    const kept = await change(l, async (c) => { await c.append(await folder(c, '\\Sent'), raw, ['\\Seen']); return true; }).catch(() => false);
    return { ...(r.rejected?.length ? { notAccepted: r.rejected } : {}), ...(kept ? {} : { note: 'It was sent, but no copy could be put in the Sent folder.' }) };
  },
  look: (l, ids) => withMailbox(mailLogin(l), async (c) => {
    const got = await c.fetchAll(ids.join(','), { envelope: true }, { uid: true });
    if (got.length < ids.length) throw new Error('one of these mails is not in the inbox any more');
    return got.map((m) => ({ from: person(m.envelope?.from), subject: m.envelope?.subject ?? '' }));
  }),
  change: (l, ids, what) => change(l, async (c) => {
    const uids = ids.join(',');
    const ok = FLAGS[what] ? await c[FLAGS[what][0]](uids, [FLAGS[what][1]], { uid: true }) : await c.messageMove(uids, await folder(c, what === 'archive' ? '\\Archive' : '\\Trash'), { uid: true });
    if (!ok) throw new Error('iCloud Mail did not make the change');
  }),
};

const ical = async () => (await import('ical.js')).default;
const ICS = { 'content-type': 'text/calendar; charset=utf-8' };
const eventUrl = (id) => { if (!/^https?:\/\/.+\.ics$/i.test(id)) throw new Error('that is not the id of an iCloud event'); return id; }; // dav() then refuses any host but Apple's
function fill(ICAL, ev, e) {
  const at = (v) => (e.times.allDay ? ICAL.Time.fromDateString(v) : ICAL.Time.fromJSDate(new Date(v), true));
  if (e.title !== undefined) ev.summary = e.title;
  if (e.location !== undefined) ev.location = e.location;
  if (e.notes !== undefined) ev.description = e.notes;
  if (e.times) { ev.startDate = at(e.times.start); ev.endDate = at(e.times.end); }
  ev.component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true));
}
async function target(l, name) {
  const { ask, calendars } = await calendarsOf(l);
  const may = calendars.filter((c) => c.writable);
  const hit = name ? may.find((c) => c.name.toLowerCase() === name.trim().toLowerCase()) : may[0];
  if (!hit) throw new Error(name ? `No calendar "${name}" that can be changed. There is: ${may.map((c) => c.name).join(', ') || 'none'}.` : 'This Apple Account has no calendar that can be changed.');
  return { ask, ...hit };
}
const noGuests = (e) => { if (e.guests?.length) throw new Error('JARVIS cannot invite guests in iCloud. Use a Google or Microsoft calendar for that, or leave the guests out.'); };

export const calendar = {
  async where(l, name) { return (await target(l, name)).name; },
  // An event with repeats or guests is left alone: a change here would reach every day of the series, or make Apple write to the guests.
  async get(l, id) {
    const { xml, tag } = await dav(l)('GET', eventUrl(id), undefined, 0);
    const ICAL = await ical();
    const cal = new ICAL.Component(ICAL.parse(xml));
    for (const z of cal.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(z);
    const all = cal.getAllSubcomponents('vevent');
    const ev = all[0] && new ICAL.Event(all[0]);
    if (!ev) throw new Error('that is not an event');
    if (all.length > 1 || ev.isRecurring() || all[0].hasProperty('recurrence-id')) throw new Error('This event repeats, and JARVIS cannot change repeating iCloud events. The user can change it in Calendar.');
    if (all[0].hasProperty('attendee')) throw new Error('This event has guests, and JARVIS cannot change such iCloud events. The user can change it in Calendar.');
    const v = (t) => (t.isDate ? t.toString() : t.toJSDate().toISOString());
    return { title: ev.summary || '(no title)', allDay: ev.startDate.isDate, start: v(ev.startDate), end: v(ev.endDate), location: ev.location, guests: [], cal, ev, tag };
  },
  async create(l, e) {
    noGuests(e);
    const { ask, href, name } = await target(l, e.calendar);
    const ICAL = await ical();
    const cal = new ICAL.Component('vcalendar');
    cal.addPropertyWithValue('version', '2.0');
    cal.addPropertyWithValue('prodid', '-//JARVIS//EN');
    const ev = new ICAL.Event(new ICAL.Component('vevent'));
    ev.uid = crypto.randomUUID();
    fill(ICAL, ev, e);
    cal.addSubcomponent(ev.component);
    const id = new URL(`${ev.uid}.ics`, href.endsWith('/') ? href : `${href}/`).href;
    await ask('PUT', id, undefined, 0, cal.toString(), { ...ICS, 'if-none-match': '*' });
    return { id, calendar: name };
  },
  async update(l, id, e, old) {
    noGuests(e);
    fill(await ical(), old.ev, e);
    old.ev.sequence = (old.ev.sequence ?? 0) + 1;
    await dav(l)('PUT', eventUrl(id), undefined, 0, old.cal.toString(), { ...ICS, ...(old.tag ? { 'if-match': old.tag } : {}) });
  },
  async remove(l, id, old) { await dav(l)('DELETE', eventUrl(id), undefined, 0, undefined, old.tag ? { 'if-match': old.tag } : {}); },
};
