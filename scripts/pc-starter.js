// The PC's doorbell: a tiny always-on listener (started at logon) that starts the JARVIS server and the PC agent when the Mac
// asks, so opening JARVIS on the Mac works even if the server was stopped. Same ui.token as the server; same callers as the Mac.
//   node scripts/pc-starter.js        listens on port 7411 (server port + 1)
//   GET /health -> { server, agent }      POST /start -> starts what is down, returns what it is starting
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig, ROOT } from '../server/core/config.js';
import { createDevices } from '../server/core/devices.js';
import { currentUiToken } from '../server/core/auth.js';
import { ipAllowed, resolveBind, hostAllowed } from '../shared/net.js';
import { createLimiter } from '../server/core/auth.js';
import { reachable } from './wake.js';
import { background, freshen } from './launch-app.js';
import { isMain, safeEqual } from '../shared/util.js';
import { launcherHtml } from './phone-launcher.js';

// check(header, ip) -> true when the caller may start things: deviceCheck(devices) in use (a revoked or rotated token fails at once);
// the plain token compare is kept for tests that build a starter with one token.
// Who may ring: tailnet devices only (the phone and the Mac). machines.json server.starterCallers narrows it to their two addresses.
export const STARTER_CALLERS = ['100.64.0.0/10'];
// Where it listens: the Tailscale address, else loopback; never the LAN and never every address.
export const starterBind = (interfaces) => resolveBind('tailscale', interfaces);

export const deviceCheck = (devices) => (header, ip) => { const p = devices.authenticate(String(header ?? '').replace(/^Bearer /, ''), { ip }); return !!p && devices.can(p, 'start', { ip }).ok; };

export function createStarter({ token, check = null, allowed, ports, limiter = createLimiter(), probe = reachable, start = background, refresh = freshen, logs = path.join(ROOT, 'data', 'logs') }) {
  const state = async () => ({ server: await probe('127.0.0.1', ports.server), agent: await probe('127.0.0.1', ports.agent) });
  let starting = false;
  return async (req, res) => {
    const out = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!hostAllowed(req.headers.host)) return out(421, { error: 'host not allowed' }); // F3-7: DNS rebinding
    const ip = req.socket.remoteAddress;
    // no loopback exemption: behind tailscale serve or any local proxy every caller is loopback
    if (!ipAllowed(ip, allowed)) return out(403, { error: 'forbidden' });
    // the phone's home-screen page and its icon: no secrets in them (the key is in the address after #), so they need no token
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(launcherHtml({ serverPort: ports.server })); }
    // the offline shell: the launcher page is saved on the phone so the icon opens with the PC off (src/sw.js; needs HTTPS)
    if (req.method === 'GET' && req.url === '/sw.js') {
      try { const js = fs.readFileSync(path.join(ROOT, 'src', 'sw.js'), 'utf8'); res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(js.replace("const BUILD = '__BUILD__'", `const BUILD = 'starter-${crypto.createHash('sha256').update(launcherHtml({ serverPort: ports.server })).digest('hex').slice(0, 8)}'`)); } catch { return out(404, { error: 'not found' }); }
    }
    if (req.method === 'GET' && req.url === '/sw-precache.json') return out(200, ['/', '/apple-touch-icon.png']);
    if (req.method === 'GET' && req.url === '/apple-touch-icon.png') {
      try { const png = fs.readFileSync(path.join(ROOT, 'public', 'apple-touch-icon.png')); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' }); return res.end(png); } catch { return out(404, { error: 'not found' }); }
    }
    const given = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (limiter.blocked(ip)) return out(429, { error: 'too many attempts' });
    if (check ? !check(req.headers.authorization, ip) : !given || !safeEqual(given, token)) { limiter.fail(ip); return out(401, { error: 'unauthorized' }); }
    if (req.method === 'GET' && req.url === '/health') return out(200, await state());
    if (req.method !== 'POST' || req.url !== '/start') return out(404, { error: 'not found' });
    const s = await state();
    if (!s.agent) start('agent/index.js', ['--machine', 'pc'], path.join(logs, 'agent.log'));
    out(202, { starting: [!s.agent && 'agent', !s.server && 'server'].filter(Boolean) });
    if (!s.server && !starting) { // rebuild the UI first if src/ changed, so the Mac sees the current app
      starting = true;
      try { await refresh(); } catch { /* open the previous build */ }
      start('server/index.js', [], path.join(logs, 'server.log'));
      starting = false;
    }
  };
}

// Listens where resolve() says. Windows starts this at logon, before Tailscale is up: on loopback it looks again until the address is
// there and answers on that too (as server/index.js does), or the phone and the Mac could not start JARVIS until the next logon.
export async function listenStarter(handler, port, { resolve = () => starterBind(), lookAgainMs = 15_000, log = console.log } = {}) {
  const bind = resolve();
  const server = http.createServer(handler), late = http.createServer(handler);
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, bind.host, ok); });
  const at = server.address().port;
  log(`JARVIS starter on ${bind.host}:${at} (${bind.reason})`);
  let timer = null;
  if (bind.host === '127.0.0.1') {
    timer = setInterval(() => {
      const now = resolve();
      if (now.host === '127.0.0.1' || late.listening) return;
      late.removeAllListeners('error');
      late.once('error', (e) => log(`not yet on ${now.host}: ${e.message}`));
      late.listen(at, now.host, () => { clearInterval(timer); log(`JARVIS starter now also on ${now.host}:${at} (${now.reason})`); });
    }, lookAgainMs);
  }
  return { port: at, late, close: () => { clearInterval(timer); for (const s of [server, late]) { s.closeAllConnections(); s.close(); } } };
}

if (isMain(import.meta.url)) {
  const cfg = loadConfig({ only: ['machines.json'] });
  const m = cfg.machines;
  // the paired devices and the old shared token, read from disk on every request, so a revoke or a rotation applies here at once
  const devices = createDevices({ dataDir: cfg.dataDir, legacyToken: () => currentUiToken(cfg) });
  const port = (m.server.port ?? 7410) + 1;
  const handler = createStarter({ check: deviceCheck(devices), allowed: m.server.starterCallers ?? STARTER_CALLERS, ports: { server: m.server.port ?? 7410, agent: m.machines.pc.agentPort } });
  await listenStarter(handler, port);
}
