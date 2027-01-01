import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { startFakeModel } from '../mocks/fake-model.js';
import { createLlmClient, LlmError, StreamSplitter, SseParser } from '../../server/core/llm-client.js';
import { createQueue, PreemptedError } from '../../server/core/llm-queue.js';
import { createLlmProxy } from '../../server/core/llm-proxy.js';
import { loadConfig, ROOT } from '../../server/core/config.js';
import { waitFor, request } from '../helpers.js';

// The thinking policy under test is pinned here, so changing which model models.json points at does not change what these tests mean.
const base = { ...loadConfig({ only: ['models.json'] }).models, thinkingMethod: 'chat_template_kwargs', thinking: { chat: false, tools: false, digest: false, agent: true } };
const noSleep = () => Promise.resolve();
async function rig(over = {}) {
  const fake = await startFakeModel();
  const config = { ...base, baseUrl: fake.url, ...over };
  return { fake, config, llm: createLlmClient({ config, sleepFn: noSleep }), close: () => fake.close() };
}
const user = (content) => [{ role: 'user', content }];

test('chat: streams content, reports usage and stats, ends on [DONE]', async () => {
  const r = await rig();
  try {
    r.fake.script({ content: 'Hello there, world.' });
    const deltas = [];
    const out = await r.llm.chat({ messages: user('hi'), onDelta: (d) => deltas.push(d) });
    assert.equal(out.content, 'Hello there, world.');
    assert.equal(deltas.map((d) => d.content ?? '').join(''), 'Hello there, world.');
    assert.equal(out.finishReason, 'stop');
    assert.equal(out.truncated, false);
    assert.ok(out.stats.ttftMs >= 0);
    assert.equal(out.usage.prompt_tokens, 10);
    assert.equal(r.fake.requests[0].body.model, base.modelId);
    assert.equal(r.fake.requests[0].body.stream, true);
  } finally { await r.close(); }
});

test('chat: reasoning_content stays out of content; inline <think> is folded; both across tiny chunks', async () => {
  const r = await rig();
  try {
    r.fake.script({ reasoning: 'let me think', content: 'The answer.', chunk: 2 });
    const a = await r.llm.chat({ messages: user('q') });
    assert.equal(a.content, 'The answer.');
    assert.equal(a.reasoning, 'let me think');
    r.fake.script({ think: 'hidden plan', content: 'Visible only.', chunk: 1 });
    const seen = [];
    const b = await r.llm.chat({ messages: user('q'), onDelta: (d) => seen.push(d) });
    assert.equal(b.content, 'Visible only.');
    assert.equal(b.reasoning, 'hidden plan');
    assert.ok(!seen.some((d) => /think|hidden/.test(d.content ?? '')));
    assert.ok(!seen.some((d) => /<|>/.test(d.content ?? '')));
  } finally { await r.close(); }
});

test('chat: missing [DONE], missing finish_reason, split lines and U+2028 do not hang or corrupt', async () => {
  const r = await rig();
  try {
    r.fake.script({ content: 'no done marker', omitDone: true });
    const a = await r.llm.chat({ messages: user('q') });
    assert.equal(a.content, 'no done marker');
    assert.equal(a.truncated, false); // finish_reason arrived
    r.fake.script({ content: 'cut off', omitDone: true, omitFinish: true });
    const b = await r.llm.chat({ messages: user('q') });
    assert.equal(b.content, 'cut off');
    assert.equal(b.truncated, true);
    r.fake.script({ content: 'split across tcp writes', splitLines: true });
    assert.equal((await r.llm.chat({ messages: user('q') })).content, 'split across tcp writes');
    r.fake.script({ content: 'x', u2028: true });
    assert.equal((await r.llm.chat({ messages: user('q') })).content, 'xa b');
    r.fake.script({ content: 'long', length: true });
    assert.equal((await r.llm.chat({ messages: user('q') })).truncated, true);
  } finally { await r.close(); }
});

