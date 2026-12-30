// The JARVIS server (runs on the PC): composes the model path, the chokepoint (router, policy, gate, audit), the chat loop, the
// coding-agent and browser tools, telemetry, the scheduler and digest, voice, and the HTTP/WebSocket API. Start: npm run server
import http from 'node:http';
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
import { createModelChoice } from './core/model-choice.js';
import { createQueue } from './core/llm-queue.js';
import { createLlmProxy } from './core/llm-proxy.js';
import { createOrchestrator, reportBack } from './core/orchestrator.js';
import { createWeb, registerWebTools } from './core/web-tools.js';
import { createSkills, registerSkillTools } from './core/skills.js';
import { createNamer } from './core/chat-names.js';
import { createChatEdit } from './core/chat-edit.js';
import { createAgentTasks, registerAgentTaskTool } from './core/agent-tasks.js';
import { createOpencodeBridge } from './core/opencode-bridge.js';
import { createScreenPoint } from './core/screen-point.js';
import { createPermissionMode } from './core/permission-mode.js';
import { createCodeBackend } from './core/code-backend.js';
import { registerBrowserTools } from './core/browser-tools.js';
import { createBrowserView } from './core/browser-view.js';
import { registerAttachmentTools } from './core/attachment-tools.js';
import { registerComputerTools } from './core/computer-tools.js';
import { createShownRoutines, createTeaching } from './core/shown-routines.js';
import { registerTransfer } from './core/file-transfer.js';
import { registerGoogleTools } from './core/google-tools.js';
import { createReminders, registerTimeTools } from './core/reminders.js';
import { createMind } from './memory/index.js';
import { registerMemoryTools } from './memory/tools.js';
import { registerTaskList } from './core/task-list.js';
import { createScheduler } from './core/scheduler.js';
import { createTelemetry, createLhmProvider, createMacProvider, createPcProvider } from './telemetry/index.js';
import { summarize } from './telemetry/summary.js';
import { createGoogle } from './digest/google.js';
import { createDigestSources } from './digest/sources.js';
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
import { ensureServerKey } from '../shared/server-proof.js';
import { createLog } from '../shared/log-file.js';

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

  // the server's signing key (F4-1): only what it signs may start coding work, answer a permission or open a terminal on a machine
  const serverKey = ensureServerKey(cfg.dataDir);
  if (serverKey.made) log('created the server key: the Mac takes it with its next update (on the Mac: node scripts/update.js)');

  const bus = createBus();
  // the audit key and mark (data/tokens): every line is an HMAC and the log's length is recorded outside data/audit (F1-5)
  const auditKey = auditKeyFor(cfg.dataDir, { create: true });
  const audit = createAuditLog({ dir: dataPath(cfg, 'audit'), ...auditKey });
  let wsApi = null;
  const clientCount = () => wsApi?.clientCount() ?? 0;
  const gate = createGate({ audit, bus, clientCount, dataDir: cfg.dataDir, timeoutMs: cfg.policy.approvalTimeoutMs, expiryMs: cfg.policy.pendingExpiryMs, key: auditKey.key });
  const modes = createPermissionMode({ dataDir: cfg.dataDir, bus }); // the mode under the message box; the policy reads it for the model's own tool calls too
  const policy = createPolicy(cfg.policy, { getMode: () => modes.get() });
  const router = createToolRouter({ cfg, policy, gate, audit, tokens: (id) => tokens.machines[id]?.[0] ?? '', sign: serverKey.sign });
  const targetState = createTargetState({ dataDir: cfg.dataDir, machines: ids, bus });
  const conversations = createConversations({ dir: dataPath(cfg, 'conversations'), onChange: (id) => bus.publish('conversations.changed', { id }) });
  const projects = createProjects({ dir: cfg.dataDir, onChange: () => bus.publish('projects.changed') });
  const folders = createProjectFolder({ dataDir: cfg.dataDir, protect });
  // the PC's project folder: the one the person picked, else the working folder if it is a repository, else the folder JARVIS itself runs from
  const pcProject = (workspace = prompts.facts('pc')?.workspace_dir ?? machines.pc?.workspaceDir ?? null) => folders.picked() ?? (workspace && gitInfo(workspace) ? workspace : cfg.root);
  const prompts = createPromptBuilder({ prompts: cfg.prompts, machines, timezone: cfg.schedules.timezone, getInfo: (id) => router.info(id), notes: () => mind.profile(), projectFolders: (id) => (id === 'pc' ? [pcProject(), ...folders.extras(pcProject())] : []) });
  const llm = createLlmClient({ config: cfg.models });
  const choice = createModelChoice({ dataDir: cfg.dataDir, llm, modelId: cfg.models.modelId, log });
  const queue = createQueue({ concurrency: cfg.models.concurrency, preempt: !!cfg.models.preemptInteractive });
  const mind = createMind({ dataDir: cfg.dataDir, llm, queue, conversations, bus, timezone: cfg.schedules.timezone, log }); // what he remembers (docs/memory-design.md)
  // the owner's SearXNG address, if any; else DuckDuckGo
  let searxng = '';
  try { searxng = String(JSON.parse(fs.readFileSync(path.join(cfg.root, 'config', 'web.json'), 'utf8')).searxng ?? ''); } catch { /* none */ }
  registerWebTools(router, createWeb({ sites: cfg.policy.browser, searxng }));
  const skills = createSkills({ dir: path.join(cfg.root, 'skills') });
  registerSkillTools(router, skills);
  const orchestrator = createOrchestrator({ llm, queue, router, prompts, conversations, targetState, bus, models: cfg.models, mind, skills, projects });
  const chatEdit = createChatEdit({ conversations, orchestrator, llm, queue, prompts, targetState, bus, models: cfg.models, mind, log });
  createNamer({ llm, queue, conversations, bus, log }); // names chats after their replies, only while nobody waits
  const llmProxy = createLlmProxy({ llm, queue, audit, modelId: cfg.models.modelId });

  const backend = createCodeBackend({ dataDir: cfg.dataDir, bus });
  const tasks = createAgentTasks({ router, bus, audit, conversations, dataDir: cfg.dataDir, taskTimeoutMs: cfg.policy.opencode.taskTimeoutMs, modes, backend, busy: (convId) => orchestrator.isBusy(convId), onNote: (convId, note) => { reportBack({ orchestrator, conversations, convId, note, log }).catch((e) => log(`report back failed: ${e.message}`)); } });
  registerAgentTaskTool(router, tasks);
  registerBrowserTools(router, { notify: (m) => bus.publish(m.type, m) });
  const pointAt = createScreenPoint({ router, machines, windows: { hasLocal: () => !!wsApi?.hasLocal(), toLocal: (m) => !!wsApi?.toLocal(m) }, log });
  const shownRoutines = createShownRoutines({ dataDir: cfg.dataDir }), teaching = createTeaching({ router, store: shownRoutines, machines: cfg.machines.machines, log });
  const bridge = createOpencodeBridge({ screen: (m, ev) => (ev.type === 'teach.ended' ? teaching.on(m, ev) : pointAt.on(m, ev)), router, gate, audit, tasks, policyCfg: cfg.policy, policy, machines, modes, log, alert: (reason) => bus.publish('security.alert', { reason }), protect: (m) => (m === 'pc' ? [cfg.root, cfg.dataDir] : []), trusted: (m) => [...(m === 'pc' ? [folders.picked()] : []), ...(cfg.policy.opencode.trustedFolders?.[m] ?? [])].filter(Boolean) });

  // The head of the audit chain, sent to the Mac (system action audit_anchor; an old Mac agent without it is skipped). A PC-side rewrite
  // of the whole log cannot match anchors kept on another machine.
  const anchorOffBox = () => router.anchors.store('mac').catch(() => null);
  setTimeout(() => { anchorOffBox().catch(() => {}); }, 60_000).unref?.();

  const reminders = createReminders({ dataDir: cfg.dataDir, bus, clientCount, timezone: cfg.schedules.timezone });
  const jobRun = async (name) => {
    if (name === 'digest') return digest.run({});
    if (name === 'pending-approvals-expire') { gate.expire(); return reminders.tick(); }
    if (name === 'audit-verify') {
      // the chain itself, then the anchors kept on the Mac (a rewrite of the whole log cannot match them), then a new anchor there
      const v = audit.verify();
      const anchors = await router.anchors.read('mac').catch(() => null);
      const errors = [...v.errors, ...(anchors?.ok ? audit.checkAnchors(anchors.data?.anchors) : [])];
      if (errors.length) { bus.publish('digest.error', { reason: `audit log check failed: ${errors[0]}` }); throw new Error(errors[0]); }
      await anchorOffBox();
      return undefined;
    }
    if (name === 'log-rotate') return telemetry.prune();
    return undefined; // telemetry-rollup: the telemetry service already writes minute rows; this job exists so the schedule shows it
  };
  // digest.json "enabled": false switches the scheduled digest off too
  const schedules = cfg.digest.enabled === false ? { ...cfg.schedules, jobs: { ...cfg.schedules.jobs, digest: { ...cfg.schedules.jobs.digest, enabled: false } } } : cfg.schedules;
  const scheduler = createScheduler({ schedules, dataDir: cfg.dataDir, run: jobRun, log });
  registerMemoryTools(router, { mind, conversations, bus });
  registerTaskList(router);
  registerTimeTools(router, { reminders, scheduler, timezone: cfg.schedules.timezone });

  // an action that is off on the Mac (battery_status by default) is skipped, not called: a call would only be refused and audited (F3-8)
  const macInvoke = async (name) => { if (!router.has(name, 'mac')) throw new Error(`${name} is off`); const r = await router.invoke({ name, args: {} }, { target: 'mac', source: 'scheduled', job: 'telemetry-rollup' }); if (!r.ok) throw new Error(r.error ?? 'failed'); return r.data; };
  const telemetry = createTelemetry({ bus, dataDir: cfg.dataDir, providers: { pc: createPcProvider({ lhm: createLhmProvider({ url: env.LHM_URL }) }), mac: createMacProvider({ invoke: macInvoke }) }, log });
  const google = createGoogle({ clientFile: resolveData(cfg, cfg.digest.google.clientFile), tokenFile: resolveData(cfg, cfg.digest.google.tokenFile) });
  const accounts = createGoogleAccounts({ dataDir: cfg.dataDir, clientFile: resolveData(cfg, cfg.digest.google.clientFile) });
  const msClientFile = path.join(cfg.dataDir, 'tokens', 'microsoft-client.json');
  const msAccounts = createMicrosoftAccounts({ dataDir: cfg.dataDir, clientFile: msClientFile });
  const tokenAccounts = Object.fromEntries([['github', checkGithub, tidyGithub], ['notion', checkNotion, tidyNotion], ['apple', checkApple, tidyApple]].map(([provider, check, tidy]) => [provider, createTokenAccounts({ provider, dataDir: cfg.dataDir, check, tidy })]));
  // the digest reads every connected account; the single token of scripts/google-auth.js only while there is none
  const digestReads = createDigestSources({ legacy: google, legacyReady: () => fs.existsSync(resolveData(cfg, cfg.digest.google.tokenFile)), googleAccounts: accounts, googleClientFile: resolveData(cfg, cfg.digest.google.clientFile), msAccounts, msClientFile, appleAccounts: tokenAccounts.apple });
  const digest = createDigest({ llm, queue, google: digestReads, cfg: cfg.digest, dataDir: cfg.dataDir, bus, timezone: cfg.schedules.timezone, log, summarizeTelemetry: (fromMs, toMs) => summarize({ dir: telemetry.dir, machine: 'pc', fromMs, toMs, thresholds: cfg.digest.thresholds }) });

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
  wsApi = attachWs({ server, cfg, auth, bus, gate, orchestrator, targetState, prompts, router, conversations, telemetry, health, digest, agentTasks: tasks, modes, backend, reminders, voice, chatLock, teaching, terminals: createTerminals({ terminal: router.terminal, audit, target: () => targetState.get() }), devices, log });
  const browserView = createBrowserView({ view: router.view, target: () => targetState.get() });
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
    try { const b = await buildMacBundle({ root: cfg.root, outDir: out, serverKey: serverKey.publicPem }); bundleCache = { at: Date.now(), zip: fs.readFileSync(b.zip) }; } finally { fs.rmSync(out, { recursive: true, force: true }); }
    return bundleCache.zip;
  };
  // the panel's Changes tab asks the computer's agent (it runs git), the Files tab reads the PC's folder here
  const projectFiles = createProjectFiles({ dataDir: cfg.dataDir });
  const fromAgent = async (asked) => { const r = await asked; if (!r.ok) throw Object.assign(new Error(/unknown action/.test(r.error ?? '') ? 'The helper on this computer is older than this app. Restart it.' : r.error ?? 'no answer'), { status: 409 }); return r.data; };
  const onPc = async () => { if (targetState.get() !== 'pc') throw Object.assign(new Error('The files of the Mac cannot be shown from here yet. Switch to the PC.'), { status: 409 }); return pcProject(); };
  // the Files tab's other roots: only a folder the person added to this project, named exactly as it is stored
  const rootOf = (main, root) => { if (!root) return main; if (folders.extras(main).includes(root)) return root; throw Object.assign(new Error('that folder is not part of this project'), { status: 404 }); };
  const projectView = { changes: () => fromAgent(router.project.changes(targetState.get())), diff: (file) => fromAgent(router.project.diff(targetState.get(), file)), list: async (p, root) => { const main = await onPc(); const r = projectFiles.list(rootOf(main, root), p); return p || root ? r : { ...r, also: folders.extras(main) }; }, file: async (p, root) => projectFiles.read(rootOf(await onPc(), root), p) };
  // Show in Explorer or Finder, the person's own press: the computer's agent finds its project folder itself (no path goes to it)
  const reveal = async () => {
    const r = await router.project.reveal(targetState.get());
    if (!r.ok) throw Object.assign(new Error(/unknown action|unsupported/.test(r.error ?? '') ? 'The helper on this computer is older than this app. Restart it.' : r.error ?? 'no answer'), { status: 409 });
    return {};
  };
  const googleFiles = registerGoogleTools(router, { accounts, clientFile: resolveData(cfg, cfg.digest.google.clientFile) });
  const msFiles = registerMicrosoftTools(router, { accounts: msAccounts, clientFile: msClientFile, timeZone: cfg.schedules.timezone });
  registerGithubTools(router, { accounts: tokenAccounts.github });
  registerNotionTools(router, { accounts: tokenAccounts.notion });
  const appleFiles = registerAppleTools(router, { accounts: tokenAccounts.apple, timeZone: cfg.schedules.timezone });
  registerAttachmentTools(router, { services: { google: { accounts, ...googleFiles }, microsoft: { accounts: msAccounts, ...msFiles }, apple: { accounts: tokenAccounts.apple, ...appleFiles } } });
  registerComputerTools(router, bus, shownRoutines);
  registerTransfer(router, { machines: cfg.machines.machines });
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
      choice.save(key, r.models.find((m) => m.key === r.active), Number.isFinite(opts.context) ? opts.context : undefined);
      await health({ fresh: true }).catch(() => {}); // refreshes the cached health, so the next push to the app names the new model
      return r;
    },
  }, project: projectView, health, audit, conversations, chatEdit, stopChat: (id) => { orchestrator.abort(id); tasks.abortConv?.(id); }, projects, digest, osint, accounts, msAccounts, tokenAccounts, day, browserView, bundle, latex, buildState: (convId, w) => wsApi.buildState(convId, w), promptInfo: async () => { const target = targetState.get(); return { target, system: await prompts.build(target, { withNotes: false }), personal: mind.profileText(), max: mind.profileMax, notes: mind.store.items({ state: 'live' }).length }; }, setPersonal: (t) => mind.setProfileText(t), memory: createMemoryRoutes({ mind, bus }), log }));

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
  const log = createLog(logFile, { also: [path.join(path.dirname(logFile), 'launch.log')] });
  installProcessGuards(log);
  const app = await createServerApp({ log });
  await app.start();
  const stop = async () => { await app.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
