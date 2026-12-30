// Accounts, a section of Settings, with as many accounts of each service as you like (personal, school, work). Everything goes through the
// server (server/accounts/): for Google and Microsoft, Connect opens the consent page in the browser; for Apple, GitHub and Notion the person
// makes a token on the service's site and puts it in the form (token: what to do there). Each time the section opens, the server asks the
// services whether the saved logins still work, so "Connected" means it.
import { logoUrl } from './brands.js';
import { currentPage } from './whiteboard-mode.js';
import { currentSection } from './settings-page.js';
import { serverFetch, serverMode, onLink } from './server-link.js';
import { ask } from './ask.js';
const toast = (text) => document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } }));

const KEY = 'jarvis.accounts';
const KINDS = ['Personal', 'School', 'Work'];
// needs: what is missing when the app itself has no ID with that service yet
const PROVIDERS = [
  { id: 'google', name: 'Google', gives: 'Gmail, Calendar and Drive', needs: 'the Google app file at data/tokens/google-client.json (HUMAN_TODO.md, section 4)' },
  { id: 'microsoft', name: 'Microsoft', gives: 'Outlook, Calendar and OneDrive', needs: 'an app ID in data/tokens/microsoft-client.json (docs/microsoft-setup.md)' },
  { id: 'apple', name: 'Apple', gives: 'iCloud Mail and Calendar', mono: true, token: { label: 'App-specific password', like: 'abcd-efgh-ijkl-mnop', user: 'Apple Account email', url: 'https://account.apple.com/account/manage', open: 'Open account.apple.com',
    steps: ['Sign in and open Sign-In and Security, App-Specific Passwords.', 'Generate one, name it JARVIS and copy it. Never use your real Apple password here.'], leave: 'The password stays valid until you also remove it at account.apple.com.' } },
  { id: 'github', name: 'GitHub', gives: 'Repositories, issues, pull requests and files', mono: true, token: { label: 'Token', like: 'github_pat_...', url: 'https://github.com/settings/personal-access-tokens/new?name=JARVIS&description=Access+for+JARVIS&expires_in=365&contents=write&issues=write&pull_requests=write', open: 'Open the form on GitHub',
    steps: ['The permissions are filled in already. Under Repository access, choose which repositories JARVIS may read and change. For reading only, set each permission to Read-only.', 'Generate the token and copy it: GitHub shows it only once.'], leave: 'The token stays valid until you also delete it on GitHub.' } },
  { id: 'notion', name: 'Notion', gives: 'The pages and databases you pick', mono: true, token: { label: 'Token', like: 'ntn_...', url: 'https://app.notion.com/developers/connections', open: 'Open Notion connections',
    steps: ['Make a new connection called JARVIS with an API token. Under Configuration, turn on Read, Update and Insert content (only Read, if JARVIS should change nothing).', 'Under Content access, pick the pages JARVIS may use. Then copy the token.'], leave: 'The token stays valid until you also delete the connection in Notion.' } },
];
// Slack and Dropbox cannot be used yet. An earlier version only saved a name here for these five; such a name can be removed.
const LATER = { apple: 'Apple', github: 'GitHub', slack: 'Slack', notion: 'Notion', dropbox: 'Dropbox' };

const root = document.getElementById('acct-root');
const el = (tag, { dataset, ...props } = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); Object.assign(n.dataset, dataset); n.append(...kids); return n; };
const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch { return []; } };
const save = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage blocked: the list lasts until the page closes */ } };
let accounts = load(); // names saved by an earlier version for services in LATER
let adding = null; // provider id whose form is open
let remote = []; // the accounts, kept by the server (tokens never reach this window)
let setup = {}; // provider id -> { client, key }: what the server has for it
let state = 'loading'; // loading | checking | ready | off (no server) | down (it did not answer)
let notice = ''; // why the last Connect did not start
let blocked = ''; // why this device may not connect accounts at all (the server said no), shown on the page instead of a tab that opens and closes
let poll = null;
let lastSnap = ''; // what the page showed last: the 2 s refresh repaints only when it changed, so a half-pasted address stays
let pasted = ''; // the address being pasted into a waiting sign-in
let formOf = null; // { key, node }: the open form is kept over a repaint, so nothing typed in it is lost
// What the person must do when the server will not let this device connect accounts. A device that only has the old shared token (the Mac
// before it is paired) can chat and approve but not change settings, and connecting an account is a settings action.
const blockedHelp = () => (/settings/.test(blocked)
  ? 'This device is not paired, so it can chat but cannot connect accounts. On the PC run: node scripts/devices.js pair browser. Then type the code under JARVIS server, Pairing code. It is a one-time step.'
  : `The server would not allow this: ${blocked}.`);