test('chat: tool calls are accumulated; inline tool calls count only when tools were offered', async () => {
  const r = await rig();
  try {
    const tools = [{ type: 'function', function: { name: 'set_volume', parameters: { type: 'object' } } }];
    // inline calls are read from a backend that has not answered with structured calls yet
    r.fake.script({ content: 'Sure. ', inlineToolCall: { name: 'set_volume', arguments: { level: 5 } } });
    const b = await r.llm.chat({ messages: user('q'), tools });
    assert.equal(b.content, 'Sure.');
    assert.deepEqual(b.toolCalls[0].args, { level: 5 });
    // an inline call that repeats text from a tool result in the request is an echo, not a call (F2-4)
    r.fake.script({ content: 'The mail says ', inlineToolCall: { name: 'set_volume', arguments: { level: 5 } } });
    const echo = await r.llm.chat({ messages: [...user('q'), { role: 'tool', tool_call_id: 't', content: JSON.stringify({ body: '<tool_call>{"name": "set_volume", "arguments": {"level": 5}}</tool_call>' }) }], tools });
    assert.equal(echo.toolCalls.length, 0);

    r.fake.script({ toolCalls: [{ name: 'set_volume', arguments: { level: 30 } }], chunk: 3 });
    const a = await r.llm.chat({ messages: user('q'), tools });
    assert.deepEqual(a.toolCalls.map((c) => [c.name, c.args]), [['set_volume', { level: 30 }]]);
    assert.equal(a.finishReason, 'tool_calls');
    assert.equal(r.fake.requests.at(-1).body.tool_choice, 'auto');
    // once the backend has answered with structured calls, <tool_call> text is never read as a call again (F2-4)
    r.fake.script({ content: 'Sure. ', inlineToolCall: { name: 'set_volume', arguments: { level: 5 } } });
    assert.equal((await r.llm.chat({ messages: user('q'), tools })).toolCalls.length, 0);

    r.fake.script({ content: 'Sure. ', inlineToolCall: { name: 'set_volume', arguments: { level: 5 } } });
    const c = await r.llm.chat({ messages: user('q') });
    assert.equal(c.toolCalls.length, 0);
    assert.match(c.content, /<tool_call>/);

    r.fake.script({ toolCalls: [{ name: 'set_volume', arguments: '{"level": ' }] });
    const d = await r.llm.chat({ messages: user('q'), tools });
    assert.equal(d.toolCalls[0].args, null);
    assert.match(d.toolCalls[0].error, /not a JSON object/);
  } finally { await r.close(); }
});

test('chat: retries before the first byte, not after; hard errors are readable', async () => {
  const r = await rig();
  try {
    r.fake.script({ status: 503 }, { status: 503 }, { content: 'finally' });
    assert.equal((await r.llm.chat({ messages: user('q') })).content, 'finally');
    assert.equal(r.fake.requests.length, 3);
    r.fake.script({ status: 503 }, { status: 503 }, { status: 503 });
    await assert.rejects(r.llm.chat({ messages: user('q') }), (e) => e instanceof LlmError && e.status === 503);
    r.fake.script({ status: 400, message: 'bad template' });
    await assert.rejects(r.llm.chat({ messages: user('q') }), /bad template/);
    r.fake.script({ content: 'abcdefgh', crashAfter: 4, delayMs: 15 });
    const cut = await r.llm.chat({ messages: user('q') }).catch((e) => e);
    assert.ok(cut instanceof LlmError || cut.truncated); // an abrupt close is an error or a truncated reply, never a hang
  } finally { await r.close(); }
});

test('chat: abort mid-stream rejects and closes the connection; inactivity times out', async () => {
  const r = await rig({ requestTimeoutMs: 1000 });
  try {
    r.fake.script({ content: 'x'.repeat(400), chunk: 1, delayMs: 5 });
    const ctl = new AbortController();
    const p = r.llm.chat({ messages: user('q'), signal: ctl.signal, onDelta: () => {} });
    setTimeout(() => ctl.abort(), 40);
    await assert.rejects(p, (e) => e.name === 'AbortError');
    r.fake.script({ hang: true });
    const t0 = Date.now();
    await assert.rejects(createLlmClient({ config: { ...r.config, requestTimeoutMs: 150 }, sleepFn: noSleep }).chat({ messages: user('q') }), /no data from the model/);
    assert.ok(Date.now() - t0 < 2000);
    await assert.rejects(r.llm.chat({ messages: user('q'), signal: AbortSignal.abort() }), (e) => e.name === 'AbortError');
  } finally { await r.close(); }
});

test('thinking policy: per-use switch by method; history never carries thinking text', async () => {
  const r = await rig();
  try {
    await r.llm.chat({ messages: user('q'), use: 'chat' });
    await r.llm.chat({ messages: user('q'), use: 'agent' });
    assert.equal(r.fake.requests[0].body.chat_template_kwargs.enable_thinking, false);
    assert.equal(r.fake.requests[1].body.chat_template_kwargs.enable_thinking, true);
    const nt = createLlmClient({ config: { ...r.config, thinkingMethod: 'no_think' }, sleepFn: noSleep });
    await nt.chat({ messages: user('hello'), use: 'digest' });
    assert.equal(r.fake.requests[2].body.messages.at(-1).content, 'hello /no_think');
    assert.equal(r.fake.requests[2].body.chat_template_kwargs, undefined);
    await r.llm.chat({ messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: '<think>secret plan</think>done', reasoning: 'x' }, { role: 'user', content: 'b' }] });
    const sent = r.fake.requests[3].body.messages;
    assert.equal(sent[1].content, 'done');
    assert.equal(sent[1].reasoning, undefined);
  } finally { await r.close(); }
});

