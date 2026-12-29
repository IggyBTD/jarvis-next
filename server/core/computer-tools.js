// Computer use, as the model sees it: computer_look and computer_act on programs of the active computer. The rules and the helper that does it are
// on that computer (agent/desktop). This file asks the person when the agent says so, through the gate: once for each program and chat, and for
// each step that sends, pays, deletes or installs. Two tools with few choices, since a small model picks from a list better than it aims
// at a picture; the answer to every step is the window as it is afterwards.
import { showTasks } from './task-list.js';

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
export function registerComputerTools(router, bus = null) {
  // turn: one number for each message of the person; Esc holds until they write again
  const about = (ctx) => ({ chat: ctx.conversation?.id ?? ctx.convId ?? 'none', turn: (ctx.conversation?.messages ?? []).filter((m) => m.role === 'user').length });
  async function go(ctx, body) {
    const press = ctx.source === 'click' && body.do === 'undo'; // the person's own Undo button (computer-undo.js)
    if (!press && !['user', 'voice'].includes(ctx.source ?? 'user')) return { error: 'programs are only used while the user is there' };
    // a turn of its own for the button: an Esc during the last reply does not hold for what the person presses afterwards
    const of = press ? { ...about(ctx), turn: `undo ${ctx.undoId}` } : about(ctx);
    const call = async (b) => { const r = await ctx.caps.desktop({ ...b, ...of }); if (!r.ok) throw new Error(r.error === 'unsupported' ? 'using programs works on the Windows PC only so far' : /unknown action/.test(r.error ?? '') ? 'the helper on that computer is older than this app: update it' : r.error ?? 'no answer from the computer'); return r.data; };
    if (press) return call({ ...body, press: true, id: ctx.undoId });
    let r;
    try { r = await call(body);
    if (r.needs) {
      const { id, kind, app, window: title, what, why, text, picture, onScreen } = r.needs, tier = kind === 'app' ? 'T2' : 'T3';
      if (!(tier === 'T2' && ctx.runsUnasked?.('computer_use', tier))) {
        const shown = onScreen ?? (await call({ do: 'card', id }).catch(() => null))?.shown === true;
        const answer = await asked(ctx, call, id, { onScreen: shown, action: kind === 'app' ? 'computer_use' : 'computer_step', tier, args: kind === 'app' ? { app, window: title } : { app, window: title, step: what, reason: why, ...(text !== undefined ? { text } : {}) },
          summary: kind === 'app' ? 'In this chat he can see its windows, click and type there. He asks again before anything that sends, pays or deletes. Esc on that computer stops him.' : `He asks because ${why}.`,
          ...(picture ? { screenshot: `data:image/jpeg;base64,${picture}` } : {}) });
        if (answer.stopped) return { error: STOPPED };
        if (!answer.approved) { await call({ do: 'no' }).catch(() => {}); return { error: `The user did not approve (${answer.decision}). Do not retry it or look for a way around it.` }; }
      }
      r = await call({ do: 'confirm', id });
    }
    if (body.do !== 'windows') { const { chat } = about(ctx); showTasks(ctx, (tasks) => ctx.caps.desktop({ do: 'tasks', chat, tasks })); } // the task list by the notch, if this turn has one
    return r;
    } finally {
      // whatever became of the step, the agent says what can be taken back now: an older step's offer never outlives a newer step
      if (bus && ['act', 'undo'].includes(body.do)) bus.publish('computer.held', { convId: of.chat, target: ctx.target, held: (await call({ do: 'held' }).catch(() => null))?.undo ?? null });
    }
  }
  const reg = (name, handler) => router.register({ name, handler, render: renderScreen }); // what the model is told of them is in config/server/actions.json
  reg('computer_look', (a, ctx) => go(ctx, a.app || a.find || a.picture ? { do: 'look', ...a } : { do: 'windows' }));
  reg('computer_act', async ({ do: kind, ...a }, ctx) => {
    if (kind === 'undo') return Object.keys(a).length ? { error: 'undo takes nothing else: it takes back your latest step only' } : go(ctx, { do: 'undo' });
    if (['type', 'key'].includes(kind) && !a.text) return { error: `${kind} needs text` };
    if (kind === 'scroll' && a.text && !['up', 'down', 'left', 'right'].includes(a.text)) return { error: 'scroll goes up, down, left or right' };
    // his own text may go into the program he works in while the chat has read nothing but that program
    return go(ctx, { do: 'act', kind, ...a, words: !ctx.tainted || (!!ctx.taintScreen && ctx.taintScreen !== '*') });
  });
}
