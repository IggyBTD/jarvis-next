// From the review of 2026-12-29 (docs/decisions.md, RV).
// The history is cut with room to spare, so the request starts with the same text turn after turn; a long turn fits too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fit, estimateTokens } from '../../server/core/conversations.js';
import { makeRig } from '../rig.js';

const size = (list) => list.reduce((n, m) => n + estimateTokens(m), 0);
const exchange = (i) => [{ role: 'user', content: `q${i} ${'x'.repeat(700)}`, ts: `u${i}` }, { role: 'assistant', content: `a${i} ${'y'.repeat(700)}`, ts: `a${i}` }];

test('once over budget the first kept message stays put until the room is used up again', () => {
  const chat = { messages: [] };
  const firsts = [];
  for (let i = 0; i < 60; i++) {
    chat.messages.push(...exchange(i));
    const out = fit(chat.messages, 4000, chat);
    assert.ok(size(out) <= 4000);
    firsts.push(out[0].content.split(' ')[0]);
  }
  const moves = firsts.filter((f, i) => i && f !== firsts[i - 1]).length;
  assert.ok(moves < 20, `the start moved ${moves} times in 60 turns`);
  // a chat that was cut back to before the remembered point starts over
  chat.messages.length = 2;
  assert.equal(fit(chat.messages, 4000, chat).length, 2);
});

test('the older results of a long turn are trimmed too, never the last step', () => {
  const call = (i) => [{ role: 'assistant', content: '', tool_calls: [{ id: `t${i}`, type: 'function', function: { name: 'f', arguments: '{}' } }] }, { role: 'tool', tool_call_id: `t${i}`, name: 'f', content: `did ${i}\n${'r'.repeat(3000)}` }];
  const out = fit([{ role: 'user', content: 'go' }, ...call(1), ...call(2), ...call(3)], 1500);
  assert.equal(out.length, 7);
  assert.match(out[2].content, /^did 1\n\[older tool result removed/);
  assert.ok(out[6].content.length > 3000);
  assert.ok(size(out) <= 1500);
});

test('a big history is fitted in linear time', () => {
  const messages = Array.from({ length: 3000 }, (_, i) => exchange(i)).flat();
  const at = performance.now();
  fit(messages, 20_000);
  assert.ok(performance.now() - at < 500);
});

test('the request leaves room for what it asks to have written, keeps one clock per turn, and a message that cannot fit is told', async () => {
  let t = Date.parse('2026-12-29T10:00:00Z');
  const r = await makeRig({ now: () => new Date(t += 61_000), edit: (f) => { Object.assign(f['models.json'], { contextLength: 40_000, profiles: {}, thinking: { chat: 'effort', tools: 'effort', digest: false, agent: false }, thinkingMethod: 'request_field' }); } });
  try {
    for (let i = 0; i < 30; i++) r.conversations.append(r.conversations.ensure('main'), { role: i % 2 ? 'assistant' : 'user', content: `old${i} ${'z'.repeat(6000)}` });
    r.model.script({ toolCalls: [{ name: 'get_volume', arguments: {} }] }, { content: 'done' });
    await r.orchestrator.runTurn({ convId: 'main', text: 'volume please', effort: 'max' });
    const [first, second] = r.model.requests.map((x) => x.body);
    const sent = first.messages.reduce((n, m) => n + estimateTokens(m), 0) + Math.ceil(JSON.stringify(first.tools ?? []).length / 3.5);
    assert.ok(sent + Math.min(first.max_tokens, 20_000) <= 40_000, `${sent} + ${first.max_tokens}`);
    const asked = (body) => body.messages.find((m) => m.role === 'user' && m.content.startsWith('volume please')).content;
    assert.equal(asked(second), asked(first), 'the same words in every step');

    const before = r.model.requests.length;
    const out = await r.orchestrator.runTurn({ convId: 'big', text: 'read this '.repeat(30_000) });
    assert.match(out.text, /too long for the model/);
    assert.equal(r.model.requests.length, before);
  } finally { await r.close(); }
});
