// From the review of 2026-12-29 (docs/decisions.md, RV).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from '../../server/core/config.js';

const ORIGIN = 'http://pc:7410';
// src/sw.js run with a cache of its own and a server that answers from `files`; whatever it has no file for gets index.html, as the server does.
function worker(files) {
  const stores = new Map();
  const on = {};
  const open = async (name) => {
    const m = stores.get(name) ?? stores.set(name, new Map()).get(name);
    const key = (r) => new URL(r.url ?? r, ORIGIN).pathname;
    return { match: async (r) => m.get(key(r))?.clone(), put: async (r, res) => { m.set(key(r), res); }, add: async (r) => { m.set(key(r), await answer(r)); } };
  };
  const answer = async (r) => {
    const p = new URL(r.url ?? r, ORIGIN).pathname;
    if (files[p] instanceof Error) throw files[p];
    const res = new Response(files[p] ?? '<!DOCTYPE html>', { headers: { 'content-type': p in files && !/\.html$|\/$/.test(p) ? 'text/javascript' : 'text/html; charset=utf-8' } });
    const as = (x) => Object.defineProperties(x, { type: { value: 'basic' }, clone: { value: () => as(Response.prototype.clone.call(x)) } });
    return as(res);
  };
  const self = { location: new URL(ORIGIN), skipWaiting: async () => {}, clients: { claim: async () => {} }, addEventListener: (type, f) => { on[type] = f; } };
  const Req = class { constructor(u) { this.url = new URL(u, ORIGIN).href; } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'sw.js'), 'utf8'), { self, caches: { open, keys: async () => [...stores.keys()], delete: async (k) => stores.delete(k) }, fetch: answer, Request: Req, Response, URL, setTimeout: () => 0, Promise, console });
  const run = (type, event = {}) => { let done; on[type]({ ...event, waitUntil: (p) => { done = p; }, respondWith: (p) => { done = p; } }); return done; };
  return { run, saved: () => [...stores.values()].flatMap((m) => [...m.keys()]), get: (p) => run('fetch', { request: { url: `${ORIGIN}${p}`, method: 'GET', mode: 'cors', headers: new Headers() } }) };
}

test('a page answered in place of a missing script is not saved under its name', async () => {
  const files = {};
  const w = worker(files);
  await w.get('/assets/chunk-abcdefgh.js'); // asked while the build is being rewritten
  assert.deepEqual(w.saved(), []);
  files['/assets/chunk-abcdefgh.js'] = 'export default 1';
  assert.equal(await (await w.get('/assets/chunk-abcdefgh.js')).text(), 'export default 1');
});

test('a shell that cannot be saved whole is not installed, so the one before it stays', async () => {
  const list = (names) => JSON.stringify(names);
  await assert.rejects(worker({ '/sw-precache.json': list(['/', '/assets/a-abcdefgh.js']), '/': '<!DOCTYPE html>', '/assets/a-abcdefgh.js': new Error('asleep') }).run('install'));
  await assert.rejects(worker({ '/sw-precache.json': list(['/assets/gone-abcdefgh.js']) }).run('install'));
  const whole = worker({ '/sw-precache.json': list(['/', '/assets/a-abcdefgh.js']), '/': '<!DOCTYPE html>', '/assets/a-abcdefgh.js': '1' });
  await whole.run('install');
  assert.deepEqual(whole.saved().sort(), ['/', '/assets/a-abcdefgh.js']);
  await worker({ '/sw-precache.json': new Error('no list: a dev server') }).run('install');
});
