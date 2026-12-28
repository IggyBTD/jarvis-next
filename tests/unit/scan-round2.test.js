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
