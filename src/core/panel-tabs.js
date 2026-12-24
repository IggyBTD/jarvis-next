// What the plus of the panel can open, and what each of these tabs shows. whiteboard.js owns the strip and calls mount() the first time a
// tab is opened: mount(pane, { id, close, title }) fills the pane and may return { show, dispose }. Tabs with an element of their own in the
// page (Overview, System, Server) have none. many: every pick opens another one (terminals).
import { serverFetch, serverMode, state, onLink } from './server-link.js';
import { icon } from '../icons/index.js';
import { highlightCode } from './markdown.js';
import { el } from './panel-ui.js';

export const KINDS = new Map([
  ['changes', { label: 'Changes', icon: 'diff', keys: 'Ctrl+Shift+D', mount: mountChanges }],
  ['browser', { label: 'Browser', icon: 'globe', keys: 'Ctrl+Shift+B', mount: async (pane) => (await import('./panel-browser.js')).mount(pane) }],
  ['files', { label: 'Files', icon: 'folder', keys: 'Ctrl+Shift+F', mount: mountFiles }],
  ['terminal', { label: 'Terminal', icon: 'terminal', keys: 'Ctrl+`', many: true, mount: async (pane, tab) => (await import('./panel-terminal.js')).mount(pane, tab) }],
  ['tasks', { label: 'Background tasks', icon: 'tasks', mount: mountTasks }],
  ['overview', { label: 'Overview', icon: 'layers', keys: '', group: 2 }],
  ['system', { label: 'System', icon: 'system', keys: 'Ctrl+I', group: 2 }],
  ['server', { label: 'Server', icon: 'wifi', group: 2 }],
  ['new', { label: 'New tab', icon: 'plus', mount: mountNew, hidden: true }],
]);
export const kindOf = (id) => KINDS.get(String(id).split(':')[0]);

const ask = async (path) => {
  if (!serverMode()) throw new Error('This needs the JARVIS server. Turn it on in Settings.');
  const r = await serverFetch(`/project/${path}`).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!r?.ok) throw new Error(j?.error ?? 'The JARVIS server did not answer.');
  return j;
};
const note = (text) => el('p', { className: 'pt-note', textContent: text });
const num = (n) => (n ?? 0).toLocaleString('en-US');
const counts = (c) => el('span', { className: 'pt-count mono-data' }, el('b', { className: 'plus', textContent: `+${num(c.added)}` }), ' ', el('b', { className: 'minus', textContent: `\u2212${num(c.removed)}` }));
const iconBtn = (name, label, run) => { const b = el('button', { type: 'button', className: 'icon-btn', title: label, innerHTML: icon(name, { size: 16 }) }); b.setAttribute('aria-label', label); b.addEventListener('click', run); return b; };

// ---- the new tab: a clear page with what can be opened ---------------------------------------------------------------------------------
function mountNew(pane, tab) {
  const list = el('div', { className: 'nt-list' });
  const row = ([id, k]) => {
    const b = el('button', { type: 'button', className: 'nt-row' });
    b.innerHTML = icon(k.icon, { size: 18 });
    b.dataset.open = id;
    b.append(el('span', { className: 'nt-name', textContent: k.label }), el('span', { className: 'nt-extra' }), el('span', { className: 'nt-keys', textContent: k.keys ?? '' }));
    b.addEventListener('click', () => tab.replace(id));
    return b;
  };
  const all = [...KINDS].filter(([, k]) => !k.hidden);
  list.append(...all.filter(([, k]) => !k.group).map(row), el('div', { className: 'nt-gap' }), ...all.filter(([, k]) => k.group).map(row));
  pane.classList.add('nt');
  pane.append(list);
  list.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const rows = [...list.querySelectorAll('.nt-row')];
    rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length].focus();
  });
  return { show: async () => {
    list.querySelector('.nt-row').focus({ preventScroll: true });
    if (!serverMode()) return;
    try { const c = await ask('changes'); list.querySelector('[data-open="changes"] .nt-extra').replaceChildren(...(c.total ? [counts(c)] : [])); } catch { /* no repository, or no answer: the row stays plain */ }
  } };
}

