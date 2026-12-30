// The one WebSocket. Upgrade needs a UI token (Authorization header, or the Sec-WebSocket-Protocol pair
// "jarvis.v1, bearer.<token>" for browsers that cannot set headers; never the query string) and an allowed Origin.
// After `hello` the server sends one `state` snapshot (including a chat reply still streaming, so a reconnecting client
// resumes it), then forwards the bus. The server is authoritative; clients hold only a cache.
import { WebSocketServer } from 'ws';
import { parseClientMessage, BROADCAST, MAX_FRAME } from './protocol.js';
import { BusyError } from '../core/orchestrator.js';
import { createComputerUndo } from '../core/computer-undo.js';
import { callerIp, isLoopback } from '../../shared/net.js';

const DEFAULT_CONV = 'main';
const MAX_BUFFER = 8 * 1024 * 1024;

// devices (server/core/devices.js): every message is checked against the sending device's scopes (chat, approve, settings, and the
// T3 and admin step-up), and sockets whose token was revoked or rotated are closed. Without it (test harnesses) nothing is checked.
const NEED = {
  'chat.send': 'chat', 'chat.abort': 'chat', 'agent.task': 'chat', 'agent.abort': 'chat', 'digest.get': 'chat', 'digest.run': 'chat', 'voice.start': 'chat', 'voice.stop': 'chat',
  'voice.barge_in': 'chat', 'chat.open': 'chat', 'action.invoke': 'chat', 'wake.pc': 'chat', 'reminder.dismiss': 'chat', 'computer.undo': 'chat', 'target.set': 'target', 'backend.set': 'settings',
  'teach.list': 'settings', 'teach.start': 'settings', 'teach.stop': 'settings', 'teach.save': 'settings', 'teach.discard': 'settings', 'teach.rename': 'settings', 'teach.delete': 'settings',
};

