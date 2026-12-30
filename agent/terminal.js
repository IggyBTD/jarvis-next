// Terminals for the person (the panel's Terminal tab): a real shell on this machine in a pseudo terminal (node-pty). The model has no way
// here: it is not an action, the router's tools do not know it, and the server opens one only for a device that may do admin actions
// (server/api/ws.js: the app on the PC itself, or the owner's PIN). One request is one shell: POST /terminal/open answers with a stream
// of JSON lines ({id}, {data}, {exit}) and the shell ends when that stream closes, so none is left behind.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { childEnv } from '../shared/child-env.js';

const MAX = 8;
const clamp = (n, lo, hi, or) => (Number.isInteger(n) ? Math.min(hi, Math.max(lo, n)) : or);
const onPath = (name) => (process.env.PATH ?? '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, name)));
export const shellFor = (os) => (os === 'win32' ? { file: onPath('pwsh.exe') ? 'pwsh.exe' : 'powershell.exe', args: ['-NoLogo'] } : { file: process.env.SHELL || '/bin/zsh', args: ['-l'] });

export function createTerminals({ cwd, load = () => import('node-pty'), shell = shellFor(process.platform) }) {
  const live = new Map(); // id -> pty
  let loading = 0; // asked for and not there yet: these have their place too
  return {
    count: () => live.size,
    async open(res, { cols, rows } = {}) {
      const refuse = (status, error) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error })); };
      if (live.size + loading >= MAX) return refuse(429, `${MAX} terminals are open already`);
      // the caller may leave while node-pty is loading, and 'close' is not said again: a shell started then would stay
      let pty, left = false;
      const leave = () => { left = true; };
      res.once('close', leave);
      loading += 1;
      try { let m; try { m = await load(); } finally { loading -= 1; res.off('close', leave); } if (left || res.destroyed) return; pty = (m.spawn ? m : m.default).spawn(shell.file, shell.args, { name: 'xterm-256color', cols: clamp(cols, 10, 500, 80), rows: clamp(rows, 2, 300, 24), cwd: cwd(), env: childEnv(process.env, { TERM: 'xterm-256color', COLORTERM: 'truecolor' }) }); } catch (e) { return refuse(503, `the terminal could not start (${String(e.message ?? e).slice(0, 160)})`); }
      const id = crypto.randomBytes(8).toString('hex');
      live.set(id, pty);
      const end = () => { if (live.delete(id)) try { pty.kill(); } catch { /* gone */ } };
      res.on('close', end);
      res.on('error', end);
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' });
      const line = (o) => res.write(`${JSON.stringify(o)}\n`);
      line({ id, shell: path.basename(shell.file, '.exe') });
      pty.onData((data) => { if (!line({ data })) { pty.pause(); res.once('drain', () => { if (live.has(id)) pty.resume(); }); } }); // a program that prints faster than it can be sent waits
      pty.onExit(({ exitCode }) => { live.delete(id); if (!res.writableEnded) { line({ exit: exitCode }); res.end(); } });
      return id;
    },
    input(id, data) { const p = live.get(id); if (!p || typeof data !== 'string') return false; p.write(data); return true; },
    resize(id, { cols, rows } = {}) { const p = live.get(id); if (!p) return false; p.resize(clamp(cols, 10, 500, 80), clamp(rows, 2, 300, 24)); return true; },
    closeAll() { for (const [id, p] of live) { live.delete(id); try { p.kill(); } catch { /* gone */ } } },
  };
}
