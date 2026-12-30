// Spawns the guarded Playwright service on 127.0.0.1 with a random token, restarts it with backoff, and proxies the agent's
// /browser/* routes to it. The two profiles (the person's and JARVIS's) are kept in data/browser; an open JARVIS window says in
// data/window-link.json how its tabs are reached (window/src/link.rs). The token never leaves this process.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { cleanEnv } from './opencode-manager.js';

export function createBrowserManager({ cfg, workspaceDir = null, port = 4001, env = process.env, log = () => {}, spawnFn = spawn, script = path.join(cfg.root, 'sidecars', 'browser-guard', 'server.js'), extraEnv = {}, readyTimeoutMs = 20_000 }) {
  const events = new EventEmitter();
  const st = { running: false, error: null, restarts: 0 };
  const token = crypto.randomBytes(24).toString('hex');
  let child = null;
  let stopping = false;
  let failures = 0;
  let timer = null;
  const call = (method, p, body) => new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${port}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, timeout: 60_000 }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(c).toString() })); });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout'))); // the option alone only says so, and a hung request would wait for ever
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

  async function start() {
    stopping = false;
    child = spawnFn(process.execPath, [script, '--port', String(port)], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], env: cleanEnv(env, { JARVIS_BROWSER_TOKEN: token, UV_THREADPOOL_SIZE: '32', ...(cfg.dataDir ? { JARVIS_BROWSER_PROFILES: path.join(cfg.dataDir, 'browser'), JARVIS_BROWSER_WINDOW: path.join(cfg.dataDir, 'window-link.json') } : {}), ...(workspaceDir ? { JARVIS_BROWSER_WORKSPACE: workspaceDir } : {}), ...(env.JARVIS_BROWSER_CHANNEL ? { JARVIS_BROWSER_CHANNEL: env.JARVIS_BROWSER_CHANNEL } : {}), ...extraEnv }, { allowSecret: [/^JARVIS_BROWSER_/] }) });
    const me = child;
    let ended = false;
    const answers = async () => {
      try { if ((await call('GET', '/health')).status !== 200) return false; } catch { return false; } // starting
      if (child !== me || ended) return false;
      st.running = true; st.error = null; failures = 0;
      return true;
    };
    me.on('exit', () => {
      ended = true;
      if (child !== me) return;
      st.running = false;
      if (stopping) return;
      failures += 1;
      st.restarts += 1;
      timer = setTimeout(() => start().catch(() => {}), Math.min(30_000, 1000 * 2 ** failures));
      timer.unref?.();
    });
    me.on('error', (e) => { st.error = e.message; });
    for (let i = 0; i < readyTimeoutMs / 250; i++) {
      if (await answers()) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    st.error = 'the browser service did not start';
    // it may only be slow (a first start, a busy PC): looked at again while it lives, or it would run and every call be told it does not
    (async () => { while (child === me && !ended && !(await answers())) await new Promise((r) => setTimeout(r, 1000).unref?.()); })();
    return false;
  }
  async function stop() { stopping = true; clearTimeout(timer); st.running = false; const c = child; child = null; try { await call('POST', '/close', {}); } catch { /* not running */ } c?.stdin?.end?.(); setTimeout(() => c?.kill(), 3000).unref?.(); } // its input closing makes it end by itself, so Chrome gets to write down the logins

  function proxy(req, res, sub) {
    if (!st.running) { res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{"error":"the browser service is not running on this machine"}'); }
    if (sub === '/view_stream') { // the live picture: passed on as it comes, ended when the reader goes
      const up = http.request(`http://127.0.0.1:${port}${sub}`, { headers: { authorization: `Bearer ${token}` } }, (r) => { res.writeHead(r.statusCode, { 'content-type': 'application/octet-stream' }); r.pipe(res); });
      up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      res.on('close', () => up.destroy());
      up.end();
      return undefined;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let json;
      try { json = body ? JSON.parse(body) : undefined; } catch { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":"body must be JSON"}'); } // thrown here it would leave the request without an answer
      call(req.method, sub, json).then((r) => { res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.text); }).catch(() => { res.writeHead(502); res.end('{"error":"the browser service did not answer"}'); });
    });
    return undefined;
  }
  return { start, stop, proxy, events, status: () => ({ ...st }) };
}
