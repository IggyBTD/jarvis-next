// From the review of 2026-12-29 (docs/decisions.md, RV).
// Signing in again keeps the address the entry is for, a second sign-in of one address makes no second entry, and no login of one entry is left
// working for, or taken from, another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createGoogleAccounts } from '../../server/accounts/google-accounts.js';
import { createMicrosoftAccounts } from '../../server/accounts/microsoft-accounts.js';
import { createTokenAccounts } from '../../server/accounts/token-accounts.js';
import { registerGoogleTools } from '../../server/core/google-tools.js';
import { registerMicrosoftTools } from '../../server/core/microsoft-tools.js';
import { loadToken } from '../../server/digest/google.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';

function make(provider) {
  const dir = tmpDir(`rvacc-${provider}`);
  fs.mkdirSync(path.join(dir, 'tokens'));
  const clientFile = path.join(dir, 'tokens', 'c.json');
  fs.writeFileSync(clientFile, JSON.stringify({ client_id: 'cid', installed: { client_id: 'cid', client_secret: 's' } }));
  const who = { email: 'school@x.example', token: 'r1' }, revoked = [];
  const fetchImpl = async (url) => {
    if (String(url).includes('/revoke')) revoked.push(String(url));
    return { ok: true, status: 200, json: async () => ({ access_token: 'a', refresh_token: who.token, scope: '', emailAddress: who.email, mail: who.email }) };
  };
  const accounts = provider === 'google'
    ? createGoogleAccounts({ dataDir: dir, clientFile, fetchImpl, endpoints: { token: 'http://x/token', profile: 'http://x/p', revoke: 'http://x/revoke' } })
    : createMicrosoftAccounts({ dataDir: dir, clientFile, fetchImpl, loginBase: () => 'http://x' });
  const signIn = async (o, email, token) => {
    Object.assign(who, { email, token });
    const { id, url } = await accounts.start(o);
    const q = new URL(url).searchParams;
    const back = `http://127.0.0.1:${new URL(q.get('redirect_uri')).port}/?state=${q.get('state')}&code=c`;
    const done = await accounts.complete(back);
    return { id, q, ...done };
  };
  const tokenOf = (id) => loadToken(path.join(dir, 'tokens', `${provider}-${id}.enc`)).refresh_token;
  return { dir, accounts, clientFile, signIn, tokenOf, revoked };
}

for (const provider of ['google', 'microsoft']) {
  test(`${provider}: signing in again asks for that address and refuses another`, async () => {
    const t = make(provider);
    try {
      const first = await t.signIn({ name: 'School' }, 'school@x.example', 'r1');
      assert.equal(first.q.get('login_hint'), null);
      const wrong = await t.signIn({ again: first.id, write: true }, 'personal@x.example', 'r2');
      assert.equal(wrong.q.get('login_hint'), 'school@x.example');
      assert.equal(wrong.ok, false);
      assert.match(wrong.message, /personal@x\.example.*school@x\.example/);
      assert.equal(t.tokenOf(first.id), 'r1', 'the login of the entry is not replaced');
      assert.deepEqual(t.accounts.list().map((a) => [a.email, a.status]), [['school@x.example', 'connected']]);
      assert.match(t.accounts.list()[0].note, /personal@x\.example/);
      assert.equal((await t.signIn({ again: first.id }, 'School@X.example', 'r3')).ok, true, 'capitals are the same address');
      assert.equal(t.tokenOf(first.id), 'r3');
    } finally { rmDir(t.dir); }
  });

  test(`${provider}: a second sign-in of an address updates the entry it has`, async () => {
    const t = make(provider);
    try {
      const first = await t.signIn({ name: 'Personal' }, 'me@x.example', 'r1');
      const signed = t.accounts.connected()[0].signed;
      const second = await t.signIn({ name: 'Personal' }, 'ME@x.example', 'r2');
      assert.equal(second.ok, true);
      assert.deepEqual(t.accounts.list().map((a) => [a.id, a.status]), [[first.id, 'connected']]);
      assert.equal(t.tokenOf(first.id), 'r2');
      assert.equal(fs.existsSync(path.join(t.dir, 'tokens', `${provider}-${second.id}.enc`)), false);
      assert.notEqual(t.accounts.connected()[0].signed, signed, 'a new login is a new client');
      assert.deepEqual(t.revoked, []);
    } finally { rmDir(t.dir); }
  });
}

test('google: removing one of two entries for an address does not withdraw the login the other uses', async () => {
  const t = make('google');
  try {
    await t.signIn({}, 'a@x.example', 'r1');
    await t.signIn({}, 'b@x.example', 'r2');
    // two entries for one address, as the list could hold before
    const file = path.join(t.dir, 'accounts.json'), list = JSON.parse(fs.readFileSync(file, 'utf8'));
    list[1].email = 'a@x.example';
    fs.writeFileSync(file, JSON.stringify(list));
    await t.accounts.remove(list[0].id);
    assert.deepEqual(t.revoked, []);
    await t.accounts.remove(list[1].id);
    assert.equal(t.revoked.length, 1, 'the last one does');
  } finally { rmDir(t.dir); }
});

test('the reading tools make a new client after a new sign-in, not one with the old access token', async () => {
  for (const register of [registerGoogleTools, registerMicrosoftTools]) {
    let signed = 'one', made = 0;
    const tools = new Map();
    register({ register: (d) => tools.set(d.name, d.handler) }, { accounts: { connected: () => [{ id: 'a', name: 'A', email: 'a@x.example', can: [], signed, tokenFile: 'x' }] }, clientFile: 'x',
      create: () => { made += 1; return { endpoints: {}, api: async () => ({}) }; } });
    const search = tools.get(register === registerGoogleTools ? 'google_gmail_search' : 'microsoft_mail_search');
    await search({}); await search({});
    signed = 'two';
    await search({});
    assert.equal(made, 2);
  }
});

test('a token account: another account is refused on connecting again, the same one twice is one entry', async () => {
  const dir = tmpDir('rvtok');
  try {
    let says = { email: 'octo' };
    const acc = createTokenAccounts({ provider: 'github', dataDir: dir, check: async () => says, tidy: (t) => t });
    const { id } = await acc.connect({ name: 'Job', token: 't1' });
    says = { email: 'other' };
    await assert.rejects(acc.connect({ again: id, token: 't2' }), (e) => e.status === 400 && /other.*octo/.test(e.message));
    const file = path.join(dir, 'tokens', `github-${id}.enc`);
    assert.equal(loadToken(file).token, 't1');
    says = { email: 'Octo' };
    assert.equal((await acc.connect({ name: 'Again', token: 't3' })).id, id);
    assert.deepEqual(acc.list().map((a) => [a.id, a.name]), [[id, 'Job']]);
    assert.equal(loadToken(file).token, 't3');
    // two connections in one workspace are two things: Notion says which is which
    const n = createTokenAccounts({ provider: 'notion', dataDir: dir, check: async ({ token }) => ({ email: 'Home', identity: token.slice(0, 2) }), tidy: (t) => t });
    await n.connect({ token: 'b1' }); await n.connect({ token: 'b2' });
    assert.equal(n.list().length, 2);
    await n.connect({ token: 'b1-new' });
    assert.equal(n.list().length, 2);
  } finally { rmDir(dir); }
});
