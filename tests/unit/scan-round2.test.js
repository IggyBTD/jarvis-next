// Regression tests for the independent scan of 2026-12-28 (docs/scan/round2-independent.md). Each one failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, rmDir } from '../helpers.js';

const inDir = async (fn) => { const dir = tmpDir('scan2'); try { return await fn(dir); } finally { rmDir(dir); } };

test('a cut-off tool call gets a result even when an earlier call had the same id', () => inDir(async (dir) => {
  const { createConversations } = await import('../../server/core/conversations.js');
  const store = createConversations({ dir });
  const c = store.ensure('c-ids');
  store.addUser(c, { text: 'twice' });
  const call = { role: 'assistant', content: '', tool_calls: [{ id: 'call_inline_0', type: 'function', function: { name: 'uptime', arguments: '{}' } }] };
  store.append(c, { ...call });
  store.append(c, { role: 'tool', tool_call_id: 'call_inline_0', name: 'uptime', content: 'fine' });
  store.append(c, { ...call });
  store.finish(c, 'Stopped');
  assert.deepEqual(c.messages.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant', 'tool']);
  assert.equal(c.messages.at(-1).content, 'Cancelled before it ran.');
}));

test('a daily job that failed all day is retried again on the next day', () => inDir(async (dir) => {
  const { createScheduler } = await import('../../server/core/scheduler.js');
  let t = Date.parse('2026-12-01T07:00:00Z');
  let runs = 0;
  const s = createScheduler({ schedules: { timezone: 'UTC', catchUpWindowMinutes: 240, jobs: { digest: { enabled: true, at: '07:00' } } }, dataDir: dir, now: () => t, run: async () => { runs += 1; throw new Error('no network'); } });
  const morning = async () => { runs = 0; for (let i = 0; i < 8; i++) { s.tick(); await new Promise((r) => setImmediate(r)); t += 6 * 60_000; } return runs; };
  assert.equal(await morning(), 3);
  t = Date.parse('2026-12-02T07:00:00Z');
  assert.equal(await morning(), 3);
}));
