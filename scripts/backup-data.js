// Backs up the runtime state in data/ (audit log, conversations, digests, reminders, tasks, state; NEVER the tokens) into
// data/backups/<timestamp>/, verifies the copied audit chain, and keeps the newest N (default 7, the newest is always kept).
//   node scripts/backup-data.js [--keep 7]        node scripts/backup-data.js <backup folder name>   (restores it)
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, dataPath, ROOT } from '../server/core/config.js';
import { createAuditLog, auditKeyFor } from '../server/core/audit-log.js';
import { isMain } from '../shared/util.js';
import { commandOf, isServer } from './launch-app.js';

export const KNOWN = ['audit', 'conversations', 'digests', 'telemetry', 'reminders.json', 'agent-tasks.json', 'state.json', 'scheduler-state.json', 'pending-approvals.json',
  'memory', 'memory.json', 'profile.md', 'projects.json', 'project.json', 'shown-routines.json', 'accounts.json', 'accounts-microsoft.json', 'accounts-github.json', 'accounts-notion.json', 'accounts-apple.json', 'devices.json', 'chat-lock.json'];
// Who may get in and the PIN of the chats: an older copy would let a device revoked since back in, so it is restored only when there is none.
const ONLY_IF_MISSING = ['devices.json', 'chat-lock.json'];
// The server holds reminders, tasks and more in memory and would write them over what was just restored.
const serverRuns = (dataDir) => { try { return isServer(commandOf(Number(fs.readFileSync(path.join(dataDir, 'server.pid'), 'utf8'))), ROOT); } catch { return false; } };

export function backup(dataDir, { keep = 7, now = () => new Date() } = {}) {
  const root = path.join(dataDir, 'backups');
  const name = now().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(root, name);
  fs.mkdirSync(dest, { recursive: true });
  for (const k of KNOWN) { const src = path.join(dataDir, k); if (fs.existsSync(src)) fs.cpSync(src, path.join(dest, k), { recursive: true }); }
  const v = fs.existsSync(path.join(dest, 'audit')) ? createAuditLog({ dir: path.join(dest, 'audit'), key: auditKeyFor(dataDir).key }).verify() : { ok: true, entries: 0 };
  if (!v.ok) throw new Error(`the copied audit log does not verify: ${v.errors[0]}`);
  const all = fs.readdirSync(root).sort();
  for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  return { name, auditEntries: v.entries };
}

// Restores only the known names from a backup folder, over the current data. The current files are first moved aside under data/restore-previous/.
export function restore(dataDir, name, { running = serverRuns } = {}) {
  if (!/^[\w.-]+$/.test(name)) throw new Error('bad backup name');
  const src = path.join(dataDir, 'backups', name);
  if (!fs.existsSync(src)) throw new Error('no such backup');
  if (running(dataDir)) throw new Error('stop JARVIS first (Stop-Jarvis): a running server would write over what is restored');
  const aside = path.join(dataDir, 'restore-previous', new Date().toISOString().replace(/[:.]/g, '-'));
  const which = KNOWN.filter((k) => fs.existsSync(path.join(src, k)) && !(ONLY_IF_MISSING.includes(k) && fs.existsSync(path.join(dataDir, k))));
  for (const k of which) {
    const from = path.join(src, k);
    const cur = path.join(dataDir, k);
    if (fs.existsSync(cur)) { fs.mkdirSync(aside, { recursive: true }); fs.renameSync(cur, path.join(aside, k)); }
    fs.cpSync(from, cur, { recursive: true });
  }
  return { restored: which, previousKeptIn: aside };
}

if (isMain(import.meta.url)) {
  const cfg = loadConfig({ only: ['machines.json'] });
  const keepArg = process.argv.indexOf('--keep');
  if (process.argv[2] && !process.argv[2].startsWith('--')) console.log(restore(cfg.dataDir, process.argv[2]));
  else console.log(backup(dataPath(cfg), { keep: keepArg === -1 ? 7 : Number(process.argv[keepArg + 1]) }));
}