const STATUS = { connected: 'Connected', expired: 'Login ended', pending: 'Waiting for you to approve in the browser. If this browser is not on the PC, paste the address it ends on below.', error: 'Sign-in failed' };

async function loadRemote({ quiet = false, check = false } = {}) {
  if (!serverMode()) { state = 'off'; paint(); return; }
  try {
    blocked = '';
    const both = await Promise.all(PROVIDERS.map(async ({ id }) => {
      const res = await serverFetch(`/accounts/${id}${check ? '?check=1' : ''}`);
      const j = await res.json();
      if (res.status === 401 || res.status === 403) blocked = j.error ?? 'the server refused';
      setup[id] = j.setup;
      return (j.accounts ?? []).map((a) => ({ ...a, provider: id }));
    }));
    remote = both.flat();
    state = 'ready';
  } catch { state = 'down'; }
  const wait = remote.some((a) => a.status === 'pending');
  if (wait && !poll) poll = setInterval(async () => { await loadRemote({ quiet: true }); }, 2000);
  if (!wait && poll) { clearInterval(poll); poll = null; }
  const snap = JSON.stringify([remote, blocked, setup, state]);
  const same = snap === lastSnap;
  lastSnap = snap;
  if (!(quiet && same)) paint();
}
// What is saved is shown at once; the answer of the services follows.
async function open() {
  await loadRemote();
  if (state !== 'ready' || !remote.some((a) => ['connected', 'expired'].includes(a.status))) return;
  state = 'checking';
  paint();
  await loadRemote({ check: true });
}

