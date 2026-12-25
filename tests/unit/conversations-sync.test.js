// A chat saved, renamed, pinned or deleted tells the server (onChange), which tells every device to refresh its list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConversations } from '../../server/core/conversations.js';

test('onChange fires on create, append, patch and remove', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-sync-'));
  const seen = [];
  const c = createConversations({ dir, onChange: (id) => seen.push(id) });
  const conv = c.create('c-sync1');
  c.append(conv, { role: 'user', content: 'hi' });
  c.patch('c-sync1', { title: 'Renamed' });
  c.remove('c-sync1');
  assert.deepEqual(seen, ['c-sync1', 'c-sync1', 'c-sync1', 'c-sync1']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an old chat opens whole: an image alone, content in parts, a call without a function, and why it stopped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-open-'));
  try {
    const ts = '2031-01-01T10:00:00.000Z';
    fs.writeFileSync(path.join(dir, 'c-old.json'), JSON.stringify({ id: 'c-old', title: 'Old', updatedAt: ts, writing: { text: '', target: 'pc' }, messages: [
      { role: 'user', content: '', images: ['img-x.png'], ts },
      { role: 'assistant', content: [{ type: 'text', text: 'A cat.' }, { type: 'image_url' }, { type: 'text', text: 'Asleep.' }], ts },
      { role: 'assistant', content: '', tool_calls: [{ id: 't1' }], ts },
      { role: 'system', content: 'You repeated yourself.', ts },
    ] }));
    const store = createConversations({ dir });
    const c = store.get('c-old');
    for (const list of [store.transcript(c), store.recent(c).filter((m) => m.role !== 'system')]) {
      assert.deepEqual(list.map((m) => m.role), ['user', 'assistant', 'assistant', 'tool']);
      assert.deepEqual(list[0].images, ['img-x.png']);
      assert.equal(list[1].content, 'A cat.\nAsleep.');
      assert.equal(list[2].tool_calls[0].function.name, 'unknown');
    }
    // the reason stands on a message that is drawn, never on a note to the model
    c.messages.push({ role: 'system', content: 'You repeated yourself.', ts });
    store.finish(c, 'Stopped');
    assert.equal(store.transcript(c).at(-1).ended, 'Stopped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
