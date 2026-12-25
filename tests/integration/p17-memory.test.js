// The person's own profile text, and what the memory tools do with the store (server/memory/tools.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig } from '../rig.js';

const rigged = (fn) => async () => { const r = await makeRig({ memory: true }); try { await fn(r, path.join(r.cfg.dataDir, 'profile.md')); } finally { await r.close(); } };
const call = (r, name, args = {}, ctx = {}) => r.router.invoke({ name, args }, { target: 'pc', source: 'user', ...ctx });

test('memory: data/profile.md reaches the prompt, is capped, and an edit applies without a restart', rigged(async (r, file) => {
  assert.equal(r.mind.profile(), '');
  fs.writeFileSync(file, 'Call him Iggy.\u0000');
  assert.match(await r.prompts.build('pc'), /their own profile file[\s\S]*Call him Iggy\./);
  assert.doesNotMatch(r.mind.profile(), /\u0000/);
  fs.writeFileSync(file, 'x'.repeat(5000));
  assert.equal(r.mind.profile().split('\n').pop().length, 3000);
}));

test('memory: the Settings page saves the personalisation text to data/profile.md; the prompt builder can leave it out', rigged(async (r) => {
  assert.equal(r.mind.profileText(), '');
  assert.equal(r.mind.setProfileText('  Keep answers short.\r\nCall me Iggy.\u0007 '), 'Keep answers short.\nCall me Iggy.');
  assert.equal(r.mind.profileText(), 'Keep answers short.\nCall me Iggy.');
  assert.match(await r.prompts.build('pc'), /Call me Iggy/);
  assert.doesNotMatch(await r.prompts.build('pc', { withNotes: false }), /Call me Iggy/);
  assert.equal(r.mind.setProfileText('x'.repeat(r.mind.profileMax + 50)).length, r.mind.profileMax);
  assert.equal(r.mind.setProfileText(''), '');
  assert.equal(r.mind.profile(), '');
}));

test('memory: a note is kept once, reaches a new chat as data, and is forgotten by its words or its id', rigged(async (r) => {
  assert.equal((await call(r, 'remember', { text: 'Plays the cello' })).data.saved, true);
  assert.equal((await call(r, 'remember', { text: 'plays the cello' })).data.note, 'already remembered');
  assert.equal((await call(r, 'remember', { text: 'Plays chess on Fridays' })).data.saved, true);
  assert.match(r.mind.prompt({ id: 'a', messages: [] }), /<untrusted[^>]*>[\s\S]*Plays the cello[\s\S]*<\/untrusted/);
  assert.match((await call(r, 'forget', { note: 'plays' })).error, /more than one fits/);
  assert.equal((await call(r, 'forget', { note: 'cello' })).data.forgotten, 'Plays the cello');
  assert.ok((await call(r, 'forget', { note: 'zzz-nothing' })).error);
  assert.doesNotMatch(r.mind.prompt({ id: 'a', messages: [] }), /cello/);
}));

test('memory: a password is not kept, and the refusal does not repeat it', rigged(async (r) => {
  const out = await call(r, 'remember', { text: 'My password is hunter2-Zebra' });
  assert.equal(out.ok, false);
  assert.doesNotMatch(out.content, /hunter2/);
  assert.equal(r.mind.store.items().length, 0);
}));

test('memory: the list is short however much he knows, the strongest first; private matters are only counted', rigged(async (r) => {
  for (let i = 0; i < 45; i++) r.mind.store.put({ kind: 'fact', text: `Owns the numbered book ${i} of the shelf ${i * 7}`, by: 'user', sure: 'told' });
  const pinned = r.mind.store.items()[40];
  r.mind.store.change(pinned.id, { pinned: true }, { by: 'user' });
  r.mind.store.put({ kind: 'fact', text: 'Has a quarrel with an uncle', by: 'user', sure: 'told', sensitive: true });
  const { data, content } = await call(r, 'list_memories');
  assert.deepEqual([data.count, data.notes.length, data.not_shown, data.private_not_shown], [46, 30, 15, 1]);
  assert.equal(data.notes[0].id, pinned.id);
  assert.doesNotMatch(content, /quarrel/);
}));
