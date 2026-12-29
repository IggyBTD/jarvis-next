// From the review of 2026-12-29 (docs/decisions.md, RV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, startApi, openClient } from '../rig.js';

test('an internal error as a message is sent ends its reply: refused by name when it was not saved, an error of the chat when it was', async () => {
  const r = await makeRig();
  const api = await startApi(r);
  try {
    const c = await openClient(api);
    const busy = r.orchestrator.isBusy;
    r.orchestrator.isBusy = () => { throw new Error('boom'); };
    c.send({ type: 'chat.send', id: 'm1', convId: 'c1', text: 'hello' });
    const lost = await c.next((m) => m.type === 'chat.error' && m.id === 'm1');
    assert.equal(lost.unsent, true);
    r.orchestrator.isBusy = busy;

    // saved, then the end of the turn itself fails: the app has let go of the message, so "unsent" would be dropped there
    const finish = r.conversations.finish;
    r.conversations.finish = () => { throw new Error('boom'); };
    r.model.script({ status: 400, message: 'broken on purpose' });
    c.send({ type: 'chat.send', id: 'm2', convId: 'c2', text: 'hello' });
    const ended = await c.next((m) => m.type === 'chat.error' && m.convId === 'c2');
    assert.ok(!ended.unsent);
    r.conversations.finish = finish;

    // the computer in use cannot be told: the chat is not left busy for good
    const bind = r.target.bind;
    r.target.bind = () => { throw new Error('boom'); };
    c.send({ type: 'chat.send', id: 'm3', convId: 'c3', text: 'hello' });
    await c.next((m) => m.type === 'chat.error' && m.id === 'm3');
    r.target.bind = bind;
    assert.equal(r.orchestrator.isBusy('c3'), false);
    await c.close();
  } finally { await api.close(); await r.close(); }
});
