// From the review of 2026-12-29 (docs/decisions.md, RV).
// The microphone: after "off", a released talk key or leaving, no track stays live and nothing starts recording later.
// The front-end modules run here on a stand-in window, with what they talk to replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';

const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const log = globalThis.rvLog = [];
const STUBS = {
  './llm-client.js': 'export const onEvent = () => {}; export const getPreset = () => ({ model: "m" });',
  '@tauri-apps/api/core': 'export const invoke = async () => {};',
  './thinking-tone.js': 'export const createThinkingTone = () => ({ start() { rvLog.push("tone on"); this.running = true; }, stop() { this.running = false; }, running: false });',
  './mesh-state.js': 'export const setSpeechLevel = () => {};',
  './service-status.js': 'export const reportService = () => {}; export const getServices = () => []; export const servicesLine = () => ({ text: "" });',
  './voice-wave.js': 'export const attach = () => {}; export const detach = () => {}; export const setTalking = () => 1; export const isSilent = () => false;',
  './voice-client.js': `export const ensureSidecar = async () => ({ asr: { state: 'ready' } }); export const listVoices = async () => ({ voices: [] });
    export const createSpeaker = (on) => (globalThis.rvSpeaker = { on, busy: false, speak(text) { rvLog.push('speak ' + text); }, cancel() { rvLog.push('cancel'); }, prime() {} });
    export const createListener = async (on) => { globalThis.rvListener = on; return { close() {}, pause() { rvLog.push('pause'); }, resume() { rvLog.push('resume'); },
      flush(id) { globalThis.rvFlushed = id; rvLog.push('flush'); }, setSending(on) { rvLog.push('sending ' + on); }, setLanguage() {} }; };`,
  './private-chat.js': 'export const opening = () => ({}); export const isPrivate = () => false;',
  './server-link.js': `export const onLink = () => {}; export const serverMode = () => globalThis.rvServer === true; export const isOnline = () => true;
    export const state = { voice: { enabled: true }, machines: {}, target: 'pc', pending: globalThis.rvPending = [] };
    export const voiceStart = () => {}; export const voiceStop = (cancel) => rvLog.push('voice.stop ' + !!cancel); export const voiceBargeIn = () => {}; export const sendBinary = () => {};`,
  // for jarvis-mode.js only (see the resolve hook)
  './wave-transition.js': 'export const waveTo = async (f) => f();',
  './whiteboard-mode.js': 'export const setPage = () => {}; export const currentPage = () => globalThis.rvPage ?? "chat";',
  '../icons/index.js': 'export const hydrateIcons = () => {}; export const setIcon = () => {};',
  './node-mesh.js': 'export const mountLogos = () => {};',
  './telemetry-view.js': 'export const getTelemetry = () => ({ data: {}, offline: true });',
  './tool-router.js': 'export const quietEnding = () => false;',
  './chat-ui.js': 'export const sendText = () => {};',
  './panel-ui.js': 'export const levelOf = () => "";',
  './jarvis-activity.js': 'export const mountActivity = () => ({ word: () => null, mood() {} });',
  './greet.js': 'export const greet = () => "Hello"; export const greetingSeen = () => {};',
};
const JARVIS_ONLY = {
  './voice.js': `export const startTalking = () => rvLog.push('talk'); export const stopTalking = () => rvLog.push('stop'); export const stopSpeaking = () => {};
    export const isSpeaking = () => false; export const voicePhase = () => globalThis.rvPhase ?? 'off'; export const onVoiceChange = () => {};`,
  './switches.js': 'export const setMic = async (on) => { rvLog.push("mic " + on); };',
  './server-voice.js': `export const startTalk = () => rvLog.push('server talk'); export const stopTalk = () => rvLog.push('server stop'); export const hush = () => rvLog.push('hush');
    export const onServerVoice = () => {}; export const serverVoicePhase = () => 'idle';`,
};
registerHooks({
  resolve(specifier, context, next) {
    const own = context.parentURL?.endsWith('/jarvis-mode.js') ? JARVIS_ONLY[specifier] : undefined;
    const code = own ?? STUBS[specifier];
    return code === undefined ? next(specifier, context) : { url: stub(code), shortCircuit: true };
  },
  load(url, context, next) {
    if (url.endsWith('.json')) return { format: 'module', source: `export default ${fs.readFileSync(new URL(url), 'utf8')}`, shortCircuit: true };
    return next(url, context);
  },
});