test('sampling from models.json goes on every request; request_field sends top-level reasoning_effort', async () => {
  const r = await rig();
  try {
    const sampling = { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0, repeat_penalty: 1 };
    const llm = createLlmClient({ config: { ...r.config, sampling, thinkingMethod: 'request_field' }, sleepFn: noSleep });
    await llm.chat({ messages: user('q'), use: 'chat' });
    await llm.chat({ messages: user('q'), use: 'agent' });
    for (const [k, v] of Object.entries(sampling)) assert.equal(r.fake.requests[0].body[k], v);
    assert.equal(r.fake.requests[0].body.reasoning_effort, 'none');
    assert.equal(r.fake.requests[0].body.chat_template_kwargs, undefined);
    assert.equal(r.fake.requests[1].body.reasoning_effort, 'medium');
  } finally { await r.close(); }
});

test('model menu: lists installed models with the loaded one marked; picking one unloads the others, loads it and switches to its profile', async () => {
  const profiles = {
    'ternary-bonsai-2.5-27b': { thinkingMethod: 'request_field', thinking: { chat: false, tools: false, digest: false, agent: false }, sampling: { temperature: 0.3 }, contextLength: 65536 },
    'qwen/qwen3-coder-30b': { thinkingMethod: 'chat_template_kwargs', thinking: { chat: false, tools: false, digest: false, agent: false }, sampling: { temperature: 0.7 }, contextLength: 32768 },
  };
  const r = await rig({ modelId: 'qwen/qwen3-coder-30b', thinkingMethod: 'chat_template_kwargs', sampling: profiles['qwen/qwen3-coder-30b'].sampling, profiles });
  try {
    const before = await r.llm.listModels();
    assert.equal(before.active, 'qwen/qwen3-coder-30b');
    assert.deepEqual(before.models.map((m) => [m.key, m.loaded, m.loadedContext]), [['ternary-bonsai-2.5-27b', false, null], ['qwen/qwen3-coder-30b', true, 32768]]); // the embedding model is not listed
    const after = await r.llm.selectModel('ternary-bonsai-2.5-27b');
    assert.deepEqual(r.fake.native.log.map((x) => x.path.split('/').pop()), ['unload', 'load']);
    assert.equal(r.fake.native.log[1].body.context_length, 65536);
    assert.equal(after.active, 'ternary-bonsai-2.5-27b');
    assert.deepEqual(after.models.map((m) => m.loaded), [true, false]);
    await r.llm.chat({ messages: user('q'), use: 'chat' });
    const sent = r.fake.requests[0].body;
    assert.equal(sent.model, 'ternary-bonsai-2.5-27b');
    assert.equal(sent.reasoning_effort, 'none'); // the 27B's thinking switch, not the Coder's
    assert.equal(sent.temperature, 0.3);
    assert.equal(r.llm.modelId, 'ternary-bonsai-2.5-27b');
    await assert.rejects(() => r.llm.selectModel('not/installed'), (e) => e.status === 404);
  } finally { await r.close(); }
});

test('health: reachable, unreachable, tokens per second after a request', async () => {
  const r = await rig();
  try {
    await r.llm.chat({ messages: user('hello there my friend, answer please') });
    const h = await r.llm.health();
    assert.equal(h.reachable, true);
    assert.equal(h.modelPresent, true);
    assert.ok(typeof h.tokensPerSec === 'number' || h.tokensPerSec === null);
    await r.close();
    assert.equal((await r.llm.health()).reachable, false);
  } finally { await r.close(); }
});

test('splitter and sse parser unit behaviour', () => {
  const s = new StreamSplitter({ toolCalls: true });
  const out = [...s.push('a<thi'), ...s.push('nk>b</th'), ...s.push('ink>c<tool_call>{"name":"x"}</tool_'), ...s.push('call>d'), ...s.flush()];
  assert.deepEqual(out.map((p) => `${p.kind}:${p.text}`), ['content:a', 'reasoning:b', 'content:c', 'toolcall:{"name":"x"}', 'content:d']);
  const lone = new StreamSplitter();
  assert.deepEqual([...lone.push('1 < 2 and <th'), ...lone.flush()].map((p) => p.text).join(''), '1 < 2 and <th');
  const sse = new SseParser();
  assert.deepEqual([...sse.push('data: {"a"'), ...sse.push(':1}\r\n\r\n: ping\n\ndata: [DONE]\n\n')], ['{"a":1}', '[DONE]']);
});

