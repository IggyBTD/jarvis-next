// Changes in Gmail, Google Calendar and Google Drive (account-writes.js decides, asks and calls these).
import { mime } from './mime.js';
import { utf8 } from './text.js';

const q = encodeURIComponent;
const DOC = 'application/vnd.google-apps.';
const header = (d, n) => d.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? '';
const meta = (g, id) => g.api(g.endpoints.gmail, `/users/me/messages/${q(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`);
const LABELS = { archive: { removeLabelIds: ['INBOX'] }, mark_read: { removeLabelIds: ['UNREAD'] }, mark_unread: { addLabelIds: ['UNREAD'] }, star: { addLabelIds: ['STARRED'] }, unstar: { removeLabelIds: ['STARRED'] } };

export const mail = {
  async original(g, id) { const d = await meta(g, id); return { subject: header(d, 'subject'), from: header(d, 'from'), messageId: header(d, 'message-id'), references: header(d, 'references'), threadId: d.threadId }; },
  async send(g, message, { about, draft }) {
    const raw = (await mime(message, { about, keepBcc: true })).toString('base64url'); // Gmail reads the Bcc line and takes it out
    const m = { raw, ...(about?.threadId ? { threadId: about.threadId } : {}) };
    await g.api(g.endpoints.gmail, draft ? '/users/me/drafts' : '/users/me/messages/send', 'json', { method: 'POST', body: draft ? { message: m } : m });
  },
  look: (g, ids) => Promise.all(ids.map((id) => meta(g, id).then((d) => ({ from: header(d, 'from'), subject: header(d, 'subject') })))),
  async change(g, ids, what) {
    if (what === 'trash') { for (const id of ids) await g.api(g.endpoints.gmail, `/users/me/messages/${q(id)}/trash`, 'json', { method: 'POST' }); return; }
    await g.api(g.endpoints.gmail, '/users/me/messages/batchModify', 'none', { method: 'POST', body: { ids, ...LABELS[what] } });
  },
};

const EVENTS = '/calendars/primary/events';
const time = (allDay, v, clear) => (allDay ? { date: v, ...(clear ? { dateTime: null } : {}) } : { dateTime: v, ...(clear ? { date: null } : {}) });
const event = (e, old) => ({
  ...(e.title !== undefined ? { summary: e.title } : {}), ...(e.location !== undefined ? { location: e.location } : {}), ...(e.notes !== undefined ? { description: e.notes } : {}),
  ...(e.times ? { start: time(e.times.allDay, e.times.start, !!old), end: time(e.times.allDay, e.times.end, !!old) } : {}),
  ...(e.guests ? { attendees: [...(old?.raw ?? []), ...e.guests.filter((x) => !old?.guests.includes(x)).map((email) => ({ email }))] } : {}), // a list sent replaces the old one, so the old guests go along
});
const tell = (notify) => `sendUpdates=${notify ? 'all' : 'none'}`;
const untold = (old, notify) => (old.guests.length && !notify ? { note: `${old.guests.length} guests were not told; notify tells them.` } : {});
export const calendar = {
  async get(g, id) {
    const e = await g.api(g.endpoints.calendar, `${EVENTS}/${q(id)}`);
    const iso = (t) => t?.date ?? new Date(t?.dateTime).toISOString();
    return { title: e.summary ?? '(no title)', allDay: !!e.start?.date, start: iso(e.start), end: iso(e.end), location: e.location, raw: e.attendees ?? [], guests: (e.attendees ?? []).filter((a) => !a.self).map((a) => a.email) };
  },
  async create(g, e) { const r = await g.api(g.endpoints.calendar, `${EVENTS}?${tell(!!e.guests?.length)}`, 'json', { method: 'POST', body: event(e) }); return { id: r.id }; },
  async update(g, id, e, old, notify) { await g.api(g.endpoints.calendar, `${EVENTS}/${q(id)}?${tell(notify)}`, 'json', { method: 'PATCH', body: event(e, old) }); return untold(old, notify); },
  async remove(g, id, old, notify) { await g.api(g.endpoints.calendar, `${EVENTS}/${q(id)}?${tell(notify)}`, 'none', { method: 'DELETE' }); return untold(old, notify); },
};