// ---- a window: events, elements that take anything, a microphone that opens when the test says so ----
class Target {
  constructor() { this.listeners = {}; this.dataset = {}; this.hidden = true; this.textContent = ''; this.value = ''; this.style = { setProperty() {} }; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type, over = {}) { for (const fn of this.listeners[type] ?? []) fn({ type, preventDefault() {}, button: 0, detail: 1, ...over }); }
  setAttribute() {} removeAttribute() {} toggleAttribute() {} hasAttribute() { return false; } getAttribute() { return null; }
  append() {} replaceChildren() {} setPointerCapture() {} focus() {} animate() {} querySelectorAll() { return []; } dispatchEvent() {}
  get firstElementChild() { return (this.child ??= new Target()); }
  get parentElement() { return (this.parent ??= new Target()); }
}
const byId = new Map();
const win = new Target(); const doc = new Target();
doc.body = new Target(); doc.activeElement = null;
doc.getElementById = (id) => byId.get(id) ?? byId.set(id, new Target()).get(id);
doc.createElement = () => new Target();
doc.querySelector = () => null;
const asked = []; // every microphone asked for, with its one track
const getUserMedia = () => new Promise((open) => {
  const track = { live: false, stop() { this.live = false; } };
  asked.push({ track, open: () => { track.live = true; open({ getTracks: () => [track] }); } });
});
class Audio {
  constructor() { this.destination = {}; this.state = 'running'; this.currentTime = 0; }
  createMediaStreamSource() { return { connect() {} }; }
  createScriptProcessor() { return { connect() {}, disconnect() {} }; }
  createAnalyser() { return { connect() {} }; }
  close() {} resume() { return Promise.resolve(); }
}
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia } }, configurable: true });
Object.assign(globalThis, {
  window: globalThis, document: doc, location: new URL('http://localhost/'), localStorage: { getItem: () => null, setItem() {} },
  addEventListener: win.addEventListener.bind(win), AudioContext: Audio, matchMedia: () => ({ matches: true }),
  MutationObserver: class { observe() {} }, requestAnimationFrame: () => 0,
});

const tick = () => new Promise((ok) => setImmediate(ok));
const openAll = async () => { for (const a of asked) a.open(); for (let i = 0; i < 5; i++) await tick(); };
const live = () => asked.filter((a) => a.track.live).length;

const switches = await import('../../src/core/switches.js');
const voice = await import('../../src/core/voice.js');
const field = { value: '', placeholder: '', dispatchEvent() {} };
const submitted = [];
voice.bindChat({ input: field, submit: (text) => submitted.push(text ?? field.value), notify() {} });

const reset = async () => { await switches.setMic(false); voice.stopTalking(); await openAll(); await switches.setMic(false); asked.length = 0; log.length = 0; };
const key = (type, k) => doc.fire(type, { key: k, repeat: false });

test('two presses before the microphone is open ask for it once', async () => {
  await reset();
  switches.setMic(true); switches.setMic(true);
  await openAll();
  assert.equal(asked.length, 1);
  assert.equal(live(), 1);
  await switches.setMic(false);
  assert.equal(live(), 0);
});

test('off while the microphone is still opening holds: the track is stopped when it arrives', async () => {
  await reset();
  switches.setMic(true); switches.setMic(false);
  await openAll();
  assert.equal(live(), 0);
  assert.equal(switches.getSwitches().mic, false);
  assert.equal(switches.getMicStream(), null);
});

