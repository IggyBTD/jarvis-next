// The JARVIS server (runs on the PC): composes the model path, the chokepoint (router, policy, gate, audit), the chat loop, the
// coding-agent and browser tools, telemetry, the scheduler and digest, voice, and the HTTP/WebSocket API. Start: npm run server
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import { cleanLatex } from '../shared/latex.js';
import { buildMacBundle } from '../scripts/make-mac-bundle.js';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, dataPath, resolveData } from './core/config.js';
import { createAuth, loadTokens, generateTokens, currentUiToken } from './core/auth.js';
import { createDevices } from './core/devices.js';
import { createChatLock } from './core/chat-lock.js';
import { createAuditLog, auditKeyFor } from './core/audit-log.js';
import { createPolicy } from './core/policy.js';
import { createGate } from './core/gate.js';
import { createBus } from './core/event-bus.js';
import { createToolRouter } from './core/tool-router.js';
import { createTargetState } from './core/target-state.js';
import { createConversations } from './core/conversations.js';
import { createProjects } from './core/projects.js';
import { createPromptBuilder } from './core/prompt-builder.js';
import { createLlmClient } from './core/llm-client.js';
import { createQueue } from './core/llm-queue.js';
import { createLlmProxy } from './core/llm-proxy.js';
import { createOrchestrator, reportBack } from './core/orchestrator.js';
import { createNamer } from './core/chat-names.js';
import { createAgentTasks, registerAgentTaskTool } from './core/agent-tasks.js';
import { createOpencodeBridge } from './core/opencode-bridge.js';
import { createPermissionMode } from './core/permission-mode.js';
import { createCodeBackend } from './core/code-backend.js';
import { registerBrowserTools } from './core/browser-tools.js';
import { registerGoogleTools } from './core/google-tools.js';
import { createReminders, registerTimeTools } from './core/reminders.js';
import { createMind } from './memory/index.js';
import { registerMemoryTools } from './memory/tools.js';
import { registerTaskList } from './core/task-list.js';
import { createScheduler } from './core/scheduler.js';
import { createTelemetry, createLhmProvider, createMacProvider, createPcProvider } from './telemetry/index.js';
import { summarize } from './telemetry/summary.js';
import { createGoogle } from './digest/google.js';
import { createGoogleAccounts } from './accounts/google-accounts.js';
import { createMicrosoftAccounts } from './accounts/microsoft-accounts.js';
import { createTokenAccounts } from './accounts/token-accounts.js';
import { registerGithubTools, registerGithubWrites, checkGithub, tidyGithub } from './core/github-tools.js';
import { registerNotionTools, registerNotionWrites, checkNotion, tidyNotion } from './core/notion-tools.js';
import { registerAppleTools, appleLogin, checkApple, tidyApple } from './core/apple-tools.js';
import { registerAccountWrites } from './core/account-writes.js';
import * as googleWrites from './core/writes/google.js';
import * as microsoftWrites from './core/writes/microsoft.js';
import * as appleWrites from './core/writes/apple.js';
import { registerMicrosoftTools, createMicrosoft } from './core/microsoft-tools.js';
import { createDayFacts, dayReaders } from './core/day-facts.js';
import { createOpensky } from './osint/opensky.js';
import { createDigest } from './digest/pipeline.js';
import { createVoice } from './voice/session.js';
import { createVad, createStt, createTts } from './voice/engines.js';
import { createHttpHandler, createHealth } from './api/http.js';
import { createMemoryRoutes } from './api/memory-routes.js';
import { attachWs } from './api/ws.js';
import { createTerminals } from './core/terminals.js';
import { createProjectFiles } from './core/project-files.js';
import { createProjectFolder } from './core/project-folder.js';
import { resolveBind, guardHost } from '../shared/net.js';
import { installProcessGuards, isMain } from '../shared/util.js';