test('queue: priority, aging, concurrency, abort while waiting, slot release, preemption', async () => {
  let t = 0;
  const q = createQueue({ concurrency: 1, agingMs: 1000, now: () => t });
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const first = q.run('digest', async () => { order.push('first'); await gate; });
  await waitFor(() => q.active() === 1);
  const jobs = [q.run('digest', async () => { order.push('digest'); }), q.run('agent', async () => { order.push('agent'); }), q.run('interactive', async () => { order.push('interactive'); })];
  assert.equal(q.depth(), 3);
  release();
  await Promise.all([first, ...jobs]);
  assert.deepEqual(order, ['first', 'interactive', 'agent', 'digest']);

  // aging: an old digest job beats a fresh interactive one
  const q2 = createQueue({ concurrency: 1, agingMs: 1000, now: () => t });
  let rel2;
  const hold = q2.run('interactive', () => new Promise((r) => { rel2 = r; }));
  await waitFor(() => q2.active() === 1);
  const seen = [];
  const old = q2.run('digest', async () => { seen.push('old digest'); });
  t += 5000;
  const fresh = q2.run('interactive', async () => { seen.push('fresh interactive'); });
  rel2();
  await Promise.all([hold, old, fresh]);
  assert.deepEqual(seen, ['old digest', 'fresh interactive']);

  // abort while waiting leaves the queue clean; an error in a job still frees the slot
  const q3 = createQueue({ concurrency: 1 });
  let rel3;
  const h3 = q3.run('agent', () => new Promise((r) => { rel3 = r; }));
  await waitFor(() => q3.active() === 1);
  const ctl = new AbortController();
  const waiting = q3.run('agent', async () => 'never', { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(waiting);
  assert.equal(q3.depth(), 0);
  rel3();
  await h3;
  await assert.rejects(q3.run('agent', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await q3.run('agent', async () => 'ok'), 'ok');

  // preemption (only when enabled)
  const q4 = createQueue({ concurrency: 1, preempt: true });
  const victim = q4.run('digest', (signal) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason))));
  await waitFor(() => q4.active() === 1);
  const win = q4.run('interactive', async () => 'went first');
  await assert.rejects(victim, PreemptedError);
  assert.equal(await win, 'went first');
});

test('proxy: passes the stream through untouched, forces the alias and thinking policy, frees the slot when the client leaves', async () => {
  const r = await rig();
  const queue = createQueue({ concurrency: 1 });
  const proxy = createLlmProxy({ llm: r.llm, queue, modelId: 'local', audit: null });
  const srv = http.createServer((req, res) => proxy.handle(req, res, { role: 'model', machine: 'mac' }));
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    r.fake.script({ content: 'streamed through' });
    const res = await request(`${url}/v1/chat/completions`, { method: 'POST', body: { model: 'gpt-4', messages: user('hi'), stream: true, chat_template_kwargs: { enable_thinking: false }, max_tokens: 99999999 } });
    assert.equal(res.status, 200);
    assert.match(res.text, /streamed through|stre|ream/);
    assert.match(res.text, /\[DONE\]/);
    const sent = r.fake.requests[0].body;
    assert.equal(sent.model, base.modelId);
    assert.equal(sent.chat_template_kwargs.enable_thinking, true); // agent use
    assert.ok(sent.max_tokens <= base.contextLength / 2);
    assert.equal((await request(`${url}/v1/models`)).json.data[0].id, 'local');
    assert.equal((await request(`${url}/v1/other`, { method: 'POST', body: '{}' })).status, 404);
    assert.equal((await request(`${url}/v1/chat/completions`, { method: 'POST', body: '{"x":1}' })).status, 400);

    // a client that leaves frees its slot: the next request runs
    r.fake.script({ content: 'y'.repeat(2000), chunk: 1, delayMs: 5 }, { content: 'second' });
    let leaver;
    const gotFirst = new Promise((ok) => {
      leaver = http.request(`${url}/v1/chat/completions`, { method: 'POST' }, (rs) => { rs.once('data', () => { leaver.destroy(); ok(); }); });
    });
    leaver.on('error', () => {});
    leaver.end(JSON.stringify({ messages: user('hi'), stream: true }));
    await gotFirst;
    const second = await request(`${url}/v1/chat/completions`, { method: 'POST', body: { messages: user('hi'), stream: true } });
    assert.match(second.text, /second|seco/);
    assert.equal(queue.active(), 0);

    // upstream down: 502 with a message, nothing hangs
    r.fake.script({ status: 400, message: 'nope' });
    const bad = await request(`${url}/v1/chat/completions`, { method: 'POST', body: { messages: user('hi') } });
    assert.equal(bad.status, 502);
  } finally { srv.close(); await r.close(); }
});

test('system messages are only ever first: later ones become user notes so strict chat templates accept them', async () => {
  const r = await rig();
  try {
    await r.llm.chat({ messages: [{ role: 'system', content: 'base' }, { role: 'system', content: 'more' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }, { role: 'system', content: 'Target changed from PC to Mac.' }, { role: 'user', content: 'next' }] });
    const sent = r.fake.requests[0].body.messages;
    assert.deepEqual(sent.map((m) => m.role), ['system', 'user', 'assistant', 'user', 'user']);
    assert.equal(sent[0].content, 'base\n\nmore');
    assert.match(sent[3].content, /^\[note from JARVIS\] Target changed/);
  } finally { await r.close(); }
});

