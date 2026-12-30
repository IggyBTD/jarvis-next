// From the review of 2026-12-29 (docs/decisions.md, RV).
// The key to the saved logins goes to the server (and the starter that starts it), never to the agent or a sidecar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envFor } from '../../scripts/launch-app.js';

test('only what is or starts the server keeps JARVIS_TOKEN_KEY', () => {
  const env = { PATH: 'p', JARVIS_TOKEN_KEY: 'k' };
  for (const s of ['server/index.js', 'scripts/pc-starter.js']) assert.equal(envFor(s, env).JARVIS_TOKEN_KEY, 'k', s);
  for (const s of ['agent/index.js', 'sidecars/voice/server.mjs']) assert.deepEqual(envFor(s, env), { PATH: 'p' }, s);
  assert.equal(env.JARVIS_TOKEN_KEY, 'k');
});
