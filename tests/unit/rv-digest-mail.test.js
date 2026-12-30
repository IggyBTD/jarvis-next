// From the review of 2026-12-29 (docs/decisions.md, RV).
// The digest's mails are fetched a few at a time, in their order; the sign-in script says a missing key before the code is spent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createGoogle, saveToken } from '../../server/digest/google.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'k'.repeat(32);

test('25 unread mails are not fetched one after another', async () => {
  const dir = tmpDir('rv-gm');
  const clientFile = path.join(dir, 'c.json'), tokenFile = path.join(dir, 't.enc');
  fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'c', client_secret: 's' } }));
  saveToken(tokenFile, { refresh_token: 'r' });
  let open = 0, most = 0;
  const json = (o) => new Response(JSON.stringify(o));
  const fetchImpl = async (url) => {
    if (/token$/.test(url)) return json({ access_token: 'a' });
    if (/messages\?/.test(url)) return json({ messages: Array.from({ length: 25 }, (_, i) => ({ id: `m${i}` })) });
    most = Math.max(most, ++open);
    await new Promise((ok) => setTimeout(ok, 5));
    open -= 1;
    return json({ threadId: 't', payload: { headers: [] } });
  };
  try {
    const got = await createGoogle({ clientFile, tokenFile, fetchImpl }).gmailUnread();
    assert.deepEqual(got.map((m) => m.id), Array.from({ length: 25 }, (_, i) => `m${i}`));
    assert.ok(most > 1 && most <= 6, `${most} at once`);
  } finally { rmDir(dir); }
});