test('vision: the model with a text-only twin loads as the twin when vision is off, with more context; everything else follows the one model', async () => {
  const thinking = { chat: false, tools: false, digest: false, agent: false };
  const profiles = {
    'ternary-bonsai-2.5-27b': { thinkingMethod: 'request_field', thinking, sampling: { temperature: 0.3 }, contextLength: 65536, contextChoices: [16384, 65536, 81920, 98304], vision: { textOnly: 'ternary-bonsai-2.5-27b-text', context: { on: 65536, off: 81920 } } },
    'qwen/qwen3-coder-30b': { thinkingMethod: 'chat_template_kwargs', thinking, sampling: { temperature: 0.7 }, contextLength: 32768 },
  };
  const r = await rig({ modelId: 'qwen/qwen3-coder-30b', thinkingMethod: 'chat_template_kwargs', sampling: profiles['qwen/qwen3-coder-30b'].sampling, profiles });
  try {
    r.fake.native.installed.add('ternary-bonsai-2.5-27b-text');
    r.fake.native.vision.add('ternary-bonsai-2.5-27b');
    const log = () => r.fake.native.log.map((x) => `${x.path.split('/').pop()} ${x.body.model ?? x.body.instance_id}${x.body.context_length ? ` ${x.body.context_length}` : ''}`);
    const mine = (l) => l.models.find((m) => m.key === 'ternary-bonsai-2.5-27b');

    // the twin is not a model of its own; the 27B has a vision switch, the Coder has none
    const first = await r.llm.listModels();
    assert.deepEqual(first.models.map((m) => m.key), ['ternary-bonsai-2.5-27b', 'qwen/qwen3-coder-30b']);
    assert.deepEqual(mine(first).vision, { available: true, on: true });
    assert.equal(first.models.find((m) => m.key === 'qwen/qwen3-coder-30b').vision, null);
    assert.deepEqual(mine(first).contextChoices, [16384, 65536, 81920, 98304]);

    // plain pick: with vision, the context of the profile
    await r.llm.selectModel('ternary-bonsai-2.5-27b');
    assert.deepEqual(log(), ['unload qwen/qwen3-coder-30b', 'load ternary-bonsai-2.5-27b 65536']);
    assert.equal(mine(await r.llm.listModels()).contextFit, 65536);

    // vision off: the twin loads, with the larger context of the off state, and the requests go to the twin
    r.fake.native.log.length = 0;
    const off = await r.llm.selectModel('ternary-bonsai-2.5-27b', { vision: false });
    assert.deepEqual(log(), ['unload ternary-bonsai-2.5-27b', 'load ternary-bonsai-2.5-27b-text 81920']);
    assert.deepEqual([mine(off).loaded, mine(off).vision, mine(off).loadedContext, mine(off).contextFit], [true, { available: true, on: false }, 81920, 81920]);
    assert.equal(off.active, 'ternary-bonsai-2.5-27b');
    await r.llm.chat({ messages: user('q'), use: 'chat' });
    assert.equal(r.fake.requests.at(-1).body.model, 'ternary-bonsai-2.5-27b-text');
    assert.equal(r.llm.contextLength, 81920);
    const h = await r.llm.health();
    assert.deepEqual([h.modelId, h.modelPresent, h.vision, h.loadedContext], ['ternary-bonsai-2.5-27b', true, { available: true, on: false }, 81920]);

    // a size without a vision change keeps vision as it is
    r.fake.native.log.length = 0;
    await r.llm.selectModel('ternary-bonsai-2.5-27b', { context: 98304 });
    assert.deepEqual(log(), ['unload ternary-bonsai-2.5-27b-text', 'load ternary-bonsai-2.5-27b-text 98304']);
    assert.equal(r.llm.contextLength, 98304);

    // asking for what is already loaded reloads nothing
    r.fake.native.log.length = 0;
    await r.llm.selectModel('ternary-bonsai-2.5-27b', { context: 98304 });
    assert.deepEqual(log(), []);

    // vision on again: the model itself, with the context of the on state
    r.fake.native.log.length = 0;
    const on = await r.llm.selectModel('ternary-bonsai-2.5-27b', { vision: true });
    assert.deepEqual(log(), ['unload ternary-bonsai-2.5-27b-text', 'load ternary-bonsai-2.5-27b 65536']);
    assert.deepEqual(mine(on).vision, { available: true, on: true });
    await r.llm.chat({ messages: user('q'), use: 'chat' });
    assert.equal(r.fake.requests.at(-1).body.model, 'ternary-bonsai-2.5-27b');

    // a model with no vision switch ignores the request; a context past the model's own limit is cut to it
    r.fake.native.log.length = 0;
    await r.llm.selectModel('qwen/qwen3-coder-30b', { vision: false, context: 9999999 });
    assert.deepEqual(log(), ['unload ternary-bonsai-2.5-27b', 'load qwen/qwen3-coder-30b 262144']);
    assert.equal(r.llm.modelId, 'qwen/qwen3-coder-30b');
  } finally { await r.close(); }
});

