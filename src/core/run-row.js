// How a long task looks while JARVIS works, on the desktop and the phone (styles: src/ui/run.css):
//   the task card   the checklist the model keeps (set_tasks): done, doing, still to do. One card per turn, updated where it stands. Only a
//                   long, hard job shows it (longJob in shared/tasks.js); until then the list stays with the model.
//   the run row     one line for everything it does ("Reading report.pdf  7s"), folded. Opened, it is a line of steps from top to bottom: an
//                   icon for the kind of step, what was done, what came of it. A step opens to its input and its output. On the phone the
//                   steps open in a sheet (`open`), so the conversation behind keeps its place.
// The rows say each state in words; the icon only says what kind of step it was.
import { describeCall, summarizeKinds, phaseText, stepIcon, plainArgs } from '../../shared/steps.js';
import { parseTasks, cleanTitle, longJob } from '../../shared/tasks.js';
import { hydrateIcons } from '../icons/index.js';
import { codeHead, highlightCode } from './markdown.js';

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATE_WORD = { running: '', ok: '', failed: 'failed', queued: 'waiting for your approval', denied: 'not approved', stopped: 'stopped' };
const secs = (ms) => (ms == null ? '' : ms < 950 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(ms < 9500 ? 1 : 0)} s`);
const clockTime = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

// "Read volume": the verb stays quiet, what it is about stands out.
function say(node, text, quiet = false) {
  const at = quiet ? -1 : text.indexOf(' ');
  if (node._said === text) return;
  node._said = text;
  node.replaceChildren(...(at < 0 ? [el('span', 'step-verb', text)] : [el('span', 'step-verb', text.slice(0, at)), el('span', 'step-what', text.slice(at))]));
}

// ---- the task card ------------------------------------------------------------------------------------------------------------------------
const MARK_WORD = { done: 'Done', doing: 'Doing now', todo: 'To do' };
export const isTaskCall = (name) => name === 'set_tasks';
// Fills `host` and returns { update(args), settle() }. update takes the arguments of a set_tasks call; what cannot be read is left out.
export function createTaskCard(host) {
  host.classList.add('live');
  const card = el('section', 'task-card');
  card.setAttribute('aria-label', 'Task list');
  const title = el('span', 'task-title');
  const count = el('span', 'task-count');
  const head = el('p', 'task-head');
  head.append(title, count);
  const list = el('ol', 'task-list');
  card.append(head, list);
  host.replaceChildren(card);
  return {
    update(args) {
      const { tasks } = parseTasks(args?.tasks);
      if (!tasks?.length) return false;
      const said = cleanTitle(args.title);
      if (said) title.textContent = said;
      if (!title.textContent) title.textContent = 'Tasks';
      count.textContent = `${tasks.filter((t) => t.status === 'done').length} of ${tasks.length}`;
      while (list.children.length > tasks.length) list.lastChild.remove();
      tasks.forEach((t, i) => {
        let li = list.children[i];
        if (!li) { li = el('li'); li.append(el('span', 'task-mark'), el('span', 'task-text')); li.firstChild.setAttribute('role', 'img'); list.append(li); }
        if (li.dataset.status !== t.status) {
          li.dataset.status = t.status;
          li.firstChild.setAttribute('aria-label', MARK_WORD[t.status]);
          li.firstChild.innerHTML = t.status === 'done' ? '<span class="icon" data-icon="check" data-size="12" aria-hidden="true"></span>' : '';
          hydrateIcons(li);
        }
        if (li.lastChild.textContent !== t.text) li.lastChild.textContent = t.text;
      });
      return true;
    },
    settle() { host.classList.remove('live'); }, // the turn is over: a task still marked doing stands still
  };
}

// ---- the run row --------------------------------------------------------------------------------------------------------------------------
const agentRows = new Map(); // coding-agent task id -> its row, so what the agent does later still lands under that step

// Fills `host` (classes live and bad are set on it). still: a saved chat, nothing runs.
// open(list, onClose): shows the steps somewhere else than under the row (the phone: a sheet) and calls onClose when they are put away.
export function createRun(host, { still = false, open = null } = {}) {
  host.innerHTML = '<details class="steps-box"><summary class="steps-head"><span class="steps-lead"></span><span class="steps-label"></span><span class="steps-count"></span><span class="icon" data-icon="chevron-right" data-size="16" aria-hidden="true"></span></summary><ol class="steps-list"></ol></details>';
  hydrateIcons(host);
  const [box, head, lead, label, count, list] = ['.steps-box', '.steps-head', '.steps-lead', '.steps-label', '.steps-count', '.steps-list'].map((s) => host.querySelector(s));
  const rows = [];
  let live = !still;
  let status = '';   // what the model is doing between two steps
  let thought = null; // the thought since the last step
  const started = performance.now();
  let timer = 0;
  const tick = () => {
    if (live && !host.isConnected) { clearInterval(timer); return; }
    const s = Math.round((performance.now() - started) / 1000);
    count.textContent = still || s < 1 ? '' : clockTime(s);
  };
  if (live) timer = setInterval(tick, 1000);
  if (open) head.setAttribute('aria-haspopup', 'dialog');
  head.addEventListener('click', (e) => {
    if (!list.childElementCount) { e.preventDefault(); return; } // nothing to open yet
    if (!open) return;
    e.preventDefault();
    open(list, () => box.append(list), live); // the very same list, so it goes on filling while it is looked at
  });

  const refresh = () => {
    const running = rows.find((r) => r.state === 'running');
    const bad = rows.some((r) => r.state === 'failed' || r.state === 'denied');
    host.classList.toggle('live', live);
    host.classList.toggle('bad', !live && bad);
    host.classList.toggle('empty', !list.childElementCount);
    const only = rows[0];
    const alone = !live && !rows.length; // only a thought: the row is named after it
    say(label, alone ? list.querySelector('.step-name')?.textContent ?? '' : running ? running.doing : live ? (thought && !thought.done ? 'Thinking' : status || 'Working')
      : rows.length === 1 ? (only.state === 'ok' ? only.did : `${only.doing} (${STATE_WORD[only.state]})`)
        : summarizeKinds(rows.map((r) => ({ name: r.name, args: r.args, failed: r.state !== 'ok' }))), alone);
  };

  const line = (icon) => {
    const li = el('li');
    li.innerHTML = '<details class="step"><summary class="step-line"><span class="step-mark"></span><span class="step-words"><span class="step-name"></span><span class="step-note"><span class="step-flag"></span><span class="step-came"></span></span></span><span class="step-time"></span><span class="icon" data-icon="chevron-right" data-size="14" aria-hidden="true"></span></summary><div class="step-body"></div></details>';
    li.querySelector('.step-mark').innerHTML = icon ? `<span class="icon" data-icon="${icon}" data-size="16" aria-hidden="true"></span>` : '<span class="step-dot"></span>'; // a thought is a dot: nothing was used
    hydrateIcons(li);
    list.append(li);
    return li;
  };

  const cardOf = (facts, cls) => `<dl class="${cls} step-card">${facts.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`;
  // What came back: plain values as lines too, a list with one thing on each. Cut or nested, it stays as it came, set out to be read.
  function result(text) {
    if (!/^\s*[{[]/.test(text)) return escapeHtml(text);
    let v; try { v = JSON.parse(text); } catch { return highlightCode(text, 'json'); }
    const facts = Array.isArray(v) ? null : plainArgs(v, '\n');
    return facts?.length ? cardOf(facts, 'step-lines') : highlightCode(JSON.stringify(v, null, 2), 'json');
  }
  // What was asked, as you would read it: plain values as lines, a command as a command, anything else as it was sent. highlightCode escapes the text.
  function request(args) {
    const facts = typeof args?.command === 'string' ? null : plainArgs(args);
    if (facts) return facts.length ? `<div class="step-part">Input</div>${cardOf(facts, 'step-args')}` : '';
    const command = typeof args?.command === 'string' ? args.command : null;
    let text = command;
    try { text ??= Object.keys(args ?? {}).length ? JSON.stringify(args, null, 2) : ''; } catch { text = ''; }
    if (!text) return '';
    const shown = text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
    return `<div class="step-part">Input</div><div class="code-box step-args">${codeHead('')}<pre><code class="hljs">${highlightCode(shown, command ? 'bash' : 'json')}</code></pre></div>`;
  }

  function add(name, machine, state = 'running', args = {}) {
    const { doing, did } = describeCall(name, args);
    const why = thought;
    thought = null;
    why?.li.remove();
    const li = line(stepIcon(name));
    li.dataset.tool = name; // undo-button.js finds the last step on the screen by it
    const q = (s) => li.querySelector(s);
    q('.step-body').innerHTML = `${request(args)}<div class="step-part">Output</div><div class="step-detail step-card"></div><div class="step-facts"></div>`;
    if (why) {
      const d = el('details', 'step-why');
      d.append(el('summary', '', why.secs ? `Thought for ${clockTime(why.secs)}` : 'Thought'), el('div', 'step-thought'));
      d.addEventListener('toggle', () => { if (d.open) d.lastChild.textContent = why.text; });
      q('.step-body').prepend(d);
    }
    hydrateIcons(li);
    li.append(el('ol', 'step-sub'));
    const subs = new Map();
    const row = {
      name, args, state, li, doing, did, ms: null, summary: '', note: '',
      set(s, r = {}) {
        row.state = s;
        li.dataset.state = s;
        if (r.ms != null) row.ms = r.ms;
        if (r.summary !== undefined) row.summary = r.summary;
        say(q('.step-name'), s === 'ok' ? did : doing);
        q('.step-flag').textContent = r.flag ?? STATE_WORD[s];
        const out = q('.step-detail');
        if (r.card) { // the local app draws a file change or a command itself, with its Undo
          const card = r.card.querySelector('.tool-card') ?? r.card;
          card.open = true;
          q('.step-args')?.remove();
          q('.step-body').querySelectorAll('.step-part').forEach((n) => n.remove());
          out.replaceWith(card);
        } else if (out) {
          const text = r.detail ?? '';
          out.innerHTML = result(text);
          if (!text) out.textContent = s === 'running' ? 'Running' : s === 'queued' ? 'Waiting for your approval' : s === 'denied' || s === 'stopped' ? 'Did not run' : 'No output';
          out.classList.toggle('none', !text);
        }
        row.facts();
        refresh();
      },
      // under the name what came of it; when the step is opened "on PC · 1.2 s · 5 messages" at its end
      facts() { q('.step-came').textContent = [row.summary, row.note].filter(Boolean).join(' · '); q('.step-time').textContent = row.ms >= 950 ? secs(row.ms) : ''; q('.step-facts').textContent = [machine ? `on ${machine}` : '', secs(row.ms), row.summary, row.note].filter(Boolean).join(' · '); },
      // something the coding agent did inside this step: a command, a file read or edited
      sub({ id, text, status: st = 'running', output }) {
        let item = subs.get(id);
        if (!item) { item = el('li'); subs.set(id, item); q('.step-sub').append(item); }
        item.dataset.state = st === 'done' ? 'ok' : st;
        item.textContent = st === 'failed' ? `${text}: ${output || 'failed'}` : text;
        if (output) item.title = output;
      },
      endSubs() { for (const item of subs.values()) if (item.dataset.state === 'running') item.dataset.state = 'ok'; },
    };
    rows.push(row);
    status = '';
    row.set(state);
    return row;
  }

  const rest = () => { live = false; clearInterval(timer); if (!still) tick(); refresh(); };
  refresh();
  return {
    host, lead, add,
    get size() { return list.childElementCount; },
    finish(state, r) {
      const row = rows.find((x) => x.state === 'running');
      row?.set(state, r);
      if (row && r?.taskId) agentRows.set(r.taskId, row);
    },
    status(text) { status = text === phaseText('processing') ? '' : text.replace(/\.\.\.$/, ''); refresh(); }, // between two steps, waiting for the model is just working
    // The model's reasoning between two steps: a row at the end of the box while it goes on. It moves into the step it leads to (add), so the
    // box lists steps. The text is written into the page only while it is open.
    think(text) {
      if (!thought) {
        const li = line();
        const body = el('div', 'step-thought');
        li.querySelector('.step-body').append(body);
        thought = { li, body, name: li.querySelector('.step-name'), box: li.querySelector('.step'), text: '', before: '', secs: 0, done: false };
        const t = thought;
        t.box.addEventListener('toggle', () => { if (t.box.open) t.body.textContent = t.text; });
      } else if (thought.done) { thought.before = `${thought.text}\n\n`; thought.done = false; } // nothing was done with the last one: this goes on from it
      say(thought.name, 'Thinking', true);
      thought.text = thought.before + text;
      if (thought.box.open) thought.body.textContent = thought.text;
      refresh();
    },
    thought(s) { if (!thought || thought.done) return; thought.secs += s; thought.done = true; say(thought.name, `Thought for ${clockTime(thought.secs)}`, true); refresh(); },
    rest,  // the model writes its answer now, or something else came after this row
    settle() { rows.filter((r) => r.state === 'running').forEach((r) => r.set('stopped')); if (thought && !thought.done) say(thought.name, 'Thought', true); thought = null; rest(); }, // the turn ended: anything still running was stopped
  };
}

// ---- both, for one turn --------------------------------------------------------------------------------------------------------------------
// place(kind) puts an empty line at the end of the conversation ('steps' or 'tasks') and returns { line, host }. onLead(lead) moves the logo
// into the run row. A run row goes on as long as it is the last thing in the conversation; after words or a question a new one starts.
export function createWork({ place, onLead = () => {}, still = false, open = null }) {
  let run = null;
  let card = null, kept = null, actions = 0, first = null; // kept: the newest list, shown or not; first: the first run row, the card stands above it
  const last = () => { let n = run.line.nextElementSibling; while (n?.hidden) n = n.nextElementSibling; return !n; };
  function drop() { if (!run) return; if (run.size) run.rest(); else run.line.remove(); run = null; }
  function row() {
    if (run && last()) return run;
    drop();
    const { line, host } = place('steps');
    run = createRun(host, { still, open });
    run.line = line;
    if (!first?.isConnected) first = line;
    if (!still) onLead(run.lead);
    return run;
  }
  function list() {
    if (!kept || (!card && !longJob(kept.tasks, actions))) return;
    if (!card) {
      const { line, host } = place('tasks');
      if (first?.isConnected) first.before(line);
      card = createTaskCard(host);
    }
    card.update(kept);
  }
  return {
    // A call: its row, or null when it was the task list.
    step(name, machine, state, args) {
      if (!isTaskCall(name)) { const r = row().add(name, machine, state, args); actions += 1; list(); return r; }
      const { tasks } = parseTasks(args?.tasks);
      if (!tasks?.length) return null;
      kept = { title: args.title ?? kept?.title, tasks };
      if (!still) row();
      list();
      return null;
    },
    finish(state, r) { run?.finish(state, r); },
    status(text) { if (run) run.status(text); },
    think(text) { row().think(text); },
    thought(s) { run?.thought(s); },
    rest() { if (run?.size === 0) { run.line.remove(); run = null; } else run?.rest(); },
    end() { card?.settle(); if (!run) return; run.settle(); if (!run.size) run.line.remove(); run = null; },
  };
}

// What the coding agent does inside a task shows under that task's step, even after the turn that started it has ended.
export function agentEvent(e) {
  if (e.type === 'agent.step') agentRows.get(e.taskId)?.sub(e);
  else if (e.type === 'agent.status' && ['done', 'failed', 'aborted', 'timeout'].includes(e.task?.state)) {
    const row = agentRows.get(e.task.taskId);
    if (!row) return;
    row.endSubs();
    row.note = e.task.state === 'done' ? `Finished${e.task.summary ? `: ${e.task.summary.replace(/\s+/g, ' ').slice(0, 160)}` : ''}` : `Task ${e.task.state}${e.task.error ? `: ${e.task.error}` : ''}`;
    row.facts();
    agentRows.delete(e.task.taskId);
  }
}
