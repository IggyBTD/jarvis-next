// From the review of 2026-12-29 (docs/decisions.md, RV).
// Talking over a reply stops that reply and no other chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoice } from '../../server/voice/session.js';
import { createVad } from '../../server/voice/engines.js';
import { frame, MIC } from '../../shared/voice-frames.js';
import { loadConfig } from '../../server/core/config.js';
import { makeRig, startApi, openClient } from '../rig.js';
import { waitFor } from '../helpers.js';

const cfg = { ...loadConfig({ only: ['voice.json'] }).voice, enabled: true };
const loud = () => { const b = Buffer.alloc(16 * 400 * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * 12000), i * 2); return b; };
const settle = () => new Promise((ok) => setTimeout(ok, 20));

function rig() {
  const aborted = []; let end;
  const orchestrator = { isBusy: () => false, abort: (id) => aborted.push(id), runTurn: () => new Promise((ok) => { end = ok; }) };
  const voice = createVoice({ voiceCfg: cfg, vad: createVad(cfg.vad), targetState: { get: () => 'pc' }, orchestrator, labelOf: String, stt: async () => ({ text: 'hi', language: 'en' }), tts: async () => Buffer.alloc(2), send() {}, sendBinary() {} });
  const c = { id: 'c1' };
  const talk = async (convId) => { end = null; voice.start(c, { convId }); voice.onBinary(c, frame(MIC, loud())); voice.stop(c); await waitFor(() => end); };
  return { voice, c, aborted, talk, finish: () => end({ ok: true, text: '' }) };
}

test('over a typed reply that is being spoken: that chat, not the last one that used voice', async () => {
  const r = rig();
  await r.talk('c-old'); r.finish(); await settle();
  let done;
  r.voice.reply(r.c, () => new Promise((ok) => { done = ok; }), 'c-typed');
  r.voice.bargeIn(r.c);
  assert.deepEqual(r.aborted, ['c-typed']);
  done({ ok: true, text: '' });
});

test('over a spoken turn: that chat; once it is finished: nothing', async () => {
  const r = rig();
  await r.talk('c-said');
  r.voice.bargeIn(r.c);
  assert.deepEqual(r.aborted, ['c-said']);
  r.finish(); await settle();
  r.voice.bargeIn(r.c);
  assert.deepEqual(r.aborted, ['c-said']);
});

test('chat.send with speak tells voice which chat it is', async () => {
  const r = await makeRig();
  const told = [];
  const api = await startApi(r, { voice: { reply: (c, run, convId) => { told.push(convId); return run(); }, stop() {}, start() {}, bargeIn() {}, onBinary() {}, forget() {} } });
  try {
    const c = await openClient(api);
    c.send({ type: 'chat.send', convId: 'c-typed', text: 'hello', speak: true });
    await waitFor(() => told.length);
    assert.deepEqual(told, ['c-typed']);
    await c.close();
  } finally { await api.close(); await r.close(); }
});
