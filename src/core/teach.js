// "Show JARVIS a task" on the Scheduled page: start and stop the watching, look through what was seen, and the saved tasks with Run, Rename
// and Delete. Only in a window on the PC the server runs on; the server holds everything (server/core/shown-routines.js).
import { onLink, serverMode, isOnline, onServerPc, teachSend, state } from './server-link.js';
import { currentPage, setPage } from './whiteboard-mode.js';
import { ask } from './ask.js';
import '../ui/teach.css';

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
const toast = (text) => document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } }));
const button = (text, fn, cls = '', label = '') => { const b = el('button', { type: 'button', className: `av-btn ${cls}`.trim(), textContent: text }); if (label) b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; };

export const teachCard = el('section', { className: 'set-card teach', hidden: true });
let data = null; // { recording, draft, routines }
let dialog = null;
const here = () => serverMode() && isOnline() && onServerPc();

async function send(type, body) {
  const r = await teachSend(type, body);
  if (r.ok === false) { toast(r.message.replace(/^[a-z]/, (c) => c.toUpperCase())); return false; }
  return true;
}

async function begin() {
  const name = await ask({ title: 'Show JARVIS a task', text: 'Name it, then do it once in the program. Press Esc when you are done.', note: 'Passwords, terminals, browsers and JARVIS itself are never watched.', action: 'Start watching', value: '', max: 60 });
  if (name) await send('teach.start', { name });
}
// The person's own request, as a message in a new chat: what follows is the model calling run_shown, with every question on the way
async function run(name) {
  const { runAppCommand, sendText } = await import('./chat-ui.js');
  setPage('chat');
  await runAppCommand('/clear');
  sendText(`Do the task I showed you: "${name}"`);
}
async function rename(r) {
  const name = await ask({ title: 'Rename the task', text: 'What should it be called?', action: 'Rename', value: r.name, max: 60 });
  if (name && name !== r.name) await send('teach.rename', { task: r.id, name });
}
async function remove(r) {
  if (await ask({ title: `Delete "${r.name}"?`, text: 'What you showed is deleted. This cannot be undone.', action: 'Delete', danger: true })) await send('teach.delete', { task: r.id });
}

function paint() {
  teachCard.hidden = !here() || !data;
  if (teachCard.hidden) return;
  const { recording, draft, routines } = data;
  const top = recording ? el('div', { className: 'set-row teach-now', role: 'status' }, el('span', { textContent: `Watching "${recording}". Press Esc when you are done.` }), button('Stop', () => send('teach.stop')))
    : draft ? el('div', { className: 'set-row' }, el('span', { textContent: `"${draft.name}" is not saved yet.` }), button('Review', review, 'primary'))
      : el('div', { className: 'set-row' }, el('span', { className: 'does', textContent: routines.length ? `${routines.length} saved` : 'None saved yet.' }), button('Show JARVIS a task', begin, 'primary'));
  const onMac = state.target !== 'pc';
  teachCard.replaceChildren(
    el('h2', { textContent: 'Tasks you showed' }),
    el('p', { textContent: 'Do something once in a program on this PC and JARVIS can repeat it. He still asks before anything that sends, pays or deletes.' }),
    top,
    ...routines.map((r) => el('div', { className: 'teach-row' },
      el('details', { className: 'teach-what' }, el('summary', {}, el('span', { className: 'teach-name', textContent: r.name }), el('span', { className: 'teach-count', textContent: `${r.steps} step${r.steps === 1 ? '' : 's'}` })), el('ol', {}, ...r.words.map((w) => el('li', { textContent: w })))),
      el('div', { className: 'teach-acts' }, Object.assign(button('Run', () => run(r.name), '', `Run ${r.name}`), { disabled: onMac, title: onMac ? 'Switch to the PC to run it' : '' }), button('Rename', () => rename(r), '', `Rename ${r.name}`), button('Delete', () => remove(r), 'danger', `Delete ${r.name}`)))),
  );
}

