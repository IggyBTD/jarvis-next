// Whether a command deletes, overwrites or publishes something for good, read from its words and flags. The patterns in policy.json
// (destructive) match the text as it is written, so "git -C . push --force", "rm -f -r x" and "find . -delete" went past them; here the
// program is looked up past its global options, flags are a set, and commands inside others (cmd /c, bash -c, xargs, find -exec) are
// read too. Both coding agents are held to it: OpenCode through the bridge (server/core/policy.js), Claude Code through
// agent/sidecars/claude-guard.js. A list like this never knows everything: what it does not know is still asked about in Auto.
import { tokenize } from './command-scope.js';

const has = (args, ...names) => args.some((a) => names.includes(a.toLowerCase().split('=')[0]));
const short = (args, letter) => args.some((a) => /^-[a-z]+$/i.test(a) && a.includes(letter)); // -rf holds r and f
const ps = (args, name, least = 1) => args.some((a) => { const f = a.toLowerCase().split(':')[0]; return f.length > least && `-${name}`.startsWith(f); }); // PowerShell takes any start of a flag
const slash = (args, letter) => args.some((a) => new RegExp(`(^|/)/?${letter}(/|$)`, 'i').test(a) && a.startsWith('/')); // /s, /q/s

// git: its options before the subcommand. Those that take a value are skipped with it.
const GIT_VALUE = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env', '--attr-source']);
function git(args) {
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    const flag = args[i].toLowerCase();
    if (flag === '-c' && /^alias\./i.test(args[i + 1] ?? '')) return 'gives git an alias'; // the alias can be any command
    if (GIT_VALUE.has(flag)) i++; // -C and -c alike
  }
  const sub = (args[i] ?? '').toLowerCase();
  const a = args.slice(i + 1);
  const first = (a.find((x) => !x.startsWith('-')) ?? '').toLowerCase();
  switch (sub) {
    case 'push': return 'git push';
    case 'clean': return short(a, 'n') || has(a, '--dry-run') ? null : 'git clean';
    case 'reset': return has(a, '--hard', '--merge', '--keep') ? 'git reset that drops changes' : null;
    case 'checkout': return short(a, 'f') || has(a, '--force') || a.includes('--') || a.includes('.') || a.some((x) => x.startsWith(':')) ? 'git checkout that drops changes' : null;
    case 'switch': return short(a, 'f') || short(a, 'C') || has(a, '--force', '--discard-changes', '--force-create') ? 'git switch that drops changes' : null;
    case 'restore': return 'git restore';
    case 'stash': return ['drop', 'clear'].includes(first) ? 'git stash drop' : null;
    case 'branch': return short(a, 'D') || ((short(a, 'd') || has(a, '--delete')) && (short(a, 'f') || has(a, '--force'))) ? 'deletes a branch' : null;
    case 'tag': return short(a, 'd') || has(a, '--delete') ? 'deletes a tag' : null;
    case 'worktree': return first === 'remove' && (short(a, 'f') || has(a, '--force')) ? 'removes a worktree with its changes' : null;
    case 'update-ref': return short(a, 'd') || has(a, '--delete') || a.includes('--stdin') ? 'deletes a git reference' : null;
    case 'reflog': return ['expire', 'delete'].includes(first) ? 'deletes git history' : null;
    case 'gc': return has(a, '--prune') ? 'deletes git history' : null;
    case 'filter-branch': case 'filter-repo': case 'prune': return 'rewrites git history';
    case 'rm': return short(a, 'f') || has(a, '--force') ? 'git rm --force' : null;
    default: return null;
  }
}