// The browser that signed in is not always on the PC (the Mac's is not), so Google's redirect cannot reach the PC by itself: the address that
// browser ends on ("This site can't be reached" is fine) is pasted here and the server finishes the sign-in with it.
async function finishByAddress(provider, field) {
  const url = field.value.trim();
  if (!url) return;
  notice = '';
  try {
    const res = await serverFetch(`/accounts/${provider}/complete`, { method: 'POST', body: JSON.stringify({ url }) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? 'could not finish the sign-in');
    if (!j.ok) notice = j.message;
    pasted = '';
  } catch (e) { notice = e.message; }
  await loadRemote();
}

// Asks the server for the provider's consent link and opens it in the default browser; the server catches the redirect.
// tab: a blank tab opened straight from the click (a browser only allows a new tab from a click, not after the wait for the server)
async function connectRemote(provider, body, tab = null) {
  notice = '';
  try {
    const res = await serverFetch(`/accounts/${provider}/start`, { method: 'POST', body: JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) { if (res.status === 403) blocked = j.error ?? 'the server refused'; throw new Error(j.error ?? 'could not start sign-in'); }
    if (window.__TAURI_INTERNALS__) await (await import('@tauri-apps/api/core')).invoke('open_signin', { url: j.url });
    else if (window.ipc) window.open(j.url, '_blank', 'noopener'); // our own window sends it to the default browser and never returns a tab
    else if (tab && !tab.closed) tab.location.href = j.url;
    else if (!window.open(j.url, '_blank')) notice = 'The browser blocked the sign-in tab. Allow pop-ups for this page and try again.';
  } catch (e) { tab?.close(); notice = e.message; }
  await loadRemote();
}

const signinTab = () => (window.__TAURI_INTERNALS__ || window.ipc ? null : window.open('about:blank', '_blank')); // must come straight from the click

// A page of the service, in the default browser (the desktop app may only open the ones listed in src-tauri/src/open.rs).
async function openPage(url) {
  if (!window.__TAURI_INTERNALS__) { window.open(url, '_blank', 'noopener'); return; }
  try { await (await import('@tauri-apps/api/core')).invoke('open_signin', { url }); } catch (e) { notice = String(e?.message ?? e); paint(); }
}
// again: the account whose token ended; only the new token is asked for
function tokenForm(p, again) {
  const t = p.token;
  const field = (label, props) => { const i = el('input', { className: 'av-input', autocomplete: 'off', spellcheck: false, ...props }); return [i, el('label', { className: 'acct-field' }, el('span', { textContent: label }), i)]; };
  const kind = el('select', { className: 'av-select' }, ...KINDS.map((k) => el('option', { value: k, textContent: k })));
  const [name, nameRow] = field('Name', { type: 'text', placeholder: 'Optional, e.g. University' });
  const [user, userRow] = field(t.user ?? '', { type: 'email', placeholder: 'you@example.com' });
  const [token, tokenRow] = field(t.label, { type: 'password', placeholder: t.like });
  const say = el('p', { className: 'acct-say', role: 'alert' });
  const go = el('button', { type: 'submit', className: 'av-btn primary', textContent: 'Connect' });
  const no = el('button', { type: 'button', className: 'av-btn', textContent: 'Cancel' });
  const page = el('button', { type: 'button', className: 'av-btn', textContent: t.open });
  page.addEventListener('click', () => openPage(t.url));
  no.addEventListener('click', () => { adding = null; paint(); });
  const f = el('form', { className: 'acct-form token', autocomplete: 'off' }, el('div', {}, page), el('ol', { className: 'acct-steps' }, ...t.steps.map((s) => el('li', { textContent: s }))),
    ...(again ? [] : [el('div', { className: 'acct-pair' }, el('label', { className: 'acct-field' }, el('span', { textContent: 'Type' }), kind), nameRow), ...(t.user ? [userRow] : [])]), tokenRow, say, el('div', { className: 'acct-buttons' }, go, no));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (t.user && !again && !user.value.trim()) { say.textContent = 'Give the email address of your Apple Account.'; user.focus(); return; }
    if (!token.value.trim()) { say.textContent = `Paste the ${t.label.toLowerCase()} first.`; token.focus(); return; }
    go.disabled = true;
    say.textContent = `Asking ${p.name}...`;
    try {
      const res = await serverFetch(`/accounts/${p.id}/connect`, { method: 'POST', body: JSON.stringify({ kind: kind.value, name: name.value.trim(), user: user.value.trim(), token: token.value.trim(), ...(again ? { again: again.id } : {}) }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? 'could not connect');
      token.value = '';
      adding = null;
      await loadRemote();
    } catch (err) { say.textContent = err.message; go.disabled = false; token.focus(); }
  });
  return f;
}

function form(p) {
  const kind = el('select', { className: 'av-select', ariaLabel: 'Account type' }, ...KINDS.map((k) => el('option', { value: k, textContent: k })));
  const name = el('input', { type: 'text', className: 'av-input', placeholder: 'Name, e.g. University', ariaLabel: 'Account name' });
  const access = el('select', { className: 'av-select', ariaLabel: 'What JARVIS may do' }, el('option', { value: 'write', textContent: 'Read and change' }), el('option', { value: 'read', textContent: 'Read only' }));
  const ok = el('button', { type: 'button', className: 'av-btn', textContent: 'Sign in', title: `Opens ${p.name} in the browser` });
  const no = el('button', { type: 'button', className: 'av-btn', textContent: 'Cancel' });
  ok.addEventListener('click', () => { adding = null; if (blocked) { paint(); return; } connectRemote(p.id, { kind: kind.value, name: name.value.trim(), write: access.value === 'write' }, signinTab()); });
  no.addEventListener('click', () => { adding = null; paint(); });
  return el('div', { className: 'acct-form' }, kind, name, access, ok, no);
}

// What a Google or Microsoft login may change is the service's own answer (can); the token services say so only when a change is tried.
const mayChange = (a) => (!a.can?.length ? 'Connected, read only' : a.can.length < 3 ? `Connected, can change your ${a.can.join(' and ')} and read the rest` : 'Connected, can read and change');

function account(a, p) {
  const rm = el('button', { type: 'button', className: 'av-btn danger', textContent: 'Remove', ariaLabel: `Remove ${a.name}` });
  rm.addEventListener('click', async () => {
    if (!(await ask({ title: 'Remove this account?', text: `JARVIS forgets "${a.name}" and can no longer read it until you connect it again.`, action: 'Remove', danger: true }))) return;
    const r = await serverFetch(`/accounts/${p.id}/${a.id}`, { method: 'DELETE' }).catch(() => null);
    if (!r?.ok) toast(`${a.name} was not removed: the server did not do it.`);
    loadRemote();
  });
  const again = a.status !== 'connected' ? el('button', { type: 'button', className: a.status === 'pending' ? 'av-btn' : 'av-btn primary', textContent: { expired: 'Connect again', pending: 'Start again' }[a.status] ?? 'Try again', ariaLabel: `Connect ${a.name} again` }) : null;
  again?.addEventListener('click', () => { if (p.token) { adding = `${p.id}:${a.id}`; paint(); focusForm(); } else connectRemote(p.id, { again: a.id }, signinTab()); });
  const paste = a.status === 'pending' ? (() => {
    const field = el('input', { type: 'text', className: 'av-input', placeholder: 'Paste the address the browser ended on', ariaLabel: `Address to finish connecting ${a.name}`, value: pasted });
    field.addEventListener('input', () => { pasted = field.value; });
    field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finishByAddress(p.id, field); });
    const go = el('button', { type: 'button', className: 'av-btn', textContent: 'Finish' });
    go.addEventListener('click', () => finishByAddress(p.id, field));
    return el('div', { className: 'acct-paste' }, field, go);
  })() : null;
  if (p.token) rm.title = p.token.leave;
  const more = !p.token && a.status === 'connected' && (a.can?.length ?? 0) < 3 ? el('button', { type: 'button', className: 'av-btn', textContent: 'Allow changes', ariaLabel: `Allow changes in ${a.name}`, title: `Signs in to ${p.name} again and asks for the right to change things` }) : null;
  more?.addEventListener('click', () => connectRemote(p.id, { again: a.id, write: true }, signinTab()));
  const says = a.status === 'connected' ? `${p.token ? 'Connected' : mayChange(a)}${a.note ? `. ${a.note}` : ''}` : a.status === 'expired' || a.status === 'error' ? a.error || STATUS[a.status] : STATUS[a.status] ?? '';
  return el('div', { className: 'acct-row' },
    el('div', { className: 'acct-text' }, el('div', { className: 'acct-who' }, el('b', { textContent: a.name }), ...(a.kind && a.kind !== a.name ? [el('span', { className: 'does', textContent: a.kind })] : []), ...(a.email ? [el('span', { className: 'does', textContent: a.email })] : [])),
      el('div', { className: 'svc acct-state', dataset: { state: { connected: 'ok', expired: 'error', error: 'error', pending: 'waiting' }[a.status] ?? 'off' }, textContent: state === 'checking' && a.status === 'connected' ? 'Checking the login...' : says })),
    ...(again && adding !== `${p.id}:${a.id}` ? [again] : []), ...(more ? [more] : []), rm, ...(paste ? [paste] : []), ...(adding === `${p.id}:${a.id}` ? [keep(adding, () => tokenForm(p, a))] : []));
}