// The draft, step by step: a step can go, what is typed can change or be asked for each time. Esc leaves it for later.
function review() {
  const draft = data?.draft;
  if (!draft || dialog) return;
  const rows = draft.steps.map((s) => ({ s, gone: false }));
  const list = el('ol', { className: 'teach-steps' });
  const save = button('Save', async () => {
    const keep = rows.filter((r) => !r.gone).map(({ s, input, each }) => (s.kind !== 'type' ? { i: s.i } : each.checked ? { i: s.i, ask: input.value.trim() } : { i: s.i, value: input.value }));
    const unnamed = rows.find((r) => !r.gone && r.each?.checked && !r.input.value.trim());
    if (unnamed) { unnamed.input.focus(); toast('Name what should be asked for'); return; }
    if (await send('teach.save', { keep, name: draft.name })) dialog?.close();
  }, 'primary');
  const count = () => { save.disabled = rows.every((r) => r.gone); };
  list.append(...rows.map((row, n) => {
    const { s } = row;
    const words = el('span', { className: 'teach-words', textContent: s.kind === 'type' ? `Type in ${s.thing}` : s.words });
    const li = el('li', { className: s.kind === 'gap' ? 'is-gap' : '' }, words);
    if (s.kind === 'type') {
      let typed = s.value, variable = s.thing.slice(0, 40);
      row.input = el('input', { type: 'text', className: 'av-input', value: typed, maxLength: 4000, spellcheck: false, autocomplete: 'off', ariaLabel: `Step ${n + 1}: what is typed` });
      row.each = el('input', { type: 'checkbox' });
      row.each.addEventListener('change', () => {
        if (row.each.checked) { typed = row.input.value; row.input.value = variable; } else { variable = row.input.value; row.input.value = typed; }
        row.input.maxLength = row.each.checked ? 40 : 4000;
        row.input.setAttribute('aria-label', `Step ${n + 1}: ${row.each.checked ? 'name of what to ask for' : 'what is typed'}`);
        if (row.each.checked) row.input.select();
      });
      li.append(row.input, el('label', { className: 'teach-each' }, row.each, el('span', { textContent: 'Ask me each time' })));
    }
    const del = button('Remove', () => { row.gone = !row.gone; li.classList.toggle('is-gone', row.gone); del.textContent = row.gone ? 'Keep' : 'Remove'; del.setAttribute('aria-label', `${del.textContent} step ${n + 1}`); count(); }, 'teach-del', `Remove step ${n + 1}`);
    li.append(del);
    return li;
  }));
  const why = draft.why === 'time' ? 'Five minutes were over, so he stopped watching.' : draft.why === 'full' ? 'Forty steps is the most, so he stopped watching.' : '';
  const gaps = draft.steps.some((s) => s.kind === 'gap') ? 'Where a step is yours to do, he stops and says so.' : '';
  dialog = el('dialog', { id: 'teach-dialog' },
    el('h2', { id: 'teach-title', textContent: `Save "${draft.name}"?` }),
    el('p', { textContent: [why, 'This is what he saw.', gaps].filter(Boolean).join(' ') }),
    list,
    el('div', { className: 'teach-foot' }, button('Discard', async () => { if (await send('teach.discard')) dialog?.close(); }), save));
  dialog.setAttribute('aria-labelledby', 'teach-title');
  dialog.tabIndex = -1;
  dialog.addEventListener('keydown', (e) => e.stopPropagation()); // Esc closes this box, not the reply behind it
  dialog.addEventListener('close', () => { dialog.remove(); dialog = null; });
  document.body.append(dialog);
  dialog.showModal();
  dialog.focus(); // it opens by itself: no step's button is picked for the person
}

onLink((e) => {
  if (e.type === 'teach.state') {
    const was = data?.recording;
    data = { recording: e.recording, draft: e.draft, routines: e.routines };
    if (dialog && !data.draft) dialog.close(); // saved or discarded in another window
    paint();
    if (was && !data.recording) { // the watching ended: the review comes by itself
      setPage('scheduled');
      if (data.draft) review(); else toast('Nothing was seen that can be repeated');
    }
  } else if (['state', 'status', 'target', 'settings'].includes(e.type)) {
    if (e.type === 'state' && here()) teachSend('teach.list');
    paint();
  }
});
document.addEventListener('jarvis:page', () => { if (currentPage() === 'scheduled' && here()) teachSend('teach.list'); });
