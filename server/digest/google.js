// Google over its REST APIs, with the OAuth refresh token kept encrypted on disk (AES-256-GCM, key from JARVIS_TOKEN_KEY). The digest
// below only reads; api() can also send a change, which only account-writes.js asks for, after the router's approval. An expired or revoked grant is an AuthError, which the digest shows as a banner instead of an empty digest.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { writeFileAtomic, readJson, sleep as pause } from '../../shared/util.js';

export class AuthError extends Error { constructor(m) { super(m); this.name = 'AuthError'; } }

const keyFor = (salt) => {
  const secret = process.env.JARVIS_TOKEN_KEY;
  if (!secret || secret.length < 16) throw new Error('set JARVIS_TOKEN_KEY (at least 16 characters) to store the Google token');
  return crypto.scryptSync(secret, salt, 32);
};
export function saveToken(file, obj) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFor(salt), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  writeFileAtomic(file, JSON.stringify({ v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }), 0o600);
}
export function loadToken(file) {
  const j = readJson(file);
  if (!j) return null;
  const d = crypto.createDecipheriv('aes-256-gcm', keyFor(Buffer.from(j.salt, 'base64')), Buffer.from(j.iv, 'base64'));
  d.setAuthTag(Buffer.from(j.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]).toString('utf8'));
}

// A request to Google or Microsoft and what its refusal means. send() makes it with the current access token. Only a login that is dead (401,
// also with a new token) or too narrow (scope) is an AuthError: that one tells the user to connect the account again. A rate limit is waited
// out for a few seconds (the request was not carried out, so a change can be sent again); anything else is said as the service said it.
const MOST_WAIT = 10_000;
export async function ask(name, { send, renew, scope, limited, sleep }) {
  let renewed = false;
  for (let waits = 0; ;) {
    const res = await send();
    if (res.ok) return res;
    if (res.status === 401 && !renewed) { renewed = true; renew(); continue; }
    let error = null;
    try { error = (await res.json())?.error ?? null; } catch { /* no body */ }
    const why = error?.message ?? '';
    const said = why ? `: ${why}` : '';
    if (res.status === 429 || (res.status === 403 && limited(error))) {
      const after = Number(res.headers?.get?.('retry-after'));
      const ms = Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * 2 ** waits;
      if (waits < 2 && ms <= MOST_WAIT) { waits += 1; await sleep(ms); continue; }
      throw Object.assign(new Error(`${name} asks to wait before more requests (${res.status}${said}). Try again later.`), { status: 429 });
    }
    if (res.status === 401 || (res.status === 403 && scope(error))) { renew(); throw new AuthError(`${name} refused the request (${res.status}${said})`); }
    throw Object.assign(new Error(`${name} answered ${res.status}${said}`), { status: res.status });
  }
}

const reasons = (e) => [e?.status, ...(e?.errors ?? []).map((x) => x.reason), ...(e?.details ?? []).map((x) => x.reason)].join(' ');
const scopeError = (e) => /insufficientPermissions|SCOPE_INSUFFICIENT/i.test(reasons(e)) || /insufficient (authentication )?scopes?/i.test(e?.message ?? '');
const rateError = (e) => /rateLimit|quotaExceeded|dailyLimit|RATE_LIMIT|RESOURCE_EXHAUSTED/i.test(reasons(e)) || /rate limit|quota exceeded/i.test(e?.message ?? '');

const GOOGLE = { token: 'https://oauth2.googleapis.com/token', calendar: 'https://www.googleapis.com/calendar/v3', gmail: 'https://gmail.googleapis.com/gmail/v1', drive: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3', docs: 'https://docs.googleapis.com/v1', sheets: 'https://sheets.googleapis.com/v4' };

export function createGoogle({ clientFile, tokenFile, fetchImpl = fetch, endpoints = GOOGLE, now = Date.now, sleep = pause }) {
  let access = null, asking = null;
  // several calls at once share one request for a new access token
  const accessToken = async () => (access && access.exp > now() + 60_000 ? access.token : (asking ??= newToken().finally(() => { asking = null; })));
  async function newToken() {
    const client = readJson(clientFile);
    const c = client?.installed ?? client?.web;
    let saved;
    try { saved = loadToken(tokenFile); } catch (e) { throw new AuthError(`the saved Google token cannot be read (${e.message})`); }
    if (!c || !saved?.refresh_token) throw new AuthError('Google is not set up: run node scripts/google-auth.js');
    const res = await fetchImpl(endpoints.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: saved.refresh_token, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(20_000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) throw new AuthError(j.error === 'invalid_grant' ? 'Google sign-in expired or was revoked: run node scripts/google-auth.js again' : `Google refused the sign-in (${j.error ?? res.status})`);
      throw new Error(`Google token endpoint answered ${res.status}`);
    }
    access = { token: j.access_token, exp: now() + (j.expires_in ?? 3600) * 1000 };
    return access.token;
  }
  // as: 'json', 'text' or 'none' (an answer without a body). send: { method, body, type }: an object goes as JSON, text or bytes as they are. A refusal carries Google's own reason (API not enabled, scope not granted) so the person can act on it.
  async function api(base, path, as = 'json', { method = 'GET', body, type } = {}) {
    const raw = typeof body === 'string' || Buffer.isBuffer(body);
    const res = await ask('Google', {
      send: async () => fetchImpl(`${base}${path}`, { method, headers: { authorization: `Bearer ${await accessToken()}`, ...(body === undefined ? {} : { 'content-type': type ?? 'application/json' }) }, body: body === undefined || raw ? body : JSON.stringify(body), signal: AbortSignal.timeout(30_000) }),
      renew: () => { access = null; }, scope: scopeError, limited: rateError, sleep,
    });
    return as === 'none' ? null : as === 'bytes' ? Buffer.from(await res.arrayBuffer()) : as === 'text' ? res.text() : res.json();
  }
  return {
    api, endpoints,
    async calendar(fromIso, toIso) {
      const j = await api(endpoints.calendar, `/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=50&timeMin=${encodeURIComponent(fromIso)}&timeMax=${encodeURIComponent(toIso)}`);
      return (j.items ?? []).map((e) => ({ start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, allDay: !e.start?.dateTime, summary: e.summary ?? '(no title)', location: e.location ?? '' }));
    },
    // ponytail: snippet only (Google's own short preview); fetch and decode full bodies if the digest needs more than that.
    async gmailUnread(max = 25) {
      const list = await api(endpoints.gmail, `/users/me/messages?q=${encodeURIComponent('is:unread newer_than:2d -category:promotions')}&maxResults=${max}`);
      const out = [], ids = list.messages ?? [];
      const one = async (m) => {
        const d = await api(endpoints.gmail, `/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
        const h = (n) => d.payload?.headers?.find((x) => x.name === n)?.value ?? '';
        return { id: m.id, threadId: d.threadId, from: h('From'), subject: h('Subject'), snippet: d.snippet ?? '' };
      };
      for (let i = 0; i < ids.length; i += 6) out.push(...await Promise.all(ids.slice(i, i + 6).map(one))); // a few at a time, not so many that Google says wait
      return out;
    },
  };
}
