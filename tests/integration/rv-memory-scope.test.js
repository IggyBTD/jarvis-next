// From the review of 2026-12-29 (docs/decisions.md, RV).
// Forgetting everything needs the settings right, however the address is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, startApi } from '../rig.js';

test('a chat-only token cannot wipe the memory with a slash at the end', async (t) => {
  const r = await makeRig({ memory: true });
  const api = await startApi(r);
  t.after(async () => { await api.close(); await r.close(); });
  r.mind.store.put({ kind: 'fact', text: 'Keeps bees', by: 'user' });
  // the shared token through a proxy: chat and approve only
  const headers = { authorization: `Bearer ${api.uiToken}`, 'x-forwarded-for': '100.64.0.9', 'content-type': 'application/json' };
  for (const p of ['/api/memory', '/api/memory/', '/api/memory//']) {
    const res = await fetch(`${api.url}${p}`, { method: 'DELETE', headers, body: JSON.stringify({ all: true }) });
    assert.ok([403, 404].includes(res.status), `${p}: ${res.status}`);
  }
  assert.equal(r.mind.store.items().length, 1);
});
