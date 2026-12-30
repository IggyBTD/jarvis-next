// From the review of 2026-12-29 (docs/decisions.md, RV).
// Ordinary words, plurals and family words must count, and stored memories must still compare as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stem, stems, finder, plain } from '../../server/memory/text.js';
import { createStore, sameThing } from '../../server/memory/store.js';
import { createRecall } from '../../server/memory/recall.js';

test('a word that is common in one language still counts in another', () => {
  for (const [text, word] of [['my car is making a weird noise', 'car'], ['car', 'car'], ['I took my van to the garage', 'van'], ['we swam in the sea', 'sea'], ['Mon chat est malade', 'chat'], ['chat', 'chat']]) assert.ok(stems(text).includes(stem(word)), text);
  assert.deepEqual(stems('my son'), ['=son']);
  for (const [text, word] of [['Il part car il pleut', 'car'], ['Son las tres de la tarde', 'son'], ['Il aime son travail', 'son'], ['No creo que sea para tanto', 'sea'], ['What did I say in this chat?', 'chat']]) assert.ok(!stems(text).includes(stem(word)), text);
});

test('plurals and family words', () => {
  for (const [a, b] of [['sisters', 'sister'], ['hermanas', 'hermana'], ['moms', 'mother'], ['soeurs', 'sister'], ['sons', 'son'], ['hijo', 'son'], ['hijos', 'son'], ['fils', 'son'], ['fille', 'daughter'], ['filles', 'daughter'],
    ['fatigue', 'fatiguee'], ['fatigue', 'fatiguees'], ['bateaux', 'bateau'], ['animaux', 'animal'], ['cheveux', 'cheveu'], ['luces', 'luz'], ['peces', 'pez'], ['voices', 'voice'], ['examenes', 'examen']]) assert.equal(stem(a), stem(b), `${a} ${b}`);
  assert.equal(stem('hermanas'), '=sister');
});

test('old chats are still searched by every way a word is written', () => {
  for (const [s, text] of [['luces', 'se fue la luz'], ['animal', 'deux animaux'], ['sister', 'my sisters are here']]) assert.ok(finder(stem(s))(plain(text)) >= 0, text);
});

test('recall finds the car, and what was stored still matches', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-words-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = createStore({ dataDir });
  const { id } = store.put({ kind: 'fact', text: 'Drives an old car', cues: ['car'] });
  const recall = createRecall({ store });
  assert.deepEqual(recall.forTurn({ text: 'My car is making a weird noise', convId: 'c-1' }).ids, [id]);
  assert.equal(recall.search('car')[0]?.id, id);
  assert.equal(store.put({ kind: 'fact', text: 'Drives an old car' }).repeated, true);
  store.remove(id);
  assert.ok(store.forgottenHas({ text: 'Drives an old car' }));
  assert.equal(sameThing('Has two sisters in Lyon', 'Has two sisters in Lyon.'), true);
});