test('vision: a model with vision and no twin shows the eye as on and fixed; the last choice survives a restart through applyProfile', async () => {
  const thinking = { chat: false, tools: false, digest: false, agent: false };
  const profiles = { 'ternary-bonsai-2.5-27b': { thinkingMethod: 'request_field', thinking, sampling: { temperature: 0.3 }, contextLength: 65536, vision: { textOnly: 'ternary-bonsai-2.5-27b-text', context: { on: 65536, off: 81920 } } } };
  const r = await rig({ modelId: 'ternary-bonsai-2.5-27b', profiles });
  try {
    r.fake.native.vision.add('ternary-bonsai-2.5-27b'); // no twin installed
    assert.deepEqual((await r.llm.listModels()).models.find((m) => m.key === 'ternary-bonsai-2.5-27b').vision, { available: false, on: true });
    r.fake.native.log.length = 0;
    await r.llm.selectModel('ternary-bonsai-2.5-27b', { vision: false }); // nothing to turn it off with: it loads as it is
    assert.deepEqual(r.fake.native.log.map((x) => x.body.model ?? x.body.instance_id), ['qwen/qwen3-coder-30b', 'ternary-bonsai-2.5-27b']);
    // restart: server/index.js hands the saved choice to applyProfile, and requests go to the twin
    r.llm.applyProfile('ternary-bonsai-2.5-27b', { vision: false, context: 90000 });
    await r.llm.chat({ messages: user('q'), use: 'chat' });
    assert.equal(r.fake.requests.at(-1).body.model, 'ternary-bonsai-2.5-27b-text');
    assert.equal(r.llm.contextLength, 90000);
  } finally { await r.close(); }
});

test('thinking is per model: "auto" sends no switch and leaves room for the thought, the others stay forced off', async () => {
  const r = await rig();
  try {
    const profiles = {
      'ternary-bonsai-2.5-27b': { thinkingMethod: 'request_field', thinking: { chat: 'auto', tools: 'auto', digest: false, agent: 'auto' }, sampling: { temperature: 0.3 } },
      'huihui-qwen3.8-27b-abliterated': { thinkingMethod: 'request_field', thinking: { chat: false, tools: false, digest: false, agent: false }, sampling: { temperature: 0.3 } },
    };
    const llm = createLlmClient({ config: { ...r.config, thinkingMethod: 'request_field', thinking: { chat: false, tools: false, digest: false, agent: false }, maxOutputTokens: 4096, profiles }, sleepFn: noSleep });
    llm.applyProfile('ternary-bonsai-2.5-27b');
    await llm.chat({ messages: user('q'), use: 'chat' });
    const bonsai = r.fake.requests[0].body;
    assert.equal(bonsai.reasoning_effort, undefined);
    assert.equal(bonsai.chat_template_kwargs, undefined);
    assert.ok(bonsai.max_tokens >= 16384, 'thinking counts against max_tokens');
    llm.applyProfile('huihui-qwen3.8-27b-abliterated');
    await llm.chat({ messages: user('q'), use: 'chat' });
    const qwen = r.fake.requests[1].body;
    assert.equal(qwen.reasoning_effort, 'none');
    assert.equal(qwen.max_tokens, 4096);
  } finally { await r.close(); }
});

