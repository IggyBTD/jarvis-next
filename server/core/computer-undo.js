// The Undo button for the latest step JARVIS took in a program on the screen. What can be taken back, and the old value, are on the agent
// (agent/desktop/manager.js); here is only which chat has a button, told to the windows while no reply is being written in it, and the press.
// The press is computer_act { do: 'undo' } through the router like any call (policy, audit), as the person's own (source 'click').
const TAKEN = 'The user pressed Undo on your last step on their screen: that change was taken back and is no longer there. Look again before relying on the window.';
const NOT_TAKEN = 'The user pressed Undo on your last step on their screen, but it could not be taken back. Look again before relying on the window.';

export function createComputerUndo({ bus, router, conversations, orchestrator, everyMs = 15_000, now = Date.now }) {
  const held = new Map(), notes = new Map(); // chat -> { id, name, until, target }; chat -> what the model is still to be told
  let timer = null;
  const offer = (convId) => { const h = held.get(convId); return h && !orchestrator.isBusy?.(convId) ? { id: h.id, name: h.name } : null; };
  const tell = (convId) => bus.publish('computer.offer', { convId, offer: offer(convId) });
  const drop = (convId) => { held.delete(convId); if (!held.size) { clearInterval(timer); timer = null; } tell(convId); };
  // While a button is there (ten minutes at most) the agent is asked now and then whether it still holds: a closed program takes it away
  async function check() {
    for (const [convId, h] of [...held]) {
      if (h.until <= now()) { drop(convId); continue; }
      if (orchestrator.isBusy?.(convId)) continue;
      const r = await router.undoHeld(h.target, convId).catch(() => null);
      if (r?.ok && r.data?.undo?.id !== h.id && held.get(convId) === h) drop(convId);
    }
  }
  // a note for the model, never between a call and its result: while a reply runs it waits for the end of it
  function note(convId, text) {
    if (orchestrator.isBusy?.(convId)) { notes.set(convId, text); return; }
    const conv = conversations.get(convId); if (conv) conversations.append(conv, { role: 'system', content: text, target: conv.lastTarget });
  }
  bus.subscribe((m) => {
    if (m.type === 'computer.held') {
      if (!m.held) { if (held.has(m.convId)) drop(m.convId); return; }
      held.set(m.convId, { ...m.held, target: m.target }); tell(m.convId);
      if (!timer) { timer = setInterval(() => check().catch(() => {}), everyMs); timer.unref?.(); }
    } else if (m.type === 'chat.state') {
      if (!m.running && notes.has(m.convId)) { note(m.convId, notes.get(m.convId)); notes.delete(m.convId); }
      if (held.has(m.convId)) tell(m.convId);
    }
  });
  return {
    check,
    offers: () => [...held.keys()].map((convId) => ({ convId, offer: offer(convId) })).filter((o) => o.offer),
    async press(convId, id) {
      const h = held.get(convId), conv = conversations.get(convId);
      if (!h || !conv || h.id !== id || h.until <= now()) return { ok: false, message: 'That can no longer be undone.' };
      if (orchestrator.isBusy?.(convId)) return { ok: false, message: 'JARVIS is still working. Try when the reply is done.' };
      drop(convId); // one try
      const out = await router.invoke({ name: 'computer_act', args: { do: 'undo' } }, { target: h.target, source: 'click', convId, conversation: conv, undoId: id });
      note(convId, out.ok ? TAKEN : NOT_TAKEN);
      const why = String(out.error ?? 'it was not allowed');
      return out.ok ? { ok: true, message: 'Undone' } : { ok: false, message: `Not undone: ${why}` };
    },
    stop() { clearInterval(timer); timer = null; held.clear(); },
  };
}
