// From the review of 2026-12-29 (docs/decisions.md, RV).
// What he writes down himself is only "already there" when it says the same words: fewer words can be a correction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../server/memory/store.js';

test('his correction is kept beside the older note, not swallowed by it', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-same-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = createStore({ dataDir });
  store.put({ kind: 'fact', text: 'Left the job as a nurse at Central Clinic' });
  const r = store.put({ kind: 'fact', text: 'Has the job as a nurse at Central Clinic', by: 'user' });
  assert.ok(!r.repeated);
  assert.equal(r.text, 'Has the job as a nurse at Central Clinic');
  assert.equal(store.put({ kind: 'fact', text: 'has the job as a nurse at Central Clinic.', by: 'user' }).repeated, true);
});