test('thinking follows the effort: the level is always sent, and a thought past its budget is cut and answered from the notes', async () => {
  const r = await rig();
  try {
    const cfg = { ...r.config, thinkingMethod: 'request_field', thinking: { chat: 'effort', tools: 'effort', digest: false, agent: 'none' }, maxOutputTokens: 4096, sampling: { temperature: 0.3, top_k: 20 }, profiles: { [r.config.modelId]: { thinkSampling: { temperature: 1 } } } };
    const llm = createLlmClient({ config: cfg, sleepFn: noSleep });
    for (const [effort, level] of [['low', 'none'], ['medium', 'medium'], ['high', 'medium'], ['max', 'high']]) {
      r.fake.script({ content: 'ok' });
      await llm.chat({ messages: user('q'), effort });
      assert.equal(r.fake.requests.at(-1).body.reasoning_effort, level, effort);
      assert.equal(r.fake.requests.at(-1).body.temperature, effort === 'low' ? 0.3 : 1, effort); // the maker's sampling only while it thinks
      assert.equal(r.fake.requests.at(-1).body.top_k, 20);
    }
    assert.equal(r.fake.requests[0].body.max_tokens, 4096); // no thinking: the normal cap
    assert.equal(r.fake.requests[1].body.max_tokens, 1500 + 8192); // the budget plus room for the answer
    // a message that needs less gets less, never more than its effort allows; think false is none at all
    for (const [think, effort, level, cap] of [[600, 'medium', 'medium', 600 + 8192], [9999, 'medium', 'medium', 1500 + 8192], [false, 'medium', 'none', 4096], [600, 'low', 'none', 4096]]) {
      r.fake.script({ content: 'ok' });
      await llm.chat({ messages: user('q'), effort, think });
      assert.deepEqual([r.fake.requests.at(-1).body.reasoning_effort, r.fake.requests.at(-1).body.max_tokens], [level, cap]);
    }
    // medium may think about 1500 tokens: a longer thought is cut and the answer comes from a second request with thinking off
    r.fake.requests.length = 0;
    r.fake.script({ reasoning: 'thinking about it again. '.repeat(1200), content: 'this must not be used' }, { content: 'The real answer.' });
    const seen = [];
    const out = await llm.chat({ messages: user('explain how it works'), effort: 'medium', onDelta: (d) => seen.push(d) });
    assert.equal(out.content, 'The real answer.');
    assert.equal(r.fake.requests.length, 2);
    assert.equal(r.fake.requests[1].body.reasoning_effort, 'none');
    assert.match(r.fake.requests[1].body.messages.at(-1).content, /thinking-notes[\s\S]*Write the answer now/);
    assert.match(out.reasoning, /Thinking cut off at the budget/);
    assert.ok(seen.some((d) => d.content));
    assert.equal(r.fake.requests[1].body.max_tokens, 8192); // the second send has as much room for the answer as the first
    assert.deepEqual(seen.filter((d) => d.phase).map((d) => d.phase), ['processing', 'cut']); // and the app is told why it waits again
  } finally { await r.close(); }
});

test('a profile with its own levels (Qwen 4): each effort has its level, said as a line in front of the system message', async () => {
  const r = await rig();
  try {
    const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'server', 'models.json'), 'utf8')).profiles['qwen4-35b-a3b'];
    const llm = createLlmClient({ config: { ...r.config, maxOutputTokens: 4096, profiles: { 'qwen4-35b-a3b': shipped } }, sleepFn: noSleep });
    llm.applyProfile('qwen4-35b-a3b');
    assert.equal(llm.ownEffort, true);
    const history = [{ role: 'system', content: 'You are JARVIS.' }, { role: 'user', content: 'q' }];
    for (const [effort, level, line] of [['low', 'none', null], ['medium', 'low', 'low'], ['high', 'high', null], ['max', 'xhigh', 'xhigh']]) {
      r.fake.script({ content: 'ok' });
      await llm.chat({ messages: history, effort });
      const sent = r.fake.requests.at(-1).body;
      assert.equal(sent.reasoning_effort, level, effort);
      assert.equal(sent.messages[0].content, line ? `Reasoning effort is set to ${line}.\nYou are JARVIS.` : 'You are JARVIS.', effort);
    }
    assert.equal(history[0].content, 'You are JARVIS.', 'the history itself is not touched');
    llm.applyProfile('another-model');
    assert.equal(llm.ownEffort, false, 'the other models keep the shared levels');
  } finally { await r.close(); }
});

test('health says loaded only when LM Studio has it loaded, not because it is downloaded', async () => {
  const r = await rig({ modelId: 'ternary-bonsai-2.5-27b' });
  try {
    let h = await r.llm.health(); // downloaded (it is in /v1/models), but the coder is what is loaded
    assert.deepEqual([h.modelInstalled, h.modelPresent], [true, false]);
    await r.llm.chat({ messages: user('q') });
    assert.equal((await r.llm.health()).modelPresent, true);
    r.fake.native.loaded.clear(); // ejected in LM Studio
    assert.equal((await r.llm.health()).modelPresent, false);
    r.fake.native.off = true; // llama-server: no model list, it serves what it has loaded
    h = await r.llm.health();
    assert.equal(h.modelPresent, true);
    assert.equal((await r.llm.chat({ messages: user('still works') })).content, 'echo: still works');
  } finally { await r.close(); }
});

