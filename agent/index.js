// The agent: runs on every machine, executes registry actions and hosts the OpenCode and browser sidecars. Only the JARVIS
// server may call it: bearer token of this machine, caller address on the allowlist, no browser Origin, rate limit on failures. What makes
// something run here (coding agents, permission answers, terminals) also needs the server's own signature (shared/server-proof.js).
//   GET /health  GET /info  GET /actions  POST /action/:name {args, dryRun}  GET /events (SSE)  /opencode/*  /browser/*  /terminal/*
// Start: node agent/index.js [--machine pc|mac]   (default: the machine whose os matches this computer)
import http from 'node:http';
import { Readable } from 'node:stream';
import path from 'node:path';
import { loadConfig, tokenPath, dataPath } from '../server/core/config.js';
import { createAuth, loadTokens, createLimiter } from '../server/core/auth.js';
import { createRegistry } from './registry/mod.js';
import { getInfo } from './info.js';
import { createTerminals } from './terminal.js';
import { projectRoot } from './registry/git.js';
import { ipAllowed, isLoopback, resolveBind, agentCallers } from '../shared/net.js';
import { installProcessGuards, isMain } from '../shared/util.js';
import { createLog } from '../shared/log-file.js';
import { checkProxy, isReplyRoute, replyBodyOk } from '../shared/proxy-routes.js';
import { PROOF_HEADER, needsProof, wantsProof, createProofCheck } from '../shared/server-proof.js';

const MAX_BODY = 1024 * 1024;
const MAX_UPLOAD = 36_000_000; // the files of /browser/view_upload come inside the body; the same cap as the server's (api/http.js)

