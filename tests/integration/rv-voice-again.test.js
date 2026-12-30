// From the review of 2026-12-29 (docs/decisions.md, RV).
// Talking again while the last words are still being heard keeps them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoice } from '../../server/voice/session.js';
import { createVad } from '../../server/voice/engines.js';
import { frame, MIC } from '../../shared/voice-frames.js';
import { loadConfig } from '../../server/core/config.js';
import { waitFor } from '../helpers.js';

const cfg = { ...loadConfig({ only: ['voice.json'] }).voice, enabled: true };
const tone = (ms) => { const b = Buffer.alloc(16 * ms * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * 12000), i * 2); return b; };

function rig() {
  const sent = []; const turns = []; const heard = []; // each call of speech-to-text: its audio and the way to answer it
  const voice = createVoice({
    voiceCfg: cfg, vad: createVad(cfg.vad), targetState: { get: () => 'pc' }, labelOf: String,
    orchestrator: { runTurn: async (a) => { turns.push(a.text); return { ok: true, text: '' }; }, abort() {} },
    stt: (pcm) => new Promise((ok) => heard.push({ length: pcm.length, answer: (text) => ok({ text, language: 'en' }) })),
    tts: async () => Buffer.alloc(2), send: (c, o) => sent.push(o), sendBinary() {},
  });
  const c = { id: 'c1' };
  const talk = (ms) => { voice.start(c, {}); voice.onBinary(c, frame(MIC, tone(ms))); voice.stop(c); };
  return { voice, c, sent, turns, heard, talk };
}
const settle = () => new Promise((ok) => setTimeout(ok, 30));
const bytes = (ms) => 16 * ms * 2;

test('the first sentence is heard together with the second', async () => {
  const r = rig();
  r.talk(400); r.talk(300);
  assert.equal(r.heard.length, 2);
  assert.equal(r.heard[1].length, bytes(400) + bytes(300));
  r.heard[0].answer('first'); r.heard[1].answer('first and second');
  await waitFor(() => r.voice.state(r.c) === 'idle' && r.turns.length);
  await settle();
  assert.deepEqual(r.turns, ['first and second']);
});

test('a stray tap after a sentence does not lose it, and it is not sent twice', async () => {
  const r = rig();
  r.talk(400); r.talk(20);
  assert.equal(r.heard.at(-1).length, bytes(400) + bytes(20));
  r.heard[0].answer('first'); r.heard[1].answer('first');
  await waitFor(() => r.voice.state(r.c) === 'idle' && r.turns.length);
  r.talk(300);
  assert.equal(r.heard.at(-1).length, bytes(300));
});

test('cancelling, or a typed message, drops what was still being heard', async () => {
  for (const drop of [(r) => r.voice.stop(r.c, { cancel: true }), (r) => r.voice.reply(r.c, async () => ({ ok: true, text: '' }))]) {
    const r = rig();
    r.talk(400); drop(r); r.talk(300);
    assert.equal(r.heard.at(-1).length, bytes(300));
  }
  const r = rig();
  r.talk(400); r.voice.start(r.c, {}); r.voice.stop(r.c, { cancel: true }); r.talk(300);
  assert.equal(r.heard.at(-1).length, bytes(300));
});
