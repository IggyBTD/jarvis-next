// From the review of 2026-12-29 (docs/decisions.md, RV).
// Files a person gives a page in the Browser tab travel inside the request's body, so that one route of the agent takes more than
// the 1 MB of every other. Its signature is checked as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { testConfig } from '../helpers.js';
import { createAgent } from '../../agent/index.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { generateTokens, loadTokens } from '../../server/core/auth.js';
import { ensureServerKey } from '../../shared/server-proof.js';

test('a signed upload of several MB reaches the browser; unsigned, oversized and other large bodies do not', async (context) => {
  const t = testConfig();
  generateTokens(t.cfg);
  const key = ensureServerKey(t.cfg.dataDir);
  const tokens = loadTokens(t.cfg);
  const seen = [];
  const browser = { status: () => ({}), proxy: (req, res, sub) => { let n = 0; req.on('data', (d) => { n += d.length; }); req.on('end', () => { seen.push([sub, n]); res.end('ok'); }); } };
  const agent = createAgent({ cfg: t.cfg, machineId: 'pc', registry: createRegistry({ cfg: t.cfg, machineId: 'pc' }), tokens, sidecars: { browser }, log: () => {} });
  const { port } = await agent.listen(0, '127.0.0.1');
  context.after(async () => { await agent.close(); t.cleanup(); });
  // the status, or 'cut' when the agent closes the connection on a body over its cap
  const send = (route, body, proof) => new Promise((ok) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: route, headers: { authorization: `Bearer ${tokens.machines.pc[0]}`, ...(proof ? { 'x-jarvis-proof': key.sign('pc', 'POST', route, body) } : {}) } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    req.on('error', () => ok('cut'));
    req.end(body);
  });
  const files = (mb) => JSON.stringify({ files: [{ name: 'a.bin', data: 'A'.repeat(mb * 1024 * 1024) }] });
  const two = files(2);
  assert.equal(await send('/browser/view_upload', two, true), 200);
  assert.deepEqual(seen, [['/view_upload', Buffer.byteLength(two)]]);
  assert.equal(await send('/browser/view_upload', files(1), false), 403, 'the signature is still needed');
  assert.ok([413, 'cut'].includes(await send('/browser/view_upload', files(36), true)), 'there is still a cap');
  assert.ok([413, 'cut'].includes(await send('/browser/view_type', two, true)), 'other routes keep theirs');
  assert.ok([413, 'cut'].includes(await send('/browser/upload', two, true)));
  assert.equal(seen.length, 1);
});
