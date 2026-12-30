// From the review of 2026-12-29 (docs/decisions.md, RV).
// The classic map: one ship stream and one set of timers, and none of them after leaving the tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS = {
  './browser-client.js': `export const osintWatch = () => new Promise((ok) => globalThis.rvWatch.push(() => ok({ airlines: [], companies: [] })));
    export const aircraft = async () => ({ count: 0, total: 0, unchanged: true, refreshSec: 900 }); export const osintLogin = async () => {}; export const osintLoginStatus = async () => ({});`,
  './intel-tabs.js': 'export const activeIntelTab = () => globalThis.rvTab;',
  three: 'throw new Error("no globe in this test");',
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] === undefined ? next(s, c) : { url: stub(STUBS[s]), shortCircuit: true }) });

class Target {
  constructor() { this.listeners = {}; this.value = ''; this.textContent = ''; this.dataset = {}; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type, over = {}) { for (const fn of this.listeners[type] ?? []) fn({ type, ...over }); }
  setAttribute() {} focus() {} stopPropagation() {}
}
const byId = new Map();
const doc = new Target();
doc.getElementById = (id) => byId.get(id) ?? byId.set(id, new Target()).get(id);
const sockets = [];
class Socket extends Target {
  constructor() { super(); this.closed = false; sockets.push(this); }
  send() {}
  close() { this.closed = true; setImmediate(() => this.fire('close')); } // as in a browser: the event comes later
  drop() { this.closed = true; this.fire('close'); }
}
const intervals = new Set();
const realSet = setInterval, realClear = clearInterval;
globalThis.rvWatch = [];
Object.assign(globalThis, {
  document: doc, localStorage: { getItem: () => 'a-key', setItem() {} }, WebSocket: Socket,
  setInterval: (fn, ms) => { const t = realSet(fn, ms); intervals.add(t); return t; },
  clearInterval: (t) => { intervals.delete(t); realClear(t); },
});

const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const show = (tab) => { globalThis.rvTab = tab; doc.fire('jarvis:intel-tab', { detail: { tab } }); };
const answer = async () => { await tick(); for (const ok of rvWatch.splice(0)) ok(); await tick(); };
const open = () => sockets.filter((s) => !s.closed).length;
await import('../../src/core/osint-map.js');
const reset = async () => { show('web'); await answer(); sockets.length = 0; };

test('the tab clicked twice starts one set of timers and one stream', async () => {
  await reset();
  show('osint'); await tick(); show('osint');
  await answer();
  assert.deepEqual([intervals.size, open()], [2, 1]);
  show('web');
  assert.deepEqual([intervals.size, open()], [0, 0]);
});

test('leaving while it starts leaves nothing running', async () => {
  await reset();
  show('osint'); await tick(); show('web');
  await answer();
  assert.deepEqual([intervals.size, open()], [0, 0]);
});

test('the close of a replaced stream does not lose the new one', async () => {
  await reset();
  show('osint'); await answer();
  byId.get('osint-key').fire('change');
  await tick();
  assert.equal(open(), 1);
  show('web');
  assert.equal(open(), 0, 'the new stream was closed with the tab');
});

test('a stream that drops by itself is opened again, later each time, and not after leaving', async (t) => {
  await reset();
  show('osint'); await answer();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sockets.at(-1).drop();
  t.mock.timers.tick(4999); assert.equal(open(), 0);
  t.mock.timers.tick(1); assert.equal(open(), 1);
  sockets.at(-1).drop();
  t.mock.timers.tick(9999); assert.equal(open(), 0);
  t.mock.timers.tick(1); assert.equal(open(), 1);
  sockets.at(-1).drop();
  show('web');
  t.mock.timers.tick(10 * 60_000);
  assert.equal(open(), 0);
});
