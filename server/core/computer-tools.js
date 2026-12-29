// Computer use, as the model sees it: computer_look and computer_act on programs of the active computer. The rules and the helper that does it are
// on that computer (agent/desktop). This file asks the person when the agent says so, through the gate: once for each program and chat, and for
// each step that sends, pays, deletes or installs. Two tools with few choices, since a small model picks from a list better than it aims
// at a picture; the answer to every step is the window as it is afterwards.
import { showTasks } from './task-list.js';
import { longJob } from '../../shared/tasks.js';
import { niceApp, stepWords } from './shown-routines.js';

export function renderScreen(d) {
  if (!d || typeof d !== 'object' || typeof d.list !== 'string') return JSON.stringify(d ?? null);
  const { list, app, window: title, ...rest } = d;
  return `${app}, window "${title}"${Object.keys(rest).length ? `\n${Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join('\n')}` : ''}\n\n${list}`;
}

const STOPPED = 'The user pressed Esc: they want you to stop using the computer. Do not go on; say what is done and what is not.';
// The question to the person. It is in JARVIS on every device and, next to his pointer, on the screen of that computer; the first answer counts. A click
// there comes from the agent on that computer, which only passes on real presses of the mouse: the same person at the same desk as an approval in
// the app on the PC. The question closes by itself on Esc (a no) or when the reply is stopped, so nothing can be allowed that is already stopped.
async function asked(ctx, call, id, request) {
  const gone = new AbortController(); let stopped = false, open = true, say;
  const here = new Promise((resolve) => { say = resolve; });
  (async () => { while (open) { const r = await call({ do: 'answer', id }); if (!open) return; if (r.stopped) { stopped = true; gone.abort(); return; } if (r.answer) { say(r.answer); return; } } })().catch(() => {}); // the agent is gone: it can still be answered in JARVIS
  try { const r = await ctx.escalate({ ...request, here, signal: ctx.signal ? AbortSignal.any([ctx.signal, gone.signal]) : gone.signal }); return stopped ? { approved: false, stopped } : r; } finally { open = false; }
}

