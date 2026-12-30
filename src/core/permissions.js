// Permission decisions for model actions. Pure: no DOM, no storage, so it can be tested in node.
//
// Rules are strings: "name" matches every call of that action, "name(pattern)" matches calls whose
// primary argument fits the pattern (* matches any run of characters, including slashes).
// Order: blocked actions and blocked commands never run; then deny, then ask, then allow;
// otherwise the action's tier.
//
// Shell commands (kind "command") get extra care, because one string can hide several commands:
// the line is split at ; | || && and every part must be allowed on its own; anything that can run
// more than it shows (a subshell, backticks, redirection, background &) is never allowed by a
// rule and always falls back to asking.
// The same line goes to sh or to PowerShell (agent.rs), and they read text differently: where the two could disagree about what
// runs, the line asks. Rules match without case, as PowerShell does.

import { destructiveCommand } from '../../shared/destructive.js';
import { tokenize } from '../../shared/command-scope.js';

const escapeRe = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const globToRe = (pattern) => new RegExp(`^${pattern.split('*').map(escapeRe).join('.*')}$`, 'si');

export function parseRule(rule) {
  const m = String(rule).trim().match(/^([\w-]+)(?:\(([\s\S]*)\))?$/);
  return m ? { name: m[1], pattern: m[2] ?? null } : null;
}

export function ruleMatches(rule, name, primary) {
  const r = parseRule(rule);
  if (!r || r.name !== name) return false;
  if (r.pattern === null) return true;
  return primary != null && globToRe(r.pattern).test(String(primary));
}

// --- shell command analysis ------------------------------------------------------------------

// PowerShell takes curly quotes for quotes, long dashes for dashes and any Unicode space for a space, and reads nothing as
// quoted after --%. None of that can be split here.
const UNREADABLE = /[\u0085\u2013-\u2015\u2018-\u201e]|[^\S \t\r\n]|--%/;
// A backslash escapes these in sh and is a plain letter in PowerShell (and in C:\Users), so the two read the line differently.
const ESCAPABLE = /['"`$;|&<>(){}#\n\r]/;

// Returns { segments, unsafe }. Quotes are respected: operators inside quotes are plain text, but
// an expansion ($ or a backtick) is unsafe even inside double quotes. A backslash is read as PowerShell
// reads it, so what follows it still counts.
export function splitCommand(command) {
  const segments = [];
  let current = '';
  let unsafe = UNREADABLE.test(command);
  let quote = null;
  const cut = () => { if (current.trim()) segments.push(current.trim()); current = ''; };

  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const next = command[i + 1];
    if (quote === "'") {
      current += c;
      if (c === "'") quote = null;
      continue;
    }
    if (c === '\\' && ESCAPABLE.test(next ?? '')) unsafe = true;
    if (quote === '"') {
      if (c === '`' || c === '$') unsafe = true;
      current += c;
      if (c === '"') quote = null;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; current += c; continue; }
    if ('`<>(){}@$'.includes(c)) { unsafe = true; current += c; continue; }
    // a quote inside a comment would otherwise swallow the lines after it
    if (c === '#' && /^$|[\s;|&]/.test(command[i - 1] ?? '')) unsafe = true;
    if (c === '&' && next === '&') { cut(); i++; continue; }
    if (c === '&') { unsafe = true; current += c; continue; } // background job or call operator
    if (c === '|' && next === '|') { cut(); i++; continue; }
    if (c === '|' || c === ';' || c === '\n' || c === '\r') { cut(); continue; }
    current += c;
  }
  if (quote) unsafe = true; // an unterminated quote: the line is not what it looks like
  cut();
  return { segments, unsafe };
}

// blocked: array of RegExp (compiled from config/blocked-commands.json by the caller).
export const isBlockedCommand = (command, blocked = []) => blocked.some((re) => re.test(command));

export function compileBlocked(patterns) {
  return patterns.map((p) => new RegExp(p, 'i'));
}

