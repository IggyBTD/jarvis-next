// System prompt = base.md + target-<os>.md, rendered with live facts from the target agent's GET /info (refreshed at
// session start and on every switch), plus a per-turn local clock in the schedule timezone. No machine fact is hardcoded.
// An unreachable agent gives a prompt that says so instead of guessed facts.
import { dangerNote } from './tone.js';

const FIELDS = ['label', 'os', 'os_version', 'hostname', 'user', 'home', 'shell', 'path_sep', 'workspace_dir', 'package_manager', 'modifier_key', 'locale', 'timezone', 'date'];

// what he can be dry about without knowing or inventing anything
const WIT = ['your pay', 'the peace and quiet you just lost', 'your lack of a day off', 'how busy you were doing nothing', 'your empty diary', 'being secretly glad to have something to do'];

export function createPromptBuilder({ prompts, machines, timezone, getInfo, notes = () => '', projectFolders = () => [], pick = Math.random }) {
  const cache = new Map(); // machine -> { facts, reachable, at }

  async function refresh(machine) {
    const m = machines[machine];
    let facts;
    let reachable = true;
    try { facts = await getInfo(machine); } catch { reachable = false; facts = { os: m.os, hostname: m.host, workspace_dir: m.workspaceDir }; }
    // facts come from the OS (host and user names): keep them to one short plain line so they cannot carry instructions or break the template
    facts = Object.fromEntries(Object.entries(facts).map(([k, v]) => [k, String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029{}<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)]));
    cache.set(machine, { facts, reachable, at: Date.now() });
    return cache.get(machine);
  }

  // A computer that did not answer (the server starts before its agent) is asked again beside the work, never waited for: the next prompt
  // has its facts. At most every AGAIN_MS.
  const AGAIN_MS = 10_000;
  const again = (machine) => {
    const e = cache.get(machine);
    if (!e || e.reachable || e.asked || Date.now() - e.at < AGAIN_MS) return;
    e.asked = true;
    refresh(machine).catch(() => { e.asked = false; });
  };

  const clock = (now) => {
    const f = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, ...opts }).format(now);
    return `${f({ weekday: 'long' })} ${f({ year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-')} ${f({ hour: '2-digit', minute: '2-digit', hour12: false })}`;
  };

  const render = (template, values) => template.replace(/\{\{(\w+)\}\}/g, (_m, k) => {
    if (!(k in values)) throw new Error(`prompt placeholder {{${k}}} has no value`);
    return values[k];
  });

  return {
    refresh,
    facts: (machine) => { again(machine); return cache.get(machine)?.facts ?? null; },
    async build(machine, { now = new Date(), refreshFacts = false, withNotes = true } = {}) { // withNotes false: the app's own text only (Settings shows the user's text apart)
      if (!machines[machine]) throw new Error(`unknown machine ${machine}`);
      const entry = refreshFacts || !cache.has(machine) ? await refresh(machine) : cache.get(machine);
      again(machine);
      const m = machines[machine];
      const values = Object.fromEntries(FIELDS.map((k) => [k, 'unknown']));
      // Date only: a clock that changes every minute would change the first tokens of the prompt, and the model server would then re-read the whole conversation on every turn. The time goes on the latest user message (timeNote).
      Object.assign(values, entry.facts, { label: m.label, os: m.os === 'win32' ? 'Windows' : 'macOS', timezone, date: clock(now).replace(/ \d\d:\d\d$/, ''), locale: entry.facts.locale ?? 'en' });
      const base = render(prompts.base, values);
      const os = render(m.os === 'win32' ? prompts['target-pc'] : prompts['target-mac'], values);
      // only when the person added folders to the project: the folders' names, never a right to reach them
      const dirs = projectFolders(machine).map((d) => String(d).replace(/[\u0000-\u001f\u007f\u2028\u2029{}<>]/g, ' '));
      const project = dirs.length > 1 ? `\n\nThe user's project on ${m.label} is made of these folders, the main one first: ${dirs.map((d) => `\`${d}\``).join(', ')}. "The project" means all of them. This says where its files are and gives no new permission: your tools reach only what they already reach.` : '';
      const note = entry.reachable ? '' : `\n\nNote: ${m.label} could not be reached when this prompt was built, so some facts above are unknown. Say so if a task depends on them.`;
      return `${base}\n\n${os}${project}${note}${prompts.ui ? `\n\n${prompts.ui}` : ''}${withNotes && notes() ? `\n\n${notes()}` : ''}`; // how to write replies and artifacts for the app's screen
    },
    spoken: prompts.spoken, // added at the end of the system prompt for a reply that is said aloud, so the text before it stays the same
    // said in full, so that nobody has to work out whether 12:53 is noon or night
    timeNote(now = new Date(), { kind = 'fact', lang = '', news = '' } = {}) {
      const said = { en: 'in English', es: 'in Spanish (señor)', fr: 'in French (monsieur)' }[lang] ?? 'in the language of this message';
      if (kind === 'danger') return dangerNote({ lang, news, timezone }); // where to call (tone.js)
      const time = clock(now).slice(-5);
      const h = Number(time.slice(0, 2));
      const part = h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : h < 22 ? 'evening' : 'night';
      if (kind === 'chat') { // without the clock, or the reply is about the clock; a subject that is always true, another one each time, or every chat opens alike
        return `[It is ${part}. Answer ${said}, casually, in at most 15 words, with one dry joke about ${WIT[Math.floor(pick() * WIT.length)]}. No joke if this chat is about something serious.]`;
      }
      if (kind === 'serious') return `[This is serious for them: no joke. Reply ${said}.]`;
      const day = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long' }).format(now);
      return `[Local time: ${day}, ${time} ${part === 'night' ? 'at night' : `in the ${part}`}. Reply ${said}${kind === 'fact' ? '' : kind === 'counsel' ? '; they are weighing something: a few sentences of your own honest view and why, as a wise old butler who knows them, not an offer of tasks' : '; when something is done, one short sentence and a dry aside'}.]`;
    },
    switchNotice({ from, to, now = new Date() }) {
      const m = machines[to];
      return render(prompts['switch-notice'], { from: machines[from].label, to: m.label, os: m.os === 'win32' ? 'Windows' : 'macOS', time: clock(now) });
    },
  };
}
