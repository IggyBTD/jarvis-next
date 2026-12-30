// From the review of 2026-12-29 (docs/decisions.md, RV).
// A damaged or lost state.json must never turn learning on again or drop the marks of what was forgotten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../server/memory/store.js';

function rig(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-state-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const logs = [];
  const open = () => createStore({ dataDir, log: (m) => logs.push(m) });
  const file = (n) => path.join(dataDir, 'memory', n);
  const store = open();
  store.setSettings({ learn: false });
  const { id } = store.put({ kind: 'fact', text: 'Keeps a diary of dreams', by: 'user', sources: [{ convId: 'c-1', ts: '2026-12-01T10:00:00Z', quote: 'x' }] });
  store.remove(id);
  store.setMeta({ lastSpoke: 'now' });
  const held = (s) => { assert.equal(s.settings().learn, false); assert.ok(s.forgottenHas({ text: 'Keeps a diary of dreams' })); };
  return { open, file, logs, held };
}

test('the spare copy stands in for a damaged or deleted state file', (t) => {
  const { open, file, held } = rig(t);
  fs.writeFileSync(file('state.json'), '{"settings": {"lea');
  held(open());
  fs.rmSync(file('state.json'));
  held(open());
  held(open()); // and it was written back
});

test('a byte order mark from an editor is no damage', (t) => {
  const { open, file, logs, held } = rig(t);
  fs.writeFileSync(file('state.json'), `\uFEFF${fs.readFileSync(file('state.json'), 'utf8')}`);
  held(open());
  assert.deepEqual(logs, []);
});

test('with both lost, learning is off and nothing said before is learned', (t) => {
  for (const lose of [(f) => fs.writeFileSync(f, 'nonsense'), (f) => fs.rmSync(f)]) {
    const { open, file, logs } = rig(t);
    for (const n of ['state.json', 'state.backup.json']) lose(file(n));
    const s = open();
    assert.equal(s.settings().learn, false);
    assert.ok(s.forgottenHas({ sources: [{ convId: 'c-1', ts: '2026-12-01T10:00:00Z' }] }));
    assert.match(logs.join(), /state/);
    assert.equal(open().settings().learn, false);
  }
});

test('a first start learns, as before', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-state-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  assert.equal(createStore({ dataDir }).settings().learn, true);
});
