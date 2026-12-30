// Model-facing Microsoft 365 tools, read only: Outlook mail, Calendar and OneDrive search for every Microsoft account connected on
// the Accounts page, through Microsoft Graph. Same rules as google-tools.js (definitions in config/server/actions.json, category
// `google`, one encrypted refresh token per account; changes are in account-writes.js). Without an `account` argument a call covers every
// connected account.
import { cut } from './account-pick.js';
import { AuthError, ask, saveToken, loadToken } from '../digest/google.js';
import { cleanBody } from './google-tools.js';
import { login, READ, WRITE } from '../accounts/microsoft-accounts.js';
import { readJson, clip, sleep as pause } from '../../shared/util.js';
import { onePart, readable, textFromBytes } from '../../shared/doc-text.js';
import { span, nearest, localIso } from './calendar-span.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const HINT = ' If it keeps happening, remove the account on the Accounts page and connect it again.';
const BODY = 1200;
const BODY_FULL = 5000;
const q = encodeURIComponent;
// Graph says these of a right the login was not given; a file or folder the user may not open is "accessDenied"
const scopeError = (e) => /^(ErrorAccessDenied|Authorization_RequestDenied)$/.test(e?.code ?? '') || /insufficient (privileges|scopes?)/i.test(e?.message ?? '');
const who = (r) => (r?.emailAddress ? `${r.emailAddress.name ?? ''} <${r.emailAddress.address ?? ''}>`.trim() : '');

