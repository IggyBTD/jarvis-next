// The real window (window/, built with npm run window) with a page of the test's in the place of JARVIS's: that page says over window.ipc what the
// panel would, and hands on what it is told. The window opens without taking the keyboard, next to the screens unless a test wants to see it.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../server/core/config.js';
import { tmpDir, waitFor } from './helpers.js';

export const EXE = process.env.JARVIS_WINDOW_EXE || path.join(ROOT, 'window', 'target', 'release', 'jarvis-next.exe');
/** Why the window cannot be tested, or null. An older build is never started: it knows nothing of tests and would open in front of everybody. */
export const unfit = () => (!fs.existsSync(EXE) ? 'the window is not built (npm run window)' : fs.readFileSync(EXE).includes('JARVIS_WINDOW_TEST') ? null : 'the built window is older than this code (npm run window)');
// what makes a page of the window do as the test says; `at` is the address of the rig
const client = (at) => `<script>(()=>{const post=(p,o)=>fetch('${at}'+p,{method:'POST',body:JSON.stringify(o)}).catch(()=>{});addEventListener('jarvis:web',e=>post('/heard',e.detail));
chrome.webview.addEventListener('sharedbufferreceived',e=>{const b=new Uint8Array(e.getBuffer());post('/heard',{...e.additionalData,bytes:b.length,mid:[...b.slice(b.length>>1,(b.length>>1)+4)]})});
(async()=>{for(;;){try{const r=await(await fetch('${at}/next')).json();for(const c of r){if(c.run)Promise.resolve().then(()=>eval(c.run)).then(v=>post('/ran',{n:c.n,v:v??null}),e=>post('/ran',{n:c.n,v:'failed: '+e}));else ipc.postMessage(JSON.stringify(c))}}catch(e){await new Promise(r=>setTimeout(r,200))}}})()})()</script>`;

/** at: "x y width height". env: more for the window. page(script): puts the rig's script into a page of the
 * test's own and gives its address; without it an empty page is served. -> { say(ipc message), run(js in the JARVIS page), state(), heard, dir, link, close() } */
export async function openWindow({ at = '-6000 100 1200 800', env = {}, exe = EXE, data = null, page = null } = {}) {
  const dir = data ?? tmpDir('jwin');
  const heard = [], ran = new Map(); let queue = [], waiting = null, n = 0;
  const flush = () => { if (waiting && queue.length) { waiting.end(JSON.stringify(queue)); waiting = null; queue = []; } };
  const srv = http.createServer((q, r) => {
    r.setHeader('access-control-allow-origin', '*');
    if (q.url === '/next') { waiting = r; flush(); return; }
    if (q.method === 'POST') { const c = []; q.on('data', (d) => c.push(d)); q.on('end', () => { const v = JSON.parse(Buffer.concat(c)); if (q.url === '/ran') ran.get(v.n)?.(v.v); else heard.push(v); r.end(); }); return; }
    r.writeHead(200, { 'content-type': 'text/html' }); r.end(`<!doctype html><body style="margin:0;background:#0A0E14;color:#fff">JARVIS${client('')}`);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const at_ = `http://127.0.0.1:${srv.address().port}`, url = page ? page(client(at_)) : `${at_}/`;
  const child = spawn(exe, [url, path.join(dir, 'window-profile')], { env: { ...process.env, JARVIS_WINDOW_TEST: at, JARVIS_WINDOW_DOWNLOADS: path.join(dir, 'dl'), ...env }, stdio: ['ignore','ignore', process.env.WINDEBUG ? 'inherit' : 'ignore'] });
  fs.mkdirSync(path.join(dir, 'dl'), { recursive: true });
  const say = (o) => { queue.push(o); flush(); };
  const w = {
    dir, url, heard, child, link: path.join(dir, 'window-link.json'), say,
    run: (js) => new Promise((ok) => { const k = ++n; ran.set(k, ok); say({ n: k, run: js }); }),
    state: () => heard.findLast((m) => m.type === 'state') ?? { tabs: [] },
    until: (f, timeout = 15_000) => waitFor(() => f(w.state()), { timeout, step: 40 }).catch(() => { throw new Error(`the window never got there: ${JSON.stringify(heard.slice(-6)).slice(0, 1500)}`); }),
    async close() {
      if (child.exitCode === null && child.signalCode === null) { const gone = new Promise((ok) => child.once('exit', ok)); child.kill(); await gone; }
      srv.closeAllConnections(); srv.close();
      if (!data) for (let i = 0; i < 40; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await new Promise((k) => setTimeout(k, 250)); } } // its browser processes end a moment later
    },
  };
  return w;
}
