// From the review of 2026-12-29 (docs/decisions.md, RV).
// The rights asked for cover what is called, the unread filter is one Graph takes, and a later check keeps what it found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createGoogleAccounts } from '../../server/accounts/google-accounts.js';
import { createTokenAccounts } from '../../server/accounts/token-accounts.js';
import { registerMicrosoftTools } from '../../server/core/microsoft-tools.js';
import { loadToken } from '../../server/digest/google.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'k'.repeat(32);

test('an account that may change things may list its calendars', async () => {
  const dir = tmpDir('rv-scope');
  const clientFile = path.join(dir, 'client.json');
  fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'c', client_secret: 's' } }));
  const g = createGoogleAccounts({ dataDir: dir, clientFile });
  try {
    const { id, url } = await g.start({ kind: 'School', name: 'Uni' });
    assert.match(new URL(url).searchParams.get('scope'), /auth\/calendar\.calendarlist\.readonly/);
    await g.remove(id);
  } finally { rmDir(dir); }
});

test('unread mail is asked for in a way Graph accepts: what is sorted by comes first in the filter', async () => {
  let asked = '';
  const tools = new Map();
  registerMicrosoftTools({ register: (d) => tools.set(d.name, d.handler) }, { accounts: { connected: () => [{ id: '1', name: 'A' }] }, clientFile: 'x', create: () => ({ api: async (p) => { asked = decodeURIComponent(p); return { value: [] }; } }) });
  await tools.get('microsoft_mail_search')({ unread: true });
  assert.match(asked, /\$orderby=receivedDateTime desc&\$filter=receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false/);
});

test('a check that finds the iCloud mail address later keeps it', async () => {
  const dir = tmpDir('rv-keep-mail');
  fs.mkdirSync(path.join(dir, 'tokens'));
  let mailUser = null;
  const acc = createTokenAccounts({ provider: 'apple', dataDir: dir, tidy: (t) => t, check: async () => ({ email: 'me@x.example', keep: { mailUser } }) });
  try {
    const { id } = await acc.connect({ token: 'abcd', user: 'me@x.example' });
    const file = path.join(dir, 'tokens', `apple-${id}.enc`);
    assert.equal(loadToken(file).mailUser, null);
    mailUser = 'me@icloud.example';
    await acc.verify();
    assert.deepEqual([loadToken(file).mailUser, loadToken(file).token], ['me@icloud.example', 'abcd']);
  } finally { rmDir(dir); }
});
