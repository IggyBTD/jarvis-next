// Microsoft accounts (personal, school or work) added from the Accounts page. Same shape as google-accounts.js: "Connect" returns the
// Microsoft sign-in link, a one-shot loopback listener catches the redirect (PKCE + state, public client, no secret), the code
// becomes an encrypted refresh token per account and the address is read from Graph. Delegated scopes, for reading and changing or for reading only.
// data/tokens/microsoft-client.json is { "client_id": "...", "tenant": "common" } (tenant is optional; "organizations" refuses personal accounts).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { saveToken, loadToken } from '../digest/google.js';
import { readJson, readListToChange, writeFileAtomic } from '../../shared/util.js';
import { sameAddress } from './same-address.js';

export const READ = 'offline_access User.Read Mail.Read Calendars.Read Files.Read';
export const WRITE = 'offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite Files.ReadWrite';
const PARTS = { 'mail.send': 'mail', 'calendars.readwrite': 'calendar', 'files.readwrite': 'files' };
const canOf = (scope) => String(scope ?? '').toLowerCase().split(' ').map((s) => PARTS[s.replace('https://graph.microsoft.com/', '')]).filter(Boolean);
const KINDS = ['Personal', 'School', 'Work'];
const WAIT_MS = 3_600_000; // an unfinished sign-in is dropped after this (a connected account never expires on our side)
export const login = (tenant = 'common') => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
const GRAPH = { profile: 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName' };

export function createMicrosoftAccounts({ dataDir, clientFile, fetchImpl = fetch, endpoints = GRAPH, loginBase = login, now = Date.now }) {
  const listFile = path.join(dataDir, 'accounts-microsoft.json');
  const tokenFor = (id) => path.join(dataDir, 'tokens', `microsoft-${id}.enc`);
  const read = () => { const v = readJson(listFile, []); return Array.isArray(v) ? v : []; };
  const write = (l) => writeFileAtomic(listFile, JSON.stringify(l, null, 2), 0o600);
  const patch = (id, p) => write(readListToChange(listFile).map((a) => (a.id === id ? { ...a, ...p } : a)));
  const listeners = new Map();
  const flows = new Map(); // id -> { state, handle(params) }: a sign-in waiting for Microsoft's answer, from the listener or a pasted address

  // An account that worked before a new sign-in (to allow changes) goes on working when that sign-in fails: its old login is still saved.
  const back = (a, error) => ({ status: 'connected', was: undefined, error: undefined, note: `The last sign-in changed nothing: ${error}` });
  const list = () => read().map((a) => {
    const error = a.status !== 'pending' ? null : now() - a.added > WAIT_MS ? 'Sign-in was not finished. Try again.' : flows.has(a.id) ? null : 'Sign-in was interrupted (the server restarted). Try again.';
    return !error ? a : a.was ? { ...a, ...back(a, error) } : { ...a, status: 'error', error };
  });
  function finish(id, p) {
    const a = read().find((x) => x.id === id);
    patch(id, a?.was && p.status === 'error' ? back(a, p.error) : { note: undefined, ...p, was: undefined }); listeners.get(id)?.close(); listeners.delete(id); flows.delete(id);
  }

  // The new entry `id` is dropped and what was signed in goes to `into`.
  function merge(id, into, p) {
    for (const x of [id, into]) { listeners.get(x)?.close(); listeners.delete(x); flows.delete(x); }
    write(readListToChange(listFile).filter((a) => a.id !== id).map((a) => (a.id === into ? { ...a, ...p, was: undefined } : a)));
  }

  const hasClient = () => !!readJson(clientFile)?.client_id;
  // '' = the login works, a sentence = Microsoft said no, null = could not ask. Microsoft hands out a new refresh token each time: keep it.
  async function refused(refreshToken, id) {
    const can = read().find((a) => a.id === id)?.can ?? [];
    const c = readJson(clientFile);
    if (!c?.client_id) return null;
    try {
      const r = await fetchImpl(`${loginBase(c.tenant)}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.client_id, refresh_token: refreshToken, grant_type: 'refresh_token', scope: can.length ? WRITE : READ }), signal: AbortSignal.timeout(20_000) });
      const j = await r.json();
      if (r.ok) { if (j.refresh_token) saveToken(tokenFor(id), { refresh_token: j.refresh_token }); return ''; }
      return ['invalid_grant', 'interaction_required'].includes(j.error) ? 'Microsoft no longer accepts this login. Connect again.' : null;
    } catch { return null; }
  }

  return {
    // can: which parts this login may change ('mail', 'calendar', 'files'); empty = it may only read
    connected: () => list().filter((a) => a.status === 'connected' || a.was).map((a) => ({ id: a.id, name: a.name, kind: a.kind, email: a.email, can: a.can ?? [], signed: a.signed, tokenFile: tokenFor(a.id) })),
    list,
    // What has to be there before anyone can sign in: the app's own ID, and the key the saved logins are encrypted with.
    setup: () => ({ client: hasClient(), key: (process.env.JARVIS_TOKEN_KEY ?? '').length >= 16 }),
    // Asks Microsoft whether each saved login still works: a login can end on its side (expired, withdrawn) while the list here still says connected.
    // Only a clear no counts; a network fault changes nothing.
    async verify() {
      for (const a of list().filter((x) => ['connected', 'expired'].includes(x.status))) {
        let saved = null;
        try { saved = loadToken(tokenFor(a.id)); } catch { /* unreadable: the same as none */ }
        const no = !saved?.refresh_token ? 'The saved login cannot be read. Connect again.' : await refused(saved.refresh_token, a.id);
        if (no === null) continue;
        if (no && a.status === 'connected') patch(a.id, { status: 'expired', error: no, was: undefined });
        if (!no && a.status === 'expired') patch(a.id, { status: 'connected', error: undefined });
      }
    },
    // again: the id of an account to sign in to again under the same name (its login ended, or it may now change things too)
    // write: false asks for reading only, for a school or work account whose administrator allows no more
    async start({ kind, name, again = null, write: change }) {
      const c = readJson(clientFile);
      if (!c?.client_id) throw Object.assign(new Error('Put { "client_id": "..." } at data/tokens/microsoft-client.json first (see docs/microsoft-setup.md).'), { status: 409 });
      const base = loginBase(c.tenant);
      const old = again && read().find((a) => a.id === again);
      if (old) { listeners.get(old.id)?.close(); listeners.delete(old.id); flows.delete(old.id); }
      const wants = (change ?? old?.write ?? true) !== false;
      const id = old?.id ?? crypto.randomBytes(5).toString('hex');
      const state = crypto.randomBytes(16).toString('hex');
      const verifier = crypto.randomBytes(32).toString('base64url');
      let server;
      const reply = (s, t) => ({ status: s, text: t });
      // once only: a browser that loads the address twice would have its second code refused, and that would undo the sign-in that worked
      let answered = null;
      const handle = async (params) => (params.get('state') !== state ? reply(400, 'Wrong state.') : (answered ??= take(params)));
      const take = async (params) => {
        const code = params.get('code');
        if (!code) {
          const why = params.get('error_description') || 'Sign-in was cancelled.';
          finish(id, { status: 'error', error: why.split('\r')[0].slice(0, 300) });
          return reply(200, `${why} You can close this tab.`);
        }
        try {
          const t = await fetchImpl(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: c.client_id, redirect_uri: `http://localhost:${server.address().port}`, grant_type: 'authorization_code', code_verifier: verifier, scope: wants ? WRITE : READ }), signal: AbortSignal.timeout(20_000) });
          const j = await t.json();
          if (!j.refresh_token) throw new Error(j.error_description?.split('\r')[0] ?? 'Microsoft gave no refresh token.');
          const p = await (await fetchImpl(endpoints.profile, { headers: { authorization: `Bearer ${j.access_token}` }, signal: AbortSignal.timeout(20_000) })).json();
          const email = p.mail ?? p.userPrincipalName ?? '';
          // an entry stays the account it is: "School" must not quietly become the Personal one picked on Microsoft's page
          if (old?.email && !sameAddress(email, old.email)) {
            throw new Error(email ? `You signed in as ${email}, but this entry is ${old.email}. Nothing was changed. To add ${email}, press Connect and sign in with it.`
              : `Microsoft did not say which address signed in, so it cannot be told whether it was ${old.email}. Nothing was changed.`);
          }
          const done = { status: 'connected', error: undefined, can: canOf(j.scope), email, signed: crypto.randomBytes(5).toString('hex') };
          // a second Connect of an address that is here already updates that entry: two of them could never be told apart
          const twin = !old && read().find((a) => a.id !== id && sameAddress(a.email, email));
          saveToken(tokenFor(twin ? twin.id : id), { refresh_token: j.refresh_token });
          if (twin) merge(id, twin.id, { ...done, write: wants, note: `${email} was here already, so this sign-in updated it.` });
          else finish(id, done);
          return reply(200, 'JARVIS is connected. You can close this tab.');
        } catch (e) {
          finish(id, { status: 'error', error: e.message });
          return reply(200, `Sign-in failed: ${e.message}`);
        }
      };
      server = http.createServer(async (req, res) => {
        const out = await handle(new URL(req.url, 'http://127.0.0.1').searchParams);
        res.writeHead(out.status, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(out.text);
      });
      flows.set(id, { state, handle });
      await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
      listeners.set(id, server);
      setTimeout(() => { if (listeners.get(id) === server) finish(id, { status: 'error', error: 'Sign-in was not finished. Try again.' }); }, WAIT_MS).unref();
      const q = new URLSearchParams({ client_id: c.client_id, redirect_uri: `http://localhost:${server.address().port}`, response_type: 'code', response_mode: 'query', prompt: 'select_account', state, scope: wants ? WRITE : READ, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...(old?.email ? { login_hint: old.email } : {}) });
      if (old) patch(id, { status: 'pending', was: old.status === 'connected' || old.was || undefined, write: wants, error: undefined, added: now() });
      else write([...readListToChange(listFile), { id, provider: 'microsoft', kind: KINDS.includes(kind) ? kind : 'Personal', name: String(name ?? '').trim().slice(0, 40) || kind || 'Personal', email: '', status: 'pending', write: wants, added: now() }]);
      return { id, url: `${base}/authorize?${q}` };
    },
    // The browser that signed in is not always on this PC (the Mac's is not): Microsoft's redirect then lands on the Mac's own localhost and
    // fails. The address the Mac's browser shows is pasted here instead; it only works for a sign-in that is waiting (the state is secret).
    async complete(pasted) {
      let u;
      try { u = new URL(String(pasted ?? '').trim()); } catch { throw Object.assign(new Error('That is not an address. Copy the whole address from the browser bar.'), { status: 400 }); }
      const flow = [...flows.values()].find((f) => f.state === u.searchParams.get('state'));
      if (!flow) throw Object.assign(new Error('No sign-in is waiting for this address. It may have timed out: connect again.'), { status: 400 });
      const out = await flow.handle(u.searchParams);
      return { ok: out.status === 200 && out.text.startsWith('JARVIS is connected'), message: out.text }; // a refusal can name an address with that word in it
    },
    // Microsoft has no revoke call for a refresh token: removing deletes ours; the app stays listed at myapps.microsoft.com until the user removes it there.
    async remove(id) {
      if (!read().some((x) => x.id === id)) return false;
      listeners.get(id)?.close(); listeners.delete(id); flows.delete(id);
      fs.rmSync(tokenFor(id), { force: true });
      write(readListToChange(listFile).filter((x) => x.id !== id));
      return true;
    },
  };
}
