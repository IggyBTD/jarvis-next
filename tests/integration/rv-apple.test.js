// From the review of 2026-12-29 (docs/decisions.md, RV).
// One calendar that does not answer leaves the others, and says so; a kind of account that two share does not say whose mail an id is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerAppleTools } from '../../server/core/apple-tools.js';
import { saveToken } from '../../server/digest/google.js';
import { fakeIcloud, PASS } from '../mocks/fake-icloud.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';

test('apple tools with a failing calendar, and with two accounts of one kind', async () => {
  const cloud = await fakeIcloud();
  const dir = tmpDir('rv-apple');
  const tokenFile = path.join(dir, 't.enc');
  saveToken(tokenFile, { token: PASS, user: 'me@mail.example', mailUser: 'me@icloud.com' });
  const account = (id) => ({ id, name: `n${id}`, kind: 'Personal', email: `${id}@x.example`, tokenFile });
  const tools = (accounts, opts) => { const m = new Map(); registerAppleTools({ register: (d) => m.set(d.name, d) }, { accounts: { connected: () => accounts }, opts: { ...cloud.opts, ...opts }, now: () => Date.parse('2026-12-14T00:00:00Z') }); return m; };
  try {
    let reports = 0;
    const fetchImpl = (url, o) => (o.method === 'REPORT' && (reports += 1) === 1 ? Promise.resolve(new Response('', { status: 500 })) : fetch(url, o));
    const got = await tools([account('1')], { fetchImpl }).get('apple_calendar_events').handler({ days: 14 });
    assert.equal(got.more, true);
    assert.ok(reports > 1 && Array.isArray(got.items));
    const all = () => Promise.resolve(new Response('', { status: 500 }));
    await assert.rejects(tools([account('1')], { fetchImpl: (u, o) => (o.method === 'REPORT' ? all() : fetch(u, o)) }).get('apple_calendar_events').handler({}), /500/);

    const two = tools([account('1'), account('2')], {});
    await assert.rejects(two.get('apple_mail_read').handler({ id: '12', account: 'Personal' }), /say which account/);
    assert.ok((await two.get('apple_mail_read').handler({ id: '12', account: '2@x.example' })).body);
  } finally { cloud.close(); rmDir(dir); }
});
