// The only module that talks to the model backend (an OpenAI-compatible server on localhost: LM Studio or llama-server).
// Streaming chat with abort, retry before the first byte, an inactivity timeout, reasoning kept apart from content,
// <think> blocks folded out of visible text, inline <tool_call> blocks recognised only when tools were offered,
// tool-call deltas accumulated, and a health check. Nothing else in the repo may use the backend address (see
// scripts/check-chokepoint.js); llm-proxy reaches the model through raw() and prepareProxyBody() below.
import { sleep } from '../../shared/util.js';
import { THINK_BY_EFFORT, DEFAULT_EFFORT } from '../../shared/effort.js';

export class LlmError extends Error {
  constructor(message, { status = null, retryable = false } = {}) { super(message); this.name = 'LlmError'; this.status = status; this.retryable = retryable; }
}

// Splits streamed text into content, reasoning (<think>) and inline tool calls (<tool_call>), holding back any
// partial tag at the end of a chunk so it never flashes in the visible text. A tag the reply only writes about is content:
// one in backticks or a code block, a <think> set apart by a space in the middle of a line, a <tool_call> no call follows.
const inCode = (before) => (before.match(/^[ \t]*(```|~~~)/gm)?.length ?? 0) % 2 === 1 || before.slice(before.lastIndexOf('\n') + 1).replace(/```|~~~/g, '').split('`').length % 2 === 0;
const spoken = (before) => { const line = before.slice(before.lastIndexOf('\n') + 1); return line.trim() !== '' && /[\s"'“‘«([{/*_-]$/.test(line); };
export class StreamSplitter {
  constructor({ toolCalls = false } = {}) { this.buf = ''; this.mode = 'content'; this.tools = toolCalls; this.dropped = 0; this.said = ''; }
  // The first tag in the buffer that opens a block. wait: a <tool_call> with nothing after it yet, so it cannot be told what it is.
  #opening(opens) {
    let best = null;
    for (const [tag, mode] of opens) {
      for (let i = this.buf.indexOf(tag); i !== -1; i = this.buf.indexOf(tag, i + 1)) {
        if (best && i > best.i) break;
        const before = this.said + this.buf.slice(0, i);
        if (inCode(before) || (mode === 'reasoning' && spoken(before))) continue;
        const next = mode === 'toolcall' ? this.buf.slice(i + tag.length).trimStart()[0] : '';
        if (next !== undefined && next !== '' && next !== '{' && next !== '<') continue;
        best = { i, tag, mode, wait: next === undefined };
        break;
      }
    }
    return best;
  }
  static #hold(text, tags) {
    let n = 0;
    for (const tag of tags) for (let k = Math.min(tag.length - 1, text.length); k > n; k--) if (tag.startsWith(text.slice(-k))) { n = k; break; }
    return n;
  }
  push(text) {
    this.buf += text;
    const out = [];
    for (;;) {
      if (this.mode === 'content') {
        const opens = [['<think>', 'reasoning'], ...(this.tools ? [['<tool_call>', 'toolcall']] : [])];
        const best = this.#opening(opens);
        const upTo = best ? best.i : this.buf.length - StreamSplitter.#hold(this.buf, opens.map(([t]) => t));
        const emit = this.buf.slice(0, upTo);
        if (emit) { out.push({ kind: 'content', text: emit }); this.said += emit; }
        if (best && !best.wait) {
          this.buf = this.buf.slice(best.i + best.tag.length);
          this.mode = best.mode;
          continue;
        }
        this.buf = this.buf.slice(upTo);
        return out;
      }
      const close = this.mode === 'reasoning' ? '</think>' : '</tool_call>';
      const i = this.buf.indexOf(close);
      if (i !== -1) {
        if (i || this.mode === 'toolcall') out.push({ kind: this.mode, text: this.buf.slice(0, i) });
        this.buf = this.buf.slice(i + close.length);
        this.mode = 'content';
        continue;
      }
      if (this.mode === 'reasoning') {
        const keep = StreamSplitter.#hold(this.buf, [close]);
        const emit = this.buf.slice(0, this.buf.length - keep);
        if (emit) out.push({ kind: 'reasoning', text: emit });
        this.buf = this.buf.slice(this.buf.length - keep);
      }
      return out; // an open tool_call keeps buffering until its close tag arrives
    }
  }
  flush() {
    const out = [];
    if (this.mode === 'content' && this.buf) out.push({ kind: 'content', text: this.buf });
    else if (this.mode === 'reasoning' && this.buf) out.push({ kind: 'reasoning', text: this.buf });
    else if (this.mode === 'toolcall') out.push({ kind: 'content', text: `<tool_call>${this.buf}` }); // never closed: shown as it was written
    this.buf = '';
    this.mode = 'content';
    return out;
  }
}

// Incremental server-sent-events reader: partial lines, CRLF, comments and keep-alives are handled.
// Splits on \n only, so U+2028 inside a JSON string is never taken for a line break.
export class SseParser {
  constructor() { this.tail = ''; }
  push(chunk) {
    this.tail += chunk;
    const lines = this.tail.split('\n');
    this.tail = lines.pop();
    const events = [];
    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('data:')) events.push(line.slice(5).replace(/^ /, ''));
    }
    return events;
  }
  end() { const t = this.tail.trim(); this.tail = ''; return t.startsWith('data:') ? [t.slice(5).trim()] : []; }
}

