// From the review of 2026-12-29 (docs/decisions.md, RV).
// Inline calls are read again after a model switch, a model loaded small elsewhere is loaded anew, and nothing comes after a cut thought.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeModel } from '../mocks/fake-model.js';
import { createLlmClient } from '../../server/core/llm-client.js';
import { loadConfig } from '../../server/core/config.js';

const base = { ...loadConfig({ only: ['models.json'] }).models, thinkingMethod: 'chat_template_kwargs', thinking: { chat: false, tools: false, digest: false, agent: false }, profiles: {} };
const user = [{ role: 'user', content: 'q' }];
const tools = [{ type: 'function', function: { name: 'x', parameters: { type: 'object' } } }];

async function rig(config = {}) {
  const fake = await startFakeModel();
  const cfg = { ...base, baseUrl: fake.url, ...config };
  return { fake, cfg, llm: createLlmClient({ config: cfg, sleepFn: async () => {} }), close: () => fake.close() };
}

test('one model answering with structured calls does not stop inline calls of the next one', async () => {
  const r = await rig({ modelId: 'qwen3.8-27b' });
  try {
    r.fake.script({ toolCalls: [{ name: 'x', arguments: {} }] }, { inlineToolCall: { name: 'x', arguments: {} } });
    assert.equal((await r.llm.chat({ messages: user, tools })).toolCalls.length, 1);
    assert.equal((await r.llm.chat({ messages: user, tools })).toolCalls.length, 0, 'the same model: such text is not read again');
    r.llm.applyProfile('ternary-bonsai-2.5-27b');
    r.fake.script({ inlineToolCall: { name: 'x', arguments: {} } });
    assert.equal((await r.llm.chat({ messages: user, tools })).toolCalls.length, 1);
  } finally { await r.close(); }
});

test('a model loaded elsewhere with a tiny context is loaded again; a usable one is taken as it is', async () => {
  const key = 'qwen/qwen3-coder-30b';
  for (const [loaded, want] of [[4096, 32768], [24576, 24576]]) {
    const r = await rig({ modelId: key, contextLength: 32768 });
    try {
      r.fake.native.loaded.set(key, loaded);
      await r.llm.health();
      r.fake.script({ content: 'ok' });
      await r.llm.chat({ messages: user });
      assert.equal(r.llm.contextLength, want);
      assert.equal(r.fake.native.loaded.get(key), want);
    } finally { await r.close(); }
  }
});

test('what arrives with the end of a cut thought is not shown twice', async () => {
  const r = await rig({ thinking: { chat: 'effort' }, thinkingMethod: 'request_field' });
  try {
    r.fake.script({ reasoning: 'x'.repeat(100_000), content: 'early words', chunk: 1_000_000 }, { content: 'final' });
    const seen = [];
    const out = await r.llm.chat({ messages: user, effort: 'medium', onDelta: (d) => { if (d.content) seen.push(d.content); } });
    assert.equal(out.content, 'final');
    assert.equal(seen.join(''), 'final');
  } finally { await r.close(); }
});
