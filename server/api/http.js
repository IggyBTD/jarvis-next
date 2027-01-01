// HTTP side of the server. Every route needs a bearer token (UI, machine or model token, per route); /v1 is the authenticated
// OpenAI-compatible proxy for OpenCode. Browser pages may call the REST routes only from the configured origins.
import fs from 'node:fs';
import { Readable, pipeline } from 'node:stream';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { ipAllowed, callerIp } from '../../shared/net.js';
import { memoryScope } from './memory-routes.js';
import { NO_VISION, MAX_IMAGE_BYTES } from '../core/conversations.js';
import { textFromBytes } from '../../shared/doc-text.js';

const MAX_SCAN_BYTES = 30 * 1024 * 1024; // what the app attaches at most (src/core/attachments.js)

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.map': 'application/json' };

// The policy for pages the server serves. Nothing may load from another host by itself: images, media and fonts come from the server,
// data: or blob:, and connections go to the server only (plus the ship feed the globe reads). Scripts and styles may be inline because
// artifact frames are srcdoc documents, which inherit this policy, and they draw charts with inline scripts under their own stricter
// policy (artifact-renderer.js). host: the Host header, used only when it is a plain host[:port].
export function pageCsp(host) {
  const h = /^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i.test(String(host ?? '')) ? host : null;
  return [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' data: blob:",
    "font-src 'self' data:", `connect-src 'self'${h ? ` ws://${h} wss://${h}` : ''} wss://stream.aisstream.io`, "frame-src 'self' blob: data:", "worker-src 'self' blob:",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
}

// Vite puts a hash of the content in the names under assets/, so a browser may keep those files for good.
const HASHED = /[\\/]assets[\\/].+-[\w-]{8}\.\w+$/;
// The app's text files, packed for a device over the network (the phone's first load goes from about 740 KB to 250 KB). Packed once per
// file and kept; not for this PC's own app, where the network costs nothing.
const PACKS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.webmanifest']);
const gzip = promisify(zlib.gzip);
const packed = new Map(); // file -> { stamp, body }
async function pack(file, stat) {
  const stamp = `${stat.mtimeMs} ${stat.size}`;
  const kept = packed.get(file);
  if (kept?.stamp === stamp) return kept.body;
  const body = await gzip(await fs.promises.readFile(file));
  packed.delete(file);
  if (packed.size >= 200) packed.delete(packed.keys().next().value); // files of older builds go first
  packed.set(file, { stamp, body });
  return body;
}
const wantsPacked = (req, file, stat) => req.method === 'GET' && stat.size > 1400 && PACKS.has(path.extname(file).toLowerCase()) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
  && !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '');

// The built app (dist/) is served to browsers, so a Mac needs nothing installed: open the server's address. It holds no secrets
// (the token is typed in or passed in the #fragment, which a browser never sends); every data route below still needs a token.
async function serveStatic(req, res, root, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400); return res.end(); }
  if (rel.includes('\0') || rel.split(/[\\/]/).includes('..')) { res.writeHead(400); return res.end(); }
  let file = path.join(root, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(400); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(503, { 'content-type': 'text/plain' }); return res.end('The app is not built yet: run npm run build on the PC.'); }
  const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': file.endsWith('.html') ? 'no-cache' : HASHED.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600', vary: 'accept-encoding', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'permissions-policy': 'microphone=(self), camera=(), geolocation=()', ...(file.endsWith('.html') ? { 'content-security-policy': pageCsp(req.headers.host) } : {}) };
  const stat = fs.statSync(file);
  if (wantsPacked(req, file, stat)) {
    const body = await pack(file, stat);
    res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': body.length });
    return res.end(body);
  }
  res.writeHead(200, headers);
  // pipeline closes the file when the reader leaves half way, and a file that goes away during a build ends the reply, not the server
  return req.method === 'HEAD' ? res.end() : pipeline(fs.createReadStream(file), res, () => {});
}

const json = (res, status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };

