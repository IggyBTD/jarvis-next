// From the review of 2026-12-29 (docs/decisions.md, RV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';

test('a model that only sends the same call again gets its tools taken away and answers', async () => {
  const r = await makeRig({ edit: (f) => { delete f['models.json'].maxIterations; } });
  try {
    r.model.setDefault((body) => (body.tools && r.model.requests.length < 40 ? { toolCalls: [{ name: 'get_volume', arguments: {} }] } : { content: 'done' }));
    const out = await r.orchestrator.runTurn({ convId: 'loop', text: 'what is the volume' });
    assert.equal(out.text, 'done');
    assert.equal(r.pc.calls.length, 2);
    assert.ok(r.model.requests.length <= 6, `${r.model.requests.length} requests`);
  } finally { await r.close(); }
});