// ---- Changes: what differs from the last commit -----------------------------------------------------------------------------------------
const WHAT = { A: 'New', D: 'Deleted', M: 'Edited' };
function diffRows(text) {
  const box = el('div', { className: 'pd' });
  const body = text.split('\n'); if (body.at(-1) === '') body.pop();
  let old = 0, now = 0, on = false;
  for (const l of body) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(l);
    if (h) { old = +h[1]; now = +h[2]; on = true; box.append(el('div', { className: 'pd-hunk', textContent: h[3].trim() || '\u22ef' })); continue; }
    if (!on || l.startsWith('\\')) continue; // the file header, and "no newline at end of file"
    const t = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx';
    const n = t === 'del' ? old++ : now++; if (t === 'ctx') old += 1;
    const r = el('div', { className: 'pd-row' }, el('span', { className: 'pd-n', textContent: String(n) }), el('span', { className: 'pd-s', textContent: t === 'add' ? '+' : t === 'del' ? '\u2212' : '' }), el('span', { className: 'pd-t', textContent: l.slice(1) || ' ' }));
    r.dataset.t = t;
    box.append(r);
  }
  return on ? box : note('Nothing to show: this is not a text file, or only its settings changed.');
}
function mountChanges(pane) {
  const sum = el('span', { className: 'pt-title' });
  const list = el('div', { className: 'pt-scroll' });
  const load = async () => {
    try {
      const c = await ask('changes');
      sum.replaceChildren(c.total ? `${num(c.total)} file${c.total === 1 ? '' : 's'} changed` : 'No changes', ...(c.total ? [counts(c)] : []));
      const open = new Set([...list.querySelectorAll('details[open]')].map((d) => d.dataset.path));
      list.replaceChildren(...(c.total ? c.files.map((f) => file(f, open.has(f.path))) : [note('Everything is committed.')]), ...(c.total > c.files.length ? [note(`and ${num(c.total - c.files.length)} more`)] : []));
    } catch (e) { sum.textContent = 'Changes'; list.replaceChildren(note(e.message)); }
  };
  const file = (f, open) => {
    const cut = f.path.lastIndexOf('/');
    const s = el('summary', { title: f.path }, el('span', { className: 'chg-kind', textContent: WHAT[f.status] ?? 'Edited' }), el('span', { className: 'chg-name', textContent: f.path.slice(cut + 1) }), el('span', { className: 'chg-dir' }, el('bdi', { textContent: f.path.slice(0, Math.max(0, cut)) })), f.added == null ? el('span', { className: 'pt-count', textContent: 'not text' }) : counts(f));
    s.firstChild.dataset.kind = f.status === 'A' ? 'NEW' : f.status;
    const d = el('details', { className: 'chg' }, s);
    d.dataset.path = f.path;
    let asked = false;
    d.addEventListener('toggle', async () => {
      if (!d.open || asked) return;
      asked = true;
      const wait = note('Reading...');
      d.append(wait);
      try { wait.replaceWith(diffRows((await ask(`diff?path=${encodeURIComponent(f.path)}`)).diff)); } catch (e) { wait.textContent = e.message; asked = false; }
    });
    d.open = open;
    return d;
  };
  pane.classList.add('pt');
  pane.append(el('div', { className: 'pt-bar' }, sum, iconBtn('refresh', 'Refresh', load)), list);
  return { show: load };
}

