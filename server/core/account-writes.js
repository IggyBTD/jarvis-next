// The tools that change things in the connected mail, calendar and file accounts: one tool per job for Google, Microsoft and Apple together,
// so the model's list stays short. The definitions are in config/server/actions.json, the services' own calls in writes/*.js. Every call goes
// through the router (policy, approval, audit) and to exactly one account. What reaches other people or removes something is T3, so it is
// never automatic in any mode; the rest is T2. Before the person is asked, dryRun looks up what the ids stand for, so the card names the mail,
// event or file and the account instead of a code.
import { pickOne } from './account-pick.js';
import { localToMs } from './reminders.js';
import { unknownWhen } from './writes/outcome.js';
import { clip } from '../../shared/util.js';

const NAMES = { google: 'Google', microsoft: 'Microsoft', apple: 'Apple' };
const DAY = 86_400_000;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const tiers = {
  mail_send: (a) => (a.draft === true ? 'T2' : 'T3'),
  mail_change: (a) => (['archive', 'mark_read', 'mark_unread', 'star', 'unstar'].includes(a.do) ? 'T2' : 'T3'),
  calendar_change: (a) => (['create', 'update'].includes(a.do) && !a.guests?.length && !a.notify ? 'T2' : 'T3'), // guests get an email
  drive_write: (a) => (['create', 'replace', 'append', 'rename'].includes(a.do) ? 'T2' : 'T3'),
};

