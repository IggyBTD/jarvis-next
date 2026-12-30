// From the review of 2026-12-29 (docs/decisions.md, RV).
// A spoken "switch to the Mac?" is answered by a yes and nothing else, and does not wait for ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoice } from '../../server/voice/session.js';
import { createVad, matchYesNo } from '../../server/voice/engines.js';
import { frame, MIC } from '../../shared/voice-frames.js';
import { createTargetState } from '../../server/core/target-state.js';
import { loadConfig } from '../../server/core/config.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';

const cfg = { ...loadConfig({ only: ['voice.json'] }).voice, enabled: true };
const loud = (ms = 400) => { const b = Buffer.alloc(16 * ms * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * 12000), i * 2); return b; };
const tick = () => new Promise((ok) => setTimeout(ok, 20));

function rig() {
  const dir = tmpDir('rv-voice');
  const targetState = createTargetState({ dataDir: dir, machines: ['pc', 'mac'], bus: null });
  const sent = []; const turns = [];
  let said = ''; let at = 1000; let ttsDown = false; let gate = null;
  const voice = createVoice({
    voiceCfg: cfg, vad: createVad(cfg.vad), targetState, labelOf: (id) => ({ pc: 'PC', mac: 'Mac' }[id]), now: () => at,
    orchestrator: { runTurn: async (a) => { turns.push(a.text); return { ok: true, text: 'Fine.' }; }, abort() {} },
    stt: async () => ({ text: said, language: 'en' }),
    tts: async () => { if (gate) await gate; if (ttsDown) throw new Error('down'); return Buffer.alloc(200, 1); },
    send: (c, o) => sent.push(o), sendBinary() {},
  });
  const c = { id: 'c1' };
  const say = async (text, opts = {}) => {
    said = text;
    const n = sent.filter((m) => m.type === 'voice.transcript').length;
    voice.start(c, opts); voice.onBinary(c, frame(MIC, loud())); voice.stop(c);
    await waitFor(() => sent.filter((m) => m.type === 'voice.transcript').length > n && voice.state(c) === 'idle');
    await tick();
  };
  return { voice, c, sent, turns, targetState, say, later: (ms) => { at += ms; }, ttsDown: (v) => { ttsDown = v; }, holdTts: (p) => { gate = p; }, said: (t) => { said = t; }, close: () => rmDir(dir) };
}
const run = async (fn) => { const r = rig(); try { await fn(r); } finally { r.close(); } };

test('only a whole utterance that is a yes or a no counts', () => {
  for (const s of ['ok what is the weather', 'sure, open my email', 'si puedes dime la hora', 'yes but tell me the time first', 'no idea what the time is', 'do it tomorrow']) assert.equal(matchYesNo(s), null, s);
  for (const s of ['Yes.', 'yes please', 'ok', 'okay do it', 'yes, switch', 'Sí, claro.', 'si', 'oui, bien sûr', "d'accord", 'yeah go ahead']) assert.equal(matchYesNo(s), true, s);
  for (const s of ['No.', 'no thanks', 'cancel', 'no, cancel', "don't", 'non merci', 'no, gracias']) assert.equal(matchYesNo(s), false, s);
});

test('something else said after the question is a normal message, and the question is gone', () => run(async (r) => {
  await r.say('switch to the mac');
  await r.say('si puedes dime la hora');
  assert.equal(r.targetState.get(), 'pc');
  assert.deepEqual(r.turns, ['si puedes dime la hora']);
  await r.say('yes');
  assert.equal(r.targetState.get(), 'pc');
  assert.deepEqual(r.turns, ['si puedes dime la hora', 'yes']);
}));

test('a yes within 20 seconds switches; later it is an ordinary message', async () => {
  await run(async (r) => {
    await r.say('switch to the mac'); r.later(19_000); await r.say('yes');
    assert.equal(r.targetState.get(), 'mac');
  });
  await run(async (r) => {
    await r.say('switch to the mac'); r.later(21_000); await r.say('yes');
    assert.equal(r.targetState.get(), 'pc');
    assert.deepEqual(r.turns, ['yes']);
  });
});

test('cancel, hush, leaving and a new conversation drop the question', async () => {
  for (const [what, drop] of [
    ['cancel while idle', (r) => r.voice.stop(r.c, { cancel: true })],
    ['cancel while talking', (r) => { r.voice.start(r.c, {}); r.voice.stop(r.c, { cancel: true }); }],
    ['leaving', (r) => r.voice.forget(r.c)],
    ['a typed message to be spoken', (r) => r.voice.reply(r.c, async () => ({ ok: true, text: 'Typed.' }))],
  ]) {
    await run(async (r) => {
      await r.say('switch to the mac'); drop(r); await tick(); await r.say('yes');
      assert.equal(r.targetState.get(), 'pc', what);
    });
  }
  await run(async (r) => {
    await r.say('switch to the mac', { convId: 'c-one' }); await r.say('yes', { convId: 'c-two' });
    assert.equal(r.targetState.get(), 'pc', 'another chat');
  });
});

test('a question that could not be spoken is not waiting for an answer', () => run(async (r) => {
  r.ttsDown(true); await r.say('switch to the mac');
  r.ttsDown(false); await r.say('yes');
  assert.equal(r.targetState.get(), 'pc');
  assert.deepEqual(r.turns, ['yes']);
}));

test('a question stopped before any of it sounded is not waiting either', () => run(async (r) => {
  let sound; r.holdTts(new Promise((ok) => { sound = ok; }));
  r.said('switch to the mac'); r.voice.start(r.c, {}); r.voice.onBinary(r.c, frame(MIC, loud())); r.voice.stop(r.c);
  await waitFor(() => r.voice.state(r.c) === 'speaking');
  r.voice.bargeIn(r.c); sound(); r.holdTts(null); await tick();
  await r.say('yes');
  assert.equal(r.targetState.get(), 'pc');
}));
