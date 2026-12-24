// The Environment tab: the computer JARVIS is working on, its working folder, the git branch of that folder, and the remote control.
import { serverFetch, serverMode, state, onLink } from './server-link.js';
import { $, el, row, dot, note, fill, onTabPaint } from './panel-ui.js';
import { openMenuAt } from './native-chrome.js';
import { openChooser } from './folder-chooser.js';
import '../ui/folder.css';

// the last part of a path: the folder's name (the full path stays in the row's tooltip)
const leaf = (p) => (p ? p.split(/[\\/]/).filter(Boolean).pop() ?? p : '--');

let env = null;
let at = 0;
let asking = false;
let turn = 0; // goes up when what was asked is out of date (another computer, another folder)
const forget = () => { at = 0; turn += 1; };

async function load() {
  if (!serverMode() || asking || Date.now() - at < 4000) return;
  asking = true;
  const asked = turn;
  let got = null;
  try { const r = await serverFetch('/environment'); got = r.ok ? await r.json() : null; } catch { /* none */ }
  asking = false;
  if (asked !== turn) { load(); return; } // the answer is about before the switch
  env = got;
  at = Date.now();
  paint();
}

// the folder and branch under the message box; the folder opens its menu
function paintBar() {
  const folder = env?.project ?? env?.folder;
  $('bar-env').hidden = !serverMode() || !folder;
  if ($('bar-env').hidden) return;
  const b = $('bar-folder');
  b.querySelector('.val').textContent = leaf(folder);
  b.title = folder;
  b.setAttribute('aria-label', `Project folder: ${leaf(folder)}`);
  const branch = $('bar-branch');
  branch.hidden = !env.branch;
  branch.querySelector('.val').textContent = env.branch ?? '';
  branch.title = `Git branch ${env.branch ?? ''}`;
}
const toast = (text) => document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } }));
const reload = () => { forget(); load(); document.dispatchEvent(new CustomEvent('jarvis:project-folders')); }; // the Files tab reads its roots again
const choose = (mode) => openChooser({ mode, project: env.project, folders: env.folders ?? [], done: reload });
async function reveal() {
  const r = await serverFetch('/project/reveal', { method: 'POST', body: '{}' }).catch(() => null);
  if (!r?.ok) toast((await r?.json().catch(() => null))?.error ?? 'Could not open the folder.');
}
function folderMenu() {
  if (!env) return;
  const folder = env.project ?? env.folder;
  const pc = env.machine === 'pc';
  const onPc = pc ? true : 'The project folder is chosen on the PC. Switch to the PC.';
  openMenuAt($('bar-folder'), [
    [env.machine === 'mac' ? 'Show in Finder' : 'Show in Explorer', reveal, true],
    ['Open repository on GitHub', () => window.open(env.github, '_blank', 'noopener'), env.github ? true : pc ? env.githubWhy ?? 'This folder has no GitHub repository.' : 'The repository of the Mac is not read from here.'],
    'sep',
    ['Copy path', () => navigator.clipboard.writeText(folder).then(() => toast('Path copied.'), () => toast('Could not copy the path.')), true],
    ['Change folder...', () => choose('change'), onPc],
    ['Add folder...', () => choose('add'), onPc],
    'sep',
    ['Open in terminal pane', () => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'terminal' } })), true], // a new shell starts in this folder (agent/index.js)
  ], 'Project folder');
}
$('bar-folder').setAttribute('aria-haspopup', 'menu');
$('bar-folder').setAttribute('aria-expanded', 'false');
$('bar-folder').addEventListener('click', folderMenu);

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
  change.addEventListener('click', () => choose('change'));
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
onLink((e) => { if (e?.type === 'target' || e?.type === 'state' || (e?.type === 'status' && state.status !== 'online')) { forget(); env = null; } if (e?.type === 'target' || e?.type === 'state' || e?.type === 'settings' || e?.type === 'status') { paintBar(); load(); } tab.poke(); });
window.addEventListener('focus', load); // a branch switched in another program shows when you come back
setInterval(() => { if (tab.isActive()) tab.poke(); }, 10000);