const typeOfName = (name) => (/\.md$/i.test(name) ? 'text/markdown' : /\.csv$/i.test(name) ? 'text/csv' : 'text/plain');
const isText = (t) => t.startsWith('text/') || t === 'application/json';
const KIND = { doc: [`${DOC}document`, 'text/markdown'], sheet: [`${DOC}spreadsheet`, 'text/csv'] };
const put = (g, id, body, type) => g.api(g.endpoints.upload, `/files/${q(id)}?uploadType=media&supportsAllDrives=true&fields=id`, 'json', { method: 'PATCH', body, type });
export const files = {
  async get(g, id) { const f = await g.api(g.endpoints.drive, `/files/${q(id)}?supportsAllDrives=true&fields=${q('id,name,mimeType,size')}`); return { name: f.name, type: f.mimeType, size: f.size }; },
  async create(g, { name, content, kind = 'text', folder }) {
    const [google, media] = KIND[kind] ?? [null, typeOfName(name)];
    const edge = `jarvis-${crypto.randomUUID()}`;
    const about = { name, ...(google ? { mimeType: google } : {}), ...(folder ? { parents: [folder] } : {}) };
    const body = `--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(about)}\r\n--${edge}\r\nContent-Type: ${media}; charset=UTF-8\r\n\r\n${content}\r\n--${edge}--`;
    const r = await g.api(g.endpoints.upload, `/files?uploadType=multipart&supportsAllDrives=true&fields=${q('id,webViewLink')}`, 'json', { method: 'POST', body, type: `multipart/related; boundary=${edge}` });
    return { id: r.id, link: r.webViewLink };
  },
  async replace(g, { id, content }, old) {
    // a sheet or slides would lose its other tabs, formulas and layout
    if (old.type !== `${DOC}document` && !isText(old.type)) throw new Error('Only a Google Doc or a plain text file can be replaced. For a sheet, append rows.');
    await put(g, id, content, `${old.type === `${DOC}document` ? 'text/markdown' : old.type}; charset=UTF-8`);
    return { note: 'The earlier version is still in the version history in Drive.' };
  },
  async append(g, { id, content, rows }, old) {
    if (old.type === `${DOC}spreadsheet`) {
      if (!rows?.length) throw new Error('For a sheet give rows, each one a list of cells.');
      // RAW: a cell that looks like a formula stays text, so nothing in it can fetch an address
      await g.api(g.endpoints.sheets, `/spreadsheets/${q(id)}/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'json', { method: 'POST', body: { values: rows } });
    } else if (content === undefined) throw new Error('Rows are for a sheet; give content for this file.');
    else if (old.type === `${DOC}document`) await g.api(g.endpoints.docs, `/documents/${q(id)}:batchUpdate`, 'json', { method: 'POST', body: { requests: [{ insertText: { endOfSegmentLocation: {}, text: `\n${content}` } }] } });
    else if (isText(old.type) && Number(old.size ?? 0) <= 2_000_000) { const now = utf8(await g.api(g.endpoints.drive, `/files/${q(id)}?alt=media&supportsAllDrives=true`, 'bytes')); await put(g, id, `${now}${now && !now.endsWith('\n') ? '\n' : ''}${content}`, `${old.type}; charset=UTF-8`); }
    else throw new Error('Text can only be added to a Google Doc, a sheet or a plain text file under 2 MB.');
  },
  async rename(g, { id, name }) { await g.api(g.endpoints.drive, `/files/${q(id)}?supportsAllDrives=true&fields=id`, 'json', { method: 'PATCH', body: { name } }); },
  async trash(g, { id }) { await g.api(g.endpoints.drive, `/files/${q(id)}?supportsAllDrives=true&fields=id`, 'json', { method: 'PATCH', body: { trashed: true } }); },
};
