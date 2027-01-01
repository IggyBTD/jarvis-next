// THE chokepoint. Every tool call goes  tool-router -> policy -> gate -> audit -> agent  and nothing else reaches an agent
// (only this file imports agent-client; scripts/check-chokepoint.js and a test enforce it). The router validates the call
// against the contract, refuses any attempt to name a target, binds the target the turn started with, asks policy, asks the
// gate when needed, writes the audit lines and returns a size-bounded, target-tagged, untrusted-wrapped result.
import { switchedOff } from '../../shared/computer-switch.js';
import { validate } from '../../shared/schema.js';
import { wrapUntrusted, clip } from '../../shared/util.js';
import { createAgentClient, AgentUnreachable } from './agent-client.js';
import { selectTools, allCategories } from './tool-select.js';
import { askWhenTainted } from './taint.js';
import { noBlocks } from '../memory/text.js';
import { describeCall } from '../../shared/steps.js';
import { replyRequest } from '../../shared/opencode-routes.js';

const NAME_RE = /^[a-z][a-z0-9_]{1,48}$/;
const FORBIDDEN_KEYS = /^(target|targets|host|hostname|machine|machineid|computer|device_target)$/i;
const MAX_RESULT_CHARS = 6000;
export const safeName = (n) => String(n ?? '').replace(/[^\w.-]/g, '_').slice(0, 64) || 'unnamed';

