// From the review of 2026-12-29 (docs/decisions.md, RV).
// "Keep it in mind" on a faded memory must hold through the night, also for a thread whose day is long past.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../server/memory/store.js';
import { createSleep } from '../../server/memory/sleep.js';

test('a faded memory he asked to keep is still there the next morning', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-keep-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const c = { at: Date.parse('2026-01-10T12:00:00Z') };
  const now = () => new Date(c.at);
  const store = createStore({ dataDir, now });
  const fact = store.put({ kind: 'fact', text: 'Collects old railway maps', strength: 0.3 }).id;
  const thread = store.put({ kind: 'thread', text: 'Renew the library card', at: '2026-01-15', strength: 0.3 }).id;
  c.at = Date.parse('2026-12-01T12:00:00Z');
  store.fade();
  assert.equal(store.item(fact).state, 'archived');
  for (const id of [fact, thread]) store.change(id, { state: 'live' }, { by: 'user' });
  await createSleep({ store, ask: async () => ({}), timezone: 'UTC', now: () => c.at, log: () => {}, learning: () => true }).sleep();
  assert.deepEqual([fact, thread].map((id) => store.item(id).state), ['live', 'live']);
});
