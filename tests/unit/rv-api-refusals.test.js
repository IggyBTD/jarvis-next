// From the review of 2026-12-29 (docs/decisions.md, RV).
// Only a dead or too narrow login asks to be connected again; a rate limit is waited out, another refusal is said as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createGoogle, saveToken, AuthError } from '../../server/digest/google.js';
import { createMicrosoft } from '../../server/core/microsoft-tools.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'k'.repeat(32);
const answer = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });

function rig(create, queue) {
  const dir = tmpDir('rv-api');
  const clientFile = path.join(dir, 'client.json'), tokenFile = path.join(dir, 'token.enc');
  fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'c', client_secret: 's' }, client_id: 'c' }));
  saveToken(tokenFile, { refresh_token: 'r' });
  const seen = { tokens: 0, calls: 0, waited: [] };
  const fetchImpl = async (url) => {
    if (/\/token$/.test(url)) { seen.tokens += 1; return answer(200, { access_token: `a${seen.tokens}`, expires_in: 3600 }); }
    seen.calls += 1;
    return queue.shift() ?? answer(200, { ok: true });
  };
  const client = create({ clientFile, tokenFile, fetchImpl, sleep: async (ms) => { seen.waited.push(ms); } });
  return { client, seen, close: () => rmDir(dir) };
}
const services = [
  ['Google', (o) => createGoogle(o), (c) => c.api(c.endpoints.drive, '/files'), { error: { message: 'Rate Limit Exceeded', errors: [{ reason: 'rateLimitExceeded' }] } }, { error: { message: 'Request had insufficient authentication scopes.' } }, { error: { message: 'The user does not have sufficient permissions for this file.' } }],
  ['Microsoft', (o) => createMicrosoft(o), (c) => c.api('/me'), { error: { code: 'activityLimitReached', message: 'throttled' } }, { error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } }, { error: { code: 'accessDenied', message: 'You do not have access to this item' } }],
];

for (const [name, create, call, limited, scope, file] of services) {
  test(`${name}: a rate limit is waited out and is no sign-in problem`, async () => {
    for (const first of [answer(429, {}, { 'retry-after': '2' }), ...(name === 'Google' ? [answer(403, limited)] : [])]) {
      const r = rig(create, [first]);
      try {
        assert.deepEqual(await call(r.client), { ok: true });
        assert.equal(r.seen.waited.length, 1);
        assert.equal(r.seen.tokens, 1, 'the token is kept');
      } finally { r.close(); }
    }
    const r = rig(create, [answer(429, {}, { 'retry-after': '600' })]);
    try {
      await assert.rejects(call(r.client), (e) => !(e instanceof AuthError) && e.status === 429 && /wait/.test(e.message));
      assert.deepEqual(r.seen.waited, [], 'ten minutes are not waited for');
    } finally { r.close(); }
  });

  test(`${name}: a 401 is tried once more with a new token; only scopes and a second 401 are sign-in problems`, async () => {
    let r = rig(create, [answer(401)]);
    try { assert.deepEqual(await call(r.client), { ok: true }); assert.equal(r.seen.tokens, 2); } finally { r.close(); }
    for (const queue of [[answer(401), answer(401)], [answer(403, scope)]]) {
      r = rig(create, queue);
      try { await assert.rejects(call(r.client), AuthError); } finally { r.close(); }
    }
    r = rig(create, [answer(403, file)]);
    try { await assert.rejects(call(r.client), (e) => !(e instanceof AuthError) && e.status === 403 && /permission|access/.test(e.message)); } finally { r.close(); }
  });
}
