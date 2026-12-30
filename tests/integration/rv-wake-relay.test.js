// From the review of 2026-12-29 (docs/decisions.md, RV).
// A token of the right length in characters but not in bytes is a wrong token, not the end of the relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRelay } from '../../scripts/wake-relay.js';
import { request } from '../helpers.js';

test('a crafted Authorization header gets 401 and the relay goes on', async () => {
  const token = 'a'.repeat(48);
  const relay = createRelay({ token, mac: 'aa:bb:cc:dd:ee:ff', send: async () => {} });
  const failed = [];
  const server = http.createServer((req, res) => { relay(req, res).catch((e) => { failed.push(e.code ?? e.message); res.destroy(); }); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const bad = await request(`${url}/health`, { headers: { authorization: `Bearer ${'a'.repeat(47)}\u00ff` } }).catch((e) => ({ status: e.message }));
    assert.deepEqual(failed, []);
    assert.equal(bad.status, 401);
    assert.equal((await request(`${url}/health`, { headers: { authorization: `Bearer ${token}` } })).status, 200);
  } finally { server.closeAllConnections(); server.close(); }
});
