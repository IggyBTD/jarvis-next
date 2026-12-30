// From the review of 2026-12-29 (docs/decisions.md, RV).
// Windows starts the starter before Tailscale is up: it looks again until the address is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenStarter } from '../../scripts/pc-starter.js';
import { request, waitFor } from '../helpers.js';

test('a starter that began on loopback also answers on the Tailscale address once there is one', async () => {
  let late = '127.0.0.1';
  const s = await listenStarter((req, res) => res.end('here'), 0, { resolve: () => ({ host: late, reason: 'test' }), lookAgainMs: 10, log: () => {} });
  try {
    assert.equal((await request(`http://127.0.0.1:${s.port}/`)).status, 200);
    late = '127.0.0.2'; // stands for the address Tailscale brings
    await waitFor(() => s.late.listening);
    assert.equal((await request(`http://127.0.0.2:${s.port}/`)).status, 200);
  } finally { s.close(); }
});