// declared: the parameters of the tool's own schema. A `host` among them is what the tool is about (the address ping asks), not a computer to run on.
function hasForbiddenKey(v, declared = {}, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 4) return false;
  return Object.keys(v).some((k) => (FORBIDDEN_KEYS.test(k) && !(k === 'host' && Object.hasOwn(declared, k))) || hasForbiddenKey(v[k], {}, depth + 1));
}
const brief = (args) => clip(Object.entries(args ?? {}).map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(clip(v, 80)) : JSON.stringify(v)}`).join(', '), 200);
const toolFn = (d) => ({ type: 'function', function: { name: d.name, description: d.description, parameters: d.params } });

// ---- what the server itself does on a machine, outside the model's tool calls -------------------------------------------------
// One narrow call per purpose (F1-4): the coding-agent tasks, the permission bridge, the person's browser view, the project panel and
// the audit anchors. The raw handles stay in this file; scripts/check-chokepoint.js fails for any other file that touches them. A call
// that changes something runs only once its "started" line is in the audit log; stopping work and refusing are done even without one,
// since neither lets anything happen. Reads and what is polled (pictures, state, events) write no line.
export class NotRecorded extends Error {
  constructor(action) { super(`${action} was not done: the audit log could not be written`); this.name = 'NotRecorded'; }
}
const VIEW = { navigate: 'view_navigate', click: 'view_click', type: 'view_type', press: 'view_press', scroll: 'view_scroll', back: 'view_back', forward: 'view_forward', reload: 'view_reload', close: 'view_close', tab: 'view_tab', dialog: 'view_dialog', pick: 'view_pick', copy: 'view_copy', upload: 'view_upload', resume: 'view_resume', stop: 'view_stop', window: 'view_window', lent: 'view_lent', input: 'view_input' };
const QUIET_VIEW = new Set(['scroll', 'input', 'pick', 'copy', 'window', 'lent']); // the mouse and the keys: what the person types is not written down

export function agentOps({ capabilities, audit }) {
  const record = async (action, target, args, { component = 'agent-tasks', source = 'agent', tier = 'T1', outcome = 'started', taskId } = {}) => {
    try { await audit.append({ component, source, target, action, args, tier, decision: 'auto', outcome, taskId }); } catch { throw new NotRecorded(action); }
  };
  const recordIfPossible = (...a) => record(...a).catch(() => {});
  return {
    // the coding agent's work (agent-tasks.js)
    tasks: {
      doc: (target) => capabilities(target).opencode('GET', '/doc'),
      async snapshot(target, { path, taskId }) { await record('git_snapshot', target, { path }, { taskId }); return capabilities(target).call('git_snapshot', { path, name: taskId }); },
      changes: (target, { path, taskId }) => capabilities(target).call('git_changes', { path, name: taskId }),
      async createSession(target, { title, taskId }) { await record('opencode_session', target, { title }, { taskId }); return capabilities(target).opencode('POST', '/session', { title }); },
      // wait: for versions without prompt_async, the answer then comes only when the work is done
      async prompt(target, { sessionID, text, taskId, wait = false, timeoutMs }) {
        await record('opencode_prompt', target, { sessionID, characters: text.length }, { taskId });
        return capabilities(target).opencode('POST', `/session/${sessionID}/${wait ? 'message' : 'prompt_async'}`, { parts: [{ type: 'text', text }] }, wait ? { timeoutMs } : undefined);
      },
      async abortSession(target, { sessionID, taskId }) { await recordIfPossible('opencode_abort', target, { sessionID }, { taskId }); return capabilities(target).opencode('POST', `/session/${sessionID}/abort`, {}); },
      async runClaude(target, { taskId, prompt, mode, folder }) {
        await record('claude_run', target, { mode, characters: prompt.length, ...(folder ? { folder } : {}) }, { taskId });
        return capabilities(target).claude('POST', '/run', { runId: taskId, prompt, mode, ...(folder ? { folder } : {}) });
      },
      async abortClaude(target, { taskId }) { await recordIfPossible('claude_abort', target, {}, { taskId }); return capabilities(target).claude('POST', '/abort', { runId: taskId }); },
    },
    // "Ask about this" (screen-point.js), after the person's own hotkey: start the pointing there, say why not, or bring JARVIS forward
    async screenPoint(target, { say, came } = {}) {
      if (!say && !came) await record('point_at_screen', target, {}, { component: 'screen', source: 'click' });
      return capabilities(target).call('desktop', { do: 'point', ...(say ? { say } : {}), ...(came ? { came: true } : {}) }, { timeoutMs: 5000 });
    },
    // "Show JARVIS a task" (shown-routines.js): the person's own start and stop. The log gets the name and the number of steps, never a step.
    async teach(target, what, name) {
      if (what === 'start') await record('record_task', target, { name }, { component: 'screen', source: 'click' });
      return capabilities(target).call('desktop', { do: 'teach', what }, { timeoutMs: 20_000 });
    },
    taught: (target, name, steps, outcome = 'recorded') => recordIfPossible('record_task', target, { name, steps }, { component: 'screen', source: 'click', outcome }),
    // the permission bridge (opencode-bridge.js), the only place that answers OpenCode
    bridge: {
      doc: (target) => capabilities(target).opencode('GET', '/doc'),
      pending: (target) => capabilities(target).opencode('GET', '/permission'),
      resolvePaths: (target, paths) => capabilities(target).call('resolve_paths', { paths }, { timeoutMs: 5000 }),
      events: (target, onEvent, o) => capabilities(target).events(onEvent, o),
      async reply(target, { routes, permission, answer, taskId }) {
        const req = replyRequest(routes, permission, answer); // throws for anything but once and reject
        await (answer === 'reject' ? recordIfPossible : record)('opencode_permission_reply', target, { id: permission.id, answer }, { component: 'router', taskId });
        return capabilities(target).opencode(req.method, req.path, req.body);
      },
    },
    // the person's own page in the guarded browser (its own context, apart from the model's, F4-3)
    view: {
      stream: (target, { signal }) => capabilities(target).browserStream({ signal }),
      site: (target) => capabilities(target).browser('GET', '/view_site'),
      state: (target) => capabilities(target).browser('GET', '/view_state'),
      screenshot: (target) => capabilities(target).browser('GET', '/view_screenshot'),
      // one thing the person did there. Everything but looking and the mouse and keys is audited; typed text is never logged.
      async act(target, type, args) {
        if (!Object.hasOwn(VIEW, type ?? '')) return { status: 'refused', reason: 'unknown action' };
        const noted = type === 'type' ? { characters: String(args.text ?? '').length } : type === 'upload' ? { files: (args.files ?? []).map((f) => String(f?.name ?? '').slice(0, 100)) } : type === 'dialog' ? { accept: args.accept === true } : args;
        try {
          if (!QUIET_VIEW.has(type)) await record(`view_${type}`, target, noted, { component: 'browser-view', source: 'user', outcome: 'sent' });
          return (await capabilities(target).browser('POST', `/${VIEW[type]}`, args)).json ?? { status: 'error', reason: 'the browser did not answer' };
        } catch (e) { return { status: 'error', reason: e.message }; }
      },
    },
    // the project panel; the machine's agent finds its project folder itself
    project: {
      changes: (target) => capabilities(target).call('project_changes', {}),
      diff: (target, file) => capabilities(target).call('project_diff', { file }),
      async reveal(target) {
        const o = { component: 'project', source: 'user' };
        await record('project_reveal', target, {}, o);
        const r = await capabilities(target).call('project_reveal', {}).catch((e) => ({ ok: false, error: e.message }));
        await recordIfPossible('project_reveal', target, {}, { ...o, outcome: r.ok ? 'ok' : 'error' });
        return r;
      },
    },
    // the head of the audit chain, kept on another machine; the line that says so is part of what is anchored
    anchors: {
      async store(target) {
        if (!audit.head().count) return null;
        await record('audit_anchor', target, {}, { component: 'audit', source: 'server' });
        const h = audit.head();
        return capabilities(target).call('audit_anchor', { count: h.count, hash: h.hash });
      },
      read: (target) => capabilities(target).call('audit_anchors', {}),
    },
  };
}

/**
 * @param {object} o
 * @param {object} o.cfg loaded config
 * @param {object} o.policy from createPolicy
 * @param {object} o.gate from createGate
 * @param {object} o.audit from createAuditLog
 * @param {(machine: string) => string} o.tokens current agent token for a machine
 * @param {Function} [o.sign] the server's signature (shared/server-proof.js); without it the agents refuse coding work, permission answers and terminals
 */
export function createToolRouter({ cfg, policy, gate, audit, tokens, sign = null, fetchImpl = fetch, now = () => Date.now() }) {
  const machines = cfg.machines.machines;
  const agent = createAgentClient({ machines, tokens, sign, fetchImpl });
  const internal = new Map();   // name -> definition (tools that are not in actions.json, plus handlers for internal contract entries)
  const contract = new Map(cfg.actions.actions.map((a) => [a.name, a]));
  const scriptTier = (args) => cfg.scripts.scripts.find((s) => s.name === args?.name)?.tier ?? 'T3';

  // A script that scripts.json marks as computing only, on this machine: it needs no question in a chat that read outside content, and its answer
  // brings nothing in from outside (taint.js). Only the config says so, never the script or what it prints.
  const computesOnly = (name, args, target) => name === 'run_user_script' && cfg.scripts.scripts.some((s) => s.name === args?.name && s.platform === osOf(target) && s.tier === 'T0' && s.computes === true);

  // definition: { name, description, category, tier | tierOf(args), params, handler(args, ctx), alwaysOn?, dryRun?(args), available?() }
  // dryRun: what the approval card shows under "What it would do"; it may ask the service what an id stands for, and must change nothing
  // available: false while the service behind the tool is not connected; it is then not offered to the model (a short list keeps it sharp)
  function register(def) {
    if (!NAME_RE.test(def.name) && !/^browser_[a-z_]+$/.test(def.name)) throw new Error(`bad tool name ${def.name}`);
    internal.set(def.name, def);
  }

  const osOf = (target) => machines[target].os;
  const offerable = (a, os) => a.enabled && !a.system && a.platforms.includes(os) && !switchedOff(cfg, a, os) && (!a.internal || (internal.has(a.name) && internal.get(a.name).available?.() !== false));

  function lookup(name, target) {
    const os = osOf(target);
    const c = contract.get(name);
    if (c) {
      if (!c.enabled || !c.platforms.includes(os) || c.system || switchedOff(cfg, c, os)) return null; // system actions are for the server's own use (tasks), never for the model
      if (c.internal) {
        const h = internal.get(name);
        return h ? { ...h, kind: 'internal', tier: h.tier ?? c.tier, params: c.params, description: c.description, category: c.category, maxResultChars: c.maxResultChars } : null;
      }
      return { name, kind: 'agent', tier: c.tier, tierOf: name === 'run_user_script' ? scriptTier : null, params: c.params, description: c.description, category: c.category, timeoutMs: c.timeoutMs, maxResultChars: c.maxResultChars };
    }
    const h = internal.get(name);
    return h && !contract.has(name) ? { ...h, kind: 'internal', tier: h.tier ?? 'T1' } : null;
  }

  const browserDefs = () => [...internal.values()].filter((d) => !contract.has(d.name) && !d.modelHidden && d.category === 'browser');

  // Tools for one model request. kept: the chat's own list (tool-select.js), one per machine, changed in place. The two always-on tools stand
  // first and do not count.
  function toolDefs(target, { text = '', recent = [], unlocked = new Set(), max = cfg.actions.maxToolsPerRequest, kept = {}, turn = 0, hold = [] } = {}) {
    const os = osOf(target);
    // one line for each script, name(needed, optional?): what it does. The same text on every request, or the prompt would be read again (L-08)
    const apps = Object.entries(cfg.apps ?? {}).filter(([, a]) => a[os]).map(([n]) => n).join(', ');
    const scripts = cfg.scripts.scripts.filter((s) => s.platform === os).map((s) => `${s.name}(${Object.keys(s.params.properties ?? {}).map((k) => (s.params.required?.includes(k) ? k : `${k}?`)).join(', ')}): ${s.description ?? ''}`).join('\n');
    // a tool of the server's may add to its own description and name words that bring its group (run_shown: the saved tasks' names)
    const regDefs = cfg.actions.actions.filter((a) => offerable(a, os))
      .map((a) => { const h = a.internal ? internal.get(a.name) : null; return h?.named ? { ...a, description: `${a.description} Saved: ${h.named().map((n) => JSON.stringify(n)).join(', ')}.`, named: h.named() } : a; })
      .map((a) => (a.name === 'run_user_script' && scripts ? { ...a, description: `${a.description} They are ready-made and exact: when one fits, run it instead of working the answer out yourself. args is a JSON object written as text. Listed now:\n${scripts}` } : a.name === 'open_app' && apps ? { ...a, description: `${a.description} Known by name: ${apps}. Any other app that is installed works by its name in the Start menu or Applications.` } : { ...a }));
    const { tools, categories } = selectTools({ defs: [...regDefs, ...browserDefs()], text, recent, unlocked, max, kept: kept[target] ??= {}, turn, hold });
    const always = [...internal.values()].filter((d) => !contract.has(d.name) && !d.modelHidden && d.alwaysOn && d.available?.() !== false);
    const list = [...always, listCategoriesDef, ...tools];
    return { tools: list.map(toolFn), names: list.map((d) => d.name), registryCount: tools.filter((d) => d.category !== 'browser').length, categories };
  }

  const listCategoriesDef = {
    name: 'list_action_categories', category: 'meta', tier: 'T0', kind: 'internal',
    description: 'List the groups of actions available on the active computer. Pass a category to make its actions available for the rest of this conversation.',
    params: { type: 'object', properties: { category: { type: 'string', maxLength: 40 } }, required: [], additionalProperties: false },
    handler(args, ctx) {
      const os = osOf(ctx.target);
      const defs = [...cfg.actions.actions.filter((a) => offerable(a, os)), ...browserDefs()];
      const cats = allCategories(defs);
      if (args.category) {
        if (!cats.includes(args.category)) return { error: `unknown category. Available: ${cats.join(', ')}` };
        ctx.conversation?.unlocked?.add(args.category);
        return { unlocked: args.category, actions: defs.filter((a) => a.category === args.category).map((a) => a.name) };
      }
      return { categories: cats.map((c) => ({ category: c, actions: defs.filter((a) => a.category === c).length })), unlocked: [...(ctx.conversation?.unlocked ?? [])] };
    },
  };

  const envelope = (ok, target, name, content, extra = {}) => ({ ok, target, name, content, ...extra });
  const tag = (target) => machines[target].label;

  // A chat whose only outside content is web pages the model opened itself, in a mode the person chose to have everything but T3 run: there the
  // browser may be used without asking at every click (the browser itself still asks before anything is sent, paid or deleted). Once mail,
  // files or anything else of the person's was read, or in the other modes, every step on a page asks (docs/security/taint-design.md).
  const pages = new WeakMap(); // conversation -> the page his own browser showed it last
  const webOnly = (ctx) => ctx.taintWeb === true && (ctx.source ?? 'user') === 'user' && policy.wide?.() === true;

  // ---- the call ---------------------------------------------------------------------------------------------------------
  async function invoke(call, ctx) {
    const started = now();
    const target = ctx.target;
    const source = ctx.source ?? 'user';
    const name = safeName(call.name);
    if (!machines[target]) return envelope(false, target, name, `Unknown target "${target}".`);
    const base = { component: 'router', target, source, taskId: ctx.taskId };
    let args = call.args;
    if (args === undefined) { try { args = call.arguments ? JSON.parse(call.arguments) : {}; } catch { args = null; } }
    let tier = null;

    const refuse = async (reason, decision = 'deny', extra = {}) => {
      await audit.append({ ...base, action: name, args: args && typeof args === 'object' ? args : { unreadable: `${String(call.arguments ?? '').length} characters` }, /* cut-off arguments have no keys to redact by */ tier, decision, outcome: 'refused', reason, durationMs: now() - started }).catch(() => {}); // a refusal stands even if it cannot be written down
      return envelope(false, target, name, `[${tag(target)}] ${name} was not run: ${reason}`, { refused: true, ...extra });
    };

    if (!args || typeof args !== 'object' || Array.isArray(args)) return refuse('the arguments must be a JSON object', 'invalid');
    if (!NAME_RE.test(String(call.name ?? '')) && !/^browser_[a-z_]+$/.test(String(call.name ?? ''))) return refuse('unknown tool', 'invalid');
    // ctx.offered: the tools the model was given in this request (the chat loop). A name it was not given is unknown to it, whatever
    // the registry holds, so an injected tool name cannot reach a tool that selection kept out.
    if (ctx.offered && !ctx.offered.has(call.name)) return refuse(`unknown or unavailable tool "${name}" on ${tag(target)}`, 'invalid');
    const def = call.name === 'list_action_categories' ? listCategoriesDef : lookup(call.name, target);
    if (!def) return refuse(`unknown or unavailable tool "${name}" on ${tag(target)}`, 'invalid');
    if (hasForbiddenKey(args, def.params?.properties)) return refuse('arguments named target, host or machine are not accepted: only the user chooses the computer', 'invalid');
    const bad = validate(def.params, args);
    if (bad.length) return refuse(`bad arguments: ${bad.join('; ')}`, 'invalid');

    tier = def.tierOf ? def.tierOf(args) : def.tier;
    // A chat that has read outside content (ctx.tainted, server/core/taint.js) asks before calls that can carry data out, and the card
    // then shows the arguments whole (brief() clips them, which would hide the data being sent).
    // A step in the tab the person lent is left to the browser helper, which sees the page: it lets him look around and asks for all else, in every
    // mode and with the picture (docs/security/taint-design.md). words: whether his own words may go to that site unasked, which is not so once
    // the chat holds anything private from somewhere else.
    const inLent = def.lent && ['user', 'voice'].includes(source) ? await def.lent(args, { caps: toolCaps(def, target, ctx) }).catch(() => null) : null;
    const lent = inLent ? { tab: inLent.tab, words: !ctx.tainted || ctx.taintWeb === true || ctx.taintLent === inLent.site } : null;
    const taintAsk = ctx.tainted && !lent ? askWhenTainted(call.name, args, { computes: computesOnly(call.name, args, target), found: def.found?.(ctx.conversation) ?? null, allowDomains: cfg.policy?.browser?.allowDomains ?? [], webOnly: webOnly(ctx), memory: ctx.holdsMemory === true, page: ['user', 'voice'].includes(source) ? pages.get(ctx.conversation) ?? null : null, said: ['user', 'voice'].includes(source) ? (ctx.conversation?.messages ?? []).filter((m) => m.role === 'user').slice(-3).map((m) => noBlocks(m.content)).join('\n') : '' }) : null;
    const verdict = policy.decide({ name: call.name, tier, source, job: ctx.job, taintAsk });
    // a tool with a preview says in words what it does; the arguments themselves are on the card in full either way
    const summary = taintAsk ? `${call.name} on ${tag(target)}. ${taintAsk.reason}\n${taintAsk.show}` : def.dryRun ? `${describeCall(call.name, args).doing}.` : `${call.name} on ${tag(target)}${Object.keys(args).length ? ` (${brief(args)})` : ''}`;

    let how = 'auto';
    if (verdict.mode === 'deny' && !verdict.queueable) return refuse(verdict.reason, 'deny');
    if (verdict.mode === 'deny' && verdict.queueable) {
      const q = await gate.requestApproval({ action: call.name, args, tier, target, source, taskId: ctx.taskId, summary, queueable: true });
      return envelope(false, target, name, `[${tag(target)}] ${name} needs approval and nobody is here to give it. It was queued; the user will see it when they connect.`, { queued: true, requestId: q.id });
    }
    if (verdict.mode === 'ask') {
      let dryRun = null;
      try { dryRun = def.dryRun ? await Promise.race([def.dryRun(args), new Promise((_, no) => { setTimeout(() => no(new Error('no answer in time')), 10_000).unref(); })]).catch((e) => ({ note: `This could not be looked up first: ${clip(e.message, 200)}` })) : def.kind === 'agent' ? (await agent.call(target, call.name, args, { dryRun: true, signal: ctx.signal, timeoutMs: 8000 })).data ?? null : null; } catch { /* the preview is a courtesy */ }
      const answer = await gate.requestApproval({ action: call.name, args, tier, target, source, taskId: ctx.taskId, summary, why: taintAsk?.reason, dryRun, signal: ctx.signal }); // Stop takes the question back
      if (!answer.approved) {
        await audit.append({ ...base, action: call.name, args, tier, decision: answer.decision, outcome: 'not_run', reason: answer.reason, durationMs: now() - started }).catch(() => {});
        return envelope(false, target, name, `[${tag(target)}] The user did not approve ${call.name} (${answer.decision}). Do not retry it or look for a way around it.`, { denied: true });
      }
      how = 'approved';
    }
    return execute({ def, name: call.name, args, tier, how, ctx: { ...ctx, lent }, started, base });
  }

  async function execute({ def, name, args, tier, how, ctx, started, base }) {
    const target = ctx.target;
    if (ctx.signal?.aborted) { // Stop came between the yes and here
      await audit.append({ ...base, action: name, args, tier, decision: how, outcome: 'not_run', reason: 'stopped', durationMs: now() - started }).catch(() => {});
      return envelope(false, target, name, `[${tag(target)}] ${name} was not run: the user pressed Stop.`, { refused: true });
    }
    // a T2 or T3 action runs only once the audit log holds the line saying it started, from the queue too: no line, no action (F1-5)
    if (tier === 'T2' || tier === 'T3') {
      try { await audit.append({ ...base, action: name, args, tier, decision: how, outcome: 'started' }); } catch { return envelope(false, target, name, `[${tag(target)}] ${name} was not run: the audit log could not be written, and a ${tier} action never runs unrecorded.`, { refused: true }); }
    }
    let data;
    let ok = true;
    let error = null;
    let own = null;
    try {
      if (def.kind === 'agent') {
        const r = await agent.call(target, name, args, { signal: ctx.signal, timeoutMs: def.timeoutMs ?? 60_000 });
        ok = !!r.ok;
        data = r.data;
        error = r.error ?? null;
      } else {
        const caps = toolCaps(def, target, ctx);
        // runsUnasked: whether a T2 step inside a tool (the first typing on a site) runs in this mode, by the same rules as a T2 tool
        const runsUnasked = (step, t) => policy.decide({ name: step, tier: t, source: ctx.source ?? 'user', job: ctx.job, taintAsk: ctx.tainted ? { reason: 'the chat has read outside content' } : null }).mode === 'auto';
        data = await def.handler(args, { ...ctx, caps, runsUnasked, escalate: (req) => gate.requestApproval({ target, source: ctx.source, taskId: ctx.taskId, signal: ctx.signal, ...req }) });
        if (data && typeof data === 'object' && data.yours === true) { const { yours, lentSite, ...rest } = data; own = { private: yours, ...(lentSite ? { lentSite } : {}) }; data = rest; } // from a tab the person lent: private text (taint.js)
        if (data && typeof data === 'object' && typeof data.picture === 'string') { const { picture, ...rest } = data; own = { ...own, picture: `data:image/jpeg;base64,${picture}` }; data = rest; } // for the model's eyes (orchestrator.js), not for its text
        if (data && typeof data === 'object' && data.error && Object.keys(data).length === 1) { ok = false; error = data.error; }
        if (ctx.conversation && name.startsWith('browser_')) pages.set(ctx.conversation, ok && typeof data?.url === 'string' ? data.url : null);
      }
    } catch (e) {
      ok = false;
      error = e instanceof AgentUnreachable ? e.message : String(e.message ?? e);
      if (ctx.signal?.aborted) error = 'cancelled';
    }
    const durationMs = now() - started;
    await audit.append({ ...base, action: name, args, tier, decision: how, outcome: ok ? 'ok' : `error: ${clip(error, 120)}`, durationMs }).catch(() => {}); // it already ran; the started line is on record
    const label = tag(target);
    // trusted: only a tool of the server's own that hands the model the owner's instructions (use_skill); everything else is data
    const body = ok && def.trusted === true && typeof data?.instructions === 'string' ? data.instructions : ok ? wrapUntrusted(`${name} result from ${label}`, def.render ? def.render(data ?? null) : JSON.stringify(data ?? null), { max: def.maxResultChars ?? cfg.models?.maxToolResultChars ?? MAX_RESULT_CHARS }) : wrapUntrusted(`${name} error from ${label}`, error ?? 'failed', { max: 600 });
    return envelope(ok, target, name, `[${label}] ${name} ${ok ? 'finished' : 'failed'}:\n${body}`, { data: ok ? data : undefined, error: ok ? undefined : error, durationMs, ...own, ...(computesOnly(name, args, target) ? { computed: true } : {}) });
  }

  // What the handler of an internal tool gets, inside a call that policy, the gate and the audit have already seen: the browser tools the
  // model's own browser (and the look at which tab the person lent), every other tool nothing.
  function toolCaps(def, target, ctx) {
    if (def.files) { // file-transfer.js: the two halves of moving a file, and nothing else
      return { target, files: { out: (from, body) => capabilities(from, ctx).call('file_out', body, { timeoutMs: 30_000 }), in: (to, body) => capabilities(to, ctx).call('file_in', body, { timeoutMs: 30_000 }) } };
    }
    if (def.category === 'computer') return { desktop: (body) => capabilities(target, ctx).call('desktop', body, { timeoutMs: 75_000 }) }; // computer-tools.js
    if (def.category !== 'browser') return {};
    const { browser } = capabilities(target, ctx);
    return { browser: async (method, sub, body, o) => { if (/^\/view_/.test(sub) && sub !== '/view_lent') throw new Error('the person\'s own browser view is not for tools'); return browser(method, sub, body, o); } };
  }

  // Raw handles, for this file only (agentOps above, toolCaps). They reach the agent only through allowlisted proxy routes.
  function capabilities(target, ctx = {}) {
    return {
      opencode: (method, sub, body, o) => agent.opencode(target, method, sub, body, { signal: ctx.signal, ...o }),
      claude: (method, sub, body, o) => agent.claude(target, method, sub, body, { signal: ctx.signal, ...o }),
      browser: (method, sub, body, o) => agent.browser(target, method, sub, body, { signal: ctx.signal, ...o }),
      browserStream: (o) => agent.browserStream(target, o),
      events: (onEvent, o) => agent.events(target, onEvent, o),
      // system actions only (git snapshots and changes for tasks, path resolution for the bridge): never offered to the model, no side
      // effect a person would approve. Every other action goes through invoke, with policy, the gate and the audit.
      call: (name, args, o) => (contract.get(name)?.system ? agent.call(target, name, args, { signal: ctx.signal, ...o }) : Promise.resolve({ ok: false, error: `${name} is not a system action; tools go through invoke` })),
    };
  }

  // A queued request that the user approved later: policy and gate already ran, so execute the same request again.
  async function runApproved(request) {
    const def = lookup(request.action, request.target);
    if (!def) return { ok: false, error: 'tool no longer available' };
    const bad = validate(def.params, request.args ?? {});
    if (bad.length) return { ok: false, error: `bad arguments: ${bad.join('; ')}` };
    // rated again now, from the contract and policy, never from what the queue file says (F1-6)
    const tier = def.tierOf ? def.tierOf(request.args ?? {}) : def.tier;
    if (tier !== request.tier) return { ok: false, error: `the queued request said ${request.tier}, but ${request.action} is ${tier}; it was not run` };
    const verdict = policy.decide({ name: request.action, tier, source: request.source, job: request.job });
    if (verdict.mode === 'deny' && !verdict.queueable) return { ok: false, error: verdict.reason };
    const ctx = { target: request.target, source: request.source, taskId: request.taskId, signal: AbortSignal.timeout(120_000) };
    return execute({ def, name: request.action, args: request.args, tier: request.tier, how: 'approved-queued', ctx, started: now(), base: { component: 'router', target: request.target, source: request.source, taskId: request.taskId } });
  }
  gate.setExecutor(runApproved);

  return {
    invoke, register, toolDefs, runApproved,
    ...agentOps({ capabilities, audit }),
    // the person's own terminal (terminals.js), never a tool: the model cannot name it and nothing it writes reaches it
    terminal: { open: (target, size, o) => agent.terminal(target, size, o), send: (target, term, what, body) => agent.terminalSend(target, term, what, body) },
    undoHeld: (target, chat) => capabilities(target).call('desktop', { do: 'held', chat }, { timeoutMs: 5000 }), // a look, for the Undo button (computer-undo.js): is it still there
    screenDone: (target) => capabilities(target).call('desktop', { do: 'end' }, { timeoutMs: 5000 }).catch(() => {}), // the turn is over: what shows JARVIS at work goes off the screen
    lentTab: (target) => agent.browser(target, 'POST', '/view_lent', {}, { timeoutMs: 1500 }), // which tab of theirs the person has lent JARVIS: a look, for the note a turn begins with (browser-tools.js)
    info: (target) => agent.info(target),
    health: (target) => agent.health(target),
    has: (name, target) => !!lookup(name, target),
    tierOf: (name, args) => { const c = contract.get(name) ?? internal.get(name); return name === 'run_user_script' ? scriptTier(args) : c?.tier ?? null; },
  };
}
