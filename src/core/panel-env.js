// The Environment tab: the computer JARVIS is working on, its working folder, the git branch of that folder, and the remote control.
import { serverFetch, serverMode, state, onLink } from './server-link.js';
import { $, el, row, dot, note, fill, onTabPaint } from './panel-ui.js';

// the last part of a path: the folder's name (the full path stays in the row's tooltip)
const leaf = (p) => (p ? p.split(/[\\/]/).filter(Boolean).pop() ?? p : '--');

let env = null;
let at = 0;
let asking = false;

async function load() {
  if (!serverMode() || asking || Date.now() - at < 4000) return;
  asking = true;
  try { const r = await serverFetch('/environment'); env = r.ok ? await r.json() : null; } catch { env = null; }
  at = Date.now();
  asking = false;
  paint();
}

// the folder and branch under the message box; the folder opens the same question as Change in the panel
function paintBar() {
  const folder = env?.project ?? env?.folder;
  $('bar-env').hidden = !serverMode() || !folder;
  if ($('bar-env').hidden) return;
  const b = $('bar-folder');
  b.querySelector('.val').textContent = leaf(folder);
  b.disabled = env.machine !== 'pc'; // only the PC's folder is chosen from here
  b.title = b.disabled ? folder : `${folder} (click to pick another project)`;
  b.setAttribute('aria-label', `Project folder: ${leaf(folder)}`);
  const branch = $('bar-branch');
  branch.hidden = !env.branch;
  branch.querySelector('.val').textContent = env.branch ?? '';
  branch.title = `Git branch ${env.branch ?? ''}`;
}
async function pickFolder() {
  const folder = prompt('Project folder (on the PC), for example C:\\Users\\you\\my-project', env?.project ?? '');
  if (!folder?.trim()) return;
  const r = await serverFetch('/project', { method: 'POST', body: JSON.stringify({ folder: folder.trim() }) }).catch(() => null);
  if (!r?.ok) document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text: (await r?.json().catch(() => null))?.error ?? 'Could not set the folder.' } }));
  at = 0; load();
}
$('bar-folder').addEventListener('click', pickFolder);

function paint() {
  paintBar();
  const server = serverMode();
  if (!server) {
    $('env-sum').textContent = '';
    $('env-pc-title').textContent = 'Computer';
    fill('env-pc', [dot('ok'), el('span', { className: 'v', textContent: 'This computer' })]);
    fill('env-folder', [row('Folder and branch', 'needs the server', { icon: 'folder' })]);
    fill('env-branch', []);
    fill('env-remote', [row('Remote control', 'needs the server', { icon: 'wifi', state: 'idle' })]);
    fill('env-more', [row('Model server', 'LM Studio on this PC')]);
    return;
  }
  const m = state.machines?.[state.target];
  $('env-sum').textContent = env?.project ? leaf(env.project) : '';
  $('env-pc-title').textContent = env?.label ? `This ${env.label}` : 'This computer';
  const where = env ? [env.hostname ?? '--', env.os].filter(Boolean).join(', ') : state.status === 'online' ? 'asking' : 'server not reachable';
  fill('env-pc', [...(env ? [dot(m?.online ? 'ok' : 'bad')] : []), el('span', { className: 'v', title: where, textContent: where })]);
  const change = el('button', { type: 'button', className: 'link-btn', textContent: 'Change', title: 'Pick the project folder the branch is read from' });
  change.addEventListener('click', pickFolder);
  const projectRow = row('Project', env && !env.project ? 'None' : leaf(env?.project), { icon: 'folder', title: env?.project ?? '' });
  if (env && env.machine === 'pc') projectRow.append(change);
  const folderRow = row('Working folder', leaf(env?.folder), { icon: 'folder-open', title: env?.folder ?? '' });
  fill('env-folder', [folderRow, ...(env && (env.project || env.machine === 'pc') ? [projectRow] : [])]);
  const [branch, why] = env?.repo === true ? [env.branch ?? '--']
    : env?.repo === false ? ['not a repository', 'The working folder is not a git repository.']
      : env ? ['not read from here', 'The branch of the other computer is not read from here.'] : ['--'];
  fill('env-branch', [row('Git branch', branch, { icon: 'branch', say: 'Current', title: why ?? branch }), ...(env?.repo !== true || env.dirty == null ? [] : [row('Uncommitted', env.dirty ? `${env.dirty} file${env.dirty === 1 ? '' : 's'}` : 'clean', { icon: 'diff' })])]);
  const r = env?.remote;
  const on = r?.on !== false;
  fill('env-remote', [row('Remote control', on ? 'on' : 'off', { icon: 'wifi', state: on ? 'ok' : 'idle', say: 'Status' }), ...(r ? [row('Devices connected', String(r.devices ?? 0), { icon: 'plug' })] : [])]);
  fill('env-more', env ? [row('System', [env.label, env.os].filter(Boolean).join(', ') || '--'), row('User', env.user ?? '--'), ...(env.folder ? [row('Working folder', env.folder)] : []), ...(env.project ? [row('Project', env.project)] : []), ...(r?.url ? [row('Address', r.url)] : [])] : [note('--')]);
}

const tab = onTabPaint('env', () => { paint(); load(); });
onLink((e) => { if (e?.type === 'target' || e?.type === 'state' || (e?.type === 'status' && state.status !== 'online')) { at = 0; env = null; } if (e?.type === 'target' || e?.type === 'state' || e?.type === 'settings' || e?.type === 'status') { paintBar(); load(); } tab.poke(); });
window.addEventListener('focus', load); // a branch switched in another program shows when you come back
setInterval(() => { if (tab.isActive()) tab.poke(); }, 10000);
