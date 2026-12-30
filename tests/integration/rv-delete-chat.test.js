// From the review of 2026-12-29 (docs/decisions.md, RV).
// Deleting a chat ends the turn that is running in it: an open question is taken back and nothing more runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, startApi, openClient } from '../rig.js';
import { request, waitFor } from '../helpers.js';

test('a deleted chat runs no more tools', async () => {
  const r = await makeRig({ edit: (f) => { f['actions.json'].actions.find((a) => a.name === 'get_volume').tier = 'T2'; } });
  const api = await startApi(r);
  try {
    const window_ = await openClient(api); // somebody to ask
    r.model.script({ toolCalls: [{ name: 'get_volume', arguments: {} }, { name: 'get_volume', arguments: { again: 1 } }] });
    const turn = r.orchestrator.runTurn({ convId: 'gone', text: 'volume twice' });
    await waitFor(() => r.gate.pending().length === 1);
    const del = await request(`${api.url}/api/conversations/gone`, { method: 'DELETE', headers: { authorization: `Bearer ${api.uiToken}` } });
    assert.equal(del.status, 200);
    assert.equal((await turn).error, 'aborted');
    assert.deepEqual([r.gate.pending().length, r.pc.calls.filter((c) => !c.dryRun).length, r.conversations.get('gone')], [0, 0, null]);
    await window_.close();
  } finally { await api.close(); await r.close(); }
});