// ---- Files: the project's tree, a folder is read when it is opened; a click shows the file -------------------------------------------------
const LANG = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', py: 'python', rs: 'rust', html: 'xml', svg: 'xml', css: 'css', json: 'json', md: 'markdown', sh: 'bash', ps1: 'powershell', yml: 'yaml', yaml: 'yaml', toml: 'ini' };
function mountFiles(pane) {
  const tree = el('div', { className: 'pt-scroll ft' });
  const title = el('span', { className: 'pt-title', textContent: 'Files' });
  const view = el('div', { className: 'ft-view', hidden: true });
  // root: '' for the project folder, else one of the folders added to it (Add folder under the message box)
  const from = (root) => (root ? `&root=${encodeURIComponent(root)}` : '');
  const row = (path, e, depth, root = '') => {
    const b = el('button', { type: 'button', className: 'ft-row', title: e.full ?? path });
    b.dataset.path = `${root}|${path}`;
    b.style.setProperty('--d', depth);
    b.innerHTML = `${e.dir ? icon('chevron-right', { size: 14 }) : '<span class="ft-none"></span>'}${icon(e.dir ? 'folder' : 'file', { size: 16 })}`;
    b.append(el('span', { textContent: e.name }));
    if (!e.dir) { b.addEventListener('click', () => show(path, e.name, root)); return [b]; }
    const kids = el('div', { hidden: true });
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', async () => {
      kids.hidden = !kids.hidden;
      b.setAttribute('aria-expanded', String(!kids.hidden));
      if (!kids.hidden) await fillDir(kids, path, depth + 1, root);
    });
    return [b, kids];
  };
  async function fillDir(box, path, depth, root = '') {
    try {
      const { entries, more, also = [] } = await ask(`list?path=${encodeURIComponent(path)}${from(root)}`);
      box.replaceChildren(...entries.flatMap((e) => row(path ? `${path}/${e.name}` : e.name, e, depth, root)), ...(more ? [note(`and ${num(more)} more`)] : []), ...(entries.length ? [] : [note('Empty folder')]),
        ...(also.length ? [note('Added folders'), ...also.flatMap((f) => row('', { name: f.split(/[\\/]/).filter(Boolean).pop() ?? f, dir: true, full: f }, 0, f))] : []));
    } catch (e) { box.replaceChildren(note(e.message)); }
  }
  async function show(path, name, root) {
    const body = el('div', { className: 'pt-scroll' }, note('Reading...'));
    const back = () => { view.hidden = true; main.hidden = false; tree.querySelector(`[data-path="${CSS.escape(`${root}|${path}`)}"]`)?.focus(); };
    view.replaceChildren(el('div', { className: 'pt-bar' }, iconBtn('chevron-left', 'Back to the files', back), el('span', { className: 'pt-title', textContent: name, title: path })), body);
    main.hidden = true; view.hidden = false;
    view.querySelector('button').focus();
    try {
      const f = await ask(`file?path=${encodeURIComponent(path)}${from(root)}`);
      if (f.binary) { body.replaceChildren(note('This is not a text file.')); return; }
      const code = el('code', { className: 'hljs' });
      const lang = LANG[name.split('.').pop().toLowerCase()];
      if (lang && f.text.length < 200_000) code.innerHTML = highlightCode(f.text, lang); else code.textContent = f.text; // colouring a very long file would freeze the page
      body.replaceChildren(el('pre', { className: 'wb-source' }, code), ...(f.cut ? [note('Only the first 512 KB are shown.')] : []));
    } catch (e) { body.replaceChildren(note(e.message)); }
  }
  const load = () => fillDir(tree, '', 0);
  const main = el('div', { className: 'ft-main' }, el('div', { className: 'pt-bar' }, title, iconBtn('refresh', 'Refresh', load)), tree);
  pane.classList.add('pt');
  pane.append(main, view);
  let of = null; // the computer and project the tree belongs to
  const now = () => `${state.target} ${document.querySelector('#bar-folder')?.title ?? ''}`;
  const show2 = () => { title.textContent = document.querySelector('#bar-folder .val')?.textContent || 'Files'; if (of === now() && tree.childElementCount > 1) return; of = now(); view.hidden = true; main.hidden = false; load(); };
  const off = onLink((e) => { if (['target', 'state'].includes(e?.type) && !pane.hidden) setTimeout(show2, 500); });
  const fresh = () => { of = null; if (!pane.hidden) show2(); };
  document.addEventListener('jarvis:project-folders', fresh);
  return { show: show2, dispose: () => { off?.(); document.removeEventListener('jarvis:project-folders', fresh); } };
}

// ---- Background tasks: the Overview's own card, lent to this tab while it is in front -------------------------------------------------------
function mountTasks(pane) {
  const card = document.querySelector('[data-card="tasks"]');
  const body = card.querySelector('.p-body');
  pane.classList.add('info-pane');
  const lend = (e) => { const here = e.detail.id === 'tasks'; if (here !== (body.parentElement === pane)) (here ? pane : card).append(body); };
  document.addEventListener('jarvis:tab', lend);
  return { dispose: () => { document.removeEventListener('jarvis:tab', lend); card.append(body); } };
}