// name -> what makes it destructive. Two names for one thing (rm is also PowerShell's Remove-Item) are judged by both readings.
const removes = (a) => (a.some((x) => /^-[rfivdI]*r[rfivdI]*$/i.test(x)) || has(a, '--recursive') || ps(a, 'recurse') ? 'deletes a folder' : null);
const always = (why) => () => why;
const RULES = {
  git,
  rm: removes, ri: removes, 'remove-item': removes, unlink: () => null,
  del: (a) => (slash(a, 's') ? 'deletes in all subfolders' : removes(a)), erase: (a) => (slash(a, 's') ? 'deletes in all subfolders' : removes(a)),
  rd: always('deletes a folder'), rmdir: always('deletes a folder'),
  shred: always('wipes a file'), srm: always('wipes a file'), wipe: always('wipes a file'), truncate: always('empties a file'), cipher: (a) => (a.some((x) => /^\/w/i.test(x)) ? 'wipes a disk' : null),
  'clear-content': always('empties a file'), clc: always('empties a file'), 'clear-item': always('empties an item'), 'clear-recyclebin': always('empties the recycle bin'),
  'clear-disk': always('wipes a disk'), 'initialize-disk': always('wipes a disk'), 'remove-partition': always('deletes a partition'), 'format-volume': always('formats a disk'),
  robocopy: (a) => (a.some((x) => /^\/(mir|purge|move?)$/i.test(x)) ? 'robocopy that deletes' : null),
  rsync: (a) => (a.some((x) => /^--(del|delete|remove-source)/i.test(x)) ? 'rsync that deletes' : null),
  'stop-computer': always('shuts the computer down'), 'restart-computer': always('restarts the computer'), shutdown: always('shuts the computer down'),
  reboot: always('restarts the computer'), halt: always('shuts the computer down'), poweroff: always('shuts the computer down'),
  gh: (a) => {
    const [what, act] = a.filter((x) => !x.startsWith('-')).map((x) => x.toLowerCase());
    if (what === 'api') return a.some((x, i) => /^(-x|--method)$/i.test(x) ? !/^get$/i.test(a[i + 1] ?? '') : /^(-x|--method=)(?!get$)./i.test(x)) || has(a, '-f', '--field', '--raw-field', '--input') ? 'changes something on GitHub' : null;
    return ['delete', 'archive', 'merge', 'close', 'transfer', 'rename', 'edit'].includes(act) && what !== 'config' ? `gh ${what} ${act}` : null;
  },
  npm: publishes, pnpm: publishes, yarn: publishes, bun: publishes, cargo: (a) => (['publish', 'yank'].includes((a.find((x) => !/^[-+]/.test(x)) ?? '').toLowerCase()) ? 'publishes a package' : null),
  twine: (a) => (a.includes('upload') ? 'publishes a package' : null),
  docker: (a) => (a.some((x) => /^prune$/i.test(x)) || (/^volume$/i.test(a[0] ?? '') && /^rm$/i.test(a[1] ?? '')) ? 'deletes Docker data' : null),
  kubectl: (a) => (a.includes('delete') ? 'deletes from a cluster' : null), terraform: (a) => (a.includes('destroy') ? 'destroys servers' : null),
};
function publishes(a) {
  const i = a.findIndex((x) => /^(publish|unpublish|deprecate)$/i.test(x)); // an option may come first with its value: --access public publish
  return i !== -1 && !a.slice(0, i).some((x) => /^(run|run-script|exec|x|install|i|add|view|info|help|test|config)$/i.test(x)) ? 'publishes a package' : null;
}

// Programs that run what comes after them, as words of the same command
const RUNNERS = new Set(['sudo', 'doas', 'env', 'command', 'builtin', 'exec', 'nohup', 'time', 'timeout', 'nice', 'ionice', 'stdbuf', 'setsid', 'watch', 'xargs', 'parallel', 'start', 'start-process', 'saps', 'busybox', 'then', 'do', 'else', '!']);
// Programs that take a command as text
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'cmd', 'powershell', 'pwsh', 'eval', 'iex', 'invoke-expression', 'wsl', 'su']);
const MAX_DEPTH = 5;

function one(words, depth) {
  let i = 0;
  while (/^[A-Za-z_]\w*=/.test(words[i] ?? '')) i++; // NAME=value before the program
  const w = words.slice(i);
  if (!w.length) return null;
  const name = w[0].split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
  const args = w.slice(1);
  const rule = Object.hasOwn(RULES, name) ? RULES[name] : null;
  const why = rule?.(args);
  if (why) return why;
  if (depth >= MAX_DEPTH) return 'has commands inside commands';
  if (name === 'find' || name === 'fd' || name === 'fdfind') {
    if (args.some((a) => /^-delete$/i.test(a))) return 'find that deletes';
    for (const [n, a] of args.entries()) if (/^(-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(a)) { const inner = one(args.slice(n + 1).filter((x) => x !== '\\'), depth + 1); if (inner) return inner; }
  }
  if (RUNNERS.has(name)) for (let n = 0; n < args.length; n++) { const inner = one(args.slice(n), depth + 1); if (inner) return inner; } // its own options are not known here, so every word is tried as the program
  if (SHELLS.has(name)) {
    const inner = args.map((a) => destructiveCommand(a, depth + 1)).find(Boolean) ?? destructiveCommand(args.filter((a) => !/^([-/][a-z]+|-+[a-z]+)$/i.test(a)).join(' '), depth + 1);
    if (inner) return inner;
    for (let n = 0; n < args.length; n++) { const r = one(args.slice(n), depth + 1); if (r) return r; }
  }
  return null;
}

function read(text, posix, depth) {
  const t = tokenize(text, { posix }) ?? text.replace(/["']/g, ' ').split(/([;&|<>(){}\n\r])|\s+/).filter(Boolean).map((x) => (/^[;&|<>(){}\n\r]$/.test(x) ? { op: x } : { word: x })); // a quote that does not close: read the words anyway
  let seg = [];
  for (const x of [...t, { op: ';' }]) {
    if (!x.op) { seg.push(x.word); continue; }
    if (x.op === '>' || x.op === '>>' || x.op === '<') { seg.push(x.op); continue; } // the program goes on behind a redirection
    const why = seg.length ? one(seg, depth) : null;
    if (why) return why;
    seg = [];
  }
  return null;
}

/** Why a command is destructive, or null. Read as bash and as cmd or PowerShell would, whichever of them runs it. */
export function destructiveCommand(command, depth = 0) {
  const c = String(command ?? '');
  if (depth > MAX_DEPTH) return 'has commands inside commands';
  const plain = c.replace(/\\\r?\n|`\r?\n|\^\r?\n/g, ' '); // a line that goes on
  for (const text of new Set([plain, plain.replace(/[\^`]/g, ''), plain.replace(/`|\$(?=\()/g, ' ; ')])) { // as written; escape characters out; `x` and $(x) as commands of their own
    const why = read(text, true, depth) ?? read(text, false, depth);
    if (why) return why;
  }
  return null;
}
