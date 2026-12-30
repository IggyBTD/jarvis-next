// From the review of 2026-12-29 (docs/decisions.md, RV).
// A memory is kept whole or refused with a sentence, never cut: a rule whose exception stands at the end would turn around.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, startApi } from '../rig.js';
import { keepPhrase } from '../../server/memory/phrases.js';

const RULE = `Always book the early train, ${'also when the meeting is late and the hotel is far, '.repeat(5)}except on Sundays.`;

test('a text over the limit is refused, by hand and as a phrase', async (t) => {
  const r = await makeRig({ memory: true });
  const api = await startApi(r);
  t.after(async () => { await api.close(); await r.close(); });
  assert.ok(RULE.length > 300 && RULE.length < 400);
  const send = (method, p, body) => fetch(`${api.url}/api/memory${p}`, { method, headers: { authorization: `Bearer ${api.uiToken}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const made = await send('POST', '/items', { kind: 'habit', text: RULE });
  assert.equal(made.status, 400);
  assert.match((await made.json()).error, /300/);
  const { id } = r.mind.store.put({ kind: 'habit', text: 'Takes the early train', by: 'user' });
  assert.equal((await send('PATCH', `/items/${id}`, { text: RULE })).status, 400);
  assert.equal(r.mind.store.item(id).text, 'Takes the early train');
  const long = keepPhrase(r.mind.store, { phrase: 'the very long winter morning routine of mine', means: `open ${'the calendar and '.repeat(14)}the mail` });
  assert.ok(long.error, 'not cut');
  assert.equal(r.mind.store.items().length, 1);
});
