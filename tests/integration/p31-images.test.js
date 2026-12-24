// Images attached to a message in server mode: uploaded over HTTP (too big for a WebSocket frame), named by chat.send, kept
// beside the chat and sent to the model as image parts. When the model cannot see, the message is refused, never dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, startApi, openClient } from '../rig.js';
import { estimateTokens, fit } from '../../server/core/conversations.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BONSAI = 'ternary-bonsai-2.5-27b';

async function setup() {
  const r = await makeRig();
  r.model.native.vision.add(BONSAI);
  r.model.native.loaded.clear();
  r.model.native.loaded.set(BONSAI, 98304);
  const api = await startApi(r);
  const upload = (conv, body, token = api.uiToken) => fetch(`${api.url}/api/conversations/${conv}/images`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' }, body });
  return { r, api, upload, close: async () => { await api.close(); await r.close(); } };
}

test('an attached image reaches the model as an image part, on later turns too; with vision off it is refused, not dropped', async () => {
  const t = await setup();
  try {
    const up = await t.upload('pics', PNG);
    assert.equal(up.status, 200);
    const { id } = await up.json();
    const c = await openClient(t.api);
    const part = { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } };

    t.r.model.script({ content: 'a dot' });
    c.send({ type: 'chat.send', convId: 'pics', text: 'what is this?', images: [id] });
    await c.next((m) => m.type === 'chat.done' && m.text === 'a dot');
    const sent = t.r.model.requests.at(-1).body.messages.at(-1);
    assert.equal(sent.role, 'user');
    assert.match(sent.content[0].text, /^what is this\?\n\n\[Local time: /);
    assert.deepEqual(sent.content[1], part);
    const stored = t.r.conversations.get('pics').messages.find((m) => m.role === 'user');
    assert.deepEqual([stored.content, stored.images], ['what is this?', [id]]); // the name on disk, never the base64

    t.r.model.script({ content: 'white' });
    c.send({ type: 'chat.send', convId: 'pics', text: 'what colour?' });
    await c.next((m) => m.type === 'chat.done' && m.text === 'white');
    assert.deepEqual(t.r.model.requests.at(-1).body.messages.find((m) => Array.isArray(m.content)).content[1], part);

    t.r.model.native.vision.clear(); // vision switched off, or a model without it picked
    const refused = await t.upload('pics', PNG);
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /cannot see images/);
    const before = t.r.model.requests.length;
    c.send({ type: 'chat.send', convId: 'pics', text: 'and this?', images: [id] });
    assert.match((await c.next((m) => m.type === 'chat.error')).reason, /^Not sent: the model cannot see images/);
    assert.equal(t.r.model.requests.length, before);
    assert.ok(!t.r.conversations.get('pics').messages.some((m) => m.content === 'and this?'));

    // the chat carries on: the earlier image is named as unseen instead of being sent to a model that would reject it
    t.r.model.script({ content: 'ok' });
    c.send({ type: 'chat.send', convId: 'pics', text: 'never mind' });
    await c.next((m) => m.type === 'chat.done' && m.text === 'ok');
    const messages = t.r.model.requests.at(-1).body.messages;
    assert.ok(messages.every((m) => typeof m.content === 'string'));
    assert.ok(messages.some((m) => /\[1 image\(s\) attached here cannot be shown/.test(m.content)));
    await c.close();
  } finally { await t.close(); }
});

test('the upload takes only a signed-in PNG, JPEG or WebP up to 10 MB; unknown names are refused; the files go with the chat', async () => {
  const t = await setup();
  try {
    assert.equal((await t.upload('pics', PNG, 'x'.repeat(64))).status, 401);
    assert.equal((await t.upload('pics', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status, 415);
    assert.equal((await t.upload('pics', Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]))).status, 413);
    const c = await openClient(t.api);
    for (const id of ['img-00000000.png', '../pics.json']) {
      c.send({ type: 'chat.send', convId: 'pics', text: 'look', images: [id] });
      assert.match((await c.next((m) => m.type === 'chat.error')).reason, /not on the server/);
      c.messages.length = 0;
    }
    assert.equal(t.r.model.requests.length, 0);

    c.send({ type: 'backend.set', backend: 'claude' }); // Claude Code on the Code page is given text only
    c.send({ type: 'chat.send', convId: 'pics', text: 'fix this', code: true, images: ['img-00000000.png'] });
    assert.match((await c.next((m) => m.type === 'chat.error')).reason, /Claude Code takes text only/);

    const { id } = await (await t.upload('pics', PNG)).json();
    const file = path.join(t.r.cfg.dataDir, 'conversations', 'pics.files', id);
    assert.ok(fs.existsSync(file));
    t.r.conversations.ensure('pics');
    t.r.conversations.remove('pics');
    assert.ok(!fs.existsSync(file));
    await c.close();
  } finally { await t.close(); }
});

test('each image counts against the context budget, so an old picture leaves before the newest message does', () => {
  assert.equal(estimateTokens({ content: 'x', images: ['a', 'b'] }) - estimateTokens({ content: 'x' }), 8192);
  const out = fit([{ role: 'user', content: 'old', images: ['a'] }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'new' }], 1000);
  assert.ok(out.every((m) => !m.images));
  assert.equal(out.at(-1).content, 'new');
});