// When an event is, from what the model gave: whole days as dates (the last day included), or times on this home's clock or with an offset.
// -> { allDay, start, end }: dates with the end excluded, or UTC instants. old: the event being moved, which keeps its length.
export function eventTimes({ start, end }, timezone, old = null) {
  if (!start && !end) return null;
  if (!start) throw new Error('Give start as well as end.');
  const allDay = isDay(start);
  if (end && isDay(end) !== allDay) throw new Error('Give start and end both as dates, or both with a time.');
  const at = (s) => {
    const ms = isDay(s) ? Date.parse(`${s}T00:00:00Z`) : /(Z|[+-]\d{2}:\d{2})$/.test(s) ? Date.parse(s) : localToMs(s.slice(0, 16), timezone);
    // Date.parse takes 30 February as 2 March: the day itself is checked, whatever time and offset follow it
    const day = s.slice(0, 10), real = isDay(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
    if (!Number.isFinite(ms) || !real) throw new Error(`"${s}" is not a real date or time.`);
    return ms;
  };
  const from = at(start);
  const length = old && old.allDay === allDay ? Date.parse(old.end) - Date.parse(old.start) : allDay ? DAY : 3_600_000;
  const to = end ? at(end) + (allDay ? DAY : 0) : from + length;
  if (to <= from) throw new Error('The event ends before it starts.');
  const out = (ms) => (allDay ? new Date(ms).toISOString().slice(0, 10) : new Date(ms).toISOString());
  return { allDay, start: out(from), end: out(to) };
}
// for the card: "Thu 24 Dec 2026, 15:00 to 16:00"
export function when(e, timezone) {
  const f = (v, o) => new Intl.DateTimeFormat('en-GB', { timeZone: e.allDay ? 'UTC' : timezone, ...o }).format(new Date(v));
  const day = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, hour = { hour: '2-digit', minute: '2-digit' };
  if (e.allDay) { const last = addDays(e.end, -1); return `${f(e.start, day)}${last > e.start ? ` to ${f(last, day)}` : ''}, all day`; }
  const a = f(e.start, day), b = f(e.end, day);
  return `${a}, ${f(e.start, hour)} to ${a === b ? '' : `${b}, `}${f(e.end, hour)}`;
}

/** services: { google|microsoft|apple: { accounts, clientFor(account), mail, calendar, files } } (writes/*.js) */
export function registerAccountWrites(router, { services, timezone }) {
  const part = (args, name) => {
    const s = services[args.service];
    if (!s?.[name]) throw new Error(`JARVIS cannot change ${name} at ${NAMES[args.service]}.`);
    const a = pickOne({ service: NAMES[args.service], accounts: s.accounts, account: args.account, part: args.service === 'apple' ? null : name });
    return { api: s[name], c: s.clientFor(a), account: `${NAMES[args.service]}, ${a.email || a.name}`, email: a.email };
  };
  const need = (args, ...keys) => { for (const k of keys) if (args[k] === undefined || args[k] === '' || args[k]?.length === 0) throw new Error(`Give ${k} to ${String(args.do).replace(/_/g, ' ')}.`); };
  // offered while any connected account can take such a change
  const some = (name) => () => Object.entries(services).some(([id, s]) => s[name] && s.accounts.connected().some((a) => id === 'apple' || (a.can ?? []).includes(name)));
  const reg = (name, on, dryRun, handler) => router.register({ name, tierOf: tiers[name], available: some(on), dryRun, handler });

  // ---- mail
  const mailOf = async (args) => {
    const m = part(args, 'mail');
    const about = args.reply_to ? await m.api.original(m.c, args.reply_to) : null;
    const subject = args.subject ?? (about ? (/^re:/i.test(about.subject) ? about.subject : `Re: ${about.subject}`) : '');
    if (!subject.trim()) throw new Error('Give a subject.');
    return { ...m, about, message: { from: m.email, to: args.to, cc: args.cc ?? [], bcc: args.bcc ?? [], subject, text: args.body } };
  };
  reg('mail_send', 'mail', async (args) => {
    const { account, about, message } = await mailOf(args);
    return { from: account, to: message.to.join(', '), ...(message.cc.length ? { cc: message.cc.join(', ') } : {}), ...(message.bcc.length ? { bcc: message.bcc.join(', ') } : {}), subject: message.subject, ...(about ? { answers: `${about.subject} (${about.from})` } : {}), then: args.draft ? 'saved as a draft, not sent' : 'sent' };
  }, async (args) => {
    const { api, c, account, about, message } = await mailOf(args);
    const r = await api.send(c, message, { about, draft: args.draft === true }).catch(unknownWhen(args.draft ? 'the draft was saved' : 'the mail was sent', args.draft ? 'in Drafts' : 'in Sent'));
    return { status: args.draft ? 'Saved as a draft' : 'Sent', account, to: message.to, subject: message.subject, ...r };
  });

  reg('mail_change', 'mail', async (args) => {
    const { api, c, account } = part(args, 'mail');
    return { account, do: args.do, mails: (await api.look(c, args.ids)).map((m) => clip(`${m.subject || '(no subject)'} (${m.from})`, 160)) };
  }, async (args) => {
    const { api, c, account } = part(args, 'mail');
    await api.change(c, args.ids, args.do);
    return { status: `${{ archive: 'Archived', trash: 'Moved to the trash:', mark_read: 'Marked as read:', mark_unread: 'Marked as unread:', star: 'Starred', unstar: 'Unstarred' }[args.do]} ${args.ids.length} mail${args.ids.length === 1 ? '' : 's'}`, account };
  });

  // ---- calendar
  const eventOf = async (args) => {
    const s = part(args, 'calendar');
    if (args.do === 'create') need(args, 'title', 'start'); else need(args, 'id');
    const old = args.do === 'create' ? null : await s.api.get(s.c, args.id);
    const times = args.do === 'delete' ? null : eventTimes(args, timezone, old);
    const given = Object.fromEntries(['title', 'location', 'notes', 'calendar', 'guests'].filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
    if (args.do === 'update' && !times && !['title', 'location', 'notes', 'guests'].some((k) => k in given)) throw new Error('Nothing to change was given.');
    return { ...s, old, change: { ...given, ...(times ? { times } : {}) } };
  };
  const shown = (e) => ({ title: e.title, when: when(e, timezone), ...(e.location ? { location: e.location } : {}), ...(e.guests?.length ? { guests: e.guests.join(', ') } : {}) });
  reg('calendar_change', 'calendar', async (args) => {
    const { api, c, account, old, change } = await eventOf(args);
    const { times, ...rest } = change;
    return { account, ...(old ? { event: shown(old) } : {}), ...(args.do === 'delete' ? { then: 'deleted' } : { [old ? 'becomes' : 'new']: { ...rest, ...(times ? { when: when(times, timezone) } : {}) } }),
      ...(!old && api.where ? { calendar: await api.where(c, args.calendar) } : {}), ...(args.guests?.length || (args.notify && old?.guests?.length) ? { mails: 'the guests get an email' } : {}) };
  }, async (args) => {
    const { api, c, account, old, change } = await eventOf(args);
    const notify = args.notify === true || !!args.guests?.length;
    const r = args.do === 'create' ? await api.create(c, change).catch(unknownWhen('the event was made', 'in the calendar')) : args.do === 'update' ? await api.update(c, args.id, change, old, notify) : await api.remove(c, args.id, old, notify);
    return { status: { create: 'Created', update: 'Changed', delete: 'Deleted' }[args.do], account, title: change.title ?? old?.title, ...(change.times ?? old ? { when: when(change.times ?? old, timezone) } : {}), ...r };
  });

  // ---- files
  const fileOf = async (args) => {
    const s = part(args, 'files');
    if (args.do === 'create') { need(args, 'name'); if (args.content === undefined) need(args, 'content'); } else need(args, 'id');
    if (args.do === 'rename') need(args, 'name');
    if (args.do === 'replace') need(args, 'content');
    if (args.do === 'append' && !args.rows?.length) need(args, 'content');
    return { ...s, old: args.do === 'create' ? null : await s.api.get(s.c, args.id) };
  };
  reg('drive_write', 'files', async (args) => {
    const { account, old } = await fileOf(args);
    return { account, ...(old ? { file: old.name, type: old.type, ...(old.size ? { bytesNow: Number(old.size) } : {}) } : {}), then: { create: `a new ${args.kind ?? 'text'} file called ${args.name}`, replace: 'its whole content is replaced', append: 'text is added at the end', rename: `it is called ${args.name}`, trash: 'moved to the trash' }[args.do] };
  }, async (args) => {
    const { api, c, account, old } = await fileOf(args);
    const done = api[args.do](c, args, old);
    const r = await (['create', 'append'].includes(args.do) ? done.catch(unknownWhen(args.do === 'create' ? 'the file was made' : 'the text was added', 'at the file')) : done); // the others do no harm done twice
    return { status: { create: 'Created', replace: 'Replaced', append: 'Added to', rename: 'Renamed', trash: 'Moved to the trash:' }[args.do] + ` ${['create', 'rename'].includes(args.do) ? args.name : old.name}`, account, ...r };
  });
}