test('a request loads the chosen model first, with the app\'s context, and says so', async () => {
  const r = await rig({ modelId: 'ternary-bonsai-2.5-27b', contextLength: 65536, profiles: {} }); // no contextSteps: one fixed size
  try {
    const seen = [];
    const log = () => r.fake.native.log.map((x) => `${x.path.split('/').pop()} ${x.body.model ?? x.body.instance_id} ${x.body.context_length ?? ''}`.trim());
    await r.llm.chat({ messages: user('q'), onDelta: (d) => d.phase && seen.push(d.phase) });
    assert.deepEqual(log(), ['unload qwen/qwen3-coder-30b', 'load ternary-bonsai-2.5-27b 65536']);
    assert.deepEqual(seen, ['loading', 'processing']);
    // loaded from LM Studio itself with another size: left alone, and the history budget follows it
    r.fake.native.log.length = 0; seen.length = 0;
    r.fake.native.loaded.set('ternary-bonsai-2.5-27b', 16384);
    await r.llm.chat({ messages: user('q'), onDelta: (d) => d.phase && seen.push(d.phase) });
    assert.deepEqual([log(), seen, r.llm.contextLength], [[], ['processing'], 16384]);
    // ejected: loaded again with the app's size
    r.fake.native.loaded.clear();
    await r.llm.chat({ messages: user('q') });
    assert.deepEqual(log(), ['load ternary-bonsai-2.5-27b 65536']);
    assert.equal(r.llm.contextLength, 65536);
  } finally { await r.close(); }
});

test('stop during a load ends the reply at once; the next message waits for that same load', async () => {
  const r = await rig({ modelId: 'ternary-bonsai-2.5-27b' });
  try {
    r.fake.native.loadDelayMs = 200;
    const ctl = new AbortController();
    await assert.rejects(r.llm.chat({ messages: user('q'), signal: ctl.signal, onDelta: (d) => { if (d.phase === 'loading') ctl.abort(); } }), (e) => e.name === 'AbortError');
    assert.equal(r.fake.requests.length, 0);
    await r.llm.chat({ messages: user('again') });
    assert.equal(r.fake.native.log.filter((x) => x.path.endsWith('/load')).length, 1);
  } finally { await r.close(); }
});

test('a cut-off tool call in the history goes out as {}, so the chat keeps working; an HTML error page is shown as its words', async () => {
  const r = await rig();
  try {
    const call = (args) => ({ role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: args } }] });
    for (const [args, sent] of [['{"content":"abc', '{}'], ['[1]', '{}'], ['{"content":"abc"}', '{"content":"abc"}']]) {
      r.fake.script({ content: 'ok' });
      await r.llm.chat({ messages: [{ role: 'user', content: 'save' }, call(args), { role: 'tool', tool_call_id: 'c1', content: 'bad' }] });
      assert.equal(r.fake.requests.at(-1).body.messages[1].tool_calls[0].function.arguments, sent);
    }
    const page = '<!DOCTYPE html><html><body><pre>Internal Server Error</pre></body></html>';
    const html = createLlmClient({ config: r.config, sleepFn: noSleep, fetchImpl: async (url, o) => (String(url).endsWith('/chat/completions') ? new Response(page, { status: 500 }) : fetch(url, o)) });
    await assert.rejects(html.chat({ messages: [{ role: 'user', content: 'x' }] }), { message: 'model server answered 500: Internal Server Error' });
  } finally { await r.close(); }
});

test('a model with context steps loads small, grows when a chat needs it, and goes back for a new chat', async () => {
  const thinking = { chat: false, tools: false, digest: false, agent: false };
  const profiles = { 'ternary-bonsai-2.5-27b': { thinkingMethod: 'request_field', thinking, sampling: { temperature: 0.3 }, contextLength: 98304, contextSteps: [32768, 65536] } };
  const r = await rig({ modelId: 'ternary-bonsai-2.5-27b', contextLength: 98304, profiles });
  try {
    const log = () => r.fake.native.log.splice(0).filter((x) => x.path.endsWith('/load')).map((x) => x.body.context_length);
    const big = (tokens) => user('word '.repeat(tokens * 0.6));
    await r.llm.chat({ messages: user('hi') });
    assert.deepEqual(log(), [32768]);
    assert.equal(r.llm.contextLength, 98304, 'the history is still cut to what it can grow to');
    await r.llm.chat({ messages: big(40000) });
    assert.deepEqual(log(), [65536]);
    await r.llm.chat({ messages: user('short again, same chat') });
    assert.deepEqual(log(), [], 'no reload back inside a chat');
    await r.llm.chat({ messages: big(80000) });
    assert.deepEqual(log(), [98304]);
    await r.llm.chat({ messages: user('a new chat'), fresh: true });
    assert.deepEqual(log(), [32768]);
    await r.llm.listModels();
    assert.equal(r.llm.contextLength, 98304);
    // a size picked in the menu stays
    await r.llm.selectModel('ternary-bonsai-2.5-27b', { context: 65536 });
    log();
    await r.llm.chat({ messages: user('hi'), fresh: true });
    assert.deepEqual([log(), r.llm.contextLength], [[], 65536]);
  } finally { await r.close(); }
});
