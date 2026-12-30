// Changes in Outlook mail, the Outlook calendar and OneDrive through Microsoft Graph (account-writes.js decides, asks and calls these).
import { utf8 } from './text.js';
import { noAnswer } from './outcome.js';

const q = encodeURIComponent;
const people = (l) => (l ?? []).map((address) => ({ emailAddress: { address } }));
const from = (m) => (m.from?.emailAddress ? `${m.from.emailAddress.name ?? ''} <${m.from.emailAddress.address ?? ''}>`.trim() : '');
const post = (g, path, body) => g.api(path, {}, { method: 'POST', body });
const patch = (g, path, body, headers = {}) => g.api(path, headers, { method: 'PATCH', body });
const PATCHES = { mark_read: { isRead: true }, mark_unread: { isRead: false }, star: { flag: { flagStatus: 'flagged' } }, unstar: { flag: { flagStatus: 'notFlagged' } } };
const look = (g, id) => g.api(`/me/messages/${q(id)}?$select=subject,from`).then((m) => ({ id, from: from(m), subject: m.subject ?? '' }));

export const mail = {
  original: look,
  // A draft first, then sent: the same two steps for a new mail and an answer (Graph makes the draft of an answer itself, in its conversation).
  async send(g, m, { about, draft }) {
    const body = { subject: m.subject, body: { contentType: 'Text', content: m.text }, toRecipients: people(m.to), ccRecipients: people(m.cc), bccRecipients: people(m.bcc) };
    const d = about ? await post(g, `/me/messages/${q(about.id)}/createReply`) : await post(g, '/me/messages', body);
    try {
      if (about) await patch(g, `/me/messages/${q(d.id)}`, body);
      if (!draft) await post(g, `/me/messages/${q(d.id)}/send`);
    } catch (e) { if (noAnswer(e) && !draft) throw e; throw new Error(`It was not sent and is still in Drafts: ${e.message}`); } // a send that got no answer may be out (account-writes.js says so)
  },
  look: (g, ids) => Promise.all(ids.map((id) => look(g, id))),
  async change(g, ids, what) {
    for (const id of ids) await (PATCHES[what] ? patch(g, `/me/messages/${q(id)}`, PATCHES[what]) : post(g, `/me/messages/${q(id)}/move`, { destinationId: what === 'archive' ? 'archive' : 'deleteditems' }));
  },
};

// an all-day event can come as two midnights of the event's own zone, told in UTC (23:00 the day before): the nearest day is meant (day-facts.js)
const nearest = (v) => new Date(Date.parse(`${v.slice(0, 19)}Z`) + 43_200_000).toISOString().slice(0, 10);
const time = (allDay, v) => ({ dateTime: allDay ? `${v}T00:00:00` : v.slice(0, 19), timeZone: 'UTC' });
const event = (e, old) => ({
  ...(e.title !== undefined ? { subject: e.title } : {}), ...(e.location !== undefined ? { location: { displayName: e.location } } : {}), ...(e.notes !== undefined ? { body: { contentType: 'text', content: e.notes } } : {}),
  ...(e.times ? { isAllDay: e.times.allDay, start: time(e.times.allDay, e.times.start), end: time(e.times.allDay, e.times.end) } : {}),
  ...(e.guests ? { attendees: [...(old?.raw ?? []), ...e.guests.filter((x) => !old?.guests.includes(x)).map((address) => ({ emailAddress: { address }, type: 'required' }))] } : {}),
});
// Outlook writes to the guests by itself whenever the organiser changes or deletes a meeting, so that needs notify, which always asks
const mayTell = (old, notify) => { if (old.mine && old.guests.length && !notify) throw new Error(`Outlook would email the ${old.guests.length} guests of this event about it. Call again with notify true if the user wants that.`); };
export const calendar = {
  async get(g, id) {
    const e = await g.api(`/me/events/${q(id)}?$select=subject,start,end,isAllDay,location,attendees,isOrganizer`, { prefer: 'outlook.timezone="UTC"' });
    const t = (v) => (e.isAllDay ? nearest(v.dateTime) : new Date(`${v.dateTime.slice(0, 19)}Z`).toISOString());
    return { title: e.subject ?? '(no title)', allDay: !!e.isAllDay, start: t(e.start), end: t(e.end), location: e.location?.displayName, raw: e.attendees ?? [], guests: (e.attendees ?? []).map((a) => a.emailAddress?.address).filter(Boolean), mine: e.isOrganizer !== false };
  },
  async create(g, e) { return { id: (await post(g, '/me/events', event(e))).id }; },
  async update(g, id, e, old, notify) { mayTell(old, notify); await patch(g, `/me/events/${q(id)}`, event(e, old)); },
  async remove(g, id, old, notify) { mayTell(old, notify); await g.api(`/me/events/${q(id)}`, {}, { method: 'DELETE' }); },
};

const isText = (f) => /^text\/|json$/.test(f.type) || /\.(txt|md|csv|json|html?|xml|ya?ml|log|tex|py|js)$/i.test(f.name);
const put = (g, path, body, headers = {}) => g.api(path, headers, { method: 'PUT', body, type: 'text/plain' });
const onlyText = (f) => { if (!isText(f)) throw new Error('Only plain text files can be changed in OneDrive (Word and Excel files would break).'); };
export const files = {
  async get(g, id) { const f = await g.api(`/me/drive/items/${q(id)}?$select=id,name,size,file,folder,eTag`); return { name: f.name, type: f.folder ? 'folder' : f.file?.mimeType ?? '', size: f.size, tag: f.eTag }; },
  async create(g, { name, content, kind = 'text', folder }) {
    if (kind !== 'text') throw new Error('In OneDrive only plain text files can be made: leave kind out.');
    const file = /\.\w{1,5}$/.test(name) ? name : `${name}.txt`;
    if (/[\\/:*?"<>|]/.test(file)) throw new Error('The name has a character that OneDrive does not take.');
    const at = `/me/drive/${folder ? `items/${q(folder)}` : 'root'}:/${q(file)}:`;
    const there = await g.api(at).then(() => true, (e) => { if (e.status === 404) return false; throw e; });
    if (there) throw new Error(`There is already a file called ${file} there.`);
    const r = await put(g, `${at}/content?@microsoft.graph.conflictBehavior=fail`, content);
    return { id: r.id, link: r.webUrl };
  },
  async replace(g, { id, content }, old) { onlyText(old); await put(g, `/me/drive/items/${q(id)}/content`, content); return { note: 'The earlier version is still in the version history in OneDrive.' }; },
  async append(g, { id, content }, old) {
    onlyText(old);
    if (content === undefined) throw new Error('Rows are for a Google sheet; give content for this file.');
    if (Number(old.size ?? 0) > 2_000_000) throw new Error('This file is over 2 MB.');
    const now = utf8(await g.api(`/me/drive/items/${q(id)}/content`, {}, { as: 'bytes' }));
    await put(g, `/me/drive/items/${q(id)}/content`, `${now}${now && !now.endsWith('\n') ? '\n' : ''}${content}`, old.tag ? { 'if-match': old.tag } : {});
  },
  async rename(g, { id, name }) { await patch(g, `/me/drive/items/${q(id)}`, { name }); },
  async trash(g, { id }) { await g.api(`/me/drive/items/${q(id)}`, {}, { method: 'DELETE' }); },
};
