// GET /api/day: facts for the greeting. Behind the same token and scope as its neighbours, never cached by the browser,
// no events in the answer. Fixtures only: no account is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, startApi } from '../rig.js';
import { request } from '../helpers.js';
import { createDayFacts } from '../../server/core/day-facts.js';

const NOW = Date.parse('2027-02-10T10:00:00+01:00');
const events = [{ allDay: false, start: '2027-02-10T10:30:00+01:00', end: '2027-02-10T11:30:00+01:00', title: '<script>x</script>\u0000 a very long invitation title from somebody else', location: 'secret place' }];
const make = (list) => createDayFacts({ readers: () => list, timeZone: 'Europe/Madrid', now: () => NOW });

async function ask(day, path = '/api/day') {
  const r = await makeRig();
  const api = await startApi(r, { day });
  const res = await request(`${api.url}${path}`, { headers: { authorization: `Bearer ${api.uiToken}` } });
  const bare = await request(`${api.url}${path}`);
  const machine = await request(`${api.url}${path}`, { headers: { authorization: `Bearer ${r.tokens.pc}` } });
  await api.close(); await r.close();
  return { res, bare, machine };
}

test('facts only, for the app only', async () => {
  const { res, bare, machine } = await ask(make([{ id: 'a', read: async () => events }]));
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(bare.status, 401);
  assert.equal(machine.status, 403);
  const { facts } = res.json;
  assert.equal(facts.next.minutes, 30);
  assert.ok(facts.next.title.length <= 40 && !/[<>\u0000]/.test(facts.next.title), facts.next.title);
  assert.doesNotMatch(res.text, /secret place|somebody else/);
});

test('no account or a calendar that fails: null, not an error', async () => {
  for (const list of [[], [{ id: 'a', read: async () => { throw new Error('token expired'); } }]]) {
    const { res } = await ask(make(list));
    assert.deepEqual([res.status, res.json], [200, { facts: null }]);
  }
});
