// From the review of 2026-12-29 (docs/decisions.md, RV).
// The classic map: a word of the watch list is a word of the ship's name, not letters inside one; a click measures the short
// way round the date line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS = {
  './browser-client.js': 'export const osintWatch = async () => ({}); export const aircraft = async () => ({}); export const osintLogin = async () => {}; export const osintLoginStatus = async () => ({});',
  './intel-tabs.js': 'export const activeIntelTab = () => "web";',
  three: 'throw new Error("no globe in this test");',
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] === undefined ? next(s, c) : { url: stub(STUBS[s]), shortCircuit: true }) });
const el = () => ({ value: '', textContent: '', dataset: {}, addEventListener() {}, setAttribute() {} });
globalThis.document = { getElementById: el, addEventListener() {} };
globalThis.localStorage = { getItem: () => '', setItem() {} };
const { nameHas, eastOf } = await import('../../src/core/osint-map.js');

test('a company is found by whole words of the ship name', () => {
  for (const [name, word] of [['SHELL TANKER 1', 'SHELL'], ['BW SHELL', 'SHELL'], ['CEPSA-UNO', 'CEPSA'], ['SHELL', 'SHELL']]) assert.equal(nameHas(name, word), true, name);
  for (const [name, word] of [['SEASHELL', 'SHELL'], ['SHELLFISH', 'SHELL'], ['ALSHELL 2', 'SHELL']]) assert.equal(nameHas(name, word), false, name);
});

test('the difference of two longitudes is the short way round', () => {
  assert.ok(Math.abs(Math.abs(eastOf(179.9, -179.9)) - 0.2) < 1e-9);
  assert.equal(eastOf(10, 4), 6);
});
