// The permission bridge (the safety-critical part of OpenCode integration). Every permission OpenCode asks for on a machine
// goes through policy.decide (source "agent", with the permission mode and the request's class) and, when policy says ask, becomes a
// gate request with the exact command and the bound target. The answer goes back as "once" or "reject" and nothing else: never
// "always", and OpenCode's direct shell route is never called (the agent client does not even allow the path). Pending permissions
// do not survive an OpenCode restart, so a restart voids every in-flight approval and fails the running task.
import { parsePermission, discoverRoutes } from '../../shared/opencode-routes.js';
import { classifyCommand, createPolicy, modeAnswer, pathsOutside, pathsProtected, resolveRequestPath } from './policy.js';
import { resolveLexical, pathsOf, within, systemFolders } from '../../shared/command-scope.js';
import { clip } from '../../shared/util.js';
import { isArming } from '../../shared/opencode-arming.js';
import { quietFetch, hostOf } from '../../shared/fetch-scope.js';

const EDIT_KINDS = new Set(['edit', 'write', 'patch', 'multiedit']);
export { modeAnswer }; // lives in policy.js; re-exported for callers that read the bridge

// trusted(machine) -> folders the person has allowed the coding agent to use besides its workspace (the chosen project folder, policy.json trustedFolders)
// protect(machine) -> JARVIS's own folder and data folder there: T3 in every mode, trusted or not (the agent's /info adds its own)
export function createOpencodeBridge({ router, gate, audit, tasks, policyCfg, policy = createPolicy(policyCfg), machines, modes, trusted = () => [], protect = () => [], alert = () => {}, screen = () => {}, log = () => {}, reconnectDelayMs = 500 }) {
  const state = new Map();     // machine -> { routes, inflight: Map<permissionId, AbortController>, seen: Set }
  const stop = new AbortController();
  const get = (m) => { if (!state.has(m)) state.set(m, { routes: null, inflight: new Map(), seen: new Set(), replied: new Set() }); return state.get(m); };

  // Where a machine's requests are checked against: its OS, its workspace and the folders the person trusts, as absolute paths. A
  // folder written with ~ needs that machine's home (from its /info); until it is known the folder cannot be resolved, so everything
  // counts as outside (it asks).
  const sites = new Map(); // task id -> sites he approved a fetch from in that task
  const homes = new Map();
  const reported = new Map(); // machine -> JARVIS folders its agent reported (/info jarvis_dirs)
  const abs = (machine, p) => {
    const os = machines[machine].os ?? 'win32';
    const s = String(p ?? '');
    const expanded = s.startsWith('~') ? (homes.has(machine) ? `${homes.get(machine)}${s.slice(1)}` : null) : s;
    return expanded ? resolveLexical(expanded, { os, cwd: expanded }) : null;
  };
  // The machine's home: from its /info, or until that arrives from a workspace under C:\Users\<name> or /Users/<name>
  const homeOf = (machine, workspace) => homes.get(machine) ?? /^([a-z]:\\users\\[^\\]+|\/users\/[^/]+)/i.exec(workspace ?? '')?.[1] ?? null;
  const scopeOf = (machine) => {
    const os = machines[machine].os ?? 'win32';
    const workspace = abs(machine, machines[machine].workspaceDir);
    const trustedHere = trusted(machine).map((t) => abs(machine, t)).filter(Boolean);
    // a system folder that holds the folder you work in (the workspace or a trusted folder) is not protected on that machine: it
    // was chosen to work in. JARVIS's own folders are protected wherever they are (F1-3).
    const system = systemFolders(os, homeOf(machine, workspace)).filter((s) => ![workspace, ...trustedHere].some((w) => w && within(w, s, os, { loose: true })));
    return {
      os, workspace, trusted: trustedHere,
      // JARVIS's own folders and the system's (shared/command-scope.js systemFolders): T3 in every mode
      protected: [...[...protect(machine), ...(reported.get(machine) ?? [])].map((t) => abs(machine, t)).filter(Boolean), ...system],
    };
  };
  // Arming files are matched as sent and as resolved (package.json. is package.json on Windows).
  const arming = (paths, sc) => paths.some((p) => isArming(p) || isArming(sc.workspace ? resolveRequestPath(p, sc) : null));

  // What only the machine itself can see: links, junctions and 8.3 short names. Its agent resolves the paths (system action
  // resolve_paths, no side effects); a path it cannot resolve, or no answer at all, counts as outside.
  async function realCheck(machine, paths, sc) {
    const list = [...paths, ...sc.trusted, ...sc.protected];
    const no = { outside: true, own: false, arm: false, unchecked: true }; // could not check: T3, since a link could lead anywhere
    if (!paths.length) return { outside: false, own: false, arm: false };
    if (list.length > 200) return no;
    let r;
    try { r = await router.bridge.resolvePaths(machine, list); } catch { return no; }
    const got = r?.ok && Array.isArray(r.data?.paths) && r.data.paths.length === list.length && typeof r.data.workspace === 'string' ? r.data.paths : null;
    if (!got) return no;
    const real = got.slice(0, paths.length);
    const roots = [r.data.workspace, ...got.slice(paths.length, paths.length + sc.trusted.length)].filter(Boolean);
    const own = [...got.slice(paths.length + sc.trusted.length).filter(Boolean), ...sc.protected];
    return {
      outside: real.some((p) => !p || !roots.some((x) => within(p, x, sc.os))),
      own: real.some((p) => p && own.some((x) => within(p, x, sc.os, { loose: true }))),
      arm: real.some((p) => p && isArming(p)),
    };
  }

  // Paths of an edit, a folder request or any other path permission: { tier, armed, own, wide }. T3 under JARVIS's own folders or the
  // system's (as written or as the machine resolves them), which also arm, and for a path that cannot be resolved. T2 and wide when
  // outside the workspace and trusted folders: Auto asks for those, Accept edits and Bypass let them through.
  async function classifyPaths(machine, paths) {
    const sc = scopeOf(machine);
    const real = await realCheck(machine, paths, sc);
    const own = pathsProtected(paths, sc) || real.own;
    const unresolved = paths.some((p) => !resolveRequestPath(p, sc));
    const wide = real.outside || pathsOutside(paths, sc);
    return { own, armed: own || real.arm || arming(paths, sc), tier: own || unresolved || real.unchecked ? 'T3' : 'T2', wide };
  }

  // router.bridge.reply writes the answer to the audit log before it goes out, and signs it (the agent takes answers from this server only)
  async function respond(machine, p, answer, taskId) {
    const s = get(machine);
    try {
      (s.replied ??= new Set()).add(p.id); // only answers in this set are ours; any other answer OpenCode reports trips the alarm (onEvent)
      if (s.replied.size > 500) s.replied.delete(s.replied.values().next().value);
      const r = await router.bridge.reply(machine, { routes: s.routes ?? discoverRoutes(null), permission: p, answer, taskId });
      if (r.status >= 300) log(`the permission reply was refused (${r.status}): ${clip(r.json?.error ?? '', 300)}`);
      // the agent does not take this server's answers (no key there, another key, a wrong clock): OpenCode would wait until the timeout, so
      // the task ends now and says what to do
      if (r.status === 403) tasks?.failRunning(machine, `the approval did not reach the coding agent: ${clip(r.json?.error ?? 'refused', 300)}`, { waiting: true });
      return r.status < 300;
    } catch (e) {
      log(`permission reply failed: ${e.message}`);
      return e.name === 'NotRecorded' && answer === 'once' ? respond(machine, p, 'reject', taskId) : false;
    }
  }

  async function handle(machine, props) {
    const p = parsePermission(props);
    const s = get(machine);
    if (!p.id || s.seen.has(p.id)) return;
    s.seen.add(p.id);
    if (s.seen.size > 500) s.seen.delete(s.seen.values().next().value);
    const task = tasks?.bySession(machine, p.sessionID);
    const base = { component: 'opencode-bridge', target: machine, source: 'agent', taskId: task?.id };
    // Only work JARVIS started, and has not stopped, gets an answer other than no. The same for a request that did not arrive whole: nobody
    // can be asked about what cannot be shown.
    const no = tasks && !task ? 'it belongs to no running task of JARVIS' : p.oversize ? 'the request was too long to arrive whole' : null;
    if (no) {
      await audit.append({ ...base, action: `opencode_${p.kind}`, args: { sessionID: p.sessionID, patterns: p.patterns.slice(0, 3).map((x) => clip(x, 200)) }, tier: 'T3', decision: 'deny', outcome: 'rejected', reason: no }).catch(() => {});
      await respond(machine, p, 'reject', task?.id);
      return;
    }

    let tier = 'T2';
    let action = `opencode_${p.kind}`;
    let args;
    let summary;
    let cls = null;
    let armed = false;
    let wide = false;
    let quiet = null;
    if (p.kind === 'bash' || p.kind === 'shell') {
      const sc = scopeOf(machine);
      cls = classifyCommand(p.command, policyCfg.opencode, sc);
      if (cls.tier !== 'T3') {
        // the words that resolve inside the workspace on paper: does any of them lead out through a link or junction?
        const named = pathsOf(p.command ?? '', sc).paths.filter(Boolean);
        const real = await realCheck(machine, named, sc);
        if (real.own || real.unchecked) cls = { class: 'destructive', tier: 'T3', reason: real.own ? 'leads into JARVIS\'s own folder or a system folder' : 'its paths could not be checked on the machine' };
        else if (real.outside) cls = { ...cls, wide: true, reason: 'a path in it leads outside the workspace (a link or junction)' };
      }
      args = { command: p.command ?? '' };
      tier = cls.tier;
      summary = `The coding agent wants to run a command on ${machines[machine].label}: ${clip(p.command ?? '(empty)', 300)}`;
    } else if (EDIT_KINDS.has(p.kind)) {
      args = { paths: p.patterns.slice(0, 10), ...(p.metadata?.filepath ? { file: p.metadata.filepath } : {}) };
      const paths = [...p.patterns, p.metadata?.filepath].filter(Boolean);
      const c = await classifyPaths(machine, paths);
      const own = c.own;
      ({ armed, tier, wide } = c);
      summary = `The coding agent wants to change ${p.patterns.slice(0, 3).join(', ') || 'a file'} on ${machines[machine].label}${own ? ' (JARVIS\'s own folder)' : tier === 'T3' ? ' (outside the workspace)' : ''}.`;
    } else if (p.kind === 'webfetch') {
      args = { url: p.patterns[0] ?? p.metadata?.url ?? '' };
      if (!/^https?:\/\//i.test(args.url)) tier = 'T3'; // file:, data: and anything else that is not the web
      quiet = tier === 'T3' ? null : quietFetch(args.url, { hosts: policyCfg.opencode.fetchHosts ?? [], prompt: task?.prompt, approved: sites.get(task?.id) });
      wide = !quiet; // Auto asks: whoever runs that site reads the address, and it can carry text of the project (shared/fetch-scope.js)
      const site = hostOf(args.url);
      summary = `The coding agent wants to fetch ${clip(args.url, 600)} on ${machines[machine].label}.${quiet || !site ? '' : ` ${site} can read everything in that address. Yes also covers its other plain pages for the rest of this task.`}`;
    } else if (p.kind === 'external_directory') {
      ({ armed, tier, wide } = await classifyPaths(machine, p.patterns)); // a trusted folder is not "outside"; JARVIS's own folders always are
      args = { paths: p.patterns.slice(0, 10) };
      summary = `The coding agent wants to use a folder outside the workspace and your trusted folders on ${machines[machine].label}: ${p.patterns.slice(0, 3).join(', ')}`;
    } else {
      args = { patterns: p.patterns.slice(0, 10), title: p.title };
      // read, list, glob, grep and kinds this version does not know: their patterns are paths too
      if (p.patterns.length) ({ armed, tier, wide } = await classifyPaths(machine, p.patterns));
      summary = `The coding agent asks for permission "${p.kind}" on ${machines[machine].label}.`;
    }

    const mode = modes?.get?.() ?? 'manual';
    const verdict = policy.decide({ name: action, tier, source: 'agent', permission: { mode, kind: p.kind, cls, armed, wide } });
    if (verdict.mode !== 'ask') {
      const once = verdict.mode === 'auto';
      // nothing is answered 'once' unless it is on record first (F1-5): a failed audit write turns the answer into a reject
      const recorded = await audit.append({ ...base, action, args, tier, decision: once ? 'auto' : 'deny', outcome: once ? 'approved' : 'rejected', reason: once && (quiet || cls?.class === 'allow') ? `${verdict.reason}, ${quiet ?? cls.reason}` : verdict.reason }).then(() => true, () => false);
      await respond(machine, p, once && recorded ? 'once' : 'reject', task?.id);
      return;
    }
    const ctl = new AbortController();
    s.inflight.set(p.id, ctl);
    const answer = await gate.requestApproval({ action, args, tier, target: machine, source: 'agent', taskId: task?.id, summary, signal: ctl.signal });
    const voided = ctl.signal.aborted;
    s.inflight.delete(p.id);
    if (voided) return; // OpenCode restarted: the id is stale, and a reply to a stale id would do nothing anyway
    if (answer.approved && p.kind === 'webfetch' && task?.id && hostOf(args.url)) {
      sites.set(task.id, new Set([...(sites.get(task.id) ?? []), hostOf(args.url)]));
      if (sites.size > 50) sites.delete(sites.keys().next().value);
    }
    await respond(machine, p, answer.approved ? 'once' : 'reject', task?.id);
  }

  function tripwire(machine, id, reply) {
    const why = 'a permission was answered outside JARVIS (something used OpenCode directly), so the task was stopped';
    audit.append({ component: 'opencode-bridge', target: machine, source: 'agent', action: 'opencode_permission_replied', args: { id: id.slice(0, 80), reply: String(reply ?? '').slice(0, 20) }, tier: 'T3', decision: 'deny', outcome: 'tripwire', reason: why }).catch(() => {});
    voidInFlight(machine, why);
    tasks?.failRunning(machine, why, { waiting: true });
    log(`tripwire on ${machine}: ${why}`);
    alert(`On the ${machines[machine]?.label ?? machine}, ${why}. Check what the coding agent ran.`);
  }

  function voidInFlight(machine, reason) {
    const s = get(machine);
    for (const ctl of s.inflight.values()) ctl.abort(new Error(reason));
    s.inflight.clear();
    s.seen.clear();
  }

  async function onConnected(machine) {
    router.info?.(machine).then((i) => {
      if (typeof i?.home === 'string' && i.home) homes.set(machine, i.home);
      if (Array.isArray(i?.jarvis_dirs)) reported.set(machine, i.jarvis_dirs.filter((d) => typeof d === 'string' && d));
    }).catch(() => {});
    try {
      const doc = await router.bridge.doc(machine);
      if (doc.status === 200 && doc.json) get(machine).routes = discoverRoutes(doc.json);
      if (get(machine).routes?.permissionList) {
        const list = await router.bridge.pending(machine);
        for (const props of Array.isArray(list.json) ? list.json : []) handle(machine, props).catch((e) => log(`permission failed: ${e.message}`));
      }
    } catch { /* OpenCode is not running on that machine; events will say when it is */ }
  }

  function onEvent(machine, ev) {
    if (ev.sidecar === 'desktop') { screen(machine, ev); return; } // one event stream per machine, shared (screen-point.js)
    if (ev.sidecar === 'claude') { tasks?.onClaudeEvent?.(machine, ev); return; }
    if (ev.sidecar !== 'opencode') return;
    if (ev.type === 'permission.asked' || ev.type === 'permission.updated') { handle(machine, ev.properties).catch((e) => log(`permission failed: ${e.message}`)); return; }
    if (ev.type === 'permission.replied') {
      const id = String(ev.properties?.requestID ?? ev.properties?.permissionID ?? '');
      get(machine).inflight.get(id)?.abort(new Error('answered elsewhere'));
      // Only JARVIS answers OpenCode's permission requests. An answer it did not send means something used OpenCode's own API on that
      // machine (with its password, from a command it ran): stop the running work, write it down and tell the person.
      // (a reject is harmless and OpenCode sends one itself when a session is aborted, so only an approval counts)
      const answer = String(ev.properties?.reply ?? ev.properties?.response ?? '').toLowerCase();
      if (!get(machine).replied?.has(id) && answer !== 'reject') tripwire(machine, id, answer);
      return;
    }
    if (ev.type === 'opencode.restarted' || ev.type === 'opencode.exited') {
      voidInFlight(machine, 'OpenCode restarted');
      // After an exit that was heard, what runs when it is back was started on the new one: only the exit ends a task
      const s = get(machine), again = ev.type === 'opencode.restarted';
      if (!again || !s.down) tasks?.failRunning(machine, 'OpenCode restarted, so the task was stopped', { down: !again });
      s.down = !again;
      if (again) { onConnected(machine); tasks?.back?.(machine); }
      return;
    }
    if (ev.type === 'opencode.ready') { get(machine).down = false; onConnected(machine); tasks?.back?.(machine); return; }
    tasks?.onEvent(machine, ev);
  }

  return {
    start() {
      for (const machine of Object.keys(machines)) {
        router.bridge.events(machine, (ev) => onEvent(machine, ev), {
          signal: stop.signal,
          onState: ({ connected }) => { if (connected) onConnected(machine); else { voidInFlight(machine, 'lost the connection to the agent'); } },
        }).catch(() => {});
      }
    },
    stop() { stop.abort(); for (const m of Object.keys(machines)) voidInFlight(m, 'stopping'); },
    onEvent, handle, state,
  };
}
