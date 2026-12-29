// From the review of 2026-12-29 (docs/decisions.md, RV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, lastAudit } from '../rig.js';

const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('waited too long'); await new Promise((r) => setTimeout(r, 5)); } };
const asked = (r) => r.events.find((e) => e.type === 'gate.request')?.request;

test('Stop takes the open question back, and a yes that comes later runs nothing', async () => {
  const r = await makeRig();
  let ran = 0;
  r.router.register({ name: 'review_send', category: 'system', tier: 'T3', description: 'sends', params: { type: 'object', properties: {}, additionalProperties: false }, handler: async () => { ran += 1; return { sent: true }; } });
  try {
    const ctl = new AbortController();
    const call = r.router.invoke({ name: 'review_send', args: {} }, { target: 'pc', source: 'user', convId: 'c', signal: ctl.signal });
    await until(() => asked(r));
    ctl.abort();
    const out = await Promise.race([call, new Promise((ok) => setTimeout(() => ok('still open'), 1000))]);
    assert.notEqual(out, 'still open');
    assert.equal(out.ok, false);
    assert.equal((await r.gate.reply(asked(r).id, 'approve', 'phone')).ok, false);
    assert.equal(ran, 0);
    assert.equal(r.gate.pending().length, 0);
  } finally { await r.close(); }
});

test('Stop between the yes and the start: nothing runs, and the log says so; a question asked inside a tool is taken back too', async () => {
  const r = await makeRig();
  let ran = 0;
  const params = { type: 'object', properties: {}, additionalProperties: false };
  r.router.register({ name: 'review_send', category: 'system', tier: 'T1', description: 'sends', params, handler: async () => { ran += 1; return {}; } });
  r.router.register({ name: 'review_step', category: 'system', tier: 'T1', description: 'asks inside', params, handler: async (_a, ctx) => { const a = await ctx.escalate({ action: 'review_step', args: {}, tier: 'T3', summary: 'x' }); if (a.approved) ran += 1; return { approved: a.approved }; } });
  try {
    const gone = AbortSignal.abort();
    assert.equal((await r.router.invoke({ name: 'review_send', args: {} }, { target: 'pc', source: 'user', signal: gone })).ok, false);
    assert.equal(ran, 0);
    assert.ok((await lastAudit(r)).some((l) => l.action === 'review_send' && l.outcome === 'not_run'));
    const ctl = new AbortController();
    const call = r.router.invoke({ name: 'review_step', args: {} }, { target: 'pc', source: 'user', signal: ctl.signal });
    await until(() => asked(r));
    ctl.abort();
    assert.notEqual(await Promise.race([call, new Promise((ok) => setTimeout(() => ok('still open'), 1000))]), 'still open');
    assert.equal(ran, 0);
  } finally { await r.close(); }
});