const parseJson = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
// the same reading as of a reply as it streams, so a tag it only wrote about stays in the history
const stripThink = (t) => { const s = new StreamSplitter(); return [...s.push(String(t ?? '')), ...s.flush()].filter((p) => p.kind === 'content').map((p) => p.text).join(''); };
const abortError = (signal) => (signal.reason instanceof Error ? signal.reason : Object.assign(new Error('aborted'), { name: 'AbortError' }));
// Stops waiting when the signal aborts; the work itself carries on (LM Studio finishes a load it has started).
const abortable = (promise, signal) => (!signal ? promise : new Promise((ok, no) => {
  const stop = () => no(abortError(signal));
  promise.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
}));

export function createLlmClient({ config, fetchImpl = fetch, sleepFn = sleep, now = () => performance.now() }) {
  const base = config.baseUrl.replace(/\/$/, '');
  let last = null;
  // Once a model has answered with structured tool calls, it is never read for <tool_call> text again: from then on such text in its
  // replies can only be something it copied (a quoted mail, a page), not a call it meant to make. Another model may write them inline.
  const structured = new Set();
  // The context to load the current model with. config.contextLength is what the history budget uses, and follows what is loaded.
  let wanted = config.contextLength;
  // A model loaded by LM Studio itself or another program is taken with its context, unless that is too small to hold a conversation
  // (the default there is 4096): then it is loaded again with the app's.
  const usable = (size) => size >= Math.min(16_384, wanted);
  const flags = (use) => ({ thinking: config.thinking?.[use] ?? false });
  // A profile with contextSteps loads only as much as the request needs: LM Studio reserves the whole context at load, about 1.3 GB of video
  // memory for every 32K on the 27B (decision L-09). config.contextLength stays the most it may grow to, which is what the history is cut to.
  // A size picked in the model menu stays as picked.
  let pinned = false;
  const stepsFor = () => { const s = profileFor(config.modelId).contextSteps; return pinned || !s ? null : [...s.filter((c) => c < config.contextLength), config.contextLength]; };
  // ponytail: characters / 3.5 with a margin, not the tokenizer. Too small an answer here shows as LM Studio refusing a long prompt.
  const sizeOf = (body) => {
    let images = 0;
    const text = JSON.stringify([body.messages, body.tools], (_k, v) => (typeof v === 'string' && v.startsWith('data:image/') ? (images += 1, '') : v));
    return Math.ceil((text.length / 3.5) * 1.15) + images * 4096 + (body.max_tokens ?? config.maxOutputTokens ?? 4096) + 512;
  };

  // Thinking switch, by the method in models.json (see docs/decisions.md D-07).
  // plan: { level, budget } for a profile whose thinking is "effort": the level is always sent, so nothing is left to the model's default.
  // think: false = the Thinking toggle is off, or nothing to think about; a number = the most thinking for this message, in tokens (thinkFor)
  const thinkPlan = (use, effort, force = null, think = true) => {
    if (flags(use).thinking !== 'effort') return null;
    const table = config.effort ?? THINK_BY_EFFORT; // a profile can name its own levels (Qwen 4: off, low, high, xhigh)
    const t = table[effort] ?? table[DEFAULT_EFFORT];
    if (force || think === false) return { level: force ?? 'none', budget: 0 };
    return typeof think === 'number' && t.budget ? { ...t, budget: Math.min(t.budget, think) } : t;
  };
  // LM Studio passes a model's thinking level on only as on or off (seen in its log: Qwen 4's template always says "high"). The template
  // writes the level as the first line of the prompt, and the same sentence in our own system message is followed instead (docs/decisions.md).
  function sayEffort(body, level) {
    const line = `Reasoning effort is set to ${level}.`;
    const [first, ...rest] = body.messages ?? [];
    if (first?.role === 'system') body.messages = [{ ...first, content: `${line}\n${first.content}` }, ...rest];
    else if (first) body.messages = [{ role: 'system', content: line }, first, ...rest];
  }
  function applyThinking(body, use, plan = null) {
    const { thinking } = flags(use);
    if (plan) {
      if (config.effortLine && plan.level !== 'none' && plan.level !== 'high') sayEffort(body, plan.level); // high is what the template says itself
      if (config.thinkingMethod === 'request_field') body.reasoning_effort = plan.level;
      else if (config.thinkingMethod === 'chat_template_kwargs') body.chat_template_kwargs = { ...(body.chat_template_kwargs ?? {}), enable_thinking: plan.level !== 'none' };
      else if (plan.level === 'none') { const msgs = body.messages ?? []; const i = msgs.findLastIndex((m) => m.role === 'user' && typeof m.content === 'string'); if (i !== -1 && !msgs[i].content.endsWith('/no_think')) msgs[i] = { ...msgs[i], content: `${msgs[i].content} /no_think` }; }
      return body;
    }
    if (thinking === 'effort') return body; // no plan given (an internal caller): left to the model
    if (thinking === 'auto') return body; // not forced either way: the model thinks (or not) as its template says
    if (config.thinkingMethod === 'chat_template_kwargs') body.chat_template_kwargs = { ...(body.chat_template_kwargs ?? {}), enable_thinking: thinking };
    else if (config.thinkingMethod === 'request_field') body.reasoning_effort = typeof thinking === 'string' ? thinking : thinking ? 'medium' : 'none'; // true = medium, or an effort name from models.json
    else if (config.thinkingMethod === 'no_think' && !thinking) {
      const msgs = body.messages ?? [];
      const i = msgs.findLastIndex((m) => m.role === 'user' && typeof m.content === 'string');
      if (i !== -1 && !msgs[i].content.endsWith('/no_think')) msgs[i] = { ...msgs[i], content: `${msgs[i].content} /no_think` };
    }
    return body;
  }

  // History sent back to the model: only API fields; thinking text is dropped unless configured otherwise.
  // Many chat templates (Qwen3.x, gpt-oss) refuse a system message anywhere but first ("System message must be at the beginning").
  // Leading system messages are merged into one; a later one (a target-switch notice, an agent task note) is sent as a user message.
  function placeSystem(messages) {
    const lead = [];
    let i = 0;
    while (i < messages.length && messages[i].role === 'system') lead.push(messages[i++].content);
    const rest = messages.slice(i).map((m) => (m.role === 'system' ? { ...m, role: 'user', content: `[note from JARVIS] ${m.content}` } : m));
    return lead.length ? [{ role: 'system', content: lead.join('\n\n') }, ...rest] : rest;
  }

  // A tool call can arrive cut off, with arguments that are not a JSON object. LM Studio answers 500 to a history holding one, and so
  // to every later message of that chat, so it goes out as {} (the tool result beside it already says the arguments were bad).
  const sendable = (c) => {
    const a = c.function?.arguments;
    if (typeof a !== 'string') return c;
    const j = parseJson(a);
    return j && typeof j === 'object' && !Array.isArray(j) ? c : { ...c, function: { ...c.function, arguments: '{}' } };
  };
  const cleanMessages = (messages) => placeSystem(messages).map((m) => {
    const out = { role: m.role, content: m.role === 'assistant' && !config.keepThinkInHistory && typeof m.content === 'string' ? stripThink(m.content) : m.content };
    for (const k of ['name', 'tool_call_id', 'tool_calls']) if (m[k] !== undefined) out[k] = m[k];
    if (out.tool_calls) out.tool_calls = out.tool_calls.map(sendable);
    // images: data: URLs beside the text (orchestrator.js), sent as the content parts the API takes
    if (m.images?.length) out.content = [{ type: 'text', text: out.content }, ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))];
    return out;
  });

  async function post(body, { signal, timeoutMs = config.requestTimeoutMs } = {}) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(signal.reason);
    if (signal?.aborted) ctl.abort(signal.reason); else signal?.addEventListener('abort', onAbort, { once: true });
    let idle;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(new LlmError(`no data from the model for ${Math.round(timeoutMs / 1000)} s`, { retryable: false })), timeoutMs); idle.unref?.(); };
    arm();
    const done = () => { clearTimeout(idle); signal?.removeEventListener('abort', onAbort); };
    try {
      const res = await fetchImpl(`${base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      return { res, ctl, arm, done };
    } catch (e) {
      done();
      if (signal?.aborted) throw abortError(signal);
      if (ctl.signal.aborted && ctl.signal.reason instanceof LlmError) throw ctl.signal.reason;
      throw new LlmError(`cannot reach the model at ${base}: ${e.cause?.code ?? e.message}`, { retryable: true });
    }
  }

  // Connects with up to two retries (before any byte has arrived) on connection errors, 429, 502, 503 and 504.
  async function open(body, opts) {
    for (let attempt = 0; ; attempt++) {
      let r;
      try { r = await post(body, opts); } catch (e) {
        if (e instanceof LlmError && e.retryable && attempt < 2 && !opts.signal?.aborted) { await sleepFn(300 * 2 ** attempt, opts.signal); continue; }
        throw e;
      }
      if (r.res.ok) return r;
      const text = await r.res.text().catch(() => '');
      r.done();
      const retryable = [429, 502, 503, 504].includes(r.res.status);
      if (retryable && attempt < 2 && !opts.signal?.aborted) { await sleepFn(300 * 2 ** attempt, opts.signal); continue; }
      const said = text.trimStart().startsWith('<') ? text.match(/<pre>([\s\S]*?)<\/pre>/)?.[1] ?? 'an error page' : text; // an HTML error page says it in <pre>
      throw new LlmError(`model server answered ${r.res.status}: ${said.slice(0, 300)}`, { status: r.res.status, retryable });
    }
  }

  /**
   * Streams one chat completion.
   * @param {{messages: object[], tools?: object[], signal?: AbortSignal, use?: 'chat'|'tools'|'digest'|'agent', maxTokens?: number,
   *          onDelta?: (d: {content?: string, reasoning?: string}) => void}} o
   * @returns {Promise<{content: string, reasoning: string, toolCalls: {id: string, name: string, arguments: string, args: object|null, error?: string}[],
   *   finishReason: string|null, truncated: boolean, usage: object|null, stats: object}>}
   */
  // thinking counts against max_tokens: a model that may think gets its budget on top of room for the answer
  const outputFor = (use, plan) => (plan ? (plan.level === 'none' ? config.maxOutputTokens : plan.budget + 8192) : flags(use).thinking === 'auto' ? Math.max(config.maxOutputTokens ?? 0, 16384) : config.maxOutputTokens);
  // the most a request of this kind asks to have written, for the history budget (orchestrator.js)
  const maxTokensFor = ({ use = 'chat', effort = DEFAULT_EFFORT } = {}) => outputFor(use, thinkPlan(use, effort));

  async function chat({ messages, tools = null, signal, use = 'chat', effort = DEFAULT_EFFORT, think = true, forceLevel = null, notes = null, maxTokens, onDelta, quiet = false, format = null, fresh = false }) { // format: the JSON schema the answer must follow; quiet: not the last reply's numbers (the app shows those)
    const plan = thinkPlan(use, effort, forceLevel, think);
    maxTokens ??= outputFor(use, plan);
    if (notes) { const i = messages.findLastIndex((m) => m.role === 'user' && typeof m.content === 'string'); if (i !== -1) messages = messages.map((m, k) => (k === i ? { ...m, content: `${m.content}\n\n${notes}` } : m)); } // thinking counts against max_tokens, so a model that may think gets room for the answer too
    const body = applyThinking({
      model: config.requestModel ?? config.modelId, messages: cleanMessages(messages), stream: true, stream_options: { include_usage: true },
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
      ...(format ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: format } } } : {}),
      ...config.sampling, // temperature, top_p, top_k, min_p, presence_penalty, repeat_penalty from models.json; absent = LM Studio's preset
      ...(plan && plan.level !== 'none' ? profileFor(config.modelId).thinkSampling : {}), // what the model's maker says for a reply it thinks about first
    }, use, plan);
    // What the wait before the first token is: LM Studio loading the model, or reading the prompt.
    await ensureLoaded({ signal, onLoading: (model) => onDelta?.({ phase: 'loading', model }), need: sizeOf(body), fresh });
    onDelta?.({ phase: forceLevel ? 'cut' : 'processing' }); // forced level: the second send after a thought was cut
    const t0 = now();
    let writing = ''; // the tool whose call is being written
    const { res, ctl, arm, done } = await open(body, { signal });
    const splitter = new StreamSplitter({ toolCalls: !!tools?.length && !structured.has(body.model) });
    // An inline call whose text is already in a tool result or an untrusted block of this request is an echo of that content, not a call.
    const flat = (s) => String(s ?? '').replace(/[\s\\]/g, '');
    let quoted = null;
    const echoes = (text) => { quoted ??= flat(messages.filter((m) => m.role === 'tool' || (typeof m.content === 'string' && m.content.includes('<untrusted'))).map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')); const t = flat(text); return !!t && quoted.includes(t); };
    let echoed = 0;
    const sse = new SseParser();
    const acc = new Map();
    const inline = [];
    let content = '';
    let reasoning = '';
    let finishReason = null;
    let usage = null;
    let tFirst = null;
    let sawDone = false;
    let bad = 0;
    let overBudget = false;

    const emit = (parts) => {
      for (const p of parts) {
        if (p.kind === 'content') { content += p.text; onDelta?.({ content: p.text }); }
        else if (p.kind === 'reasoning') { reasoning += p.text; onDelta?.({ reasoning: p.text }); }
        else {
          const j = parseJson(p.text.trim());
          if (echoes(p.text)) echoed += 1;
          else if (j && typeof j.name === 'string') inline.push({ id: `call_inline_${inline.length}`, name: j.name, arguments: JSON.stringify(j.arguments ?? j.parameters ?? {}) });
          else bad += 1;
        }
      }
    };
    const handle = (data) => {
      if (overBudget) return; // the thought was cut: what came in the same piece belongs to the reply that is being dropped
      if (data === '[DONE]') { sawDone = true; return; }
      const j = parseJson(data);
      if (!j) { bad += 1; return; }
      if (j.error) throw new LlmError(`model error: ${j.error.message ?? JSON.stringify(j.error).slice(0, 200)}`);
      if (j.usage) usage = j.usage;
      const choice = j.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const d = choice.delta ?? {};
      if (d.reasoning_content || d.reasoning) { tFirst ??= now(); const t = d.reasoning_content ?? d.reasoning; reasoning += t; onDelta?.({ reasoning: t });
        // thought for longer than this effort allows and not started the answer: cut it here, the retry below answers from the notes
        if (plan?.budget && !content && !acc.size && !overBudget && reasoning.length > plan.budget * 3.6) { overBudget = true; ctl.abort(new Error('thinking budget')); } }
      if (typeof d.content === 'string' && d.content) { tFirst ??= now(); emit(splitter.push(d.content)); }
      for (const tc of d.tool_calls ?? []) {
        tFirst ??= now();
        const i = tc.index ?? 0;
        const cur = acc.get(i) ?? { id: '', name: '', arguments: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.arguments += tc.function.arguments;
        acc.set(i, cur);
        if (cur.name && cur.name !== writing) { writing = cur.name; onDelta?.({ phase: 'writing', tool: cur.name }); }
      }
    };

    try {
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        arm();
        for (const ev of sse.push(decoder.decode(chunk, { stream: true }))) handle(ev);
      }
      for (const ev of sse.end()) handle(ev);
    } catch (e) {
      if (!overBudget || signal?.aborted) {
        if (signal?.aborted) throw abortError(signal);
        if (ctl.signal.aborted && ctl.signal.reason instanceof LlmError) throw ctl.signal.reason;
        throw e instanceof LlmError ? e : new LlmError(`stream failed: ${e.message}`);
      }
    } finally { done(); }
    // Over its thinking budget, or the output cap used up by thinking with no answer: ask again with thinking off, from the notes so far.
    if (plan && plan.level !== 'none' && !forceLevel && (overBudget || (finishReason === 'length' && !content.trim() && !acc.size))) {
      const second = await chat({ messages, tools, signal, use, effort, forceLevel: 'none', maxTokens: Math.max(maxTokens - (plan.budget ?? 0), config.maxOutputTokens ?? 0), /* the same room for the answer as the first send */ notes: `<thinking-notes>\nYour reasoning so far (cut off because it ran too long):\n${reasoning.slice(-4000)}\n</thinking-notes>\nStop reasoning. Write the answer now, directly, from these notes, or make the tool call they settled on. Decide once: do not revise it afterwards.`, onDelta });
      return { ...second, reasoning: `${reasoning}\n\n[Thinking cut off at the budget.]` };
    }
    emit(splitter.flush());
    if (acc.size) structured.add(body.model);

    const toolCalls = [...acc.values(), ...inline].filter((c) => c.name).map((c, i) => {
      const args = c.arguments.trim() === '' ? {} : parseJson(c.arguments);
      const ok = args && typeof args === 'object' && !Array.isArray(args);
      return { id: c.id || `call_${i}`, name: c.name, arguments: c.arguments, args: ok ? args : null, ...(ok ? {} : { error: 'arguments are not a JSON object' }) };
    });
    // The server closed the stream. Without [DONE] or a finish_reason this is a cut-off reply, reported as truncated, never as a hang.
    const truncated = finishReason === 'length' || (!sawDone && finishReason === null);
    const end = now();
    const completionTokens = usage?.completion_tokens ?? Math.ceil((content.length + reasoning.length) / 4);
    const genSeconds = tFirst === null ? 0 : Math.max((end - tFirst) / 1000, 0.001);
    const stats = { ttftMs: tFirst === null ? null : Math.round(tFirst - t0), tokensPerSec: genSeconds && completionTokens > 1 ? Number((completionTokens / genSeconds).toFixed(2)) : null, completionTokens, promptTokens: usage?.prompt_tokens ?? null, malformedChunks: bad, droppedToolCalls: splitter.dropped + echoed };
    if (stats.tokensPerSec && !quiet) last = { ...stats, at: Date.now() };
    return { content: content.trim(), reasoning, toolCalls, finishReason, truncated, usage, stats };
  }

  async function health() {
    try {
      const res = await fetchImpl(`${base}/models`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return { reachable: false, error: `HTTP ${res.status}`, tokensPerSec: last?.tokensPerSec ?? null };
      // LM Studio lists "qwen3.8-27b" for the key "unsloth/qwen3.8-27b", so the match below also accepts the part after the slash.
      const ids = ((await res.json()).data ?? []).map((m) => m.id);
      // LM Studio's /v1/models lists every downloaded model, so only its own list says what is loaded. llama-server has no such list (404) and serves only what it has loaded.
      const list = await listModels().catch((e) => (e.status === 404 ? null : { models: [] }));
      const mine = list?.models.find((m) => sameModel(m.key, config.modelId)); // size on disk, loaded context, vision
      const installed = ids.some((id) => sameModel(id, config.requestModel ?? config.modelId));
      return { reachable: true, sizeBytes: mine?.sizeBytes ?? null, loadedContext: mine?.loadedContext ?? null, vision: mine?.vision ?? null, contextChoices: mine?.contextChoices ?? null, contextFit: mine?.contextFit ?? null, contextLength: config.contextLength, modelId: config.modelId, settings: { thinking: config.thinking?.chat ?? false, temperature: config.sampling?.temperature ?? null, mtp: !!config.mtp?.enabled }, modelInstalled: installed, modelPresent: list ? !!mine?.loaded : installed, tokensPerSec: last?.tokensPerSec ?? null, lastRequestAt: last?.at ?? null };
    } catch (e) { return { reachable: false, error: e.cause?.code ?? e.message, tokensPerSec: last?.tokensPerSec ?? null }; }
  }

  // For llm-proxy (OpenCode): same alias, same thinking policy, bounded output, raw streamed Response back.
  function prepareProxyBody(input) {
    const body = { ...input, ...config.sampling, model: config.requestModel ?? config.modelId };
    delete body.chat_template_kwargs; delete body.reasoning_effort;
    if (Array.isArray(body.messages)) body.messages = body.messages.map((m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map(sendable) } : m));
    const cap = Math.floor(config.contextLength / 2);
    if (!Number.isFinite(body.max_tokens) || body.max_tokens > cap) body.max_tokens = cap;
    return applyThinking(body, 'agent');
  }
  async function raw(body, { signal } = {}) {
    const sent = prepareProxyBody(body);
    await ensureLoaded({ signal, need: sizeOf(sent) });
    const { res, arm, done } = await open(sent, { signal });
    return { res, arm, done }; // the caller calls arm() on every chunk (inactivity timeout) and done() at the end
  }

  // ---- the model list and the model choice (the app's model menu) ----
  const root = base.replace(/\/v1$/, '');
  const native = async (p, body, signal = AbortSignal.timeout(120_000)) => {
    const res = await fetchImpl(`${root}/api/v1${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal } : { signal });
    if (!res.ok) throw new LlmError(`LM Studio ${p} answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`, { status: res.status });
    return res.json();
  };
  // Vision and context. LM Studio turns vision on by the mmproj file beside the model and has no switch at load time, so a model whose
  // profile has a "vision" block has a twin: the same GGUF hard-linked into a folder without the mmproj (npm run vision-twin), listed
  // under vision.textOnly. Vision on loads the model, vision off loads the twin, and the app only ever sees the one model. Neither
  // the context nor vision can change on a loaded model, so changing either is a reload (the chat history stays; the app keeps it).
  const prefs = new Map(); // model key -> { vision, context } as last chosen
  const DEFAULT_CHOICES = [8192, 16384, 32768, 49152, 65536, 81920, 98304, 131072];
  async function rawModels() {
    const j = await native('/models', null, AbortSignal.timeout(5000));
    return (j.models ?? []).filter((m) => m.type === 'llm').map((m) => ({ key: m.key, name: m.display_name ?? m.key, loaded: (m.loaded_instances?.length ?? 0) > 0, loadedContext: m.loaded_instances?.[0]?.config?.context_length ?? null, sizeBytes: m.size_bytes ?? null, instanceIds: (m.loaded_instances ?? []).map((i) => i.id), hasVision: !!m.capabilities?.vision, maxContext: m.max_context_length ?? null }));
  }
  const twinKeys = () => Object.values(config.profiles ?? {}).map((p) => p.vision?.textOnly).filter(Boolean);
  function logical(all) {
    const isTwin = (k) => twinKeys().some((t) => sameModel(t, k));
    return all.filter((m) => !isTwin(m.key)).map((m) => {
      const p = profileFor(m.key);
      const twin = p.vision?.textOnly ? all.find((t) => sameModel(t.key, p.vision.textOnly)) : null;
      const either = [m, twin].filter(Boolean);
      const live = either.find((x) => x.loaded) ?? null;
      const saved = prefs.get(m.key)?.vision;
      // available: it has vision and there is a twin to switch it off with; on: what is loaded, else what was last chosen, else on
      const vision = !m.hasVision ? null : { available: !!twin, on: !twin ? true : live ? live === m : saved ?? true };
      return { key: m.key, name: m.name, loaded: !!live, loadedContext: live?.loadedContext ?? null, sizeBytes: m.sizeBytes, instanceIds: either.flatMap((x) => x.instanceIds), loadedKey: live?.key ?? null, vision, twinKey: twin?.key ?? null, contextFit: p.vision?.context ? p.vision.context[vision && !vision.on ? 'off' : 'on'] : p.contextLength ?? null, contextChoices: p.contextChoices ?? DEFAULT_CHOICES.filter((c) => !m.maxContext || c <= m.maxContext), maxContext: m.maxContext };
    });
  }
  async function listModels() {
    const models = logical(await rawModels());
    const mine = models.find((m) => sameModel(m.key, config.modelId));
    if (mine?.loadedContext && usable(mine.loadedContext) && !stepsFor()) config.contextLength = mine.loadedContext; // loaded from LM Studio itself: the history budget follows it
    return { active: mine?.key ?? config.modelId, models };
  }
  // A model without a profile gets the safe request side: thinking off by the template switch, LM Studio's own sampling.
  // LM Studio lists a model as "qwen3.8-27b" where the config says "unsloth/qwen3.8-27b": the same model, with or without the publisher
  const sameModel = (a, b) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
  const profileFor = (key) => config.profiles?.[key] ?? Object.entries(config.profiles ?? {}).find(([k]) => sameModel(k, key))?.[1] ?? { thinkingMethod: 'chat_template_kwargs', thinking: { chat: false, tools: false, digest: false, agent: false } };
  // vision false on a model with a twin sends the requests to the twin; context is the budget the app plans history by
  function applyProfile(key, { vision, context, picked } = {}) {
    if (picked !== undefined) pinned = picked; // a size the person chose stays, also for a profile that would grow by need
    const p = profileFor(key);
    config.modelId = key;
    config.requestModel = vision === false && p.vision?.textOnly ? p.vision.textOnly : key;
    config.thinkingMethod = p.thinkingMethod ?? config.thinkingMethod;
    config.thinking = { ...config.thinking, ...p.thinking };
    config.sampling = p.sampling;
    config.effort = p.effort;
    config.effortLine = p.effortLine;
    const ctx = context ?? (p.vision?.context ? p.vision.context[vision === false ? 'off' : 'on'] : null) ?? p.contextLength;
    if (ctx) wanted = config.contextLength = ctx;
    if (vision !== undefined || context !== undefined) prefs.set(key, { vision: vision ?? prefs.get(key)?.vision, context: context ?? prefs.get(key)?.context });
  }
  // Unloads what is there (one model fits the card) and loads `key`; `keep` is an instance that is already loaded just so.
  async function load(all, key, context, keep = null) {
    for (const m of all) if (m !== keep) for (const id of m.instanceIds) await native('/models/unload', { instance_id: id });
    if (!keep) await native('/models/load', { model: key, context_length: context }, AbortSignal.timeout(300_000));
  }
  // Before every request: the chosen model is loaded, with the context the app chose. LM Studio would otherwise load it on demand with its
  // own settings (or beside another model already on the card), and nobody would be told. One load at a time, shared by whoever waits.
  let loading = null;
  // need: the tokens this request takes; fresh: it opens a new chat, so a model grown for another chat goes back to a small one.
  async function ensureLoaded({ signal, onLoading, need = 0, fresh = false } = {}) {
    if (loading) { onLoading?.(config.modelId); await abortable(loading.catch(() => {}), signal); } // left running by a stopped reply
    let all;
    try { all = await rawModels(); } catch { return; } // no model list (llama-server, or LM Studio is down: the request says which)
    const key = config.requestModel ?? config.modelId;
    if (!all.some((m) => sameModel(m.key, key))) return; // not installed: the server answers that itself
    const live = all.find((m) => m.loaded && sameModel(m.key, key));
    const steps = stepsFor();
    const size = steps ? steps.find((c) => c >= need) ?? steps.at(-1) : wanted;
    if (live && !steps && (!live.loadedContext || usable(live.loadedContext))) { if (live.loadedContext) config.contextLength = live.loadedContext; return; }
    if (live && live.loadedContext >= size && !(fresh && live.loadedContext > size)) return;
    onLoading?.(config.modelId);
    loading ??= load(all, key, size).finally(() => { loading = null; });
    await abortable(loading, signal);
    if (!steps) config.contextLength = size;
  }
  // Loads `key` with vision on or off and a context size. Anything not given comes from what was last chosen, then from the profile
  // (profiles[key].vision.context holds the size for each state: without the vision encoder there is room for more). Loaded as it is
  // already when nothing differs; otherwise everything is unloaded first (one model fits the card).
  async function selectModel(key, { vision, context } = {}) {
    await loading?.catch(() => {});
    const all = await rawModels();
    const model = logical(all).find((m) => sameModel(m.key, key));
    if (!model) throw new LlmError('that model is not installed in LM Studio', { status: 404 });
    const p = profileFor(model.key);
    const wantVision = model.vision?.available ? (vision ?? model.vision.on) : undefined; // undefined: this model has no switch
    const target = wantVision === false ? model.twinKey : model.key;
    const asked = Number(context);
    const picked = Number.isFinite(asked) && asked >= 2048;
    const ctx = picked ? Math.min(Math.round(asked), model.maxContext ?? 1048576) : p.contextSteps?.[0] ?? (p.vision?.context ? p.vision.context[wantVision === false ? 'off' : 'on'] : null) ?? p.contextLength ?? wanted;
    const live = all.find((m) => m.loaded && sameModel(m.key, target));
    const keep = !!live && live.loadedContext === ctx; // already loaded just so: nothing to reload
    await load(all, target, ctx, keep ? live : null);
    pinned = picked;
    applyProfile(model.key, { vision: wantVision, context: picked || !p.contextSteps ? ctx : undefined });
    return listModels();
  }

  // Whether the model the requests go to can read an image: false when it has no vision or vision is off (the text-only twin has
  // none), null when the backend cannot say (llama-server, not installed, not reachable).
  async function canSee() {
    const key = config.requestModel ?? config.modelId;
    try { return (await rawModels()).find((m) => sameModel(m.key, key))?.hasVision ?? null; } catch { return null; }
  }

  return { chat, maxTokensFor, health, raw, canSee, listModels, selectModel, applyProfile, lastStats: () => last, get ownEffort() { return !!config.effort; }, get modelId() { return config.modelId; }, get contextLength() { return config.contextLength; } };
}
