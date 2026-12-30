// From the review of 2026-12-29 (docs/decisions.md, RV).
// The microphone: after a released talk key, "stop" or leaving, no track stays live and nothing starts recording later.
// The front-end modules run here on a stand-in window, with what they talk to replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const log = globalThis.rvLog = [];
const STUBS = {
  './mesh-state.js': 'export const setSpeechLevel = () => {};',
  './service-status.js': 'export const reportService = () => {}; export const getServices = () => []; export const servicesLine = () => ({ text: "" });',
  './private-chat.js': 'export const opening = () => ({}); export const isPrivate = () => false;',
  './switches.js': 'export const micProblem = (e) => e.name;',
  './server-link.js': `export const onLink = () => {}; export const isOnline = () => true;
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
  './server-voice.js': `export const startTalk = () => rvLog.push('talk'); export const stopTalk = () => rvLog.push('stop'); export const hush = () => rvLog.push('hush');
    export const onServerVoice = () => {}; export const serverVoicePhase = () => globalThis.rvPhase ?? 'idle';`,
};
registerHooks({
  resolve(specifier, context, next) {
    const own = context.parentURL?.endsWith('/jarvis-mode.js') ? JARVIS_ONLY[specifier] : undefined;
    const code = own ?? STUBS[specifier];
    return code === undefined ? next(specifier, context) : { url: stub(code), shortCircuit: true };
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

test('server voice: silence right after a talk, or while the microphone opens, leaves no track live', async () => {
  const server = await import('../../src/core/server-voice.js');
  server.startTalk(); await openAll(); server.stopTalk();
  assert.equal(live(), 1, 'kept a moment for a second sentence');
  server.hush();
  assert.equal(live(), 0);
  asked.length = 0;
  server.startTalk(); server.hush(); await openAll();
  assert.equal(live(), 0);
});

test('Jarvis Mode: a hold released at the permission prompt cancels, and leaving silences the voice', async () => {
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

  log.length = 0; globalThis.rvPage = 'chat'; doc.fire('jarvis:page');
  assert.ok(log.includes('hush'), log.join(', '));
});

test('Stop and Ctrl+. silence server speech outside Jarvis Mode; Esc leaves it while an approval waits', async () => {
  globalThis.rvPage = 'chat';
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
  } finally { globalThis.rvPending.length = 0; }
});
