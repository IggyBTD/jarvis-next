import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatSpeed } from '../../src/core/reply-stats.js';

test('the chat average is all tokens over all writing seconds, and replies without a speed are left out', () => {
  // 100 tokens in 10 s and 900 in 18 s: 1000 / 28, not (10 + 50) / 2. The strings are what a line's data attributes give.
  const s = chatSpeed([{ tokens: '100', tps: '10' }, { tokens: 500, tps: null }, { tokens: '900', tps: '50' }]);
  assert.equal(s.avg.toFixed(2), '35.71');
  assert.deepEqual([s.count, s.last, s.best, s.worst], [2, 50, 50, 10]);
  assert.equal(chatSpeed([]).avg, null);
});
