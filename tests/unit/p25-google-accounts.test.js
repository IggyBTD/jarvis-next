import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createGoogleAccounts } from '../../server/accounts/google-accounts.js';
import { loadToken } from '../../server/digest/google.js';
import { tmpDir, rmDir } from '../helpers.js';

test('google accounts: consent link, loopback redirect, stored token, remove', async () => {
  process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
  const dir = tmpDir('gacc');
  try {
    fs.mkdirSync(path.join(dir, 'tokens'));
    const clientFile = path.join(dir, 'tokens', 'client.json');
    fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'cid', client_secret: 'sec' } }));
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push(String(url));
      const body = (o) => ({ ok: true, json: async () => o });
      if (String(url).endsWith('/token')) { assert.match(String(init.body), /code_verifier=/); return body({ access_token: 'acc', refresh_token: 'ref' }); }
      if (String(url).endsWith('/profile')) return body({ emailAddress: 'me@example.com' });
      return body({});
    };
    const g = createGoogleAccounts({ dataDir: dir, clientFile, fetchImpl, endpoints: { token: 'http://x/token', profile: 'http://x/profile', revoke: 'http://x/revoke' } });
    const { id, url } = await g.start({ kind: 'School', name: 'Uni' });
    const q = new URL(url).searchParams;
    assert.equal(q.get('code_challenge_method'), 'S256');
    assert.match(q.get('scope'), /gmail\.modify .*calendar\.events .*auth\/drive$/); assert.doesNotMatch(q.get('scope'), /mail\.google\.com/, 'never the right to delete mail for good');
    assert.equal(g.list()[0].status, 'pending');

    assert.equal((await fetch(`${q.get('redirect_uri')}/?state=wrong&code=c`)).status, 400); // wrong state is refused
    assert.equal((await fetch(`${q.get('redirect_uri')}/?state=${q.get('state')}&code=c`)).status, 200);
    const [a] = g.list();
    assert.deepEqual([a.status, a.email, a.kind, a.name], ['connected', 'me@example.com', 'School', 'Uni']);
    assert.equal(loadToken(path.join(dir, 'tokens', `google-${id}.enc`)).refresh_token, 'ref');

    assert.equal(await g.remove(id), true);
    assert.deepEqual(g.list(), []);
    assert.ok(calls.some((c) => c.startsWith('http://x/revoke')));
    assert.equal(fs.existsSync(path.join(dir, 'tokens', `google-${id}.enc`)), false);
  } finally { rmDir(dir); }
});

test('google accounts: no client file gives a clear 409', async () => {
  const dir = tmpDir('gacc2');
  try {
    const g = createGoogleAccounts({ dataDir: dir, clientFile: path.join(dir, 'none.json') });
    await assert.rejects(g.start({}), (e) => e.status === 409 && /client JSON/.test(e.message));
  } finally { rmDir(dir); }
});

test('google accounts: a login Google withdrew is shown as ended, connecting again keeps the account, a restart ends a waiting sign-in', async () => {
  process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
  const dir = tmpDir('gacc3');
  try {
    fs.mkdirSync(path.join(dir, 'tokens'));
    const clientFile = path.join(dir, 'tokens', 'client.json');
    fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'cid', client_secret: 'sec' } }));
    let answer = { ok: true, body: { access_token: 'a', refresh_token: 'first' } };
    const make = () => createGoogleAccounts({ dataDir: dir, clientFile, endpoints: { token: 'http://x/token', profile: 'http://x/profile', revoke: 'http://x/revoke' },
      fetchImpl: async (url) => { if (String(url).endsWith('/profile')) return { ok: true, json: async () => ({ emailAddress: 'me@example.com' }) }; if (answer === 'down') throw new Error('offline'); return { ok: answer.ok, json: async () => answer.body }; } });
    const g = make();
    const signIn = async (o) => { const { id, url } = await g.start(o); const q = new URL(url).searchParams; await fetch(`${q.get('redirect_uri')}/?state=${q.get('state')}&code=c`); return id; };
    const id = await signIn({ kind: 'School', name: 'Uni' });
    await g.verify(); assert.equal(g.list()[0].status, 'connected');
    answer = 'down'; await g.verify(); assert.equal(g.list()[0].status, 'connected', 'no answer is not a no');
    answer = { ok: false, body: { error: 'invalid_grant' } }; await g.verify();
    assert.equal(g.list()[0].status, 'expired'); assert.deepEqual(g.connected(), [], 'the model is not offered a dead login');
    answer = { ok: true, body: { access_token: 'a', refresh_token: 'second' } };
    assert.equal(await signIn({ again: id }), id);
    assert.deepEqual(g.list().map((a) => [a.id, a.name, a.kind, a.status, a.error]), [[id, 'Uni', 'School', 'connected', undefined]]);
    assert.equal(loadToken(path.join(dir, 'tokens', `google-${id}.enc`)).refresh_token, 'second');
    await g.start({ kind: 'Work', name: 'Job' });
    assert.match(make().list()[1].error, /interrupted/);
    assert.deepEqual(g.setup(), { client: true, key: true });
    for (const a of g.list()) await g.remove(a.id);
  } finally { rmDir(dir); }
});

