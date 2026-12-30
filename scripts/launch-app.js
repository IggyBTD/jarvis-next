// What the "JARVIS NEXT" shortcut runs: makes sure the JARVIS server and this PC's agent are running (starting them in the
// background if not), then opens the app in its own window. On Windows that is our own frameless one (window/, built with npm run window,
// profile in data/window-profile, its web tabs in data/window-web and data/window-home); without it, and on a Mac, Edge or Chrome in app mode (no tabs, no address bar, profile in data/app-profile). Starting it twice just opens another window.
//   node scripts/launch-app.js
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadConfig, ROOT } from '../server/core/config.js';
import { reachable } from './wake.js';
import { isMain, sleep } from '../shared/util.js';

const BROWSERS = {
  win32: ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'],
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
};

// Chrome and Edge name an installed web app from its manifest id (here the start URL): sha256, first 16 bytes, each hex digit as a letter a to p.
export const appId = (startUrl) => [...createHash('sha256').update(startUrl).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');

// Newest file change under these paths (files and folders, skipping node_modules and dist).
const newest = (paths, root = ROOT) => {
  let t = 0;
  const walk = (p) => {
    let st; try { st = fs.statSync(p); } catch { return; }
    if (!st.isDirectory()) { t = Math.max(t, st.mtimeMs); return; }
    for (const n of fs.readdirSync(p)) if (n !== 'node_modules' && n !== 'dist') walk(path.join(p, n));
  };
  paths.forEach((p) => walk(path.join(root, p)));
  return t;
};
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// The command line a process runs with now, '' when it cannot be told. A process id read from a file may belong to any program by now
// (ids are reused, above all after a restart), so this is asked before anything is stopped.
export function commandOf(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return '';
  const [file, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`]]
    : ['ps', ['-p', String(pid), '-o', 'command=']];
  return String(spawnSync(file, args, { encoding: 'utf8', timeout: 10_000, windowsHide: true }).stdout ?? '').trim();
}
// Our server: started with its full path (background below) or by hand in this folder (npm run server).
export function isServer(command, root) {
  const plain = (s) => { const p = s.replace(/\\/g, '/').replace(/"/g, ''); return process.platform === 'win32' ? p.toLowerCase() : p; };
  const line = ` ${plain(command)} `;
  return [`${plain(root)}/server/index.js`, 'server/index.js', './server/index.js'].some((s) => line.includes(` ${s} `));
}

// Makes the window show the code as it is now, whichever way the app is opened: rebuilds dist/ when src/ changed, and stops a
// server that started before the last change to server/, shared/ or config/ (the launcher then starts a fresh one).
// ponytail: the agent (agent/) is not restarted; add it here if agent changes need to show up on launch too.
export async function freshen({ probe = reachable, port = 7410, root = ROOT } = {}) {
  if (newest(['src', 'shared', 'public', 'index.html', 'classic.html', 'mobile.html', 'mobile-classic.html', 'vite.config.js', 'package.json'], root) > mtime(path.join(root, 'dist', 'index.html'))) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
    if (r.status !== 0) fs.appendFileSync(path.join(ROOT, 'data', 'logs', 'launch.log'), `${new Date().toISOString()} build failed, opening the previous build
`);
  }
  const pidFile = path.join(root, 'data', 'server.pid');
  if (mtime(pidFile) && newest(['server', 'shared', 'config'], root) > mtime(pidFile)) {
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    if (!isServer(commandOf(pid), root)) return; // the file outlived the server: whatever has its number now is left alone
    try { process.kill(pid); } catch { /* already gone */ }
    for (let i = 0; i < 20 && (await probe('127.0.0.1', port)); i++) await sleep(250);
  }
}

// The key to the saved logins goes where jarvis.ps1 gives it: to the server, and to the starter that starts the server. Never to the agent,
// which runs what the model asks for.
export function envFor(script, env = process.env) {
  if (['server/index.js', 'scripts/pc-starter.js'].includes(script)) return env;
  const { JARVIS_TOKEN_KEY, ...rest } = env;
  return rest;
}

export function background(script, args, logFile) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'a');
  spawn(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, env: envFor(script), detached: true, stdio: ['ignore', out, out], windowsHide: true }).unref();
}

// Our own window, when it has been built.
export const OWN_WINDOW = path.join(ROOT, 'window', 'target', 'release', 'jarvis-next.exe');

// The first time our own window opens it takes over what the page had stored in the Edge window (this device's pairing, theme, zoom), so
// nobody has to pair again. Both folders are ours, on this PC; nothing is read or shown. LOCK is held by a running Edge and made anew.
export function carryOver(from, to) {
  if (fs.existsSync(path.join(to, 'EBWebView'))) return;
  for (const part of ['Local Storage', 'IndexedDB']) {
    try { fs.cpSync(path.join(from, 'Default', part), path.join(to, 'EBWebView', 'Default', part), { recursive: true, filter: (f) => path.basename(f) !== 'LOCK' }); } catch { /* not there, or in use: the window then asks to pair */ }
  }
}

// install: open the profile in a normal window at the address, so the browser's "Install" button is there (one time, then the app has no browser title bar).
export async function launch({ install = false, platform = process.platform, probe = reachable, start = background, open = (exe, args) => spawn(exe, args, { detached: true, stdio: 'ignore' }).unref(), exists = fs.existsSync, wait = sleep, refresh = freshen, carry = carryOver } = {}) {
  const cfg = loadConfig({ only: ['machines.json'] });
  const me = Object.keys(cfg.machines.machines).find((m) => cfg.machines.machines[m].os === platform);
  const port = cfg.machines.server.port ?? 7410;
  const logs = path.join(ROOT, 'data', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  await refresh({ probe, port });
  if (me && !(await probe('127.0.0.1', cfg.machines.machines[me].agentPort))) start('agent/index.js', ['--machine', me], path.join(logs, 'agent.log'));
  if (!(await probe('127.0.0.1', port))) start('server/index.js', [], path.join(logs, 'server.log'));
  for (let i = 0; i < 60 && !(await probe('127.0.0.1', port)); i++) await wait(500);
  if (!(await probe('127.0.0.1', port))) throw new Error(`The JARVIS server did not start. See ${path.join(logs, 'server.log')}`);
  if (!install && platform === 'win32' && exists(OWN_WINDOW)) {
    const own = path.join(ROOT, 'data', 'window-profile');
    carry(path.join(ROOT, 'data', 'app-profile'), own);
    open(OWN_WINDOW, [`http://127.0.0.1:${port}/`, own]);
    return { exe: OWN_WINDOW, installed: false };
  }
  const exe = (BROWSERS[platform] ?? []).find(exists);
  if (!exe) throw new Error('Edge or Chrome is needed to show the app window.');
  // No token on the command line (every process can read it there). The window keeps the device token it got when it was paired, in
  // its own profile; a new profile shows the pairing screen (node scripts/devices.js pair desktop prints the code).
  const profile = path.join(ROOT, 'data', 'app-profile');
  const id = appId(`http://127.0.0.1:${port}/`);
  // Once installed (in this profile), start the installed app: it has no browser title bar.
  const installed = fs.existsSync(path.join(profile, 'Default', 'Web Applications', 'Manifest Resources', id));
  const target = install ? [`http://127.0.0.1:${port}/`] : installed ? [`--app-id=${id}`] : [`--app=http://127.0.0.1:${port}/`];
  open(exe, [...target, `--user-data-dir=${profile}`, '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', '--disable-features=Translate']);
  return { exe, installed };
}

if (isMain(import.meta.url)) {
  launch({ install: process.argv.includes('--install') }).catch((e) => {
    fs.mkdirSync(path.join(ROOT, 'data', 'logs'), { recursive: true });
    fs.appendFileSync(path.join(ROOT, 'data', 'logs', 'launch.log'), `${new Date().toISOString()} ${e.message}\n`);
    process.exit(1);
  });
}
