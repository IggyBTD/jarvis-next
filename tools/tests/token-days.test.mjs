import test from 'node:test';
import assert from 'node:assert/strict';
import { chatDays, levelsOf, dayKey } from '../../src/core/token-days.js';

const ts = '2026-03-05T12:00:00';
const day = dayKey(new Date(ts));

test('a measured turn replaces its estimates; an unmeasured one is estimated; prompts never count', () => {
  const days = chatDays([
    { role: 'user', content: 'x'.repeat(7000), ts },
    { role: 'assistant', content: 'looking', tool_calls: [{ id: '1' }], ts },
    { role: 'tool', content: 'y'.repeat(7000), ts },
    { role: 'assistant', content: 'done', stats: { completionTokens: 500, promptTokens: 90000 }, ts },
    { role: 'user', content: 'again', ts },
    { role: 'assistant', content: 'z'.repeat(350), ts },
  ]);
  assert.deepEqual(days, { [day]: [500, 100] });
});

test('a message with no time goes to the fallback day', () => {
  assert.deepEqual(chatDays([{ role: 'assistant', content: 'abcdefg' }], Date.parse(ts)), { [day]: [0, 2] });
});

test('shades go by rank, so one huge day does not flatten the others', () => {
  const level = levelsOf([0, 100, 200, 300, 5_000_000]);
  assert.deepEqual([0, 100, 200, 300, 5_000_000].map(level), [0, 1, 2, 3, 4]);
  assert.equal(levelsOf([7])(7), 4);
});