// can: what this login may change; a login made for reading only must go on asking for the reading scopes
export function createMicrosoft({ clientFile, tokenFile, can = [], fetchImpl = fetch, now = Date.now, loginBase = login, sleep = pause }) {
  let access = null, asking = null;
  // several calls at once share one request for a new access token
  const accessToken = async () => (access && access.exp > now() + 60_000 ? access.token : (asking ??= newToken().finally(() => { asking = null; })));
  async function newToken() {
    const c = readJson(clientFile);
    let saved;
    try { saved = loadToken(tokenFile); } catch (e) { throw new AuthError(`the saved Microsoft token cannot be read (${e.message})`); }
    if (!c?.client_id || !saved?.refresh_token) throw new AuthError('Microsoft is not set up for this account.');
    const res = await fetchImpl(`${loginBase(c.tenant)}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.client_id, refresh_token: saved.refresh_token, grant_type: 'refresh_token', scope: can.length ? WRITE : READ }), signal: AbortSignal.timeout(20_000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) throw new AuthError(`Microsoft refused the sign-in (${j.error ?? res.status}${j.error_description ? `: ${j.error_description.split('\r')[0]}` : ''})`);
      throw new Error(`Microsoft token endpoint answered ${res.status}`);
    }
    if (j.refresh_token && j.refresh_token !== saved.refresh_token) saveToken(tokenFile, { refresh_token: j.refresh_token }); // Microsoft rotates them
    access = { token: j.access_token, exp: now() + (j.expires_in ?? 3600) * 1000 };
    return access.token;
  }
  // send: { method, body, type, as }: an object goes as JSON, text as it is; as 'text' gives the answer as text
  async function api(path, headers = {}, { method = 'GET', body, type, as } = {}) {
    const res = await ask('Microsoft', {
      send: async () => fetchImpl(`${GRAPH}${path}`, { method, headers: { authorization: `Bearer ${await accessToken()}`, ...(body === undefined ? {} : { 'content-type': type ?? 'application/json' }), ...headers }, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(30_000) }),
      renew: () => { access = null; }, scope: scopeError, limited: () => false, sleep,
    });
    return [202, 204].includes(res.status) ? null : as === 'bytes' ? Buffer.from(await res.arrayBuffer()) : as === 'text' ? res.text() : res.json();
  }
  return { api };
}

// timeZone: the user's; calendar times are given on that clock
export function registerMicrosoftTools(router, { accounts, clientFile, create = createMicrosoft, now = Date.now, timeZone }) {
  const clients = new Map();
  const clientFor = (a) => { const k = `${a.id} ${a.can ?? ''} ${a.signed ?? ''}`; if (!clients.has(k)) clients.set(k, create({ clientFile, tokenFile: a.tokenFile, can: a.can })); return clients.get(k); }; // new rights or a new sign-in, new client
  const label = (a) => a.email || a.name;
  const why = (e) => e.message + (e instanceof AuthError ? HINT : '');

  function pick(account) {
    const all = accounts.connected();
    if (!all.length) throw new Error('No Microsoft account is connected. Connect one on the Accounts page.');
    if (!account) return all;
    const w = account.trim().toLowerCase();
    const hit = all.filter((a) => [a.name, a.email, a.kind].some((x) => x && x.toLowerCase() === w));
    if (!hit.length) throw new Error(`No connected account matches "${account}". Connected: ${all.map(label).join(', ')}.`);
    return hit;
  }
  async function gather(account, fn) {
    const runs = await Promise.all(pick(account).map(async (a) => { try { return { items: await fn(clientFor(a), a) }; } catch (e) { return { error: `${label(a)}: ${why(e)}` }; } }));
    const errors = runs.filter((r) => r.error).map((r) => r.error);
    if (errors.length === runs.length) throw new Error(errors.join('; '));
    // errors and more come before the items: a long result is cut at its end. more: a service had more than it gave (cut() marks its list)
      return { ...(errors.length ? { errors } : {}), ...(runs.some((r) => r.items?.more) ? { more: true } : {}), items: runs.flatMap((r) => r.items ?? []) };
  }
  async function firstOf(account, fn) {
    const errors = [];
    for (const a of pick(account)) {
      try { return await fn(clientFor(a), a); } catch (e) { errors.push(`${label(a)}: ${e.status === 404 || e.status === 400 ? 'not found' : why(e)}`); }
    }
    throw new Error(errors.join('; '));
  }
  const reg = (name, handler) => router.register({ name, handler, available: () => accounts.connected().length > 0 });

  reg('microsoft_calendar_events', ({ account, days = 7, from: day }) => {
    const { from, to } = span(day, days, now());
    return gather(account, async (g, a) => {
      // ponytail: each account's default calendar only; add /me/calendars if shared or school calendars are needed
      const j = await g.api(`/me/calendarView?startDateTime=${q(from.toISOString())}&endDateTime=${q(to.toISOString())}&$orderby=start/dateTime&$top=250&$select=id,subject,start,end,location,isAllDay,isCancelled`, { prefer: 'outlook.timezone="UTC"' });
      const when = (t, allDay) => {
        if (!t?.dateTime) return undefined;
        const utc = `${t.dateTime.slice(0, 19)}Z`;
        return allDay ? nearest(utc) : timeZone ? localIso(Date.parse(utc), timeZone) : new Date(utc).toISOString();
      };
      return cut((j.value ?? []).filter((e) => !e.isCancelled).map((e) => ({ account: label(a), id: e.id, start: when(e.start, e.isAllDay), end: when(e.end, e.isAllDay), allDay: !!e.isAllDay, title: e.subject ?? '(no title)', location: e.location?.displayName ?? '' })), j['@odata.nextLink']);
    }).then((r) => ({ ...r, items: r.items.sort((x, y) => Date.parse(x.start) - Date.parse(y.start)) }));
  });

  reg('microsoft_mail_search', ({ account, query, max = 10, unread }) => gather(account, async (g, a) => {
    const sel = '$select=id,subject,from,receivedDateTime,isRead,bodyPreview';
    // Graph cannot sort a $search, so a query is ranked by relevance; no query lists the inbox newest first.
    const path = query
      ? `/me/messages?$search=${q(`"${query.replace(/"/g, '')}"`)}&$top=${max}&${sel}`
      : `/me/mailFolders/inbox/messages?$top=${max}&$orderby=receivedDateTime desc${unread ? `&$filter=${q('receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false')}` /* Graph wants what it sorts by first in the filter */ : ''}&${sel}`;
    const j = await g.api(path);
    return cut((j.value ?? []).map((m) => ({ account: label(a), id: m.id, from: who(m.from), subject: m.subject ?? '', date: m.receivedDateTime, unread: m.isRead === false, snippet: m.bodyPreview ?? '' })), j['@odata.nextLink']);
  }));

  const readMail = (account, id, limit) => firstOf(account, async (g, a) => {
    const m = await g.api(`/me/messages/${q(id)}?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body,bodyPreview&$expand=attachments($select=name)`, { prefer: 'outlook.body-content-type="text"' });
    return { account: label(a), id, from: who(m.from), to: (m.toRecipients ?? []).map(who).join(', '), cc: (m.ccRecipients ?? []).map(who).join(', '), subject: m.subject ?? '', date: m.receivedDateTime, attachments: (m.attachments ?? []).map((x) => x.name), body: clip(cleanBody(m.body?.content) || m.bodyPreview || '', limit) };
  });
  reg('microsoft_mail_read', async ({ account, id, ids, full }) => {
    if (!ids?.length) { if (!id) throw new Error('Give an id, or ids to read several mails at once.'); return readMail(account, id, full ? BODY_FULL : BODY); }
    const limit = full ? Math.min(BODY_FULL, Math.floor(12_000 / ids.length)) : BODY;
    return { items: await Promise.all(ids.map((i) => readMail(account, i, limit).catch((e) => ({ id: i, error: e.message })))) };
  });

  reg('microsoft_onedrive_search', ({ account, query, max = 10 }) => gather(account, async (g, a) => {
    const j = await g.api(`/me/drive/root/search(q='${q(query.replace(/'/g, "''"))}')?$top=${max}&$select=id,name,file,folder,lastModifiedDateTime,createdBy,webUrl`);
    return cut((j.value ?? []).map((f) => ({ account: label(a), id: f.id, name: f.name, type: f.folder ? 'folder' : f.file?.mimeType ?? '', modified: f.lastModifiedDateTime, owner: f.createdBy?.user?.displayName ?? '', link: f.webUrl })), j['@odata.nextLink']);
  }));
  reg('microsoft_onedrive_read', ({ account, id, part, from_page: fromPage }) => firstOf(account, async (g, a) => {
    const f = await g.api(`/me/drive/items/${q(id)}?$select=id,name,size,file,folder,lastModifiedDateTime`);
    if (f.folder) throw new Error('that is a folder');
    readable(f.name, f.size ?? 0);
    const got = await textFromBytes(f.name, await g.api(`/me/drive/items/${q(id)}/content`, {}, { as: 'bytes' }), { fromPage }); // Graph sends on to a storage address; fetch leaves the login behind there
    return { account: label(a), id, name: f.name, modified: f.lastModifiedDateTime, ...(got.pages ? { pages: got.pages } : {}), ...onePart(got.text, part) };
  }));

  // one file of a mail, for mail_attachment (attachment-tools.js)
  return { attachment: (account, id, choose) => firstOf(account, async (g) => {
    const list = ((await g.api(`/me/messages/${q(id)}/attachments?$select=id,name,size,contentType`)).value ?? []).filter((x) => x['@odata.type'] === undefined || x['@odata.type'] === '#microsoft.graph.fileAttachment');
    const x = choose(list.map((y) => ({ key: y.id, name: y.name ?? 'file', size: y.size ?? 0, mime: y.contentType ?? '' })));
    return { ...x, bytes: await g.api(`/me/messages/${q(id)}/attachments/${q(x.key)}/$value`, {}, { as: 'bytes' }) };
  }) };
}