// bus: told after each step what can be taken back now (computer-undo.js); without it nothing is offered
// routines: the tasks the person showed (shown-routines.js); without it there is no run_shown
export function registerComputerTools(router, bus = null, routines = null) {
  // turn: one number for each message of the person; Esc holds until they write again
  const about = (ctx) => ({ chat: ctx.conversation?.id ?? ctx.convId ?? 'none', turn: (ctx.conversation?.messages ?? []).filter((m) => m.role === 'user').length });
  const there = (ctx) => ['user', 'voice'].includes(ctx.source ?? 'user');
  const AWAY = { error: 'programs are only used while the user is there' };
  const caller = (ctx, of) => async (b) => { const r = await ctx.caps.desktop({ ...b, ...of }); if (!r.ok) throw new Error(r.error === 'unsupported' ? 'using programs works on the Windows PC only so far' : /unknown action/.test(r.error ?? '') ? 'the helper on that computer is older than this app: update it' : r.error ?? 'no answer from the computer'); return r.data; };
  // Asks the person for as long as the agent says that it has to: for the program, then for the step. { r } what came of it, or { error }.
  async function through(ctx, call, first) {
    let r = first;
    while (r.needs) {
      const { id, kind, app, window: title, what, why, text, picture, onScreen } = r.needs, tier = kind === 'app' ? 'T2' : 'T3';
      if (!(tier === 'T2' && ctx.runsUnasked?.('computer_use', tier))) {
        const shown = onScreen ?? (await call({ do: 'card', id }).catch(() => null))?.shown === true;
        const answer = await asked(ctx, call, id, { onScreen: shown, action: kind === 'app' ? 'computer_use' : 'computer_step', tier, args: kind === 'app' ? { app, window: title } : { app, window: title, step: what, reason: why, ...(text !== undefined ? { text } : {}), ...(ctx.shown ? { shown: true } : {}) }, // shown: a saved task's text is not logged (audit-log.js)
          summary: kind === 'app' ? 'In this chat he can see its windows, click and type there. He asks again before anything that sends, pays or deletes. Esc on that computer stops him.' : `He asks because ${why}.`,
          ...(picture ? { screenshot: `data:image/jpeg;base64,${picture}` } : {}) });
        if (answer.stopped) return { error: STOPPED };
        if (!answer.approved) { await call({ do: 'no' }).catch(() => {}); return { error: `The user did not approve (${answer.decision}). Do not retry it or look for a way around it.` }; }
      }
      r = await call({ do: 'confirm', id });
    }
    return { r };
  }
  // whatever became of the step, the agent says what can be taken back now: an older step's offer never outlives a newer step
  const offer = async (ctx, call, chat) => { if (bus) bus.publish('computer.held', { convId: chat, target: ctx.target, held: (await call({ do: 'held' }).catch(() => null))?.undo ?? null }); };
  async function go(ctx, body) {
    const press = ctx.source === 'click' && body.do === 'undo'; // the person's own Undo button (computer-undo.js)
    if (!press && !there(ctx)) return AWAY;
    // a turn of its own for the button: an Esc during the last reply does not hold for what the person presses afterwards
    const of = press ? { ...about(ctx), turn: `undo ${ctx.undoId}` } : about(ctx);
    const call = caller(ctx, of);
    if (press) return call({ ...body, press: true, id: ctx.undoId });
    try {
      const out = await through(ctx, call, await call(body));
      if (out.error) return { error: out.error };
      if (body.do !== 'windows') { const { chat } = about(ctx); showTasks(ctx, (tasks) => ctx.caps.desktop({ do: 'tasks', chat, tasks })); } // the task list by the notch, if this turn has one
      return out.r;
    } finally {
      if (['act', 'undo'].includes(body.do)) await offer(ctx, call, of.chat);
    }
  }

  // The saved steps, one after the other, each through the same questions as a step of the model's. It stops at the first that cannot be done for
  // certain and says where; the model may go on from there with computer_act.
  async function repeat(ctx, routine, values) {
    const of = about(ctx), call = caller(ctx, of), steps = routine.steps, done = [], plain = (a) => String(a).toLowerCase().replace(/\.exe$/, '');
    const list = steps.map((s) => ({ text: stepWords(s, { value: false }) }));
    const board = async (at) => longJob(list, steps.length) && call({ do: 'tasks', tasks: list.map((t, i) => ({ ...t, status: i < at ? 'done' : i === at ? 'doing' : 'todo' })) }).catch(() => {}); // only for the eye, and only for a long one
    let last = null, at = 0;
    const stopped = (why, seen = last) => ({ stopped: `at step ${at + 1} of ${steps.length} (${stepWords(steps[at], { value: false })}): ${why}`, done: done.join('; ') || 'nothing', left: steps.slice(at).map((s) => stepWords(s, { value: !s.variable })).join('; '), ...(seen?.list !== undefined ? { app: seen.app, window: seen.window, list: seen.list } : {}) });
    try {
      for (; at < steps.length; at++) {
        const s = steps[at];
        if (s.kind === 'gap') return stopped('this one is not done for the user');
        const value = s.variable ? values[s.variable] : s.value;
        // words saved by the person are theirs; what the model fills in counts as its own words, as in computer_act, and only for that program
        const words = !s.variable || !ctx.tainted || (!!ctx.taintScreen && plain(ctx.taintScreen) === plain(s.app));
        if (at) await board(at);
        const out = await through({ ...ctx, shown: true }, call, await call({ do: 'shown', app: s.app, kind: s.kind, thing: s.thing, text: s.kind === 'type' ? value : s.key, words }));
        if (out.error) return { error: `${out.error} Done before that: ${done.join('; ') || 'nothing'}.` };
        if (out.r.missing) {
          const n = out.r.missing.found, what = `${s.thing.role} named "${s.thing.name}"`;
          return stopped(n ? `${n} things fit (${what}) and it is not certain which one is meant` : `there is no ${what} in the window of ${niceApp(s.app)}`, out.r);
        }
        last = out.r; done.push(stepWords(s, { value: false }));
      }
      await board(steps.length);
      return { did: done.join('; '), app: last.app, window: last.window, list: last.list };
    } catch (e) {
      return /pressed Esc/.test(e.message) ? { error: `${STOPPED} Done before that: ${done.join('; ') || 'nothing'}.` } : stopped(e.message);
    } finally {
      await offer(ctx, call, of.chat);
    }
  }
  const reg = (name, handler, more = {}) => router.register({ name, handler, render: renderScreen, ...more }); // what the model is told of them is in config/server/actions.json
  reg('computer_look', (a, ctx) => go(ctx, a.app || a.find || a.picture ? { do: 'look', ...a } : { do: 'windows' }));
  reg('computer_act', async ({ do: kind, ...a }, ctx) => {
    if (kind === 'undo') return Object.keys(a).length ? { error: 'undo takes nothing else: it takes back your latest step only' } : go(ctx, { do: 'undo' });
    if (['type', 'key'].includes(kind) && !a.text) return { error: `${kind} needs text` };
    if (kind === 'scroll' && a.text && !['up', 'down', 'left', 'right'].includes(a.text)) return { error: 'scroll goes up, down, left or right' };
    // his own text may go into the program he works in while the chat has read nothing but that program
    return go(ctx, { do: 'act', kind, ...a, words: !ctx.tainted || (!!ctx.taintScreen && ctx.taintScreen !== '*') });
  });
  if (routines) reg('run_shown', ({ name, values = {} }, ctx) => {
    if (!there(ctx)) return AWAY;
    const routine = routines.find(name);
    if (!routine) return { error: `there is no task called that. Saved: ${routines.names().join(', ') || 'none'}` };
    const missing = routine.steps.filter((s) => s.variable && !Object.hasOwn(values, s.variable)).map((s) => s.variable);
    if (missing.length) return { error: `this task asks each time for: ${missing.join(', ')}. Ask the user, then give them in values` };
    return repeat(ctx, routine, values);
  }, { available: () => routines.names().length > 0, named: () => routines.names() });
}
