// From the review of 2026-12-29 (docs/decisions.md, RV).
// A reply that writes about <think> or <tool_call> is not cut off there; a real block is still folded away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreamSplitter } from '../../server/core/llm-client.js';

const split = (text, size, o) => {
  const s = new StreamSplitter(o);
  const parts = [];
  for (let i = 0; i < text.length; i += size) parts.push(...s.push(text.slice(i, i + size)));
  parts.push(...s.flush());
  const of = (kind) => parts.filter((p) => p.kind === kind).map((p) => p.text).join('');
  return { content: of('content'), reasoning: of('reasoning'), calls: parts.filter((p) => p.kind === 'toolcall').map((p) => p.text), dropped: s.dropped };
};

const MENTIONS = [
  'Qwen wraps reasoning in `<think>` tags. The rest is the answer.',
  'Qwen wraps reasoning in <think> tags. The rest is the answer.',
  'Calls are written as <tool_call> blocks, in "<tool_call>" tags (<think> too). Done.',
  'An example:\n```\n<think>\nplan\n</think>\n<tool_call>{"name":"x"}</tool_call>\n```\nThat is all.',
  'Inline: `<tool_call>{"name":"x"}</tool_call>` is the shape.',
  'Here is one that never closes:\n<tool_call>{"name":"x"',
];

test('a mentioned tag stays in the reply, in any chunking', () => {
  for (const text of MENTIONS) {
    for (const size of [1, 3, 7, 500]) {
      const out = split(text, size, { toolCalls: true });
      assert.deepEqual([out.content, out.reasoning, out.calls], [text, '', []], `${size}: ${text}`);
    }
  }
});

test('a real block is still taken out', () => {
  for (const size of [1, 5, 500]) {
    assert.deepEqual(split('<think>plan</think>\nAnswer.', size), { content: '\nAnswer.', reasoning: 'plan', calls: [], dropped: 0 });
    assert.deepEqual(split('Let me see. <tool_call>\n{"name":"x"}\n</tool_call>', size, { toolCalls: true }).calls, ['\n{"name":"x"}\n']);
    assert.deepEqual(split('One.\n  <think>again</think>Two.', size).content, 'One.\n  Two.');
  }
});
