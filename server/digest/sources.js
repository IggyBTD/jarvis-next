// Where the digest reads the calendar and the unread mail: every account connected on the Accounts page (Google, Microsoft,
// Apple). The single Google token of scripts/google-auth.js (`legacy`) is read only while no account is connected. Both calls give
// a list, and for accounts also: `read`, how many answered, and `failed`, [{ label, auth, message }] for those that did not.
import { createGoogle, AuthError } from './google.js';
import { createMicrosoft } from '../core/microsoft-tools.js';
import { appleLogin, events, mailLogin, unreadMail } from '../core/apple-tools.js';
import { dayReaders } from '../core/day-facts.js';
import { clip } from '../../shared/util.js';

const RECENT = 2 * 86_400_000; // unread mail of the last two days, as for the single token

export function createDigestSources({ legacy, legacyReady = () => false, googleAccounts, googleClientFile, msAccounts, msClientFile, appleAccounts, fetchImpl, now = Date.now, appleEvents = events, appleMail = unreadMail }) {
  const google = (o) => createGoogle({ ...o, ...(fetchImpl ? { fetchImpl } : {}) });
  const microsoft = (o) => createMicrosoft({ ...o, ...(fetchImpl ? { fetchImpl } : {}) });
  const stores = [googleAccounts, msAccounts, appleAccounts];
  const connected = () => stores.flatMap((s) => s.connected());
  const label = (a) => a.email || a.name;
  const ended = () => stores.flatMap((s) => s.list().filter((a) => a.status === 'expired')).map((a) => ({ label: label(a), auth: true }));
  const old = () => !connected().length && (legacyReady() || !ended().length);

  // the calendars of one account, read the way the greeting reads them (school and shared ones too)
  const calendarOf = (only, a) => (from, to) => dayReaders({ googleClientFile, msClientFile, google, microsoft, apple: appleEvents, login: appleLogin, ...only({ connected: () => [a] }) })()[0].read(from, to);
  // an Apple account can be for Mail or for the calendar alone; one that cannot be opened is kept, so that it is reported
  const has = (a, part) => { try { const l = appleLogin(a); return part === 'mail' ? !!l.mailUser : l.calendar !== false; } catch { return true; } };

  async function gather(sources) {
    const got = await Promise.allSettled(sources.map(async (s) => s.read()));
    const failed = got.flatMap((r, i) => (r.status === 'fulfilled' ? [] : [{ label: sources[i].label, auth: r.reason instanceof AuthError, message: clip(String(r.reason?.message).replace(/\s+/g, ' '), 120) }]));
    return { lists: got.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])), failed: [...failed, ...ended()] };
  }
  const answer = (items, { lists, failed }) => Object.assign(items, { read: lists.length, failed });

  return {
    async calendar(fromIso, toIso) {
      if (old()) return legacy.calendar(fromIso, toIso);
      const from = new Date(fromIso), to = new Date(toIso);
      const sources = [
        ...googleAccounts.connected().map((a) => [a, (s) => ({ googleAccounts: s })]),
        ...msAccounts.connected().map((a) => [a, (s) => ({ msAccounts: s })]),
        ...appleAccounts.connected().filter((a) => has(a, 'calendar')).map((a) => [a, (s) => ({ appleAccounts: s })]),
      ].map(([a, only]) => ({ label: label(a), read: () => calendarOf(only, a)(from, to) }));
      const got = await gather(sources);
      if (!sources.length && !got.failed.length) return null; // mail only
      const seen = new Map(got.lists.flat().map((e) => [`${e.start}|${e.title}`, { start: e.start, end: e.end, allDay: e.allDay, summary: String(e.title || '(no title)').replace(/\s+/g, ' ') }])); // one event in two accounts is one
      return answer([...seen.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)), got);
    },
    async gmailUnread(max = 25) {
      if (old()) return legacy.gmailUnread(max);
      const since = new Date(now() - RECENT);
      const sources = [
        ...googleAccounts.connected().map((a) => ({ label: label(a), read: () => google({ clientFile: googleClientFile, tokenFile: a.tokenFile }).gmailUnread(max) })),
        ...msAccounts.connected().map((a) => ({ label: label(a), read: async () => {
          const filter = `receivedDateTime ge ${since.toISOString()} and isRead eq false`; // Graph wants what it sorts by to stand first in the filter
          const j = await microsoft({ clientFile: msClientFile, tokenFile: a.tokenFile, can: a.can }).api(`/me/mailFolders/inbox/messages?$top=${max}&$orderby=receivedDateTime desc&$filter=${encodeURIComponent(filter)}&$select=from,subject,bodyPreview`);
          return (j.value ?? []).map((m) => ({ from: `${m.from?.emailAddress?.name ?? ''} <${m.from?.emailAddress?.address ?? ''}>`.trim(), subject: m.subject ?? '', snippet: m.bodyPreview ?? '' }));
        } })),
        ...appleAccounts.connected().filter((a) => has(a, 'mail')).map((a) => ({ label: label(a), read: async () => (await appleMail(mailLogin(appleLogin(a)), max, since)).map((m) => ({ from: m.from, subject: m.subject, snippet: '' })) })),
      ];
      const got = await gather(sources);
      if (!sources.length && !got.failed.length) return null; // calendars only
      // one from each in turn, so that a full inbox does not crowd the others out
      const mails = [];
      for (let i = 0; mails.length < max && got.lists.some((l) => i < l.length); i++) for (const l of got.lists) if (i < l.length && mails.length < max) mails.push(l[i]);
      return answer(mails, got);
    },
  };
}