export function attachWs({ server, cfg, auth, bus, gate, orchestrator, targetState, prompts, router, conversations, telemetry, health, digest, agentTasks, modes, backend, reminders, voice, wake, terminals = null, teaching = null, devices = null, chatLock = null, log = () => {} }) {
  const may = (c, what, opts = {}) => (devices ? devices.can(c.principal, what, { ip: c.ip, ...opts }) : { ok: true });
  // The tier of an approval is the gate's own, never the client's. A pin travels only with gate.reply and mode.set.
  const permission = (c, m) => {
    if (m.type === 'hello') return may(c, 'chat');
    if (m.type === 'ping') return { ok: true };
    if (m.type === 'mode.set') return may(c, m.mode === 'bypass' || m.mode === 'accept-edits' ? 'admin' : 'settings', { pin: m.pin }); // both run any command that is not T3 (2026-11-18)
    if (m.type === 'term.open') return may(c, 'admin', { pin: m.pin }); // a shell can do anything, so it asks for what Bypass asks for
    if (m.type.startsWith('term.')) return may(c, 'settings'); // only ever reaches a terminal this same socket opened
    if (m.type === 'clipboard.copy') return may(c, 'approve', { tier: 'T2' }); // it answers its own T2 read (get_clipboard)
    if (m.type === 'gate.reply') return m.decision === 'deny' ? may(c, 'deny') : may(c, 'approve', { tier: gate.pending().find((p) => p.id === m.id)?.tier, pin: m.pin });
    return Object.hasOwn(NEED, m.type) ? may(c, NEED[m.type]) : { ok: false, reason: 'unknown message' };
  };
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false, handleProtocols: (protocols) => (protocols.has('jarvis.v1') ? 'jarvis.v1' : false) });
  const clients = new Set();
  let uses = 0;
  const undo = createComputerUndo({ bus, router, conversations, orchestrator });
  const origins = cfg.machines.server.origins ?? [];
  const machines = cfg.machines.machines;

  // The lock on the saved chats (server/core/chat-lock.js): a locked window hears of its own chat only.
  const who = (c) => chatLock?.who(c.principal, c.win);
  const mine = (c, convId, first) => !chatLock || chatLock.claim(who(c), convId, !!conversations.get(convId), first);
  const send = (c, obj) => {
    if (c.ws.readyState !== 1) return;
    if (c.ws.bufferedAmount > MAX_BUFFER) { c.ws.close(1013, 'too slow'); return; }
    c.ws.send(JSON.stringify(obj));
  };
  // only a window that said hello hears anything
  const broadcast = (obj) => { for (const c of clients) { if (!c.hello) continue; const o = chatLock ? chatLock.redact(who(c), obj) : obj; if (o) send(c, o); } };
  // A refused chat message is answered as that chat's error: the app is waiting for a reply to it, and would wait for ever. unsent: it is
  // saved nowhere, so the app puts the words back into the message field.
  const unsent = (c, m, reason) => send(c, { type: 'chat.error', convId: typeof m.convId === 'string' ? m.convId : DEFAULT_CONV, id: typeof m.id === 'string' ? m.id : undefined, unsent: true, reason });
  // Something broke around a message. The app waits until it hears of that chat: "unsent" gives the words back, but once the message is saved
  // the app has let go of it and would drop that, so then it is an error of the chat.
  const broken = (c, m, why) => {
    const convId = m.convId ?? DEFAULT_CONV;
    let saved = false;
    try { saved = !!m.id && !!conversations.get(convId)?.messages.some((x) => x.id === m.id); } catch { /* it cannot be read: nothing was saved now */ }
    if (saved) send(c, { type: 'chat.error', convId, reason: why }); else unsent(c, m, `Not sent: ${why}`);
  };
  const reject = (c, m, reason, id) => (m?.type === 'chat.send' ? unsent(c, m, `Not sent: ${reason}`) : send(c, m?.type === 'term.open' ? { type: 'term.refused', id, reason, pin: /PIN/.test(reason) } : { type: 'error', id, reason }));

  bus.subscribe((m) => {
    if (BROADCAST.has(m.type)) broadcast(m);
  });
  bus.subscribe((m) => { if (m.type === 'target.changed') prompts.refresh(m.to).catch(() => {}); });

  async function buildState(convId = DEFAULT_CONV, w = null) { // w: the asking window (chat-lock.js)
    const h = await health();
    const shut = !!chatLock?.locked(w ?? undefined);
    const hidden = shut && w?.own !== convId;
    const conv = hidden ? null : conversations.get(convId);
    const own = (id) => !shut || !id || id === w?.own;
    const busy = !hidden && !!orchestrator.isBusy?.(convId); // then all of it: the app draws the open chat from this snapshot, and what follows it on the socket fits on
    return {
      type: 'state', target: targetState.get(), machines: Object.fromEntries(Object.entries(machines).map(([id, m]) => [id, { label: m.label, os: m.os, online: h.machines[id]?.online ?? false }])),
      health: h, pendingApprovals: gate.pending(), telemetry: telemetry?.snapshot() ?? {}, digest: digest?.latestMeta?.() ?? null,
      conversation: { id: convId, title: conv?.title ?? '', ...(conv?.private ? { private: true } : {}), ...(hidden ? { locked: true } : {}), messages: conv ? conversations[busy ? 'transcript' : 'recent'](conv) : [], streaming: busy && conv?.writing?.text ? { text: conv.writing.text } : null },
      undo: undo.offers().filter((o) => own(o.convId)),
      running: (orchestrator.busyIds?.() ?? []).filter(own), permissionMode: modes?.get() ?? 'auto', codeBackend: backend?.get() ?? 'local', agentTasks: (agentTasks?.list?.() ?? []).filter((t) => own(t.convId)), reminders: reminders?.missedFor?.() ?? [], voice: voice ? { enabled: true } : { enabled: false },
      skills: orchestrator.skills?.() ?? [],
    };
  }

  // Code page with the Claude backend: the message is the coding task itself (no local model in between). The reply is written into the chat when the run ends.
  // The task goes through the router like any other tool call (policy, audit), never to the task list directly.
  async function codeTurn(c, convId, { text, id, project, private: hidden }) {
    if (!agentTasks) return unsent(c, { convId, id }, 'The coding agent is not available.');
    const conv = conversations.ensure(convId);
    const target = targetState.get();
    if (conversations.addUser(conv, { text, project, code: true, private: hidden, target, ...(id ? { id } : {}) })) bus.publish('chat.title', { convId, title: conv.title });
    if (id) bus.publish('chat.saved', { convId, id });
    const out = await router.invoke({ name: 'agent_task', args: { prompt: text } }, { target, source: 'user', convId, direct: true });
    if (out.ok) return;
    const reason = out.error ?? 'the coding task did not start';
    conversations.finish(conv, reason);
    conversations.save(conv);
    send(c, { type: 'chat.error', convId, reason });
  }

  // "Show JARVIS a task" (shown-routines.js): only for a window on this very computer, told by the socket as in here()
  const local = (c) => isLoopback(c.ip);
  const taught = (c, extra) => send(c, { type: 'teach.state', ...teaching.state(), ...extra });
  teaching?.onChange(() => { for (const c of clients) if (c.hello && local(c) && may(c, 'settings').ok) taught(c); });
  const teach = (what) => async (c, m) => {
    if (!teaching || !local(c)) return send(c, { type: 'error', id: m.id, reason: 'a task is shown in JARVIS on the PC itself' });
    try { await what(m); taught(c, { id: m.id }); } catch (e) { send(c, { type: 'error', id: m.id, reason: e.message }); }
  };

  const handlers = {
    'teach.list': teach(() => {}),
    'teach.start': teach((m) => teaching.start(m.name)),
    'teach.stop': teach(() => teaching.stop()),
    'teach.save': teach((m) => teaching.save(m.keep, m.name)),
    'teach.discard': teach(() => teaching.discard()),
    'teach.rename': teach((m) => teaching.rename(m.task, m.name)),
    'teach.delete': teach((m) => teaching.remove(m.task)),
    async hello(c, m) {
      c.hello = true;
      const id = /^[\w-]{1,64}$/.test(m?.convId ?? '') ? m.convId : undefined;
      if (id) mine(c, id, true); // a window that has no chat yet gets this one as its own; refused, the state comes without it
      send(c, await buildState(id, who(c)));
      await reminders?.deliverMissed?.();
    },
    'chat.open'(c, m) { mine(c, m.convId); }, // the window shows another chat now
    ping(c, m) { send(c, { type: 'pong', id: m.id }); },
    'chat.send'(c, m) {
      const convId = m.convId ?? DEFAULT_CONV;
      if (!mine(c, convId)) return unsent(c, m, 'Not sent: chats are locked.');
      chatLock?.touch(who(c));
      if (orchestrator.isBusy(convId)) return unsent(c, m, 'The last message is still being answered.');
      if (m.code && backend?.get() === 'claude') return m.images?.length ? unsent(c, m, 'Not sent: Claude Code takes text only. Remove the image.') : codeTurn(c, convId, m).catch((e) => { log(`code message: ${e.stack ?? e}`); if (!conversations.get(convId)?.messages.some((x) => x.id && x.id === m.id)) unsent(c, m, `Not sent: ${e.message}`); else send(c, { type: 'chat.error', convId, reason: 'the coding task did not start' }); });
      const run = (onText) => orchestrator.runTurn({ convId, text: m.text, images: m.images, id: m.id, project: m.project, code: m.code, private: m.private, thread: m.thread, source: 'user', chatsLocked: c.chatsLocked(), effort: m.effort, think: m.think, web: m.web, voiceMode: !!(m.speak && voice), onText });
      const turn = m.speak && voice ? voice.reply(c, run, convId) : run();
      turn.catch((e) => { if (e instanceof BusyError) unsent(c, m, e.message); else { log(`chat.send: ${e.stack ?? e}`); broken(c, m, e.message); } });
    },
    'chat.abort'(c, m) { orchestrator.abort(m.convId); agentTasks?.abortConv?.(m.convId); },
    async 'computer.undo'(c, m) {
      const r = mine(c, m.convId) ? await undo.press(m.convId, m.offer) : { ok: false, message: 'Chats are locked.' };
      send(c, { type: 'computer.undone', id: m.id, convId: m.convId, offer: m.offer, ...r });
    },
    'mode.set'(c, m) { modes.set(m.mode); },
    'backend.set'(c, m) { backend.set(m.backend); },
    'target.set'(c, m) {
      try { targetState.set(m.target, { by: 'ui', clientId: c.id }); send(c, { type: 'target.ack', id: m.id, target: m.target }); } catch (e) { send(c, { type: 'target.rejected', id: m.id, target: targetState.get(), reason: e.message }); }
    },
    async 'gate.reply'(c, m) { const r = await gate.reply(m.id, m.decision, c.principal?.deviceId ? `${c.principal.deviceId}/${c.id}` : c.id); if (!r.ok) send(c, { type: 'error', id: m.id, reason: r.error }); },
    async 'agent.task'(c, m) {
      const out = await router.invoke({ name: 'agent_task', args: { prompt: m.prompt, ...(m.workspace ? { workspace: m.workspace } : {}) } }, { target: targetState.bind().target, source: 'user' });
      send(c, { type: 'agent.task.ack', id: m.id, ok: out.ok, message: out.content });
    },
    'agent.abort'(c, m) { agentTasks?.abort?.(m.taskId); },
    async 'digest.get'(c, m) { send(c, { type: 'digest.data', id: m.id, digest: digest?.get(m.date) ?? null }); },
    async 'digest.run'(c, m) { if (!digest) return send(c, { type: 'error', id: m.id, reason: 'digest is not available' }); digest.run({ manual: true }).catch(() => {}); },
    async 'action.invoke'(c, m) {
      // these two read the memory back, quotes of chats included
      if ((m.name === 'recall' || m.name === 'list_memories') && chatLock?.locked(who(c))) return send(c, { type: 'action.result', id: m.id, name: m.name, ok: false, content: 'Chats are locked.' });
      const out = await router.invoke({ name: m.name, args: m.args ?? {} }, { target: targetState.bind().target, source: 'user', chatsLocked: c.chatsLocked() });
      send(c, { type: 'action.result', id: m.id, name: m.name, ok: out.ok, target: out.target, content: out.content });
    },
    // One computer's clipboard onto the other's (the app's "Copy PC clipboard to Mac" commands). Both halves go through the router as
    // the person's own press (source 'click': policy, audit; set_clipboard's text is kept out of the log). The text reaches neither
    // this client nor the model.
    async 'clipboard.copy'(c, m) {
      const reply = (ok, message) => send(c, { type: 'clipboard.result', id: m.id, ok, message });
      const name = (id) => machines[id]?.label ?? id;
      const why = (out) => out.error ?? String(out.content ?? '').replace(/^\[[^\]]*\]\s*/, '');
      if (m.from === m.to) return reply(false, 'Pick two different computers.');
      const got = await router.invoke({ name: 'get_clipboard', args: {} }, { target: m.from, source: 'click' });
      if (!got.ok) return reply(false, `Could not read the ${name(m.from)} clipboard: ${why(got)}`);
      const text = typeof got.data?.text === 'string' ? got.data.text : '';
      if (got.data?.truncated) return reply(false, `The ${name(m.from)} clipboard is too long to copy (${got.data.chars ?? 'over 12000'} characters; the limit is 12000).`);
      if (!text) return reply(false, `The ${name(m.from)} clipboard has no text.`);
      const put = await router.invoke({ name: 'set_clipboard', args: { text } }, { target: m.to, source: 'click' });
      reply(put.ok, put.ok ? `Copied ${text.length} characters from the ${name(m.from)} to the ${name(m.to)}.` : `Could not write the ${name(m.to)} clipboard: ${why(put)}`);
    },
    async 'wake.pc'(c, m) { const r = await wake?.(); send(c, { type: 'wake.result', id: m.id, ok: !!r?.ok, message: r?.message ?? 'Wake-on-LAN is not configured' }); },
    'term.open'(c, m) { terminals ? terminals.open(c, m, (o) => send(c, o)) : send(c, { type: 'term.refused', id: m.id, reason: 'the terminal is not available' }); },
    'term.input'(c, m) { terminals?.input(c, m); },
    'term.resize'(c, m) { terminals?.resize(c, m); },
    'term.close'(c, m) { terminals?.close(c, m); },
    'reminder.dismiss'(c, m) { reminders?.dismiss?.(m.reminderId); },
    'voice.start'(c, m) { if (!mine(c, m.convId ?? 'voice')) return send(c, { type: 'error', id: m.id, reason: 'Chats are locked.' }); voice ? voice.start(c, m) : send(c, { type: 'error', id: m.id, reason: 'voice is off' }); },
    'voice.stop'(c, m) { voice?.stop(c, m); },
    'voice.barge_in'(c) { voice?.bargeIn(c); },
  };

  server.on('upgrade', (req, socket, head) => {
    const refuse = (code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy(); };
    socket.on('error', () => {}); // a peer that resets is nothing to report
    let url;
    try { url = new URL(req.url, 'http://server'); } catch { return refuse(400, 'Bad Request'); } // "//" is no address
    if (url.pathname !== '/ws') return refuse(404, 'Not Found');
    // the app served by this very server is same-origin; anything else must be a listed origin
    if (!auth.originAllowed(req.headers.origin, [...origins, `http://${req.headers.host}`, `https://${req.headers.host}`])) return refuse(403, 'Forbidden');
    const proto = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim());
    const fromProto = proto.find((p) => p.startsWith('bearer.'));
    const header = req.headers.authorization ?? (fromProto ? `Bearer ${fromProto.slice(7)}` : undefined);
    const ip = callerIp(req);
    const verdict = auth.check(header, { roles: ['ui'], ip });
    if (!verdict.ok) return refuse(verdict.status === 429 ? 429 : verdict.status === 403 ? 403 : 401, 'Unauthorized');
    // a launcher (scope start) only rings the PC's starter: everything on this socket is chat
    if (devices && !devices.can(verdict.principal, 'chat', { ip }).ok) return refuse(403, 'Forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => {
      // the bearer is kept in memory so sweep() can ask the device store whether it still holds (revoked or rotated: closed)
      const id = `ui-${Math.random().toString(36).slice(2, 10)}`;
      // the window's key, a secret of this page load: the same one goes with its HTTP requests (x-jarvis-window)
      const c = { ws, id, win: proto.find((p) => p.startsWith('win.'))?.slice(4, 68) || id, hello: false, principal: verdict.principal, ip, bearer: String(header ?? '').replace(/^Bearer\s+/, '') };
      c.chatsLocked = () => !!chatLock?.locked(who(c)); // asked when a turn starts (voice too): then JARVIS gives away no other chat
      clients.add(c);
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      ws.on('close', () => { clients.delete(c); voice?.forget(c); terminals?.forget(c); });
      ws.on('error', () => {});
      ws.on('message', async (data, isBinary) => {
        if (isBinary) { voice?.onBinary(c, data); return; }
        const parsed = parseClientMessage(data.toString('utf8'));
        if (!parsed.ok) return reject(c, parsed.msg, parsed.error);
        const m = parsed.msg;
        if (!c.hello && m.type !== 'hello' && m.type !== 'ping') return send(c, { type: 'error', id: m.id, reason: 'send hello first' });
        if (m.type !== 'ping') c.used = ++uses;
        try {
          const allowed = permission(c, m);
          if (!allowed.ok) return reject(c, m, allowed.reason || 'this device may not do that', m.id);
          await handlers[m.type](c, m);
        } catch (e) { log(`ws handler ${m.type}: ${e.stack ?? e}`); if (m.type === 'chat.send') broken(c, m, 'internal error'); else send(c, { type: 'error', id: m.id, reason: 'internal error' }); }
      });
    });
  });

  // A socket whose token no longer holds (the device was revoked, or its token rotated, from here or from the command on the PC) is
  // closed: it would otherwise keep receiving every chat and approval.
  const sweep = () => { if (!devices) return; for (const c of clients) if (!devices.authenticate(c.bearer, { ip: c.ip })) { clients.delete(c); c.ws.close(4401, 'this device is no longer paired'); } };
  const beat = setInterval(() => { sweep(); for (const c of clients) { if (!c.ws.isAlive) { c.ws.terminate(); continue; } c.ws.isAlive = false; c.ws.ping(); } }, 20_000);
  beat.unref?.();
  const healthPush = setInterval(async () => { if (clients.size) broadcast({ type: 'health', ...(await health().catch(() => ({}))) }); }, 5000);
  healthPush.unref?.();

  // The app window on this very computer that was used last. Decided from the socket (callerIp), never from what a client says of itself; a
  // connection through a proxy is not one. For what was read from this screen (screen-point.js).
  const here = () => [...clients].filter((c) => c.hello && c.ws.readyState === 1 && isLoopback(c.ip) && may(c, 'chat').ok).sort((a, b) => (b.used ?? 0) - (a.used ?? 0))[0];

  return {
    clientCount: () => [...clients].filter((c) => c.hello).length, // who can be asked: a socket that said nothing is nobody
    hasLocal: () => !!here(),
    toLocal: (obj) => { const c = here(); if (c) send(c, obj); return !!c; },
    buildState, broadcast, sweep,
    close() { undo.stop(); clearInterval(beat); clearInterval(healthPush); for (const c of clients) c.ws.close(1001, 'server stopping'); wss.close(); },
  };
}
