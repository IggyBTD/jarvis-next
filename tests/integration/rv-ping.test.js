// From the review of 2026-12-29 (docs/decisions.md, RV).
// `host` is the address ping asks for, not a choice of computer: a tool that declares it can be called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';

test('ping runs; a computer named by the model is still refused everywhere', async () => {
  const r = await makeRig({ enableAll: true });
  try {
    const call = (name, args) => r.router.invoke({ name, args }, { target: 'pc', source: 'user' });
    const out = await call('ping', { host: 'example.com' });
    assert.equal(out.ok, true, out.content);
    for (const bad of [{ host: 'example.com', target: 'mac' }, { host: 'example.com', machine: 'mac' }, { host: { target: 'mac' } }]) {
      assert.match((await call('ping', bad)).content, /only the user chooses/, JSON.stringify(bad));
    }
    assert.match((await call('get_volume', { host: 'mac' })).content, /only the user chooses/);
  } finally { await r.close(); }
});