// The program as it will run, whatever its spelling: no quotes, no folder, no .exe.
const programName = (word) => word.replace(/["'\\](?=[\w.-])|["']/g, '').split(/[\\/]/).pop().replace(/\.exe$/i, '');
const byName = (segment) => segment.replace(/^\S+/, programName);
// The words of a part as each shell hands them over, so that r"m" file and /bin/rm file meet the rule for rm.
const spellings = (segment) => [false, true].flatMap((posix) => {
  const words = tokenize(segment, { posix })?.map((t) => t.word ?? t.op);
  return words?.length ? [[programName(words[0]), ...words.slice(1)].join(' ')] : [];
});

// Commands whose first words are safe enough to offer "Always allow" as a prefix rule.
const PREFIX_OK = {
  git: ['status', 'diff', 'log', 'show', 'add', 'commit'],
  npm: ['test', 'run', 'build', 'lint'],
  pnpm: ['test', 'run', 'build', 'lint'],
  yarn: ['test', 'run', 'build', 'lint'],
  cargo: ['test', 'check', 'build', 'clippy', 'fmt'],
};

// The rule text offered on "Always allow": the exact call, except for a few well known
// developer commands where the first two words are offered with a wildcard.
export function suggestRule(name, primary, kind) {
  if (primary == null || primary === '') return name;
  if (kind === 'command') {
    const { segments, unsafe } = splitCommand(primary);
    if (unsafe || segments.length !== 1) return `${name}(${primary})`;
    const [program, sub] = segments[0].split(/\s+/);
    if (PREFIX_OK[program]?.includes(sub)) return `${name}(${program} ${sub}*)`;
  }
  return `${name}(${primary})`;
}

// The allow rules name read-only commands, but their text does not say where the output goes or which file is shown.
const SECRET = /(^|[\\/:=])(\.env(\.[\w-]+)?|\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.git-credentials|\.netrc|_netrc|\.npmrc|\.pypirc|id_(rsa|ed25519|ecdsa|dsa)[\w.]*)([\\/]|$)|\.docker[\\/]config\.json|\.config[\\/](gh|gcloud)([\\/]|$)|\.git[\\/]config$|\.(pem|key|pfx|p12|ppk|kdbx)$|^env:/i;
// a wildcard in a folder or after a leading dot can name any of them
const HIDES = /[*?[][^\\/]*[\\/]|(^|[\\/])\.[^\\/]*[*?[]/;
function reaches(command) {
  const [program, ...args] = command.split(' ');
  if (program.toLowerCase() === 'git') {
    // git takes any unambiguous start of a long option
    if (args.some((a) => /^(--ou|--ext|--no-ind(ex?)?$)/i.test(a) || /^(difftool|mergetool)$/i.test(a))) return 'this git option writes a file, runs a program or reads outside the repository';
  }
  return args.some((a) => SECRET.test(a) || HIDES.test(a)) ? 'this may read a file with passwords or keys' : null;
}

// --- the decision ----------------------------------------------------------------------------

const anyMatch = (rules, name, parts) => (rules ?? []).some((r) => parts.some((p) => ruleMatches(r, name, p)));

// Returns { decision: 'allow' | 'ask' | 'deny', reason }.
export function decide({ name, primary, tier = 'ask', rules = {}, kind = null, blocked = [] }) {
  if (tier === 'blocked') return { decision: 'deny', reason: 'blocked action' };

  let parts = [primary];
  let analysis = null;
  if (kind === 'command' && primary != null) {
    analysis = splitCommand(String(primary));
    if ([String(primary), ...analysis.segments.map(byName)].some((c) => isBlockedCommand(c, blocked))) return { decision: 'deny', reason: 'this command is on the blocked list' };
    parts = [primary, ...analysis.segments, ...analysis.segments.flatMap(spellings)];
  }

  if (anyMatch(rules.deny, name, parts)) return { decision: 'deny', reason: 'denied by a permission rule' };
  if (anyMatch(rules.ask, name, parts)) return { decision: 'ask', reason: 'a permission rule asks first' };

  if (analysis) {
    // what deletes or publishes for good asks in every mode, whatever a rule or the tier says
    const destructive = destructiveCommand(primary);
    if (destructive) return { decision: 'ask', reason: destructive };
    const reach = analysis.segments.flatMap(spellings).map(reaches).find(Boolean);
    if (reach) return { decision: 'ask', reason: reach };
    // what can run more than it shows is never covered by a rule or by the action's own tier
    if (analysis.unsafe) return { decision: 'ask', reason: 'the command uses a subshell, redirection or background job' };
    const covered = analysis.segments.length > 0
      && analysis.segments.every((seg) => (rules.allow ?? []).some((r) => ruleMatches(r, name, seg)));
    if (covered) return { decision: 'allow', reason: 'allowed by a permission rule' };
    return tier === 'auto'
      ? { decision: 'allow', reason: 'automatic action' }
      : { decision: 'ask', reason: 'needs approval' };
  }

  if (anyMatch(rules.allow, name, parts)) return { decision: 'allow', reason: 'allowed by a permission rule' };
  return tier === 'auto'
    ? { decision: 'allow', reason: 'automatic action' }
    : { decision: 'ask', reason: 'needs approval' };
}

// Effect classes ("effect" in config/actions.json): what an action can do outside the chat. The class
// is a floor under the rules above: publish and money always ask, and careful mode asks before
// anything that changes files, processes or settings. A missing or unknown class asks.
export const EFFECTS = ['read', 'local-write', 'local-mutate', 'publish', 'money'];
export function effectFloor(effect, mode = 'normal') {
  if (!EFFECTS.includes(effect) || effect === 'publish' || effect === 'money') return 'ask';
  return mode === 'careful' && effect === 'local-mutate' ? 'ask' : null;
}

// A page address can carry private data to whoever runs the site, so one the model made up is asked about (actions.js).
export const unknownAddress = (name, args, known) => ((name === 'web_fetch' || name === 'browser_goto') && !known.has(String(args.url).trim())
  ? 'this address did not come from a search result or your message' : null);

// The rule text for a call, kept for callers that do not know the action kind.
export function ruleFor(name, primary) {
  return primary == null || primary === '' ? name : `${name}(${primary})`;
}