// The git branch of a folder on this PC, read from .git/HEAD (the server never starts programs). Null when it is not a repository.
function gitInfo(folder) {
  try {
    const head = fs.readFileSync(path.join(folder, '.git', 'HEAD'), 'utf8').trim();
    return { branch: head.startsWith('ref:') ? head.replace(/^ref:\s*refs\/heads\//, '') : `detached at ${head.slice(0, 7)}`, dirty: null };
  } catch { return null; }
}

export async function createServerApp({ cfg = loadConfig(), log = (l) => console.error(`${new Date().toISOString()} ${l}`), env = process.env, protect } = {}) { // protect: tests only (their temporary folders are under AppData)
  const machines = cfg.machines.machines;
  const ids = Object.keys(machines);
  const created = generateTokens(cfg);
  if (created.length) log(`created tokens: ${created.join(', ')} (copy mac and ui to the Mac by hand)`);
  let tokens = loadTokens(cfg);
  const reload = () => { tokens = loadTokens(cfg); return tokens; };

  const bus = createBus();
  // the audit key and mark (data/tokens): every line is an HMAC and the log's length is recorded outside data/audit (F1-5)
  const auditKey = auditKeyFor(cfg.dataDir, { create: true });
  const audit = createAuditLog({ dir: dataPath(cfg, 'audit'), ...auditKey });
  let wsApi = null;
  const clientCount = () => wsApi?.clientCount() ?? 0;
  const gate = createGate({ audit, bus, clientCount, dataDir: cfg.dataDir, timeoutMs: cfg.policy.approvalTimeoutMs, expiryMs: cfg.policy.pendingExpiryMs, key: auditKey.key });
  const modes = createPermissionMode({ dataDir: cfg.dataDir, bus }); // the mode under the message box; the policy reads it for the model's own tool calls too
  const policy = createPolicy(cfg.policy, { getMode: () => modes.get() });
  const router = createToolRouter({ cfg, policy, gate, audit, tokens: (id) => tokens.machines[id]?.[0] ?? '' });
  const targetState = createTargetState({ dataDir: cfg.dataDir, machines: ids, bus });
  const conversations = createConversations({ dir: dataPath(cfg, 'conversations'), onChange: (id) => bus.publish('conversations.changed', { id }) });
  const projects = createProjects({ dir: cfg.dataDir, onChange: () => bus.publish('projects.changed') });
  const folders = createProjectFolder({ dataDir: cfg.dataDir, protect });
  // the PC's project folder: the one the person picked, else the working folder if it is a repository, else the folder JARVIS itself runs from
  const pcProject = (workspace = prompts.facts('pc')?.workspace_dir ?? machines.pc?.workspaceDir ?? null) => folders.picked() ?? (workspace && gitInfo(workspace) ? workspace : cfg.root);
  const prompts = createPromptBuilder({ prompts: cfg.prompts, machines, timezone: cfg.schedules.timezone, getInfo: (id) => router.info(id), notes: () => mind.profile(), projectFolders: (id) => (id === 'pc' ? [pcProject(), ...folders.extras(pcProject())] : []) });
  const llm = createLlmClient({ config: cfg.models });
  // The model picked in the app's model menu outlives a restart; models.json names the one to start with.
  const choiceFile = path.join(cfg.dataDir, 'active-model.json');
  try { const c = JSON.parse(fs.readFileSync(choiceFile, 'utf8')); if (typeof c.model === 'string' && c.model) llm.applyProfile(c.model, { vision: typeof c.vision === 'boolean' ? c.vision : undefined }); } catch { /* no choice saved yet */ }
  const queue = createQueue({ concurrency: cfg.models.concurrency, preempt: !!cfg.models.preemptInteractive });
  const mind = createMind({ dataDir: cfg.dataDir, llm, queue, conversations, bus, timezone: cfg.schedules.timezone, log }); // what he remembers (docs/memory-design.md)
  const orchestrator = createOrchestrator({ llm, queue, router, prompts, conversations, targetState, bus, models: cfg.models, mind });
  createNamer({ llm, queue, conversations, bus, log }); // names chats after their replies, only while nobody waits
  const llmProxy = createLlmProxy({ llm, queue, audit, modelId: cfg.models.modelId });

  const backend = createCodeBackend({ dataDir: cfg.dataDir, bus });
  const tasks = createAgentTasks({ router, bus, audit, conversations, dataDir: cfg.dataDir, taskTimeoutMs: cfg.policy.opencode.taskTimeoutMs, modes, backend, onNote: (convId, note) => { reportBack({ orchestrator, conversations, convId, note, log }).catch((e) => log(`report back failed: ${e.message}`)); } });
  registerAgentTaskTool(router, tasks);
  registerBrowserTools(router, { notify: (m) => bus.publish(m.type, m) });
  const bridge = createOpencodeBridge({ router, gate, audit, tasks, policyCfg: cfg.policy, policy, machines, modes, log, alert: (reason) => bus.publish('security.alert', { reason }), protect: (m) => (m === 'pc' ? [cfg.root, cfg.dataDir] : []), trusted: (m) => [...(m === 'pc' ? [folders.picked()] : []), ...(cfg.policy.opencode.trustedFolders?.[m] ?? [])].filter(Boolean) });

  // The head of the audit chain, sent to the Mac (system action audit_anchor; an old Mac agent without it is skipped). A PC-side rewrite
  // of the whole log cannot match anchors kept on another machine.
  const anchorOffBox = async () => { const h = audit.head(); if (h.count) await router.capabilities('mac').call('audit_anchor', { count: h.count, hash: h.hash }).catch(() => null); };
  setTimeout(() => { anchorOffBox().catch(() => {}); }, 60_000).unref?.();

  const reminders = createReminders({ dataDir: cfg.dataDir, bus, clientCount, timezone: cfg.schedules.timezone });
  const jobRun = async (name) => {
    if (name === 'digest') return digest.run({});
    if (name === 'pending-approvals-expire') { gate.expire(); return reminders.tick(); }
    if (name === 'audit-verify') {
      // the chain itself, then the anchors kept on the Mac (a rewrite of the whole log cannot match them), then a new anchor there
      const v = audit.verify();
      const anchors = await router.capabilities('mac').call('audit_anchors', {}).catch(() => null);
      const errors = [...v.errors, ...(anchors?.ok ? audit.checkAnchors(anchors.data?.anchors) : [])];
      if (errors.length) { bus.publish('digest.error', { reason: `audit log check failed: ${errors[0]}` }); throw new Error(errors[0]); }
      await anchorOffBox();
      return undefined;
    }
    if (name === 'log-rotate') return telemetry.prune();
    return undefined; // telemetry-rollup: the telemetry service already writes minute rows; this job exists so the schedule shows it
  };
  const scheduler = createScheduler({ schedules: cfg.schedules, dataDir: cfg.dataDir, run: jobRun, log });
  registerMemoryTools(router, { mind, conversations, bus });
  registerTaskList(router);
  registerTimeTools(router, { reminders, scheduler, timezone: cfg.schedules.timezone });

  // an action that is off on the Mac (battery_status by default) is skipped, not called: a call would only be refused and audited (F3-8)
  const macInvoke = async (name) => { if (!router.has(name, 'mac')) throw new Error(`${name} is off`); const r = await router.invoke({ name, args: {} }, { target: 'mac', source: 'scheduled', job: 'telemetry-rollup' }); if (!r.ok) throw new Error(r.error ?? 'failed'); return r.data; };
  const telemetry = createTelemetry({ bus, dataDir: cfg.dataDir, providers: { pc: createPcProvider({ lhm: createLhmProvider({ url: env.LHM_URL }) }), mac: createMacProvider({ invoke: macInvoke }) }, log });
  const google = createGoogle({ clientFile: resolveData(cfg, cfg.digest.google.clientFile), tokenFile: resolveData(cfg, cfg.digest.google.tokenFile) });
  const digest = createDigest({ llm, queue, google, cfg: cfg.digest, dataDir: cfg.dataDir, bus, timezone: cfg.schedules.timezone, log, summarizeTelemetry: (fromMs, toMs) => summarize({ dir: telemetry.dir, machine: 'pc', fromMs, toMs, thresholds: cfg.digest.thresholds }) });

  let voice = null;
  if (cfg.voice.enabled) {
    voice = createVoice({ voiceCfg: cfg.voice, vad: createVad(cfg.voice.vad), stt: createStt(cfg.voice.stt), tts: createTts(cfg.voice.tts), targetState, orchestrator, labelOf: (id) => machines[id].label, log,
      ready: () => fetch(new URL('/health', cfg.voice.stt.url), { signal: AbortSignal.timeout(1500) }).then(() => true, () => false), // any answer will do
      send: (c, o) => c.ws.readyState === 1 && c.ws.send(JSON.stringify(o)), sendBinary: (c, b) => c.ws.readyState === 1 && c.ws.send(b) });
  }

  // paired devices (server/core/devices.js); the old shared ui.token stays usable through its legacy path until the owner revokes it
  const devices = createDevices({ dataDir: cfg.dataDir, legacyToken: () => currentUiToken(cfg) });
  const auth = createAuth({ tokens, reload, devices });
  const chatLock = createChatLock({ dataDir: cfg.dataDir }); // the PIN on the saved chats (docs/decisions.md C-06)
  setInterval(() => { reload(); auth.reload(); }, 60_000).unref();
  const health = createHealth({ llm, queue, router, machines, contextLength: cfg.models.contextLength });
  const server = http.createServer();
  wsApi = attachWs({ server, cfg, auth, bus, gate, orchestrator, targetState, prompts, router, conversations, telemetry, health, digest, agentTasks: tasks, modes, backend, reminders, voice, chatLock, terminals: createTerminals({ terminal: router.terminal, audit, target: () => targetState.get() }), devices, log });
  // The Intel page's browser view: the person's own page in the guarded browser of the active target (its own context, apart from the model's, F4-3). Reaches the
  // agent only through router.capabilities (allowlisted routes). Everything but looking is audited; typed text is never logged.
  const VIEW = { navigate: 'view_navigate', click: 'view_click', type: 'view_type', press: 'view_press', scroll: 'view_scroll', back: 'view_back', forward: 'view_forward', reload: 'view_reload', close: 'view_close', tab: 'view_tab', dialog: 'view_dialog', pick: 'view_pick', copy: 'view_copy', upload: 'view_upload', resume: 'view_resume', stop: 'view_stop', window: 'view_window', lent: 'view_lent', input: 'view_input' };
  const QUIET_VIEW = new Set(['scroll', 'input', 'pick', 'copy', 'window', 'lent']); // the mouse and the keys: what the person types is not written down
  const browserView = {
    // the live picture of the active computer's browser (sidecars/browser-guard/view.js), for as long as the signal lasts
    async stream(signal) { const r = await router.capabilities(targetState.get()).browserStream({ signal }); if (r.status !== 200) throw Object.assign(new Error(r.status === 503 ? 'The browser is not running on this computer.' : 'The helper on this computer is older than this app. Restart it.'), { status: 409 }); return r.body; },
    // the site JARVIS's own tab is on, with the site's icon unless the asker has it (have: a host); for the app only, the model never gets it
    async site(have) { const r = await router.capabilities(targetState.get()).browser('GET', '/view_site').catch(() => null); const s = r?.status === 200 ? r.json : null; return { host: s?.host ?? null, icon: s?.host && s.host !== have ? s.icon ?? null : null, loading: !!s?.loading }; },
    async shot(ifNoneMatch) {
      const target = targetState.get();
      const caps = router.capabilities(target);
      const st = await caps.browser('GET', '/view_state').catch(() => null);
      if (!st?.json?.running) return null;
      const r = await caps.browser('GET', '/view_screenshot');
      if (!r.json?.jpeg) return null;
      const jpeg = Buffer.from(r.json.jpeg, 'base64');
      const etag = `"${target}-${crypto.createHash('sha1').update(jpeg).digest('hex')}"`;
      return ifNoneMatch === etag ? { unchanged: true, etag } : { jpeg, etag, url: st.json.url, target };
    },
    async act(body) {
      const route = Object.hasOwn(VIEW, body?.type) ? VIEW[body.type] : null;
      if (!route) return { status: 'refused', reason: 'unknown action' };
      const target = targetState.get();
      const { type, ...args } = body;
      const noted = type === 'type' ? { characters: String(args.text ?? '').length } : type === 'upload' ? { files: (args.files ?? []).map((f) => String(f?.name ?? '').slice(0, 100)) } : type === 'dialog' ? { accept: args.accept === true } : args;
      if (!QUIET_VIEW.has(type)) audit.append({ component: 'browser-view', source: 'user', target, action: `view_${type}`, args: noted, tier: 'T1', decision: 'auto', outcome: 'sent' }).catch(() => {});
      const r = await router.capabilities(target).browser('POST', `/${route}`, args).catch((e) => ({ json: { status: 'error', reason: e.message } }));
      return r.json ?? { status: 'error', reason: 'the browser did not answer' };
    },
  };
  // The LaTeX pad (Ctrl+L) asks here when what was typed is words, not symbols: one short model call, bare LaTeX back.
  const latex = async (text) => {
    if (!text.trim()) return { latex: '' };
    const r = await queue.run('interactive', (signal) => llm.chat({ messages: [{ role: 'system', content: 'Convert the maths the user describes into LaTeX. Reply with the LaTeX only: no dollar signs, no code fences, no explanation.' }, { role: 'user', content: text }], tools: null, use: 'tools', signal, maxTokens: 300 }));
    return { latex: cleanLatex(r.content) };
  };
  let bundleCache ={ at: 0, zip: null };
  const bundle = async () => {
    if (bundleCache.zip && Date.now() - bundleCache.at < 60_000) return bundleCache.zip;
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-bundle-'));
    try { const b = await buildMacBundle({ root: cfg.root, outDir: out }); bundleCache = { at: Date.now(), zip: fs.readFileSync(b.zip) }; } finally { fs.rmSync(out, { recursive: true, force: true }); }
    return bundleCache.zip;
  };
  // the panel's Changes tab asks the computer's agent (it runs git), the Files tab reads the PC's folder here
  const projectFiles = createProjectFiles({ dataDir: cfg.dataDir });
  const fromAgent = async (name, args) => { const r = await router.capabilities(targetState.get()).call(name, args); if (!r.ok) throw Object.assign(new Error(/unknown action/.test(r.error ?? '') ? 'The helper on this computer is older than this app. Restart it.' : r.error ?? 'no answer'), { status: 409 }); return r.data; };
  const onPc = async () => { if (targetState.get() !== 'pc') throw Object.assign(new Error('The files of the Mac cannot be shown from here yet. Switch to the PC.'), { status: 409 }); return pcProject(); };
  // the Files tab's other roots: only a folder the person added to this project, named exactly as it is stored
  const rootOf = (main, root) => { if (!root) return main; if (folders.extras(main).includes(root)) return root; throw Object.assign(new Error('that folder is not part of this project'), { status: 404 }); };
  const projectView = { changes: () => fromAgent('project_changes', {}), diff: (file) => fromAgent('project_diff', { file }), list: async (p, root) => { const main = await onPc(); const r = projectFiles.list(rootOf(main, root), p); return p || root ? r : { ...r, also: folders.extras(main) }; }, file: async (p, root) => projectFiles.read(rootOf(await onPc(), root), p) };
  // Show in Explorer or Finder, the person's own press: the computer's agent finds its project folder itself (no path goes to it)
  const reveal = async () => {
    const target = targetState.get();
    const r = await router.capabilities(target).call('project_reveal', {}).catch((e) => ({ ok: false, error: e.message }));
    audit.append({ component: 'project', source: 'user', target, action: 'project_reveal', args: {}, tier: 'T1', decision: 'auto', outcome: r.ok ? 'ok' : 'error' }).catch(() => {});
    if (!r.ok) throw Object.assign(new Error(/unknown action|unsupported/.test(r.error ?? '') ? 'The helper on this computer is older than this app. Restart it.' : r.error ?? 'no answer'), { status: 409 });
    return {};
  };
  const accounts = createGoogleAccounts({ dataDir: cfg.dataDir, clientFile: resolveData(cfg, cfg.digest.google.clientFile) });
  registerGoogleTools(router, { accounts, clientFile: resolveData(cfg, cfg.digest.google.clientFile) });
  const msClientFile = path.join(cfg.dataDir, 'tokens', 'microsoft-client.json');
  const msAccounts = createMicrosoftAccounts({ dataDir: cfg.dataDir, clientFile: msClientFile });
  registerMicrosoftTools(router, { accounts: msAccounts, clientFile: msClientFile });
  const tokenAccounts = Object.fromEntries([['github', checkGithub, tidyGithub], ['notion', checkNotion, tidyNotion], ['apple', checkApple, tidyApple]].map(([provider, check, tidy]) => [provider, createTokenAccounts({ provider, dataDir: cfg.dataDir, check, tidy })]));
  registerGithubTools(router, { accounts: tokenAccounts.github });
  registerNotionTools(router, { accounts: tokenAccounts.notion });
  registerAppleTools(router, { accounts: tokenAccounts.apple });
  registerGithubWrites(router, { accounts: tokenAccounts.github });
  registerNotionWrites(router, { accounts: tokenAccounts.notion });
  registerAccountWrites(router, { timezone: cfg.schedules.timezone, services: {
    google: { accounts, clientFor: (a) => createGoogle({ clientFile: resolveData(cfg, cfg.digest.google.clientFile), tokenFile: a.tokenFile }), ...googleWrites },
    microsoft: { accounts: msAccounts, clientFor: (a) => createMicrosoft({ clientFile: msClientFile, tokenFile: a.tokenFile, can: a.can }), ...microsoftWrites },
    apple: { accounts: tokenAccounts.apple, clientFor: (a) => appleLogin(a), ...appleWrites },
  } });
  const day = createDayFacts({ timeZone: cfg.schedules.timezone, enabled: cfg.digest.calendar !== false, readers: dayReaders({ googleAccounts: accounts, googleClientFile: resolveData(cfg, cfg.digest.google.clientFile), msAccounts, msClientFile, appleAccounts: tokenAccounts.apple }) });
  const osint = createOpensky({ dataDir: cfg.dataDir, watchFile: path.join(cfg.root, 'config', 'osint-watch.json') });
  server.on('request', createHttpHandler({ cfg, auth: { check: (h, o) => auth.check(h, o) }, devices, devicesChanged: () => wsApi.sweep(), chatLock, chatLockChanged: () => bus.publish('chat-lock.changed'), llmProxy, environment: async () => {
    const machine = targetState.get();
    const facts = prompts.facts(machine) ?? (await prompts.refresh(machine).then((e) => e.facts).catch(() => null)) ?? {};
    const workspace = facts.workspace_dir ?? machines[machine]?.workspaceDir ?? null;
    const project = machine === 'pc' ? pcProject(workspace) : null;
    const git = project ? gitInfo(project) : null;
    return { machine, label: machines[machine]?.label ?? machine, hostname: facts.hostname ?? null, os: facts.os_version ?? facts.os ?? null, user: facts.user ?? null, folder: workspace, project, ...(project ? folders.info(project) : {}), branch: git?.branch ?? null, dirty: git?.dirty ?? null, repo: git ? true : machine === 'pc' ? false : null, remote: { on: true, url: cfg.machines.server.url ?? null, devices: clientCount() } };
  }, setProject: (b) => (b.add !== undefined ? folders.add(pcProject(), b.add) : b.remove !== undefined ? folders.remove(pcProject(), b.remove) : folders.set(b.folder)), browseFolders: folders.browse, reveal, models: {
    list: () => llm.listModels(),
    canSee: () => llm.canSee(),
    select: async (key, opts = {}) => {
      if (queue.active() + queue.depth() > 0) throw Object.assign(new Error('The model is answering right now. Try again when it has finished.'), { status: 409 });
      const r = await queue.run('interactive', () => llm.selectModel(key, opts)); // a message sent meanwhile waits for the load
      const now = r.models.find((m) => m.key === r.active); // what is loaded now, so a restart comes back to the same vision; the context follows from it (profiles.*.vision.context)
      try { fs.writeFileSync(choiceFile, JSON.stringify({ model: key, vision: now?.vision?.available ? now.vision.on : undefined })); } catch (e) { log(`could not save the model choice: ${e.message}`); }
      await health({ fresh: true }).catch(() => {}); // refreshes the cached health, so the next push to the app names the new model
      return r;
    },
  }, project: projectView, health, audit, conversations, projects, digest, osint, accounts, msAccounts, tokenAccounts, day, browserView, bundle, latex, buildState: (convId, w) => wsApi.buildState(convId, w), promptInfo: async () => { const target = targetState.get(); return { target, system: await prompts.build(target, { withNotes: false }), personal: mind.profileText(), max: mind.profileMax, notes: mind.store.items({ state: 'live' }).length }; }, setPersonal: (t) => mind.setProfileText(t), memory: createMemoryRoutes({ mind, bus }), log }));

  // F3-7: a Host allowlist in front of every request and socket, here and on the loopback twin below (DNS rebinding)
  guardHost(server);

  // The same handlers also answer on loopback, so this PC's own app works whatever the network address does (Tailscale down, a new LAN IP).
  const loopback = http.createServer();
  let lateBind = null;
  for (const ev of ['request', 'upgrade']) server.listeners(ev).forEach((l) => loopback.on(ev, l));

  return {
    cfg, bus, router, gate, audit, orchestrator, targetState, telemetry, scheduler, digest, reminders, tasks, wsApi, server,
    async start({ port = cfg.machines.server.port, host, resolve = () => resolveBind(cfg.machines.server.bind), lookAgainMs = 15_000 } = {}) {
      const bind = host ? { host, reason: 'given' } : resolve();
      await new Promise((ok, no) => { server.once('error', no); server.listen(port, bind.host, ok); });
      fs.writeFileSync(path.join(cfg.dataDir, 'server.pid'), String(process.pid)); // scripts/launch-app.js restarts a server older than the code
      const a0 = server.address();
      if (!['127.0.0.1', '0.0.0.0', '::', '::1'].includes(bind.host)) await new Promise((ok) => { loopback.once('error', (e) => { log(`not also listening on 127.0.0.1: ${e.message}`); ok(); }); loopback.listen(a0.port, '127.0.0.1', ok); });
      // Windows starts this before Tailscale is up: look again until its address is there, and answer on it too, so the phone gets in without a restart
      else if (!host && bind.host === '127.0.0.1') {
        lateBind = setInterval(() => {
          const late = resolve();
          if (late.host === '127.0.0.1' || loopback.listening) return;
          loopback.once('error', (e) => log(`not yet on ${late.host}: ${e.message}`));
          loopback.listen(a0.port, late.host, () => { clearInterval(lateBind); log(`JARVIS server now also listening on ${late.host}:${a0.port} (${late.reason})`); });
        }, lookAgainMs);
        lateBind.unref();
      }
      bridge.start(); telemetry.start(); scheduler.start(); mind.keeper.start();
      const rem = setInterval(() => reminders.tick(), 10_000); rem.unref();
      const a = server.address();
      log(`JARVIS server listening on ${a.address}:${a.port} (${bind.reason})`);
      return a;
    },
    async stop() {
      clearInterval(lateBind);
      gate.denyAll(); orchestrator.abortAll(); bridge.stop(); mind.keeper.stop(); scheduler.stop(); telemetry.stop(); wsApi.close();
      server.closeAllConnections?.();
      loopback.closeAllConnections?.();
      await new Promise((ok) => server.close(ok));
      if (loopback.listening) await new Promise((ok) => loopback.close(ok));
    },
  };
}

if (isMain(import.meta.url)) {
  const logFile = path.join(dataPath(loadConfig({ only: ['machines.json'] }), 'logs'), 'server.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const log = (l) => { const line = `${new Date().toISOString()} ${l}\n`; process.stderr.write(line); try { fs.appendFileSync(logFile, line); } catch { /* disk full: keep running */ } };
  installProcessGuards(log);
  const app = await createServerApp({ log });
  await app.start();
  const stop = async () => { await app.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
