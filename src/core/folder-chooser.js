// The folder chooser behind "Change folder..." and "Add folder..." under the message box: click through the PC's folders or type a path,
// then Choose. The server does the reading and the checking (server/core/project-folder.js): folder names only, protected ones left out.
import { serverFetch } from './server-link.js';
import { el } from './panel-ui.js';
import { icon } from '../icons/index.js';

const leaf = (p) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const parentOf = (p) => p.replace(/[\\/]+[^\\/]+[\\/]*$/, '').replace(/^([a-z]:)$/i, '$1\\');

async function post(path, body) {
  const r = await serverFetch(path, { method: 'POST', body: JSON.stringify(body) }).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!r?.ok) throw Object.assign(new Error(j?.error ?? 'The JARVIS server did not answer.'), { status: r?.status });
  return j;
}

/** mode: 'change' or 'add'; project: the folder now; folders: the ones added to it; done() after every change */
export function openChooser({ mode, project, folders, done }) {
  const add = mode === 'add';
  let shown = null; // the folder listed; '' = the drives
  const button = (text, cls = '') => el('button', { type: 'button', className: `av-btn ${cls}`.trim(), textContent: text });
  const input = el('input', { type: 'text', className: 'av-input', spellcheck: false, autocomplete: 'off', placeholder: 'Type or paste a folder path', ariaLabel: 'Folder path' });
  const up = el('button', { type: 'button', className: 'icon-btn fd-up', innerHTML: icon('arrow-up', { size: 16 }), ariaLabel: 'Up one folder' });
  const list = el('div', { className: 'fd-list', role: 'group', ariaLabel: 'Folders' });
  const say = el('p', { className: 'fd-say', role: 'alert' });
  const pin = el('input', { type: 'password', className: 'av-input', inputMode: 'numeric', autocomplete: 'off', placeholder: 'PIN', ariaLabel: 'Owner PIN', hidden: true });
  const cancel = button('Cancel');
  const ok = el('button', { type: 'submit', className: 'av-btn primary', textContent: add ? 'Add folder' : 'Choose' });
  const added = el('ul', { className: 'fd-added', ariaLabel: 'Added folders' });
  const addedHead = el('h3', { className: 'fd-added-head', textContent: 'Added folders' });
  const form = el('form', {}, el('div', { className: 'fd-path' }, up, input), list, say, el('div', { className: 'fd-foot' }, pin, cancel, ok));
  const dialog = el('dialog', { id: 'folder-dialog' },
    el('h2', { id: 'fd-title', textContent: add ? 'Add a folder to the project' : 'Change project folder' }),
    el('p', { className: 'fd-hint', textContent: add ? 'It shows in the Files tab, and JARVIS is told it belongs to this project.' : 'The project folder is on the PC. A new terminal and the Files tab use it.' }),
    ...(add ? [addedHead, added] : []), form);
  dialog.setAttribute('aria-labelledby', 'fd-title');
  const secret = () => (pin.value ? { pin: pin.value } : {});
  const fail = (e) => { say.textContent = e.message; if (e.status === 403 && /PIN/.test(e.message)) { pin.hidden = false; pin.focus(); } };

  const paintAdded = (all) => {
    added.hidden = addedHead.hidden = !all.length;
    added.replaceChildren(...all.map((f) => {
      const x = button('Remove');
      x.setAttribute('aria-label', `Remove ${f}`);
      x.addEventListener('click', async () => {
        try { const r = await post('/project', { remove: f, ...secret() }); paintAdded(r.folders); input.focus(); done(); } catch (e) { fail(e); }
      });
      return el('li', {}, el('span', { textContent: f }), x);
    }));
  };

  const entry = (f, name) => {
    const b = el('button', { type: 'button', className: 'fd-row', innerHTML: icon('folder', { size: 16 }) }, el('span', { textContent: name }));
    b.dataset.path = f;
    b.addEventListener('click', () => go(f, { focus: true }));
    return b;
  };
  let first = true;
  async function go(path, { focus = false } = {}) {
    try {
      const r = await post('/folders', { path, ...secret() });
      say.textContent = '';
      pin.hidden = true;
      shown = r.path;
      input.value = r.path;
      up.disabled = r.parent === null;
      up.dataset.path = r.parent ?? '';
      const recent = first ? r.recent.filter((f) => f !== project) : []; // the folders used before, on the first view only
      first = false;
      list.replaceChildren(
        ...(recent.length ? [el('h3', { textContent: 'Recent' }), ...recent.map((f) => entry(f, f)), el('h3', { textContent: r.path ? `In ${leaf(r.path)}` : 'This PC' })] : []),
        ...(r.folders.length ? r.folders.map((f) => entry(f.path, f.name)) : [el('p', { className: 'fd-note', textContent: 'No folders in here.' })]),
        ...(r.more ? [el('p', { className: 'fd-note', textContent: `and ${r.more} more: type the path` })] : []));
      list.scrollTop = 0;
      if (focus) (list.querySelector('.fd-row') ?? up).focus();
      return true;
    } catch (e) { fail(e); return false; }
  }

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim() !== shown) { e.preventDefault(); go(input.value.trim()); } });
  up.addEventListener('click', () => go(up.dataset.path, { focus: true }));
  list.addEventListener('keydown', (e) => {
    const rows = [...list.querySelectorAll('.fd-row')];
    const i = rows.indexOf(document.activeElement);
    const to = { ArrowDown: rows[i + 1], ArrowUp: rows[i - 1], Home: rows[0], End: rows.at(-1) }[e.key];
    if (to) { e.preventDefault(); to.focus(); } else if (e.key === 'Backspace' && !up.disabled) { e.preventDefault(); up.click(); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const folder = input.value.trim();
    if (!folder) { say.textContent = 'Pick a folder first.'; return; }
    try { await post('/project', { [add ? 'add' : 'folder']: folder, ...secret() }); dialog.close(); done(); } catch (err) { fail(err); }
  });
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (e) => e.stopPropagation()); // Esc closes the dialog (its own way), not the panel behind it
  dialog.addEventListener('close', () => dialog.remove());
  if (add) paintAdded(folders);
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  // starts beside the folder it is now, so its neighbours are one click away
  go(project ? parentOf(project) : '').then((there) => { if (!there && shown === null) go(''); });
}