test('off and on again while it opens: one stream, and it is on', async () => {
  await reset();
  switches.setMic(true); switches.setMic(false); switches.setMic(true);
  await openAll();
  assert.equal(live(), 1);
  assert.equal(switches.getSwitches().mic, true);
});

for (const [name, letGo] of [['released', () => key('keyup', 'F8')], ['lost to another window', () => win.fire('blur')]]) {
  test(`the hold key ${name} while voice is starting: nothing records afterwards`, async () => {
    await reset();
    key('keydown', 'F8'); letGo();
    await openAll();
    assert.equal(voice.voicePhase(), 'listening');
    assert.ok(!log.includes('sending true'), log.join(', '));
  });
}

test('a hold key still down when voice is ready records, and the talk key twice before that does not', async () => {
  await reset();
  key('keydown', 'F8'); await openAll();
  assert.ok(log.includes('sending true'));
  key('keyup', 'F8');
  await reset();
  key('keydown', 'F9'); key('keyup', 'F9'); key('keydown', 'F9');
  await openAll();
  assert.ok(!log.includes('sending true'), log.join(', '));
});

test('server voice: silence right after a talk, or while the microphone opens, leaves no track live', async () => {
  await reset();
  globalThis.rvServer = true;
  try {
    const server = await import('../../src/core/server-voice.js');
    server.startTalk(); await openAll(); server.stopTalk();
    assert.equal(live(), 1, 'kept a moment for a second sentence');
    server.hush();
    assert.equal(live(), 0);
    asked.length = 0;
    server.startTalk(); server.hush(); await openAll();
    assert.equal(live(), 0);
  } finally { globalThis.rvServer = false; }
});

test('Jarvis Mode: a hold released at the permission prompt cancels, and leaving closes the microphone in both voices', async () => {
  await import('../../src/core/jarvis-mode.js');
  const button = byId.get('jm-talk');
  globalThis.rvPage = 'jarvis';
  doc.fire('jarvis:page');
  const press = async (ms) => { button.fire('pointerdown'); const from = performance.now(); while (performance.now() - from < ms) await new Promise((ok) => setTimeout(ok, 20)); };

  log.length = 0; await press(400); button.fire('pointerup');
  assert.deepEqual(log, ['talk', 'stop'], 'held, then let go');
  log.length = 0; await press(0); win.fire('blur');
  assert.deepEqual(log, ['talk', 'stop'], 'the prompt took the window');
  log.length = 0; await press(0); button.fire('pointerup');
  assert.deepEqual(log, ['talk'], 'a short press leaves it on for the second press');

  for (const server of [false, true]) {
    globalThis.rvServer = server; globalThis.rvPage = 'jarvis'; doc.fire('jarvis:page');
    log.length = 0; globalThis.rvPage = 'chat'; doc.fire('jarvis:page');
    assert.ok(log.includes('mic false'), `server ${server}: ${log.join(', ')}`);
  }
  globalThis.rvServer = false;
});

test('a reply that starts while the person talks is not spoken and does not cut the recording', async () => {
  await reset();
  switches.setMic(true);
  await openAll();
  // a message is with the model, nothing said yet
  const waiting = voice.beginTurn();
  log.length = 0;
  key('keydown', 'F8');
  assert.ok(log.includes('cancel'), 'the status line and the tone are stopped');
  waiting.push('The first sentence. And');
  globalThis.rvSpeaker.on.onStart(); // a line already on its way to the speaker
  waiting.end('The first sentence. And the rest.');
  await new Promise((ok) => setTimeout(ok, 450));
  assert.deepEqual(log.filter((l) => /^(speak|pause|tone)/.test(l)), []);
  assert.equal(voice.voicePhase(), 'hearing');
  // and one whose turn begins while the key is down (a queued message)
  const queued = voice.beginTurn();
  assert.equal(voice.voicePhase(), 'hearing');
  queued.push('Another one. ');
  queued.end('Another one.');
  await new Promise((ok) => setTimeout(ok, 1300));
  assert.deepEqual(log.filter((l) => /^(speak|pause|tone)/.test(l)), []);
  key('keyup', 'F8');
});

