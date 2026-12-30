// From the review of 2026-12-29 (docs/decisions.md, RV).
// "enabled": false in digest.json stops the scheduled digest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServerApp } from '../../server/index.js';
import { testConfig } from '../helpers.js';
import { generateTokens } from '../../server/core/auth.js';

test('a digest switched off in digest.json is not a scheduled job that runs', async () => {
  for (const [enabled, want] of [[false, false], [true, true]]) {
    const t = testConfig((f) => { f['digest.json'].enabled = enabled; });
    generateTokens(t.cfg);
    const app = await createServerApp({ cfg: t.cfg, log: () => {} });
    try { assert.equal(app.scheduler.list().find((j) => j.name === 'digest').enabled, want); } finally { t.cleanup(); }
  }
});