export function createHealth({ llm, queue, router, machines, contextLength = null, ttlMs = 4000, now = Date.now }) {
  let cached = null;
  return async function health({ fresh = false } = {}) {
    if (!fresh && cached && now() - cached.at < ttlMs) return cached.value;
    const ids = Object.keys(machines);
    const [model, ...agents] = await Promise.all([llm.health(), ...ids.map((id) => router.health(id).then((h) => ({ online: h?.ok === true, os: h?.os ?? machines[id].os, sidecars: h?.sidecars ?? {} })).catch(() => ({ online: false, os: machines[id].os, sidecars: {} })))]);
    const last = llm.lastStats?.() ?? null;
    const value = { model: { reachable: model.reachable, modelId: model.modelId ?? null, modelPresent: model.modelPresent ?? false, error: model.error ?? null, settings: model.settings ?? null, sizeBytes: model.sizeBytes ?? null, vision: model.vision ?? null, loadedContext: model.loadedContext ?? null, contextChoices: model.contextChoices ?? null, contextFit: model.contextFit ?? null, contextLength: llm.contextLength ?? contextLength ?? null }, last: last ? { tokensPerSec: last.tokensPerSec, promptTokens: last.promptTokens, completionTokens: last.completionTokens, ttftMs: last.ttftMs } : null, queueDepth: queue.depth(), tokensPerSec: model.tokensPerSec, machines: Object.fromEntries(ids.map((id, i) => [id, { label: machines[id].label, ...agents[i] }])), ts: now() };
    cached = { at: now(), value };
    return value;
  };
}

