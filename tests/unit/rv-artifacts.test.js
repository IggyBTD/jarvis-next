// From the review of 2026-12-29 (docs/decisions.md, RV).
import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertArtifact, getArtifact, visibleArtifacts, setArtifactContext, keyOf, reserveKey } from '../../src/core/artifacts.js';
import { parseReply } from '../../src/core/tool-router.js';

test('two chats that pick the same id do not share an artifact', () => {
  let chat = 'a';
  setArtifactContext({ chat: () => chat });
  const first = upsertArtifact({ id: 'chart', type: 'code', title: 'Chart', content: 'of chat A' });
  chat = 'b';
  const second = upsertArtifact({ id: 'chart', type: 'code', title: 'Chart', content: 'of chat B' });
  assert.notEqual(second.id, first.id);
  assert.equal(getArtifact(first.id).versions.length, 1);
  assert.equal(getArtifact(second.id).versions.at(-1).content, 'of chat B');
  assert.equal(keyOf('chart'), second.id); // the model's own id means the one of the chat it is in
  // a new version stays in its chat, also when the chat is named by the caller and not the one open
  assert.equal(upsertArtifact({ id: 'chart', type: 'code', title: 'Chart', content: 'A again', chat: 'a' }).id, first.id);
  assert.equal(getArtifact(first.id).versions.length, 2);
});

test('a key reserved for a card is the key the artifact is kept under', () => {
  setArtifactContext({ chat: () => 'c' });
  const key = reserveKey('chart'); // taken by the chats above
  assert.equal(reserveKey(key), key);
  assert.equal(upsertArtifact({ id: key, type: 'code', title: 'Chart', content: 'z' }).id, key);
  assert.equal(keyOf('chart'), key);
});

test('a locked window and another chat do not list what was made in a private or earlier chat', () => {
  let chat = 'secret';
  let locked = false;
  setArtifactContext({ chat: () => chat, locked: () => locked, isPrivate: (id) => id === 'secret' });
  const hidden = upsertArtifact({ id: 'diary', type: 'code', title: 'Diary', content: 'x' }).id;
  chat = 'other';
  const here = upsertArtifact({ id: 'list', type: 'code', title: 'List', content: 'y' }).id;
  assert.ok(!visibleArtifacts().some((a) => a.id === hidden));
  assert.ok(visibleArtifacts().length > 1); // ordinary chats of this session are still listed
  locked = true;
  assert.deepEqual(visibleArtifacts().map((a) => a.id), [here]);
  setArtifactContext({});
});

test('artifacts without an id in one reply stay apart', () => {
  const tag = (attrs, body) => `<jarvis-artifact ${attrs}>${body}</jarvis-artifact>`;
  const ids = (text) => parseReply(text).filter((p) => p.kind === 'artifact').map((p) => p.id);
  assert.equal(new Set(ids(tag('type="code"', 'one') + tag('type="code"', 'two'))).size, 2);
  assert.equal(new Set(ids(tag('title="Plan"', 'one') + tag('title="Plan"', 'two'))).size, 2);
  assert.deepEqual(ids(tag('id="a" title="Plan"', 'one') + tag('id="a" title="Plan"', 'two')), ['a', 'a']); // the model's own id: a new version
  assert.notEqual(ids(tag('title="Отчёт"', 'one'))[0], ids(tag('title="Смета"', 'one'))[0]);
});

test('a tag written as code is words, not an artifact', () => {
  for (const reply of [
    'Write it like this:\n```html\n<jarvis-artifact id="x" type="html">\n<script>1</script>\n</jarvis-artifact>\n```\nThat is all.',
    '~~~\n<jarvis-artifact id="x">y</jarvis-artifact>\n~~~',
    'Use the `<jarvis-artifact>` tag. It takes an id.',
    'Use the ``<jarvis-artifact id="x">`` tag. It takes an id.',
    'Use the `<jarvis-artifact', // still being written
    'Still writing:\n```\n<jarvis-artifact id="x">',
    'The board is `<jarvis-board layout="split" />` here.',
  ]) assert.deepEqual(parseReply(reply).map((p) => p.kind), ['text'], reply);
  // a fence or a backtick before a real tag does not hide it
  const after = parseReply('```js\n1\n```\nA lone ` mark.\n\n<jarvis-artifact id="a" type="code">\n```js\n2\n```\n</jarvis-artifact>\nThen `<jarvis-artifact>`.');
  assert.deepEqual(after.map((p) => p.kind), ['text', 'artifact', 'text']);
  assert.equal(after[1].content, '2');
});

test('a ">" inside a title does not end the tag', () => {
  const [p] = parseReply('<jarvis-artifact id="c" title="a > b" type="code">x</jarvis-artifact>');
  assert.deepEqual([p.title, p.content, p.complete], ['a > b', 'x', true]);
  assert.equal(parseReply('<jarvis-artifact id="c" title="a > b')[0].opening, true);
  assert.equal(parseReply("<jarvis-artifact id=c title=Bob's>x</jarvis-artifact>")[0].content, 'x');
});

test('a fence wrapped round a real artifact is dropped, so the artifact is an artifact', () => {
  const open = '<jarvis-artifact id="ci" type="html" title="Interest">';
  const full = `Done.\n\n\`\`\`html\n${open}\n<!doctype html><p>x</p>\n</jarvis-artifact>\n\`\`\`\n\nDrag it.`;
  const parts = parseReply(full);
  assert.deepEqual(parts.map((p) => p.kind), ['text', 'artifact', 'text']);
  assert.equal(parts[1].content, '<!doctype html><p>x</p>');
  assert.doesNotMatch(parts[0].text + parts[2].text, /```/);
  // while it streams: never the closing marks of the wrapper, never the code as text once the tag is whole
  for (let n = full.indexOf(open) + open.length; n <= full.indexOf('Drag'); n++) {
    const now = parseReply(full.slice(0, n));
    assert.deepEqual(now.map((p) => p.kind), ['text', 'artifact'], `at ${n}`);
  }
});


test('two artifacts or a comment inside one fence leave no closing marks behind', () => {
  const art = (id) => `<jarvis-artifact id="${id}" type="html" title="${id}">\n<p>x</p>\n</jarvis-artifact>`;
  for (const inside of [`${art('a')}\n${art('b')}`, `${art('a')}\n<!-- next -->\n${art('b')}`, `${art('a')}\n${art('b')}\n<!-- end -->`]) {
    const full = `\`\`\`html\n${inside}\n\`\`\`\nBoth are ready.\n\n\`\`\`js\n1\n\`\`\``;
    const parts = parseReply(full);
    assert.deepEqual(parts.map((p) => p.kind), ['artifact', 'artifact', 'text'], inside);
    assert.equal(parts[2].text, 'Both are ready.\n\n```js\n1\n```');
  }
});
