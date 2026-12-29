// Read-only git for git_status and git_diff, plus two system actions for agent tasks (snapshot and changes). Git can run
// programs named in a repository's own config (fsmonitor, hooks, pager, textconv, filters, aliases ...), so: only a repo root
// with a real .git directory is accepted, the repository-scope config is listed first and the repo is refused if it defines
// anything that can start a program, and every call carries flags that switch those features off. Fails closed.
import fs from 'node:fs';
import path from 'node:path';
import { dirPath, clipText } from './common.js';

const DANGEROUS = /^(core\.(fsmonitor|hookspath|pager|sshcommand|editor|askpass|gitproxy|attributesfile|excludesfile|alternaterefscommand)|filter\.|diff\.(external|.+\.(textconv|command))|merge\..+\.(driver|name)|credential\.|alias\.|include\.|includeif\.|url\..+\.insteadof|pager\.|protocol\.|gpg\.|receive\.|uploadpack\.|submodule\.|difftool\.|mergetool\.|http\.|remote\..+\.(proxy|uploadpack|receivepack|vcs)|extensions\.|worktree)/i;
const SNAP_NAME = /^[\w.-]{1,64}$/;

export const dangerousKeys = (keys) => keys.filter((k) => DANGEROUS.test(k.trim()));

// Validates the repository and returns a runner with every safety flag applied.
const gitContext = (rawPath, ctx) => openRepo(dirPath(rawPath ?? ctx.workspaceDir, ctx), ctx);
// overridden: settings the -c flags below replace on every call, so what the repository says about them never counts. Only the panel's own
// read-only calls on the project the person picked accept a repository that has them; for the model's calls any of the list is a refusal.
const OVERRIDDEN = /^core\.(fsmonitor|hookspath|pager)$/i;
async function openRepo(repo, ctx, { overridden = null } = {}) {
  const dotgit = path.join(repo, '.git');
  if (!fs.existsSync(dotgit) || !fs.statSync(dotgit).isDirectory()) throw new Error('not the root of a git repository (a .git folder is required)');
  const nul = ctx.os === 'win32' ? 'NUL' : '/dev/null';
  const env = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: nul, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_EXTERNAL_DIFF: '', GIT_ASKPASS: '', GIT_SSH_COMMAND: '' };
  const safe = ['-C', repo, '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${nul}`, '-c', 'core.pager=cat', '-c', 'core.untrackedCache=false', '--no-pager'];
  // A repository inside this one has its own config, which nobody checked: status and diff would run git in it, and the filter it names. The
  // flag and not the setting diff.ignoreSubmodules: a .gitmodules file of the project outranks the setting.
  const shut = (args) => { const i = args.findIndex((a, n) => (a === 'status' || a === 'diff') && args.slice(0, n).every((x, k) => x === '-c' || args[k - 1] === '-c')); return i === -1 ? args : [...args.slice(0, i + 1), '--ignore-submodules=all', ...args.slice(i + 1)]; };
  const git = (args, timeoutMs = 20_000) => ctx.runProgram({ file: 'git', args: [...safe, ...shut(args)], env, timeoutMs, cwd: repo });

  const cfg = await git(['config', '--local', '--list', '--name-only']);
  if (cfg.code !== 0) throw new Error(`cannot read the repository config: ${cfg.stderr.trim().slice(0, 200)}`);
  const bad = dangerousKeys(cfg.stdout.split('\n').filter(Boolean)).filter((k) => !overridden?.test(k.trim()));
  if (bad.length) throw new Error(`refusing: this repository's config can start programs (${bad.slice(0, 4).join(', ')})`);
  return { repo, git };
}