function readRaw(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const parse = (raw) => { if (!raw.length) return {}; try { return JSON.parse(raw.toString('utf8')); } catch { throw Object.assign(new Error('body must be JSON'), { status: 400 }); } };
const readJson = async (req) => parse(await readRaw(req));
const send = (res, status, obj) => { if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

/**
 * sidecars: { opencode?, browser? } each { status(), proxy(req, res, subpath), events? (EventEmitter emitting 'event') }.
 */
export function createAgent({ cfg, machineId, registry, sidecars = {}, terminals = createTerminals({ cwd: () => projectRoot(registry.ctx) }), tokens, log = () => {}, version = '1' }) {
  const machine = cfg.machines.machines[machineId];
  // the PC's tailnet address only (or loopback for the PC's own agent); never a private range, whatever an older config lists
  const callers = agentCallers(machine, cfg.machines.server?.url);
  const auth = createAuth({ tokens, limiter: createLimiter(), reload: () => loadTokens(cfg) });
  const proof = createProofCheck({ dataDir: cfg.dataDir, machine: machineId });
  let lastReload = Date.now();
  const sseClients = new Set();
  const started = Date.now();
  let info = null;

  // Relay sidecar events (OpenCode permission requests, task events) to whoever is listening on /events.
  for (const [name, sc] of Object.entries(sidecars)) {
    sc.events?.on?.('event', (e) => { const line = `data: ${JSON.stringify({ sidecar: name, ...e })}\n\n`; for (const r of sseClients) r.write(line); });
  }

  // what the person pointed at on this screen (registry events), to the same listener
  registry.events?.on('event', (e) => { const line = `data: ${JSON.stringify({ sidecar: 'desktop', ...e })}\n\n`; for (const r of sseClients) r.write(line); });

  // The body of a request that needs the server's signature; throws (403, with what to do) when it has none. The machine token is not enough.
  async function signedBody(req, max) {
    const raw = await readRaw(req, max);
    const why = proof.check(req.headers[PROOF_HEADER], req.method, req.url, raw);
    if (why) { log(`refused an unproven ${req.method} to ${String(req.url).slice(0, 120).replace(/[^\w/.-]/g, '?')}: ${why}`); throw Object.assign(new Error(why), { status: 403 }); }
    return raw;
  }

  async function handle(req, res) {
    try {
      const ip = req.socket.remoteAddress;
      if (!ipAllowed(ip, callers)) return send(res, 403, { error: 'caller address not allowed' });
      if (req.headers.origin) return send(res, 403, { error: 'browsers are not allowed here' });
      if (Date.now() - lastReload > 30_000) { auth.reload(); lastReload = Date.now(); }
      const verdict = auth.check(req.headers.authorization, { roles: ['machine'], ip });
      if (!verdict.ok) return send(res, verdict.status, { error: verdict.status === 429 ? 'too many attempts' : 'unauthorized' });
      if (verdict.principal.machine !== machineId) return send(res, 403, { error: 'token belongs to another machine' });

      const url = new URL(req.url, 'http://agent');
      const p = url.pathname;
      if (req.method === 'GET' && p === '/health') {
        return send(res, 200, { ok: true, machine: machineId, os: registry.ctx.os, version, uptimeSeconds: Math.round((Date.now() - started) / 1000), serverKey: proof.fingerprint(), sidecars: Object.fromEntries(Object.entries(sidecars).map(([k, v]) => [k, v.status?.() ?? {}])) });
      }
      if (req.method === 'GET' && p === '/info') { info = await getInfo({ machine: { ...machine, workspaceDir: registry.ctx.workspaceDir }, jarvisDirs: [cfg.root, cfg.dataDir].filter(Boolean) }); registry.ctx.facts = info; return send(res, 200, info); }
      if (req.method === 'GET' && p === '/actions') return send(res, 200, { actions: registry.list(), missing: registry.missing() });
      const act = p.match(/^\/action\/([a-z][a-z0-9_]*)$/);
      if (req.method === 'POST' && act) {
        const body = proof.fingerprint() ? parse(await signedBody(req)) : await readJson(req);
        return send(res, 200, await registry.execute(act[1], { args: body.args ?? {}, dryRun: body.dryRun === true }));
      }
      if (req.method === 'GET' && p === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        res.write(': connected\n\n');
        sseClients.add(res);
        const beat = setInterval(() => res.write(': ping\n\n'), 15_000);
        beat.unref?.();
        res.on('close', () => { clearInterval(beat); sseClients.delete(res); });
        return undefined;
      }
      // the person's terminals (terminal.js): one streamed answer per shell
      if (req.method === 'POST' && p === '/terminal/open') { await terminals.open(res, parse(await signedBody(req))); return undefined; }
      const term = p.match(/^\/terminal\/([0-9a-f]{16})\/(input|resize)$/);
      if (req.method === 'POST' && term) { const b = parse(await signedBody(req)); return send(res, (term[2] === 'input' ? terminals.input(term[1], b.data) : terminals.resize(term[1], b)) ? 200 : 404, {}); }
      // Sidecars: the raw address (never decoded) must be one of the server's own routes with its method (shared/proxy-routes.js), and
      // a permission answer may only be once or reject.
      const side = String(req.url ?? '').match(/^\/(opencode|browser|claude)(\/[^]*)?$/);
      if (side) {
        let sub;
        try { sub = checkProxy(side[1], req.method, side[2] ?? '/'); } catch (e) { return send(res, 403, { error: e.message }); }
        const sc = sidecars[side[1]];
        if (!sc?.proxy) return send(res, 503, { error: `${side[1]} is not running on this machine` });
        if (!needsProof(req.method, req.url) && !(wantsProof(req.method, req.url) && proof.fingerprint())) return sc.proxy(req, res, sub);
        const raw = await signedBody(req, side[1] === 'browser' && sub === '/view_upload' ? MAX_UPLOAD : MAX_BODY);
        if (isReplyRoute(side[1], sub)) {
          const body = parse(raw);
          if (!replyBodyOk(body)) return send(res, 403, { error: 'a permission answer may only be once or reject' });
          return sc.proxy(req, res, sub, body);
        }
        return sc.proxy(Object.assign(Readable.from(raw.length ? [raw] : []), { method: req.method, headers: req.headers }), res, sub); // the body was read for the check
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      log(`agent error: ${e.stack ?? e}`);
      return send(res, e.status ?? 500, { error: e.status ? e.message : 'internal error' });
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.requestTimeout = 0; // SSE and proxied streams are long
  return {
    server,
    listen: (port, host) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server.address())); }),
    close: () => new Promise((resolve) => { for (const r of sseClients) r.end(); terminals.closeAll(); registry.stopBackground(); server.closeAllConnections?.(); server.close(resolve); }),
  };
}

if (isMain(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i === -1 ? null : process.argv[i + 1]; };
  const cfg = loadConfig();
  const machineId = arg('--machine') ?? (process.platform === 'darwin' ? 'mac' : 'pc');
  const machine = cfg.machines.machines[machineId];
  if (!machine) { console.error(`Unknown machine "${machineId}"`); process.exit(1); }
  if (machine.os !== process.platform) { console.error(`This computer is ${process.platform} but machine "${machineId}" is ${machine.os} in machines.json.`); process.exit(1); }
  const logFile = path.join(dataPath(cfg, 'logs'), `agent-${machineId}.log`);
  const logs = path.dirname(logFile);
  const log = createLog(logFile, { also: ['agent.log', 'com.jarvis.agent.out.log', 'com.jarvis.agent.err.log'].map((f) => path.join(logs, f)) }); // where the launcher or launchd sends its output
  installProcessGuards(log);
  const tokens = loadTokens(cfg);
  if (!tokens.machines[machineId]) { console.error(`No token for ${machineId}. Run: npm run gen-tokens (and copy ${path.basename(tokenPath(cfg, machineId))} to this computer).`); process.exit(1); }
  const registry = createRegistry({ cfg, machineId });
  registry.ensureWorkspace();
  const { sidecars, stopSidecars } = await (await import('./sidecars/start.js')).startSidecars({ cfg, machineId, registry, log });
  const agent = createAgent({ cfg, machineId, registry, sidecars, tokens, log });
  const loopbackOnly = (machine.allowedCallers ?? []).every((c) => isLoopback(c));
  const bind = loopbackOnly ? { host: '127.0.0.1', reason: 'only local callers are allowed' } : resolveBind('tailscale'); // the tailnet or loopback, never the LAN
  const addr = await agent.listen(machine.agentPort, bind.host);
  log(`agent ${machineId} listening on ${addr.address}:${addr.port} (${bind.reason})`);
  registry.startScreen({ log });
  const stop = async () => { await stopSidecars(); await agent.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
