// The Terminal tabs of the app: a shell on the active computer, run by its agent (agent/terminal.js), relayed over the client's own socket.
// ws.js lets only a device that may do admin actions open one (the app on the PC itself, or the owner's PIN). Opening and ending are
// audited; what is typed and printed is not logged, is sent to that one client only, and never reaches the model.
export function createTerminals({ terminal, audit, target }) {
  const open = new Map(); // client -> Map(id -> { machine, term, ctl, queue })
  const mine = (c) => open.get(c) ?? open.set(c, new Map()).get(c);
  return {
    async open(c, { id, cols, rows }, send) {
      if (mine(c).has(id)) return;
      const machine = target();
      const t = { machine, term: null, ctl: new AbortController(), queue: Promise.resolve() };
      mine(c).set(id, t);
      const line = { component: 'terminal', source: 'user', target: machine, action: 'terminal', args: { device: c.principal?.deviceId ?? null }, tier: 'T3', decision: 'approved' };
      let reason = null;
      try {
        await audit.append({ ...line, outcome: 'started' }); // no line in the log, no shell
        await terminal.open(machine, { cols, rows }, { signal: t.ctl.signal, onLine: (l) => {
          if (l.id) { t.term = l.id; send({ type: 'term.opened', id, machine, shell: l.shell }); } else if (typeof l.data === 'string') send({ type: 'term.data', id, data: l.data }); else if ('exit' in l) reason = `ended with code ${l.exit}`;
        } });
      } catch (e) { if (!t.ctl.signal.aborted) reason = e.message; }
      open.get(c)?.delete(id);
      send(t.term ? { type: 'term.exit', id, reason: reason ?? 'ended' } : { type: 'term.refused', id, reason: reason ?? 'closed' });
      audit.append({ ...line, outcome: 'ended' }).catch(() => {});
    },
    // keys go one request after another, so they arrive in the order they were typed; what is typed meanwhile travels together
    input(c, { id, data }) {
      const t = open.get(c)?.get(id);
      if (!t?.term) return;
      t.keys = (t.keys ?? '') + data;
      t.queue = t.queue.then(async () => { const d = t.keys; t.keys = ''; if (d) await terminal.send(t.machine, t.term, 'input', { data: d }).catch(() => {}); });
    },
    resize(c, { id, cols, rows }) { const t = open.get(c)?.get(id); if (t?.term) terminal.send(t.machine, t.term, 'resize', { cols, rows }).catch(() => {}); },
    close(c, { id }) { open.get(c)?.get(id)?.ctl.abort(); },
    forget(c) { for (const t of open.get(c)?.values() ?? []) t.ctl.abort(); open.delete(c); },
  };
}
