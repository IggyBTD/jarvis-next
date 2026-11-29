// The permission mode picked under the message box also decides the model's own tool calls (policy.js); the coding agent is never offered to the model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPolicy } from '../../server/core/policy.js';
import { loadConfig } from '../../server/core/config.js';

const cfg = loadConfig({ only: ['policy.json'] }).policy;
const decide = (mode, tier, over = {}) => createPolicy(cfg, { getMode: () => mode }).decide({ name: 'some_action', tier, source: 'user', ...over }).mode;

test('chat tool calls follow the mode: Auto keeps the tier defaults, Manual asks for changes, Accept edits and Bypass run all but T3, Plan refuses changes', () => {
  assert.deepEqual(['T0', 'T1', 'T2', 'T3'].map((t) => decide('auto', t)), ['auto', 'auto', 'ask', 'ask']);
  assert.deepEqual(['T0', 'T1', 'T2', 'T3'].map((t) => decide('manual', t)), ['auto', 'ask', 'ask', 'ask']);
  for (const m of ['accept-edits', 'bypass']) assert.deepEqual(['T0', 'T1', 'T2', 'T3'].map((t) => decide(m, t)), ['auto', 'auto', 'auto', 'ask']);
  assert.deepEqual(['T0', 'T1', 'T2', 'T3'].map((t) => decide('plan', t)), ['auto', 'deny', 'deny', 'deny']);
});

test('a mode never loosens T3 or a chat that read outside content, and a scheduled job ignores the mode', () => {
  assert.equal(decide('bypass', 'T3'), 'ask');
  assert.equal(decide('bypass', 'T1', { taintAsk: { reason: 'read a web page' } }), 'ask');
  assert.equal(decide('bypass', 'T2', { source: 'scheduled' }), 'deny');
  assert.equal(createPolicy(cfg).decide({ name: 'x', tier: 'T2', source: 'user' }).mode, 'ask'); // no mode source: Auto
});