const focusForm = () => root.querySelector('.acct-form')?.querySelector('select, input')?.focus();
function keep(key, make) { if (formOf?.key !== key) formOf = { key, node: make() }; return formOf.node; }

// the service's own logo (src/assets/brands): in colour from the Iconify "logos" set; Apple, GitHub and Notion are one-colour marks by
// design (simple-icons, CC0) and take the text colour, so they work in both themes
function mark(p) {
  if (!p.mono) return el('span', { className: 'acct-mark' }, el('img', { src: logoUrl(p.id), alt: '', width: 20, height: 20 }));
  const i = el('i', { className: 'acct-mono' });
  i.style.setProperty('--logo', `url("${logoUrl(p.id)}")`);
  return el('span', { className: 'acct-mark' }, i);
}

function provider(p) {
  const mine = remote.filter((a) => a.provider === p.id);
  const has = setup[p.id];
  const missing = !has ? '' : !has.client ? `Needs ${p.needs} first.` : !has.key ? 'Needs JARVIS_TOKEN_KEY in the environment of the server first: the saved logins are encrypted with it.' : '';
  const add = el('button', { type: 'button', className: 'av-btn', textContent: mine.length ? 'Add another' : 'Connect', ariaLabel: mine.length ? `Add another ${p.name} account` : `Connect ${p.name}`, disabled: !!missing || !has });
  add.addEventListener('click', () => { adding = p.id; paint(); focusForm(); });
  return el('section', { className: 'acct-item', ariaLabel: p.name },
    el('div', { className: 'acct-head' }, mark(p), el('div', { className: 'acct-text' }, el('h3', { textContent: p.name }), el('div', { className: 'does', textContent: p.gives })), ...(adding === p.id ? [] : [add])),
    ...(missing ? [el('p', { className: 'acct-missing', textContent: missing })] : []), ...mine.map((a) => account(a, p)), ...(adding === p.id ? [keep(adding, () => (p.token ? tokenForm(p) : form(p)))] : []));
}

