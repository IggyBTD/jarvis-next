// From the review of 2026-12-29 (docs/decisions.md, RV).
// A source that says no is not asked again at once, a mistyped login keeps the one that works, and a hung sign-in server is given up on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createOpensky } from '../../server/osint/opensky.js';
import { createGoogle, saveToken } from '../../server/digest/google.js';
import { createMicrosoft } from '../../server/core/microsoft-tools.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'k'.repeat(32);

test('opensky: a refusal is waited out, one request at a time, and a bad new login leaves the old one', async () => {
  const dir = tmpDir('rv-os');
  let calls = 0, now = 1_000_000;
  const fetchImpl = async (url, o) => {
    if (/token$/.test(url)) return new Response(JSON.stringify({ access_token: 't', expires_in: 1800 }), { status: String(o.body).includes('client_id=good') ? 200 : 401 });
    calls += 1;
    return new Response('{}', { status: 429 });
  };
  try {
    const o = createOpensky({ dataDir: dir, watchFile: path.join(dir, 'w.json'), fetchImpl, now: () => now, authUrl: 'http://x/token' });
    await Promise.all([o.aircraft(), o.aircraft(), o.aircraft()]);
    assert.equal(calls, 1);
    now += 5 * 60_000;
    assert.match((await o.aircraft({ force: true })).error, /daily limit/);
    assert.equal(calls, 1, 'after "used up" it waits');
    await o.login('good', 's');
    await assert.rejects(o.login('typo', 's'), /refused/);
    assert.deepEqual(o.status(), { configured: true, authed: true });
  } finally { rmDir(dir); }
});

test('a sign-in server that does not answer has a time limit', async () => {
  const dir = tmpDir('rv-hang');
  const clientFile = path.join(dir, 'c.json'), tokenFile = path.join(dir, 't.enc');
  fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'c', client_secret: 's' }, client_id: 'c' }));
  saveToken(tokenFile, { refresh_token: 'r' });
  const signals = [];
  const fetchImpl = async (_url, o) => { signals.push(o.signal); return new Response(JSON.stringify({ access_token: 'a' }), { status: 200 }); };
  try {
    await createGoogle({ clientFile, tokenFile, fetchImpl }).api('http://x', '/y');
    await createMicrosoft({ clientFile, tokenFile, fetchImpl }).api('/me');
    assert.equal(signals.filter(Boolean).length, 4);
  } finally { rmDir(dir); }
});
