// From the review of 2026-12-29 (docs/decisions.md, RV).
// The chat loop tells the router when what he knows of the person is in the prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';

test('the router hears that memory is in the prompt, and only then', async () => {
  for (const memory of [false, true]) {
    const r = await makeRig({ memory });
    try {
      if (memory) r.mind.store.put({ kind: 'fact', text: 'His sister is called Noor and lives in Leiden.', by: 'user', sure: 'told' });
      const seen = [];
      const invoke = r.router.invoke;
      r.router.invoke = async (c, ctx) => { seen.push(!!ctx.holdsMemory); return invoke(c, ctx); };
      r.model.script({ toolCalls: [{ name: 'get_volume', arguments: {} }] }, { content: 'done' });
      await r.orchestrator.runTurn({ convId: 'main', text: 'what is the volume, and is my sister Noor around' });
      assert.deepEqual(seen, [memory]);
    } finally { await r.close(); }
  }
});
