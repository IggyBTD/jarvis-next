// Accounts that connect with a token the person makes on the service's own site (GitHub, Notion, Apple). Same shape as google-accounts.js:
// the list in data/, one encrypted file per token, never sent back to a client. `check` asks the service itself: it returns
// { email, note, keep, identity } (keep is stored beside the token; identity, where the email does not name one account, does) or throws AuthError when the service says no, and any other error when it could not ask.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { saveToken, loadToken, AuthError } from '../digest/google.js';
import { readJson, readListToChange, writeFileAtomic } from '../../shared/util.js';
import { sameAddress } from './same-address.js';

const KINDS = ['Personal', 'School', 'Work'];
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

// tidy: turns what was pasted into the token, or throws a sentence saying what is wrong with it (before anything is sent or stored)
export function createTokenAccounts({ provider, dataDir, check, tidy, now = Date.now }) {
  const listFile = path.join(dataDir, `accounts-${provider}.json`);
  const tokenFor = (id) => path.join(dataDir, 'tokens', `${provider}-${id}.enc`);
  const read = () => { const v = readJson(listFile, []); return Array.isArray(v) ? v : []; };
  const write = (l) => writeFileAtomic(listFile, JSON.stringify(l, null, 2), 0o600);
  const patch = (id, p) => write(readListToChange(listFile).map((a) => (a.id === id ? { ...a, ...p } : a)));

  return {
    connected: () => read().filter((a) => a.status === 'connected').map((a) => ({ id: a.id, name: a.name, kind: a.kind, email: a.email, tokenFile: tokenFor(a.id) })),
    list: read,
    setup: () => ({ client: true, key: (process.env.JARVIS_TOKEN_KEY ?? '').length >= 16 }),
    // Only a clear no ends an account; when the service cannot be reached nothing changes.
    async verify() {
      for (const a of read().filter((x) => ['connected', 'expired'].includes(x.status))) {
        try {
          let saved = null;
          try { saved = loadToken(tokenFor(a.id)); } catch { /* unreadable: the same as none */ }
          if (!saved?.token) throw new AuthError('The saved token cannot be read. Connect again.');
          const r = await check(saved);
          // what did not answer at connect (iCloud Mail) and does now is kept; a check never takes away what was there
          const found = Object.fromEntries(Object.entries(r.keep ?? {}).filter(([k, v]) => v && saved[k] !== v));
          if (Object.keys(found).length) saveToken(tokenFor(a.id), { ...saved, ...found });
          patch(a.id, { status: 'connected', error: undefined, note: r.note });
        } catch (e) { if (e instanceof AuthError) patch(a.id, { status: 'expired', error: e.message }); }
      }
    },
    // again: the id of an account whose token ended; the new token goes to the same account
    async connect({ kind, name, token, user, again = null } = {}) {
      const old = again && read().find((a) => a.id === again);
      const given = { token: tidy(typeof token === 'string' ? token.trim() : ''), user: String(user || old?.email || '').trim().slice(0, 200) };
      let r;
      try { r = await check(given); } catch (e) { throw bad(e instanceof AuthError ? e.message : `Could not ask the service: ${e.message}`, e instanceof AuthError ? 400 : 502); }
      if (old?.email && r.email && !sameAddress(r.email, old.email)) throw bad(`That belongs to ${r.email}, but this entry is ${old.email}. Nothing was changed. To add ${r.email}, connect it as a new account.`);
      // the same account a second time updates the entry it has: two of them could never be told apart
      const same = old ?? read().find((a) => sameAddress(a.identity ?? a.email, r.identity ?? r.email));
      const id = same?.id ?? crypto.randomBytes(5).toString('hex');
      saveToken(tokenFor(id), { ...given, ...r.keep });
      const now_ = { email: r.email ?? '', ...(r.identity ? { identity: r.identity } : {}), note: r.note, status: 'connected', error: undefined, added: now() };
      if (same) patch(id, now_);
      else write([...readListToChange(listFile), { id, provider, kind: KINDS.includes(kind) ? kind : 'Personal', name: String(name ?? '').trim().slice(0, 40) || kind || 'Personal', ...now_ }]);
      return { id };
    },
    // the token itself stays valid until the person deletes it on the service's site; the page says so
    async remove(id) {
      if (!read().some((x) => x.id === id)) return false;
      fs.rmSync(tokenFor(id), { force: true });
      write(readListToChange(listFile).filter((x) => x.id !== id));
      return true;
    },
  };
}
