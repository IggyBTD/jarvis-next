// From the review of 2026-12-29 (docs/decisions.md, RV).
// Money is not maths, a times sign is not emphasis, and a streamed reply loses no sentence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSpeech, createSentenceStream } from '../../shared/speech-text.js';

function streamed(reply, size) {
  const s = createSentenceStream();
  const out = [];
  for (let at = 0; at < reply.length; at += size) out.push(...s.push(reply.slice(0, at + size)));
  return [...out, ...s.push(reply, { final: true })];
}

test('amounts in dollars are spoken', () => {
  for (const s of ['It costs $5, or $10 with tax.', 'Between $5 and $10.', 'From $5-$10 a month.', 'Pay $5/$10/$20 today.', 'US$ 5 or US$ 7 each.', 'It is $ 5 or $ 10 now.']) assert.equal(toSpeech(s, { final: true }), s);
});

test('maths between dollar signs is still left out', () => {
  for (const s of ['So $x$ holds.', 'So $x^2 + 1 = 0$ holds.', 'So $ x = 1 $ holds.', 'So ($a$) holds.']) assert.doesNotMatch(toSpeech(s, { final: true }), /[$^=]/, s);
  assert.equal(toSpeech('Here $y$ and \\(z\\) end.', { final: true }), 'Here and end.');
});

test('a times sign stays, emphasis goes', () => {
  assert.equal(toSpeech('2 * 3 * 4 is 24, and 2*3*4 too.', { final: true }), '2 * 3 * 4 is 24, and 2*3*4 too.');
  assert.equal(toSpeech('This is *very* **important**, *5 things*.', { final: true }), 'This is very important, 5 things.');
});

test('a streamed reply with prices says every sentence, in any pieces', () => {
  const reply = 'The basic one costs $5. The pro one costs $10. Both ship today.';
  for (const size of [1, 2, 3, 7, 13, 200]) assert.deepEqual(streamed(reply, size), ['The basic one costs $5.', 'The pro one costs $10.', 'Both ship today.'], `size ${size}`);
});

test('when the cleaned text shrinks under what was said, the next sentence is still said', () => {
  // the maths closes only after its first sentence went out
  const s = createSentenceStream();
  const out = [...s.push('Take $a. and then '), ...s.push('Take $a. and then$ it. Now this. ', { final: true })];
  assert.ok(out.includes('Now this.'), out.join(' | '));
  assert.ok(out.some((x) => x.endsWith('it.')), out.join(' | '));
});

test('the same sentence twice is said twice', () => {
  for (const size of [1, 4, 100]) assert.deepEqual(streamed('Yes. Sure. Yes. Done.', size), ['Yes.', 'Sure.', 'Yes.', 'Done.']);
});