const readBytes = (req, max) => new Promise((resolve, reject) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n > max) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); } else c.push(d); }); req.on('end', () => resolve(Buffer.concat(c))); req.on('error', reject); });
// every body is a JSON object; anything else is the caller's mistake and said as one
const readBody = async (req, max = 20_000) => {
  const b = await readBytes(req, max);
  let v;
  try { v = b.length ? JSON.parse(b.toString('utf8')) : {}; } catch { /* below */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Object.assign(new Error('body must be a JSON object'), { status: 400 });
  return v;
};

export function createHttpHandler({ cfg, auth, llmProxy, models, environment, setProject, browseFolders = null, reveal = null, project = null, health, audit, conversations, projects = null, digest, osint, browserView, bundle, latex, accounts, msAccounts, tokenAccounts = {}, day = null, buildState, promptInfo = null, stopChat = () => {}, chatEdit = null, setPersonal = null, memory = null, devices = null, devicesChanged = () => {}, chatLock = null, chatLockChanged = () => {}, log = () => {} }) {
  const origins = cfg.machines.server.origins ?? [];
  return async function handle(req, res) {
    try {
      const ip = callerIp(req); // 'proxied' behind tailscale serve or any proxy, so loopback never stands in for the desktop
      const origin = req.headers.origin;
      const sameOrigin = !!origin && (origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`); // https when reached through tailscale serve
      // the phone launcher served by the starter on the same host, one port up, pairs itself here
      const hostName = String(req.headers.host ?? '').replace(/:\d+$/, '');
      const starterOrigin = !!origin && (origin === `http://${hostName}:${(cfg.machines.server.port ?? 7410) + 1}` || origin === `https://${hostName}:8443`); // 8443: the starter behind tailscale serve (docs/remote.md)
      const cors = origin && (sameOrigin || starterOrigin || origins.includes(origin)) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
      if (req.method === 'OPTIONS') {
        if (!cors['access-control-allow-origin']) return json(res, 403, { error: 'origin not allowed' });
        res.writeHead(204, { ...cors, 'access-control-allow-headers': 'authorization, content-type, x-jarvis-window', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-max-age': '600' });
        return res.end();
      }
      if (origin && !cors['access-control-allow-origin']) return json(res, 403, { error: 'origin not allowed' });

      const url = new URL(req.url, 'http://server');
      const p = url.pathname;
      if ((req.method === 'GET' || req.method === 'HEAD') && !/^\/(api|v1|health|ws)(\/|$)/.test(p)) return await serveStatic(req, res, path.join(cfg.root, 'dist'), p);
      // Pairing: the one route that needs no token. The short code (typed in the app) is checked, limited and single use in the devices
      // module; the new device's token comes back once, in the body, never in an address.
      if (devices && p === '/api/devices/pair' && req.method === 'POST') {
        const b = await readBody(req);
        const out = devices.completePairing({ code: b.code, name: b.name, ip });
        audit?.append({ component: 'devices', source: 'user', action: 'device_pair', args: { device: out.device?.id ?? null, kind: out.device?.kind ?? null, from: ip }, tier: 'T2', decision: out.error ? 'deny' : 'auto', outcome: out.error ? 'refused' : 'paired', reason: out.error }).catch(() => {});
        return json(res, out.error ? 403 : 200, out, cors);
      }
      const need = p.startsWith('/v1/') || p === '/v1' ? ['machine', 'model'] : ['ui', 'machine'];
      const verdict = auth.check(req.headers.authorization, { roles: need, ip });
      if (!verdict.ok) return json(res, verdict.status, { error: verdict.status === 429 ? 'too many attempts' : verdict.status === 403 ? 'this token cannot use this route' : 'unauthorized' }, cors);

      if (need.includes('model') && (p.startsWith('/v1/') || p === '/v1')) return llmProxy.handle(req, res, verdict.principal);
      // a device that may only start JARVIS (the home-screen launcher) reads nothing here
      if (devices && verdict.principal.role === 'ui' && !devices.can(verdict.principal, 'chat', { ip }).ok) return json(res, 403, { error: 'this device may not do that' }, cors);
      if (req.method === 'GET' && p === '/health') return json(res, 200, await health({ fresh: url.searchParams.get('fresh') === '1' }), cors);
      if (bundle && p === '/api/bundle' && req.method === 'GET' && ['machine', 'ui'].includes(verdict.principal.role)) { // a machine updates itself from here; the bundle holds code and config, never tokens
        const zip = await bundle();
        res.writeHead(200, { 'content-type': 'application/zip', 'cache-control': 'no-store', 'content-length': zip.length });
        return res.end(zip);
      }
      if (verdict.principal.role !== 'ui') return json(res, 403, { error: 'this token cannot use this route' }, cors);
      // Each device may do what its scopes allow (server/core/devices.js): settings for the audit log, the browser view, accounts, the
      // model menu and the device list; admin (settings plus the desktop on the PC or the PIN) for the trusted project folder.
      const may = (what, opts = {}) => (devices ? devices.can(verdict.principal, what, { ip, ...opts }) : { ok: true });
      const refused = (r) => json(res, 403, { error: r.reason || 'this device may not do that' }, cors);
      const settingsRoute = /^\/api\/(audit|folders$|project\/|browser\/|osint\/opensky|accounts\/|devices$)/.test(p) || (p === '/api/model' && req.method === 'POST') || p === '/api/prompt/personal' || p === '/api/chat-lock/pin';
      const scope = may(settingsRoute ? 'settings' : 'chat');
      if (!scope.ok) return refused(scope);
      // The lock on the saved chats (server/core/chat-lock.js). Everything that gives away a title or a text of a saved chat asks it.
      const who = chatLock?.who(verdict.principal, String(req.headers['x-jarvis-window'] ?? '').slice(0, 64));
      const shut = () => !!chatLock?.locked(who);
      const locked = () => json(res, 423, { locked: true, error: 'Chats are locked.' }, cors);
      if (chatLock && p === '/api/chat-lock' && req.method === 'GET') return json(res, 200, chatLock.status(who), cors);
      const lockOp = chatLock && req.method === 'POST' && p.match(/^\/api\/chat-lock\/(unlock|lock|touch|pin)$/)?.[1];
      if (lockOp) {
        const b = await readBody(req);
        if (lockOp === 'lock') { if (typeof b.convId === 'string' && /^[\w-]{1,64}$/.test(b.convId) && !shut()) who.own = b.convId; chatLock.lock(who); return json(res, 200, chatLock.status(who), cors); }
        if (lockOp === 'touch') { chatLock.touch(who); return json(res, 200, chatLock.status(who), cors); }
        const out = lockOp === 'unlock' ? chatLock.unlock(who, b.pin) : chatLock.setPin(who, { current: b.current, pin: b.pin });
        audit?.append({ component: 'chat-lock', source: 'user', action: lockOp === 'unlock' ? 'chat_unlock' : b.pin === null ? 'chat_lock_remove' : 'chat_lock_set', args: { by: verdict.principal.deviceId ?? null }, tier: 'T2', decision: out.ok ? 'approved' : 'deny', outcome: out.ok ? 'done' : 'refused', reason: out.ok ? undefined : out.reason }).catch(() => {});
        if (out.ok && lockOp === 'pin') chatLockChanged();
        return json(res, out.ok ? 200 : out.until ? 429 : 403, out.ok ? chatLock.status(who) : { error: out.reason, until: out.until || undefined }, cors);
      }
      if (devices && p.startsWith('/api/devices/') && req.method === 'POST') {
        const b = await readBody(req);
        const by = verdict.principal;
        const route = p.slice('/api/devices/'.length);
        const out = route === 'pair/start' ? devices.startPairing({ by, kind: b.kind, pin: b.pin, ip })
          : route === 'revoke' ? devices.revoke(b.id, { by, pin: b.pin, ip })
            : route === 'rotate' ? devices.rotate(b.id, { by, pin: b.pin, ip })
              : route === 'pin' ? devices.setPin({ by, pin: b.pin, newPin: b.newPin, ip })
                : { error: 'not found' };
        audit?.append({ component: 'devices', source: 'user', action: `device_${route.replace('/', '_')}`, args: { by: by.deviceId ?? null, kind: route === 'pair/start' ? b.kind ?? 'phone' : undefined, id: typeof b.id === 'string' ? b.id.slice(0, 40) : undefined }, tier: 'T2', decision: out.error ? 'deny' : 'approved', outcome: out.error ? 'refused' : 'done', reason: out.error }).catch(() => {});
        if (!out.error && (route === 'revoke' || route === 'rotate')) devicesChanged();
        return json(res, out.error ? (out.error === 'not found' ? 404 : 403) : 200, out, cors);
      }
      if (devices && p === '/api/devices' && req.method === 'GET') return json(res, 200, { devices: devices.list(), ...devices.info(), me: verdict.principal.deviceId ?? null }, cors);
      if (promptInfo && p === '/api/prompt' && req.method === 'GET') return json(res, 200, await promptInfo(), cors); // Settings: the system prompt (read only) and the personalisation text
      if (setPersonal && p === '/api/prompt/personal' && req.method === 'POST') return json(res, 200, { personal: setPersonal(String((await readBody(req)).text ?? '')) }, cors);
      if (memory && /^\/api\/memory(\/|$)/.test(p)) { // the Memory page (memory-routes.js)
        const allowed = may(memoryScope(req.method, p));
        if (!allowed.ok) return refused(allowed);
        // the Memory page shows the diary and quotes of chats; the greeting's follow-up is such a text too
        if (shut()) return p === '/api/memory/greeting' ? json(res, 200, { thread: null }, cors) : locked();
        const out = await memory(req.method, p, () => readBody(req)).catch((e) => { if (e.status) return { status: e.status, body: { error: e.message } }; throw e; });
        return json(res, out?.status ?? 404, out?.body ?? { error: 'not found' }, cors);
      }
      if (req.method === 'GET' && p === '/api/state') return json(res, 200, await buildState(undefined, who), cors);
      if (models && p === '/api/models' && req.method === 'GET') { try { return json(res, 200, await models.list(), cors); } catch { return json(res, 502, { error: 'the model server could not be reached' }, cors); } }
      if (models && p === '/api/model' && req.method === 'POST') { // the model menu: load the chosen model (the others are unloaded) and switch the request settings to its profile
        const b = await readBody(req);
        const key = String(b.model ?? '');
        try { return json(res, 200, await models.select(key, { vision: typeof b.vision === 'boolean' ? b.vision : undefined, context: Number.isFinite(b.context) ? b.context : undefined }), cors); } catch (e) { return json(res, e.status === 409 || e.status === 404 ? e.status : 502, { error: e.message }, cors); }
      }
      if (environment && p === '/api/environment' && req.method === 'GET') return json(res, 200, await environment(), cors);
      if (setProject && p === '/api/project' && req.method === 'POST') { try { const b = await readBody(req); const ok = may('admin', { pin: b.pin }); if (!ok.ok) return refused(ok); return json(res, 200, setProject(b), cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      // the folder chooser (folder names only, project-folder.js): the same right as choosing the folder; a POST, so the PIN is never in an address
      if (browseFolders && p === '/api/folders' && req.method === 'POST') { try { const b = await readBody(req); const ok = may('admin', { pin: b.pin }); if (!ok.ok) return refused(ok); return json(res, 200, browseFolders(b.path), cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      if (reveal && p === '/api/project/reveal' && req.method === 'POST') { try { return json(res, 200, await reveal(), cors); } catch (e) { return json(res, e.status ?? 502, { error: e.message }, cors); } }
      // the panel's Changes and Files tabs: the project folder, read only
      const proj = project && req.method === 'GET' && p.match(/^\/api\/project\/(changes|diff|list|file)$/);
      if (proj) { try { return json(res, 200, await project[proj[1]](url.searchParams.get('path') ?? '', url.searchParams.get('root')), cors); } catch (e) { return json(res, e.status ?? 502, { error: e.message }, cors); } }
      if (req.method === 'GET' && p === '/api/audit' && shut()) return locked(); // arguments of actions hold words of chats (a coding task is the message itself)
      if (req.method === 'GET' && p === '/api/audit') return json(res, 200, { entries: audit.tail(Math.min(200, Number(url.searchParams.get('n')) || 50)), verify: url.searchParams.get('verify') === '1' ? audit.verify() : undefined }, cors);
      if (osint && p === '/api/osint/aircraft' && req.method === 'GET') { const q = url.searchParams; return json(res, 200, await osint.aircraft({ force: q.get('force') === '1', since: q.get('since') ?? 0, mine: q.get('watch') !== '0' }), cors); }
      if (osint && p === '/api/osint/watch' && req.method === 'GET') return json(res, 200, osint.watch(), cors);
      if (osint && p === '/api/osint/opensky') {
        if (req.method === 'GET') return json(res, 200, osint.status(), cors);
        if (req.method === 'POST') { const b = await readBody(req); try { return json(res, 200, await osint.login(b.clientId, b.clientSecret), cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      }
      if (browserView && p === '/api/browser/shot' && req.method === 'GET') {
        const s = await browserView.shot(req.headers['if-none-match']);
        if (!s) { res.writeHead(204, cors); return res.end(); }
        if (s.unchanged) { res.writeHead(304, { ...cors, etag: s.etag }); return res.end(); }
        res.writeHead(200, { ...cors, 'content-type': 'image/jpeg', 'cache-control': 'no-store', etag: s.etag, 'x-url': encodeURIComponent(s.url ?? ''), 'x-target': s.target, 'access-control-expose-headers': 'x-url, x-target, etag' });
        return res.end(s.jpeg);
      }
      if (latex && p === '/api/latex' && req.method === 'POST') { try { return json(res, 200, await latex(String((await readBody(req)).text ?? '').slice(0, 500)), cors); } catch (e) { return json(res, e.status ?? 502, { error: 'the model could not be reached' }, cors); } }
      const prov = p.match(/^\/api\/accounts\/(google|microsoft|github|notion|apple)(\/start|\/complete|\/connect|\/([0-9a-f]{10}))?$/);
      const acc = prov && { google: accounts, microsoft: msAccounts, github: tokenAccounts.github, notion: tokenAccounts.notion, apple: tokenAccounts.apple }[prov[1]];
      if (acc && !prov[2] && req.method === 'GET') { if (url.searchParams.get('check') === '1') await acc.verify(); return json(res, 200, { accounts: acc.list(), setup: acc.setup() }, cors); }
      // a token made on the service's own site (GitHub, Notion, Apple): checked with the service, kept encrypted, never sent back
      if (acc?.connect && prov[2] === '/connect' && req.method === 'POST') { try { return json(res, 200, await acc.connect(await readBody(req)), cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      if (acc?.start && prov[2] === '/start' && req.method === 'POST') { try { return json(res, 200, await acc.start(await readBody(req)), cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      if (acc?.complete && prov[2] === '/complete' && req.method === 'POST') { try { return json(res, 200, await acc.complete((await readBody(req)).url), cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      if (acc && prov[3] && req.method === 'DELETE') return json(res, 200, { removed: await acc.remove(prov[3]) }, cors);
      if (browserView?.site && p === '/api/browser/site' && req.method === 'GET') return json(res, 200, await browserView.site(url.searchParams.get('have')), cors);
      if (browserView?.stream && p === '/api/browser/stream' && req.method === 'GET') {
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        let body;
        try { body = await browserView.stream(gone.signal); } catch (e) { return json(res, e.status ?? 502, { error: e.message }, cors); }
        res.writeHead(200, { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        Readable.fromWeb(body).on('error', () => res.end()).pipe(res);
        return undefined;
      }
      if (browserView && p === '/api/browser/do' && req.method === 'POST') { try { return json(res, 200, await browserView.act(JSON.parse((await readBytes(req, 36_000_000)).toString('utf8') || '{}')), cors); } catch (e) { return json(res, e.status ?? 502, { error: e.message }, cors); } } // up to 25 MB of files for a page that asks for one
      if (projects && p === '/api/projects') {
        if (req.method === 'GET') return json(res, 200, { projects: projects.list() }, cors);
        if (req.method === 'PUT') { try { return json(res, 200, { projects: projects.set((await readBody(req, 1_000_000)).projects) }, cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); } }
      }
      // A scanned PDF attached in the app: the browser cannot read it, so it comes here and its text goes back (shared/ocr.js). The bytes stay in
      // memory, nothing of them is written or logged, and closing the request stops the reading.
      if (p === '/api/scan' && req.method === 'POST') {
        const big = () => json(res, 413, { error: 'The file is over 30 MB.' }, cors);
        if (Number(req.headers['content-length']) > MAX_SCAN_BYTES) return big();
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        try {
          const bytes = await readBytes(req, MAX_SCAN_BYTES);
          if (!bytes.subarray(0, 1024).includes('%PDF-')) return json(res, 415, { error: 'That is not a PDF.' }, cors);
          const got = await textFromBytes('attached.pdf', bytes, { attached: true, signal: gone.signal });
          return json(res, 200, { text: got.text, note: got.note ?? '' }, cors);
        } catch (e) {
          if (gone.signal.aborted) return undefined; // nobody is listening any more
          return e.status === 413 ? big() : json(res, 422, { error: e.message }, cors);
        }
      }
      // An attached image travels on its own, as its bytes: far over the WebSocket frame limit. chat.send then names it.
      const img = p.match(/^\/api\/conversations\/([\w-]{1,64})\/images$/);
      if (img && req.method === 'POST') {
        if (chatLock && !chatLock.claim(who, img[1], !!conversations.get(img[1]))) return locked();
        if ((await models?.canSee?.()) === false) return json(res, 409, { error: NO_VISION }, cors);
        if (Number(req.headers['content-length']) > MAX_IMAGE_BYTES) return json(res, 413, { error: 'The image is over 10 MB.' }, cors);
        try { return json(res, 200, { id: conversations.saveImage(img[1], await readBytes(req, MAX_IMAGE_BYTES)) }, cors); } catch (e) { return json(res, e.status ?? 500, { error: e.message }, cors); }
      }
      // one attached picture back, for Edit: it goes into the message field again
      const pic = req.method === 'GET' && p.match(/^\/api\/conversations\/([\w-]{1,64})\/images\/([\w.-]{1,80})$/);
      if (pic) {
        const c = conversations.get(pic[1]);
        if (c && shut() && who.own !== c.id) return locked();
        const url = c && conversations.imageUrl(c.id, pic[2]);
        return url ? json(res, 200, { url }, cors) : json(res, 404, { error: 'no such image' }, cors);
      }
      if (req.method === 'GET' && p === '/api/conversations' && shut()) return locked();
      if (req.method === 'GET' && p === '/api/conversations') return json(res, 200, { conversations: conversations.list() }, cors);
      // go back to before a message, copy, ask on the side, summarise (server/core/chat-edit.js)
      const edit = chatEdit && req.method === 'POST' && p.match(/^\/api\/conversations\/([\w-]{1,64})\/(back|copy|ask|compact)$/);
      if (edit) {
        const [, id, what] = edit;
        if (shut() && (who.own !== id || what === 'copy')) return locked();
        const gone = new AbortController();
        res.on('close', () => { if (!res.writableFinished) gone.abort(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
        const b = await readBody(req);
        try {
          const r = what === 'back' ? chatEdit.back(id, typeof b.at === 'string' ? b.at : null) : what === 'copy' ? chatEdit.copy(id, typeof b.title === 'string' ? b.title : '')
            : what === 'ask' ? await chatEdit.aside(id, b.question, { locked: shut(), signal: gone.signal }) : await chatEdit.compact(id, typeof b.focus === 'string' ? b.focus : '');
          return json(res, 200, r, cors);
        } catch (e) { return gone.signal.aborted ? undefined : json(res, e.status ?? 502, { error: e.message }, cors); }
      }
      const one = p.match(/^\/api\/conversations\/([\w-]{1,64})$/);
      if (one) {
        const c = conversations.get(one[1]);
        if (!c) return json(res, 404, { error: 'no such conversation' }, cors);
        if (shut() && who.own !== c.id) return locked();
        if (req.method === 'GET') return json(res, 200, { id: c.id, title: c.title, pinned: !!c.pinned, ...(c.private ? { private: true } : {}), messages: conversations.transcript(c) }, cors);
        if (req.method === 'PATCH') { conversations.patch(c.id, await readBody(req)); return json(res, 200, { ok: true }, cors); }
        if (req.method === 'DELETE') { stopChat(c.id); /* a turn still running in it ends, and runs no more tools */ conversations.remove(c.id); return json(res, 200, { ok: true }, cors); }
      }
      // the greeting's facts from the calendars (server/core/day-facts.js): facts only, never the events
      if (day && req.method === 'GET' && p === '/api/day') return json(res, 200, { facts: await day() }, cors);
      if (req.method === 'GET' && p === '/api/digest') {
        const date = url.searchParams.get('date');
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(res, 400, { error: 'date must be YYYY-MM-DD' }, cors);
        return json(res, 200, digest?.get(date ?? undefined) ?? { error: 'no digest yet' }, cors);
      }
      return json(res, 404, { error: 'not found' }, cors);
    } catch (e) {
      const own = e.status >= 400 && e.status < 500; // a bad or too large body
      if (!own) log(`http error: ${e.stack ?? e}`);
      if (!res.headersSent) json(res, own ? e.status : 500, { error: own ? e.message : 'internal error' }); else res.destroy();
    }
  };
}

export { ipAllowed };
