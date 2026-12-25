import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanAddress, visit, suggest, byDay, empty, MAX } from '../../src/core/browser-history.js';

const tab = (more) => ({ id: 1, side: 'you', loading: false, fresh: false, title: 'A page', icon: '', url: 'https://a.example/x', ...more });

test('what is kept of an address', () => {
  assert.equal(cleanAddress('https://me:pw@a.example/x?q=cats#top'), 'https://a.example/x?q=cats#top');
  for (const u of ['about:blank', 'chrome-error://chromewebdata/', 'data:text/html,x', '', 'nonsense']) assert.equal(cleanAddress(u), null, u);
  for (const u of ['https://a.example/cb#access_token=abc&x=1', 'https://a.example/cb?code=123', 'https://a.example/cb#id_token=x', 'https://a.example/cb?csrf_token=9', 'https://a.example/cb?X-Amz-Signature=9', 'https://a.example/cb?next=eyJhbGciOiJIUzI1NiJ9.e30.x']) assert.equal(cleanAddress(u), 'https://a.example/cb', u);
  assert.equal(cleanAddress('https://a.example/reset-password/9f8a7b6c5d4e3f2a1b0c?u=1'), 'https://a.example/reset-password');
  assert.equal(cleanAddress('https://a.example/account?action=resetpassword&k=1'), 'https://a.example/account');
});

test('one entry for a visit', () => {
  const h = empty(), seen = {};
  assert.equal(visit(h, tab({ loading: true }), seen, 1), false);
  assert.equal(visit(h, tab({ fresh: true }), seen, 1), false);
  assert.equal(visit(h, tab({ side: 'jarvis' }), seen, 1), false);
  assert.equal(visit(h, tab({ title: 'a.example' }), seen, 1), false, 'the page that did not open');
  assert.equal(visit(h, tab({ url: 'about:blank' }), seen, 1), false);
  assert.equal(visit(h, tab({ lent: true }), seen, 1000), true);
  assert.equal(visit(h, tab({ title: 'A new name', icon: 'data:image/png;base64,AA' }), seen, 2000), true, 'the title changed');
  assert.equal(visit(h, tab({ title: 'A new name' }), seen, 9e9), false, 'a reload');
  assert.deepEqual(h, { list: [{ u: 'https://a.example/x', t: 'A new name', at: 1000 }], icons: { 'a.example': 'data:image/png;base64,AA' } });
  visit(h, tab({ url: 'https://b.example/' }), seen, 3000); visit(h, tab(), seen, 4000);
  assert.equal(h.list.length, 3, 'back to a page is a visit');
  h.list.shift(); visit(h, tab(), seen, 5000); assert.equal(h.list.length, 2, 'what was removed is not put back');
  // the failed page's name came late: the entry that was just made goes again
  visit(h, tab({ url: 'https://c.example/' }), seen, 6000); visit(h, tab({ url: 'https://c.example/', title: 'c.example' }), seen, 6500);
  assert.ok(!h.list.some((e) => e.u === 'https://c.example/'));
});

test('the oldest go first', () => {
  const h = empty(), seen = {};
  for (let i = 0; i <= MAX; i++) visit(h, tab({ url: `https://a.example/${i}` }), seen, i);
  assert.equal(h.list.length, MAX); assert.equal(h.list.at(-1).u, 'https://a.example/1');
});

test('suggestions and days', () => {
  const at = (d, h = 12) => new Date(2026, 11, d, h).getTime(), e = (u, t, when) => ({ u, t, at: when });
  const list = [e('https://new.example/', 'News new', at(25, 11)), e('https://often.example/', 'News often', at(24)), e('https://often.example/', 'News often', at(20))];
  assert.deepEqual(suggest(list, 'news').map((x) => x.u), ['https://often.example/', 'https://new.example/']);
  assert.deepEqual(suggest(list, 'new example').map((x) => x.u), ['https://often.example/', 'https://new.example/']);
  assert.equal(suggest(list, ' ').length, 0);
  assert.equal(suggest(Array.from({ length: 20 }, (_, i) => e(`https://x.example/${i}`, 'x', i)), 'x').length, 6);
  assert.deepEqual(byDay(list, '', at(25, 13)).map(([d, l]) => [d, l.length]), [['Today', 1], ['Yesterday', 1], ['Sunday 20 December', 1]]);
});