export async function gitRun(kind, rawPath, ctx) {
  const { repo, git } = await gitContext(rawPath, ctx);
  const r = kind === 'status'
    ? await git(['status', '--porcelain=v1', '-b'])
    : await git(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--stat', '--patch']);
  if (r.code !== 0) throw new Error(r.stderr.trim().slice(0, 300) || `git exited with ${r.code}`);
  return { repo, output: clipText(r.stdout, 6000) };
}

// Records the working tree as a commit object under refs/jarvis/snapshots/<name> WITHOUT touching any file, the index or
// the stash list ("git stash create" only writes the object). With nothing to record, the ref points at HEAD.
export async function gitSnapshot(rawPath, name, ctx) {
  if (!SNAP_NAME.test(name)) throw new Error('bad snapshot name');
  const { repo, git } = await gitContext(rawPath, ctx);
  const head = await git(['rev-parse', '--verify', 'HEAD']);
  if (head.code !== 0) return { repo, snapshot: null, note: 'the repository has no commits yet' };
  // "stash create" takes no --ignore-submodules and would run git in every repository inside this one, with that one's own config
  const listed = await git(['ls-files', '--stage', '-z']);
  if (listed.code !== 0) return { repo, snapshot: null, note: 'git could not list the files, so no snapshot was made' };
  const inner = listed.stdout.split('\0').filter((l) => l.startsWith('160000 ')).map((l) => l.slice(l.indexOf('\t') + 1));
  if (inner.some((d) => fs.existsSync(path.join(repo, d, '.git')))) return { repo, snapshot: null, note: 'the repository has another one inside it, so no snapshot was made' };
  const made = await git(['stash', 'create']);
  const sha = made.stdout.trim() || head.stdout.trim();
  const ref = await git(['update-ref', `refs/jarvis/snapshots/${name}`, sha]);
  if (ref.code !== 0) throw new Error(ref.stderr.trim().slice(0, 300) || 'could not record the snapshot');
  return { repo, snapshot: `refs/jarvis/snapshots/${name}`, commit: sha };
}

export async function gitChanges(rawPath, name, ctx) {
  if (!SNAP_NAME.test(name)) throw new Error('bad snapshot name');
  const { repo, git } = await gitContext(rawPath, ctx);
  const diff = await git(['diff', '--no-ext-diff', '--no-textconv', '--name-status', `refs/jarvis/snapshots/${name}`]);
  const fresh = await git(['ls-files', '--others', '--exclude-standard']);
  const files = [
    ...diff.stdout.split('\n').filter(Boolean).map((l) => { const [status, ...p] = l.split('\t'); return { status, path: p.join('\t') }; }),
    ...fresh.stdout.split('\n').filter(Boolean).map((p) => ({ status: 'A', path: p })),
  ];
  return { repo, files: files.slice(0, 200), total: files.length };
}

// ---- the panel's Changes tab: what differs from the last commit in the project folder ------------------------------------------------------
// The project may lie outside the folders in files.json, so its place never comes from the caller: this machine reads it from its own
// data/project.json (the person picks it on the PC), else the working folder when it is a repository, else the folder JARVIS runs from.
const isRepo = (p) => { try { return fs.statSync(path.join(p, '.git')).isDirectory(); } catch { return false; } };
export function projectRoot(ctx) {
  try { const f = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'project.json'), 'utf8')).folder; if (typeof f === 'string' && fs.statSync(f).isDirectory()) return fs.realpathSync.native(f); } catch { /* none picked */ }
  return isRepo(ctx.workspaceDir) || !ctx.jarvisDir ? ctx.workspaceDir : ctx.jarvisDir;
}
const plainGit = async (ctx) => { const c = await openRepo(projectRoot(ctx), ctx, { overridden: OVERRIDDEN }); return { ...c, git: (args) => c.git(ctx.os === 'win32' ? ['-c', 'core.autocrlf=input', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=off', ...args] : ['-c', 'core.quotepath=off', ...args]) }; }; // Windows line ends are not a change
const base = async (git) => ((await git(['rev-parse', '--verify', 'HEAD'])).code === 0 ? 'HEAD' : '4b825dc642cb6eb9a060e54bf8d69288fbee4904'); // no commit yet: against the empty tree
const linesOf = (repo, f) => { try { const p = path.join(repo, f); const s = fs.lstatSync(p); if (!s.isFile() || s.size > 1024 * 1024) return null; const b = fs.readFileSync(p); if (b.subarray(0, 8000).includes(0)) return null; const t = b.toString('utf8'); return t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0; } catch { return null; } };
async function changedList({ repo, git }) {
  const from = await base(git);
  const [stat, names, fresh] = [await git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--numstat', '-z', from]), await git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-status', '-z', from]), await git(['ls-files', '--others', '--exclude-standard', '-z'])];
  if (stat.code !== 0) throw new Error(stat.stderr.trim().slice(0, 200) || 'git could not list the changes');
  const kind = new Map(); const n = names.stdout.split('\0'); for (let i = 0; i + 1 < n.length; i += 2) kind.set(n[i + 1], n[i][0]);
  const files = stat.stdout.split('\0').filter(Boolean).map((l) => { const [a, d, ...p] = l.split('\t'); const f = p.join('\t'); return { path: f, status: kind.get(f) ?? 'M', added: a === '-' ? null : Number(a), removed: d === '-' ? null : Number(d) }; });
  for (const f of fresh.stdout.split('\0').filter(Boolean)) files.push({ path: f, status: 'A', fresh: true, added: files.length < 2000 ? linesOf(repo, f) : null, removed: 0 });
  return { from, files: files.sort((x, y) => x.path.localeCompare(y.path)) };
}
export async function projectChanges(ctx) {
  const c = await plainGit(ctx);
  const { files } = await changedList(c);
  const sum = (k) => files.reduce((t, f) => t + (f[k] ?? 0), 0);
  return { repo: c.repo, added: sum('added'), removed: sum('removed'), total: files.length, files: files.slice(0, 400) };
}
export async function projectDiff(file, ctx) {
  const c = await plainGit(ctx);
  const { from, files } = await changedList(c);
  const f = files.find((x) => x.path === file); // only a file git itself lists as changed: nothing ignored (logins, .env) and nothing outside
  if (!f) throw new Error('that file has no changes');
  const flags = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color'];
  const r = f.fresh ? await c.git([...flags, '--no-index', '--', ctx.os === 'win32' ? 'NUL' : '/dev/null', file]) : await c.git([...flags, from, '--', `:(literal)${file}`]);
  if (r.code > 1) throw new Error(r.stderr.trim().slice(0, 200) || 'git could not show the change');
  return { path: file, diff: clipText(r.stdout, 60_000) };
}