function paint() {
  if (currentPage() !== 'settings' || currentSection() !== 'accounts') return;
  const old = accounts.filter((a) => LATER[a.provider]);
  const typing = formOf?.node.contains(document.activeElement) ? document.activeElement : null;
  if (!adding) formOf = null;
  const say = blocked ? [el('p', { className: 'acct-blocked', role: 'alert', textContent: blockedHelp() })]
    : state === 'off' ? [el('p', { className: 'acct-blocked', role: 'alert', textContent: 'Accounts are kept by the JARVIS server, and it is switched off for this window. Turn it on under JARVIS server.' })]
      : state === 'down' ? [el('p', { className: 'acct-blocked', role: 'alert', textContent: 'The JARVIS server did not answer, so the accounts cannot be shown.' })]
        : notice ? [el('p', { className: 'acct-blocked', role: 'alert', textContent: notice })] : [];
  root.replaceChildren(el('h2', { textContent: 'Accounts' }), el('p', { textContent: 'Connect as many accounts as you need. JARVIS asks before it changes anything there, unless you picked Accept edits or Bypass; sending, deleting and merging always ask. Each login is kept encrypted on the PC and is never sent to a chat.' }), ...say,
    ...PROVIDERS.map(provider),
    el('section', { className: 'acct-item later', ariaLabel: 'Not available yet' }, el('h3', { textContent: 'Not available yet' }), el('div', { className: 'does', textContent: 'Slack and Dropbox. JARVIS cannot use these yet.' }),
      ...old.map((a) => { const rm = el('button', { type: 'button', className: 'av-btn danger', textContent: 'Remove', ariaLabel: `Remove ${a.name}` }); rm.addEventListener('click', () => { accounts = accounts.filter((x) => x.id !== a.id); save(accounts); paint(); });
        return el('div', { className: 'acct-row' }, el('div', { className: 'acct-text' }, el('div', { className: 'acct-who' }, el('b', { textContent: a.name }), el('span', { className: 'does', textContent: LATER[a.provider] })), el('div', { className: 'does', textContent: 'Only a name saved on this device' })), rm); })));
  if (typing && document.activeElement !== typing) typing.focus();
}

let shownNow = false;
function sync() {
  const now = currentPage() === 'settings' && currentSection() === 'accounts';
  if (now && !shownNow) { notice = ''; adding = null; paint(); open(); }
  if (!now && poll) { clearInterval(poll); poll = null; }
  shownNow = now;
}
document.addEventListener('jarvis:page', sync);
document.addEventListener('jarvis:settings-section', sync);
onLink((e) => { if (e.type === 'status' && shownNow) loadRemote(); });
