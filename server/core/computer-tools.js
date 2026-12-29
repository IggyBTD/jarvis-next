// Computer use, as the model sees it: computer_look and computer_act on programs of the active computer. The rules and the helper that does it are
// on that computer (agent/desktop). This file asks the person when the agent says so, through the gate: once for each program and chat, and for
// each step that sends, pays, deletes or installs. Two tools with few choices, since a small model picks from a list better than it aims
// at a picture; the answer to every step is the window as it is afterwards.

export function renderScreen(d) {
  if (!d || typeof d !== 'object' || typeof d.list !== 'string') return JSON.stringify(d ?? null);
  const { list, app, window: title, ...rest } = d;
  return `${app}, window "${title}"${Object.keys(rest).length ? `\n${Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join('\n')}` : ''}\n\n${list}`;
}

export function registerComputerTools(router) {
  // turn: one number for each message of the person; Esc holds until they write again
  const about = (ctx) => ({ chat: ctx.conversation?.id ?? ctx.convId ?? 'none', turn: (ctx.conversation?.messages ?? []).filter((m) => m.role === 'user').length });
  async function go(ctx, body) {
    if (!['user', 'voice'].includes(ctx.source ?? 'user')) return { error: 'programs are only used while the user is there' };
    const call = async (b) => { const r = await ctx.caps.desktop({ ...b, ...about(ctx) }); if (!r.ok) throw new Error(r.error === 'unsupported' ? 'using programs works on the Windows PC only so far' : /unknown action/.test(r.error ?? '') ? 'the helper on that computer is older than this app: update it' : r.error ?? 'no answer from the computer'); return r.data; };
    let r = await call(body);
    if (r.needs) {
      const { id, kind, app, window: title, what, why, text } = r.needs, tier = kind === 'app' ? 'T2' : 'T3';
      if (!(tier === 'T2' && ctx.runsUnasked?.('computer_use', tier))) {
        const answer = await ctx.escalate({ action: kind === 'app' ? 'computer_use' : 'computer_step', tier, args: kind === 'app' ? { app, window: title } : { app, window: title, step: what, reason: why, ...(text !== undefined ? { text } : {}) },
          summary: kind === 'app' ? `JARVIS wants to see and use ${app} ("${title}") on your screen, for this chat. Esc stops him at any time.` : `In ${app}, JARVIS wants to go on with: ${what}. He asks because ${why}.` });
        if (!answer.approved) return { error: `The user did not approve (${answer.decision}). Do not retry it or look for a way around it.` };
      }
      r = await call({ do: 'confirm', id });
    }
    return r;
  }
  const reg = (name, handler) => router.register({ name, handler, render: renderScreen }); // what the model is told of them is in config/server/actions.json
  reg('computer_look', (a, ctx) => go(ctx, a.app || a.find || a.picture ? { do: 'look', ...a } : { do: 'windows' }));
  reg('computer_act', async ({ do: kind, ...a }, ctx) => {
    if (['type', 'key'].includes(kind) && !a.text) return { error: `${kind} needs text` };
    if (kind === 'scroll' && a.text && !['up', 'down', 'left', 'right'].includes(a.text)) return { error: 'scroll goes up, down, left or right' };
    // his own text may go into the program he works in while the chat has read nothing but that program
    return go(ctx, { do: 'act', kind, ...a, words: !ctx.tainted || (!!ctx.taintScreen && ctx.taintScreen !== '*') });
  });
}
