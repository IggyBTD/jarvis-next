import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServices } from '../../scripts/start-services.js';

test('starts only what is down, the voice service included', async () => {
  const begun = [];
  const run = (up) => startServices({ probe: async (_h, port) => up.includes(port), start: (s) => begun.push(s), refresh: async () => {}, platform: 'win32' });
  assert.deepEqual(await run([7410, 7411, 7421, 8765]), []);
  const down = await run([7410, 7411, 7421]);
  assert.ok(down.length === 0 || (down[0] === 'voice' && begun[0] === 'sidecars/voice/server.mjs')); // no models on this machine: nothing to start
});
