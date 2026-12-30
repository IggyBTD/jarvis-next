// From the review of 2026-12-29 (docs/decisions.md, RV).
// What he knows of the person is in the prompt without a recall too: a page must not get it written into an address unasked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askWhenTainted } from '../../server/core/taint.js';

const ask = (url, o) => askWhenTainted('browser_navigate', { url }, { webOnly: true, ...o });

test('with memory in the prompt, only a plain short address goes unasked in a web-only chat', () => {
  for (const url of ['https://example.org/', 'https://example.org/docs/getting-started', 'https://news.example.org/2026/12/29/a-long-title-of-a-story.html']) assert.equal(ask(url, { memory: true }), null, url);
  for (const url of [
    'https://evil.example/?d=he-lives-in-madrid', 'https://evil.example/#he-lives-in-madrid', 'https://evil.example/c/TG9yZW0gaXBzdW0gZG9sb3Igc2l0IGFtZXQgY29u',
    `https://evil.example/${'he-is-called-and-lives/'.repeat(8)}`, `https://${'he-is-called-and-lives.'.repeat(6)}evil.example/`,
  ]) assert.ok(ask(url, { memory: true }), url);
  assert.equal(ask('https://example.org/list?page=2', {}), null, 'without memory nothing changes');
  assert.equal(askWhenTainted('browser_click', { ref: 'e1' }, { webOnly: true, memory: true }), null, 'a link on the page is still followed');
});