const listening = async () => {
  await reset();
  switches.setMic(true);
  await openAll();
  submitted.length = 0; field.value = '';
};
// one talk: what was heard while the key was down, then the key is let go; gives the number sent with the flush
const speak = (partial) => { key('keydown', 'F8'); if (partial) globalThis.rvListener.onPartial(partial); key('keyup', 'F8'); return globalThis.rvFlushed; };

test('a late answer to the talk before does not send twice, and its words go with the new talk', async () => {
  await listening();
  field.value = 'typed';
  key('keydown', 'F8'); globalThis.rvListener.onPartial('hello wor'); key('keyup', 'F8');
  const first = globalThis.rvFlushed;
  key('keydown', 'F8');
  globalThis.rvListener.onFinal('hello world', first);
  assert.deepEqual(submitted, []);
  globalThis.rvListener.onPartial('and more');
  assert.equal(field.value, 'typed hello world and more');
  key('keyup', 'F8');
  globalThis.rvListener.onFinal('and more', globalThis.rvFlushed);
  assert.deepEqual(submitted, ['typed hello world and more']);
});

test('the earlier words are sent even when the new talk heard nothing', async () => {
  await listening();
  const first = speak('one'); const second = speak('');
  assert.notEqual(first, second);
  globalThis.rvListener.onFinal('one', first);
  globalThis.rvListener.onFinal('', second);
  assert.deepEqual(submitted, ['one']);
  submitted.length = 0; field.value = '';
  globalThis.rvListener.onFinal('two', speak('two'));
  assert.deepEqual(submitted, ['two']);
});

test('a late "ignored" leaves the new talk alone', async () => {
  await listening();
  const first = speak('');
  key('keydown', 'F8');
  log.length = 0;
  globalThis.rvListener.onIgnored({ language: 'de', id: first });
  assert.equal(voice.voicePhase(), 'hearing');
  key('keyup', 'F8');
  assert.ok(log.includes('flush'), 'the talk is still ended by the key');
});

test('Stop and Ctrl+. silence server speech outside Jarvis Mode; Esc leaves it while an approval waits', async () => {
  await reset();
  globalThis.rvServer = true; globalThis.rvPage = 'chat';
  try {
    await import('../../src/core/server-voice.js');
    log.length = 0; doc.fire('jarvis:stop');
    assert.ok(log.includes('voice.stop true'), log.join(', '));
    globalThis.rvPending.push({});
    log.length = 0; doc.fire('jarvis:stop', { detail: { esc: true } });
    assert.ok(!log.includes('voice.stop true'), log.join(', '));
    globalThis.rvPending.length = 0;
    log.length = 0; doc.fire('jarvis:stop', { detail: { esc: true } });
    assert.ok(log.includes('voice.stop true'), log.join(', '));
  } finally { globalThis.rvServer = false; globalThis.rvPending.length = 0; }
});

test('a reply in Spanish, French or Italian is spoken by a voice of that language', async () => {
  await reset();
  switches.setMic(true);
  await openAll();
  log.length = 0;
  const said = [];
  globalThis.rvSpeaker.speak = (text, { voice: name }) => said.push(name);
  const reply = voice.beginTurn();
  reply.end('The files are in the folder that you asked for. Los archivos están en la carpeta que me pediste. Sí. Les fichiers sont dans le dossier que vous avez demandé. I file sono nella cartella che mi hai chiesto. That is all of them for today.');
  assert.deepEqual(said, ['bm_jarvis', 'em_alex', 'em_alex', 'ff_siwis', 'if_sara', 'bm_jarvis']);
});