test('google and microsoft accounts: what a login may change is what the service gave; asking for more and failing keeps the old login', async () => {
  process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
  const { createMicrosoftAccounts } = await import('../../server/accounts/microsoft-accounts.js');
  for (const make of ['google', 'microsoft']) {
    const dir = tmpDir('acan');
    try {
      fs.mkdirSync(path.join(dir, 'tokens'));
      const clientFile = path.join(dir, 'tokens', 'c.json');
      fs.writeFileSync(clientFile, JSON.stringify({ client_id: 'cid', installed: { client_id: 'cid', client_secret: 's' } }));
      let scope = '', asked = null;
      const fetchImpl = async (url, init) => { if (String(url).endsWith('/token')) asked = new URLSearchParams(String(init.body)); return { ok: true, status: 200, json: async () => ({ access_token: 'a', refresh_token: 'r', scope, emailAddress: 'me@x.example', mail: 'me@x.example' }) }; };
      const g = make === 'google' ? createGoogleAccounts({ dataDir: dir, clientFile, fetchImpl, endpoints: { token: 'http://x/token', profile: 'http://x/p', revoke: 'http://x/r' } }) : createMicrosoftAccounts({ dataDir: dir, clientFile, fetchImpl, loginBase: () => 'http://x' });
      const go = async (o, answer = 'code=c') => { const { id, url } = await g.start(o); const q = new URL(url).searchParams; const at = new URL(q.get('redirect_uri')).port; const during = g.connected().length; await fetch(`http://127.0.0.1:${at}/?state=${q.get('state')}&${answer}`); return { id, scope: q.get('scope'), during }; };
      const first = await go({ write: false });
      assert.doesNotMatch(first.scope, /modify|ReadWrite|Send/); assert.deepEqual(g.connected()[0].can, []);
      await g.verify(); if (make === 'microsoft') assert.doesNotMatch(asked.get('scope'), /ReadWrite/, 'an old login is renewed with the rights it has');
      const failed = await go({ again: first.id, write: true }, 'error=access_denied');
      assert.match(failed.scope, /modify|ReadWrite/); assert.equal(failed.during, 1, 'reading goes on while the browser waits');
      assert.deepEqual([g.list()[0].status, g.connected().length], ['connected', 1]); assert.match(g.list()[0].note, /changed nothing/);
      scope = make === 'google' ? 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events' : 'https://graph.microsoft.com/Mail.ReadWrite Mail.Send calendars.readwrite profile';
      await go({ again: first.id, write: true });
      assert.deepEqual([g.connected()[0].can, g.list()[0].note], [['mail', 'calendar'], undefined], 'files was not given');
      await g.verify(); if (make === 'microsoft') assert.match(asked.get('scope'), /Mail\.Send/);
      await g.start({ again: first.id, write: true });
      const later = make === 'google' ? createGoogleAccounts({ dataDir: dir, clientFile, fetchImpl }) : createMicrosoftAccounts({ dataDir: dir, clientFile, fetchImpl });
      assert.deepEqual([later.list()[0].status, later.connected().length], ['connected', 1], 'a restart in the middle keeps the old login too');
      await g.remove(first.id);
    } finally { rmDir(dir); }
  }
});
