// Model-facing Google tools, read only: Calendar, Gmail and Drive for every account connected on the Accounts page. The
// definitions (names, parameters, tier) are in config/server/actions.json; this file holds the handlers. Each call goes through
// the router like any other tool (policy, audit, untrusted wrapping) and uses the account's own encrypted refresh token. These only
// read; changes are in account-writes.js. Without an `account` argument a call covers every connected account.
import { cut } from './account-pick.js';
import { createGoogle, AuthError } from '../digest/google.js';
import { clip } from '../../shared/util.js';
import { onePart, readable, textFromBytes } from '../../shared/doc-text.js';
import { span } from './calendar-span.js';
import { dropBlocks, replaceTags } from '../../shared/markup.js';

const q = encodeURIComponent;
const b64 = (s) => Buffer.from(s ?? '', 'base64url').toString('utf8');
const HINT = ' If it keeps happening, remove the account on the Accounts page and connect it again.';
const DOC = 'application/vnd.google-apps.';

const BLOCK = /<(style|script)/gi, BREAK = /<br\s*\/?>|<\/p>|<\/div>/gi;
export const stripHtml = (h) => replaceTags(dropBlocks(h, BLOCK, (m) => new RegExp(`</${m[1].toLowerCase()}>`, 'gi'), ' ').replace(BREAK, '\n'), ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

export function mailBody(payload) {
  const found = { plain: null, html: null };
  const walk = (p) => {
    if (!p) return;
    if (p.mimeType === 'text/plain' && p.body?.data) found.plain ??= b64(p.body.data);
    else if (p.mimeType === 'text/html' && p.body?.data) found.html ??= b64(p.body.data);
    (p.parts ?? []).forEach(walk);
  };
  walk(payload);
  return found.plain ?? (found.html ? stripHtml(found.html) : '');
}
// What a person needs to triage a mail: drops quoted replies, the footer and link addresses, which are most of the text in
// replies and newsletters and cost the model prompt tokens for nothing.
export function cleanBody(text) {
  let t = String(text ?? '').replace(/\r/g, '').split('\n').filter((l) => !l.startsWith('>')).join('\n');
  const cut = t.search(/^(On .{5,200} wrote:|-{2,} ?(Original Message|Forwarded message)|_{8,})/m);
  if (cut > 0) t = t.slice(0, cut);
  const foot = t.search(/^.*(unsubscribe|view (this email )?in (your )?browser|manage (your )?(email )?preferences).*$/im);
  if (foot > 200) t = t.slice(0, foot);
  return t.replace(/https?:\/\/\S+/g, '[link]').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}
const BODY = 1200; // characters per mail or file by default: enough to triage; `full` gives more
const BODY_FULL = 5000;
const attachments = (payload) => { const out = []; const walk = (p) => { if (p?.filename) out.push(p.filename); (p?.parts ?? []).forEach(walk); }; walk(payload); return out; };

export function registerGoogleTools(router, { accounts, clientFile, create = createGoogle, now = Date.now }) {
  const clients = new Map(); // account id -> client, which keeps that account's short-lived access token
  const clientFor = (a) => { const k = `${a.id} ${a.can ?? ''} ${a.signed ?? ''}`; if (!clients.has(k)) clients.set(k, create({ clientFile, tokenFile: a.tokenFile })); return clients.get(k); }; // new rights or a new sign-in, new client
  const label = (a) => a.email || a.name;
  const why = (e) => e.message + (e instanceof AuthError ? HINT : '');

  function pick(account) {
    const all = accounts.connected();
    if (!all.length) throw new Error('No Google account is connected. Connect one on the Accounts page.');
    if (!account) return all;
    const w = account.trim().toLowerCase();
    const hit = all.filter((a) => [a.name, a.email, a.kind].some((x) => x && x.toLowerCase() === w));
    if (!hit.length) throw new Error(`No connected account matches "${account}". Connected: ${all.map(label).join(', ')}.`);
    return hit;
  }

  // Runs fn for each chosen account. One account failing does not hide the others; all failing is an error.
  async function gather(account, fn) {
    const runs = await Promise.all(pick(account).map(async (a) => { try { return { items: await fn(clientFor(a), a) }; } catch (e) { return { error: `${label(a)}: ${why(e)}` }; } }));
    const errors = runs.filter((r) => r.error).map((r) => r.error);
    if (errors.length === runs.length) throw new Error(errors.join('; '));
    // errors and more come before the items: a long result is cut at its end. more: a service had more than it gave (cut() marks its list)
      return { ...(errors.length ? { errors } : {}), ...(runs.some((r) => r.items?.more) ? { more: true } : {}), items: runs.flatMap((r) => r.items ?? []) };
  }

  // For an id: asks each chosen account until one has it.
  async function firstOf(account, fn) {
    const errors = [];
    for (const a of pick(account)) {
      try { return await fn(clientFor(a), a); } catch (e) { errors.push(`${label(a)}: ${e.status === 404 || e.status === 400 ? 'not found' : why(e)}`); }
    }
    throw new Error(errors.join('; '));
  }

  const reg = (name, handler) => router.register({ name, handler, available: () => accounts.connected().length > 0 });

  reg('google_calendar_events', ({ account, days = 7, from: day }) => {
    const { from, to } = span(day, days, now());
    return gather(account, async (g, a) => {
      // ponytail: each account's primary calendar only; add calendarList if shared or school calendars are needed
      const j = await g.api(g.endpoints.calendar, `/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${q(from.toISOString())}&timeMax=${q(to.toISOString())}`);
      return cut((j.items ?? []).filter((e) => e.status !== 'cancelled').map((e) => ({ account: label(a), id: e.id, start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, allDay: !e.start?.dateTime, title: e.summary ?? '(no title)', location: e.location ?? '' })), j.nextPageToken);
    }).then((r) => ({ ...r, items: r.items.sort((x, y) => Date.parse(x.start) - Date.parse(y.start)) }));
  });

  reg('google_gmail_search', ({ account, query = 'in:inbox', max = 10 }) => gather(account, async (g, a) => {
    const list = await g.api(g.endpoints.gmail, `/users/me/messages?q=${q(query)}&maxResults=${max}`);
    return cut(await Promise.all((list.messages ?? []).map(async (m) => {
      const d = await g.api(g.endpoints.gmail, `/users/me/messages/${q(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
      const h = (n) => d.payload?.headers?.find((x) => x.name === n)?.value ?? '';
      return { account: label(a), id: m.id, from: h('From'), subject: h('Subject'), date: h('Date'), unread: (d.labelIds ?? []).includes('UNREAD'), snippet: d.snippet ?? '' };
    })), list.nextPageToken);
  }));

  const readMail = (account, id, limit) => firstOf(account, async (g, a) => {
    const d = await g.api(g.endpoints.gmail, `/users/me/messages/${q(id)}?format=full`);
    const h = (n) => d.payload?.headers?.find((x) => x.name === n)?.value ?? '';
    return { account: label(a), id, from: h('From'), to: h('To'), cc: h('Cc'), subject: h('Subject'), date: h('Date'), attachments: attachments(d.payload), body: clip(cleanBody(mailBody(d.payload)) || d.snippet || '', limit) };
  });
  // One id gives one mail; `ids` reads several in one call (one model round trip instead of one each). The room for all of
  // them together stays under the router's cap for this tool.
  reg('google_gmail_read', async ({ account, id, ids, full }) => {
    if (!ids?.length) { if (!id) throw new Error('Give an id, or ids to read several mails at once.'); return readMail(account, id, full ? BODY_FULL : BODY); }
    const limit = full ? Math.min(BODY_FULL, Math.floor(12_000 / ids.length)) : BODY;
    return { items: await Promise.all(ids.map((i) => readMail(account, i, limit).catch((e) => ({ id: i, error: e.message })))) };
  });

  reg('google_drive_search', ({ account, query, max = 10 }) => gather(account, async (g, a) => {
    const t = query.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    // no orderBy: Drive refuses it together with fullText, so the newest of what it found are put first here
    const params = `q=${q(`trashed = false and (name contains '${t}' or fullText contains '${t}')`)}&pageSize=${max}&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=${q('nextPageToken,files(id,name,mimeType,modifiedTime,owners(displayName))')}`;
    const j = await g.api(g.endpoints.drive, `/files?${params}`);
    return cut((j.files ?? []).sort((x, y) => String(y.modifiedTime).localeCompare(String(x.modifiedTime))).map((f) => ({ account: label(a), id: f.id, name: f.name, type: f.mimeType.startsWith(DOC) ? f.mimeType.slice(DOC.length) : f.mimeType, modified: f.modifiedTime, owner: f.owners?.[0]?.displayName ?? '' })), j.nextPageToken);
  }));

  reg('google_drive_read', ({ account, id, full, part, from_page: fromPage }) => firstOf(account, async (g, a) => {
    const meta = await g.api(g.endpoints.drive, `/files/${q(id)}?supportsAllDrives=true&fields=${q('id,name,mimeType,size,modifiedTime')}`);
    const base = { account: label(a), id, name: meta.name, type: meta.mimeType, modified: meta.modifiedTime };
    const exportAs = meta.mimeType === `${DOC}spreadsheet` ? 'text/csv' : [`${DOC}document`, `${DOC}presentation`].includes(meta.mimeType) ? 'text/plain' : null;
    const plain = meta.mimeType.startsWith('text/') || meta.mimeType === 'application/json';
    if (!exportAs && !(plain && Number(meta.size ?? 0) <= 2_000_000)) { // PDF, Word, PowerPoint, Excel
      if (meta.mimeType.startsWith(DOC)) return { ...base, note: 'This kind of Google file has no text to read, so only its details are available.' };
      const cannot = (e) => ({ ...base, note: `Only its details are available: ${e.message}.` });
      try { readable(meta.name, Number(meta.size ?? 0), meta.mimeType); } catch (e) { return cannot(e); }
      const bytes = await g.api(g.endpoints.drive, `/files/${q(id)}?alt=media&supportsAllDrives=true`, 'bytes');
      let got; try { got = await textFromBytes(meta.name, bytes, { mime: meta.mimeType, fromPage }); } catch (e) { return cannot(e); }
      return { ...base, ...(got.pages ? { pages: got.pages } : {}), ...onePart(got.text, part, 5000) };
    }
    const path = exportAs ? `/files/${q(id)}/export?mimeType=${q(exportAs)}` : `/files/${q(id)}?alt=media&supportsAllDrives=true`;
    const text = await g.api(g.endpoints.drive, path, 'text');
    return part ? { ...base, ...onePart(text, part, 5000) } : { ...base, content: clip(text, full ? BODY_FULL : BODY) };
  }));

  // one file of a mail, for mail_attachment (attachment-tools.js)
  return { attachment: (account, id, choose) => firstOf(account, async (g) => {
    const d = await g.api(g.endpoints.gmail, `/users/me/messages/${q(id)}?format=full`), found = [];
    const walk = (p) => { if (p?.filename) found.push({ key: p.body?.attachmentId, data: p.body?.data, name: p.filename, size: p.body?.size ?? 0, mime: p.mimeType ?? '' }); (p?.parts ?? []).forEach(walk); };
    walk(d.payload);
    const x = choose(found); // a small one comes with the mail itself
    const data = x.data ?? (await g.api(g.endpoints.gmail, `/users/me/messages/${q(id)}/attachments/${q(x.key)}`)).data;
    return { ...x, bytes: Buffer.from(data ?? '', 'base64url') };
  }) };
}
