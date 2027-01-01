// The tainted-chat rule (docs/security/taint-design.md). Pure: no I/O, no imports, never throws.
// Once a chat has taken in text written by someone else (mail, a web page, a file, a task result), a prompt injection may be
// steering the model. From then on every call that can carry data out, store text for later, or start something asks the
// person first and shows them the whole thing. Both lists below name what is SAFE, so a new or unknown tool taints and asks.

// Results that are only this machine's own readings or JARVIS's own data. Anything not named here taints the chat.
const CLEAN = new Set([
  'list_action_categories', 'set_tasks', 'use_skill', // use_skill: the owner's own instructions (skills.js)
  'get_volume', 'set_volume', 'mute', 'unmute', 'media_play_pause', 'media_next', 'media_previous',
  'turn_off_display', 'set_brightness', 'toggle_dark_mode', 'night_light', 'show_desktop', 'tile_windows',
  'get_power_plan', 'set_power_plan', 'lock_screen', 'sleep', 'hibernate', 'keep_awake', 'cancel_keep_awake', 'caffeinate',
  'schedule_shutdown', 'cancel_shutdown', 'shutdown', 'restart', 'sign_out', 'battery_status', 'game_mode_on', 'game_mode_off',
  'get_system_info', 'cpu_usage', 'memory_usage', 'disk_usage', 'gpu_usage', 'temperatures', 'uptime',
  'open_app', 'open_workspace',
  // JARVIS's own stores. They stay clean because writing to them asks once a chat is tainted (see askWhenTainted).
  'set_timer', 'set_reminder', 'list_schedules', 'remember', 'forget', 'list_memories',
]);
// What JARVIS looks up in his own past (server/memory/tools.js) is as clean as the chats it comes from: the tool says so itself, and only for
// words the person said in chats that never read anything from outside. Without that word it taints like any other result.

// Tools whose text arguments go nowhere an outsider can read: reads of the person's own accounts, reads of local files, and
// names that are checked against a config file. Every other tool asks, once the chat is tainted, when it carries any text.
const QUIET = new Set([
  'list_action_categories', 'set_tasks', // the checklist: shown to the person in this chat and nowhere else
  'use_skill', // a name looked up in the skills folder
  'google_calendar_events', 'google_gmail_search', 'google_gmail_read', 'google_drive_search', 'google_drive_read',
  'microsoft_calendar_events', 'microsoft_mail_search', 'microsoft_mail_read', 'microsoft_onedrive_search', 'microsoft_onedrive_read', 'mail_attachment',
  'apple_calendar_events', 'apple_mail_search', 'apple_mail_read', 'github_repos', 'github_search', 'github_read_issue', 'github_read_file', 'notion_search', 'notion_read',
  'find_files', 'read_document', 'search_text', 'query_table', 'read_file', 'list_dir', 'search_files', 'file_info', 'find_duplicates', 'git_status', 'git_diff', 'spotlight_search',
  'open_app', 'focus_app', 'close_app', 'open_workspace', 'close_workspace', 'set_audio_output', 'open_file', 'open_folder', 'reveal_in_file_manager',
  'computer_look', 'computer_act', 'run_shown', // these ask for themselves, for the program and for what a step does (computer-tools.js, agent/desktop/rules.js)
  'browser_read', 'browser_scroll', 'browser_history', 'browser_tabs', 'browser_wait', 'browser_hover', // looking around in the page that is open
]);

const SEEN = 'This chat has read outside content (mail, web, files or a task result)';
const REASON = {
  address: `${SEEN}. Opening an address can send data out in the address itself.`,
  page: `${SEEN}. This acts on a web page and can submit or move data.`,
  other: `${SEEN}. This call carries text that may not come from you.`,
};
// Tools that open an address: they ask unless the host is on the allowlist.
const ADDRESS = new Set(['browser_navigate', 'open_url', 'web_fetch']);
// Tools that always ask in a tainted chat, with or without text in the arguments.
const ALWAYS = {
  browser_click: REASON.page, browser_type: REASON.page, browser_press: REASON.page,
  browser_select: REASON.page, browser_dialog: REASON.page, browser_upload: REASON.page, browser_save_download: REASON.page,
  agent_task: `${SEEN}. This starts a coding task.`,
  remember: `${SEEN}. This saves a note that the model is shown in every later chat.`,
  write_file: `${SEEN}. This writes a file.`,
  run_user_script: `${SEEN}. This runs a script.`,
};

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const safeName = (n) => (typeof n === 'string' && n ? n.replace(/[^\w.-]/g, '_').slice(0, 64) : 'an unknown tool');
// Control and direction-changing characters are written out, so nothing on the card is hidden or reordered. Never clipped.
// eslint-disable-next-line no-control-regex
const visible = (s, keepNewlines = false) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, (c) => (keepNewlines && c === '\n' ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
const json = (v) => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };
const lines = (args) => Object.entries(args).map(([k, v]) => `${visible(k)}: ${typeof v === 'string' ? visible(v, true) : visible(json(v))}`).join('\n');
// Any text anywhere in the arguments. Numbers and booleans do not count; anything too deep or of an odd type does.
const carries = (v, depth = 0) => (typeof v === 'string' ? v.trim() !== ''
  : v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean' ? false
    : typeof v !== 'object' || depth > 4 ? true
      : Object.values(v).some((x) => carries(x, depth + 1)));
const parseUrl = (s) => { try { return typeof s === 'string' ? new URL(s) : null; } catch { return null; } };
const onList = (host, list) => (Array.isArray(list) ? list : []).some((d) => typeof d === 'string' && d.trim() !== '' && (host === d.trim().toLowerCase() || host.endsWith(`.${d.trim().toLowerCase()}`)));

// Search pages of well-known search sites (owner, 2026-12-25: he must not ask to look something up). The words go to that site and to nobody
// else, so a search is no way out for what the chat has read. One path and one field for each site, https only, nothing else in the address;
// the text is short, on one line, like no key, and starts no redirect ("!g", "\\" on DuckDuckGo and Brave).
const ENGINES = [
  [/^(?:www\.)?google\.(?:com|es|fr|co\.uk|de|nl|it|pt|ie)$/, /^\/search$/, 'q'], [/^(?:www\.)?bing\.com$/, /^\/search$/, 'q'], [/^(?:www\.)?duckduckgo\.com$/, /^\/$/, 'q'],
  [/^search\.brave\.com$/, /^\/search$/, 'q'], [/^www\.ecosia\.org$/, /^\/search$/, 'q'], [/^(?:www\.|m\.)?youtube\.com$/, /^\/results$/, 'search_query'],
  [/^(?:en|es|fr|www)\.wikipedia\.org$/, /^\/w\/index\.php$/, 'search'],
];
const lookup = (t) => typeof t === 'string' && t.length <= 200 && !/[\r\n\\]|(?:^|\s)!|:\/\/|[A-Za-z0-9+/=_-]{40,}/.test(t);
export function isSearchPage(address) {
  const u = parseUrl(address);
  if (!u || u.protocol !== 'https:' || u.port || u.username || u.password || u.hash) return false;
  const article = /^\/wiki\/([^/]+)$/.exec(u.pathname)?.[1];
  if (article && !u.search && /^(?:[a-z]{2}|www)\.wikipedia\.org$/.test(u.hostname)) { try { return lookup(decodeURIComponent(article).replaceAll('_', ' ')); } catch { return false; } }
  const e = ENGINES.find(([host]) => host.test(u.hostname.toLowerCase()));
  if (!e) return false;
  const all = [...u.searchParams];
  return all.length ? e[1].test(u.pathname) && all.length === 1 && all[0][0] === e[2] && lookup(all[0][1]) : u.pathname === '/';
}
// The name of a page and nothing else: no fields, no anchor, short, and nothing that looks encoded.
const bare = (address) => { const u = parseUrl(address); return !!u && !u.username && !u.password && !u.search && !u.hash && u.hostname.length + u.pathname.length <= 120 && !/[A-Za-z0-9+_=]{32,}/.test(u.pathname); };
// A site the person named in this chat's newest messages, in his own words: the address he typed, or the front page of the site ("open reddit").
export function namedByPerson(address, said) {
  const u = parseUrl(address);
  if (!u || u.protocol !== 'https:' || u.username || u.password || typeof said !== 'string' || !said) return false;
  if (said.split(/[\s<>"'()]+/).some((w) => parseUrl(/^https?:/i.test(w) ? w.replace(/[.,;:!?]+$/, '').replace(/^http:/i, 'https:') : null)?.href === u.href)) return true;
  const name = /^(?:www\.)?([a-z0-9-]{3,40})\.(?:com|org|net|es|fr|io|ai|co\.uk|eu|tv|dev|app|edu|gov)$/.exec(u.hostname)?.[1];
  return !!name && !u.port && u.pathname === '/' && !u.search && !u.hash && said.toLowerCase().split(/[^a-z0-9-]+/).includes(name);
}
// The site alone, for the page that is open now: it adds its own fields to the address.
const onSearchSite = (address) => { const u = parseUrl(address); return !!u && u.protocol === 'https:' && ENGINES.some(([host, path]) => host.test(u.hostname.toLowerCase()) && (path.test(u.pathname) || u.pathname === '/')); };

// Why this tool result taints the chat, or null. Orchestrator: call it with the router's envelope after every router.invoke,
// `const why = taintOf(c.name, r)`, and when it is not null `conv.taint = markTainted(stateOf(conv), why, now().toISOString())`
// before the tool message is appended (append saves the chat). A call the router refused, the person denied or that was queued
// never ran and its text is the router's own, so it does not taint. A failed call taints like a successful one: its error text
// comes from the same place as its result (a page, a script, a remote service).
export function taintOf(name, result) {
  const r = plain(result) ? result : {};
  if (r.refused === true || r.denied === true || r.queued === true) return null;
  if (r.private === true) return `a tab the person lent${typeof r.lentSite === 'string' ? ` (${r.lentSite})` : ''}`; // a page where they may be signed in: no longer "web only"
  if (typeof name === 'string' && CLEAN.has(name)) return null;
  if (name === 'run_user_script' && r.computed === true) return null; // the router's word, from scripts.json: this script only computes with its arguments, so its answer is as clean as the chat they came from
  if (name === 'recall' && r.ok === true && plain(r.data) && r.data.clean === true) return null;
  if (typeof name === 'string' && (name.startsWith('computer_') || name === 'run_shown')) return `the screen of ${typeof r.data?.app === 'string' && /^[\w .+-]{1,60}$/.test(r.data.app) ? r.data.app : '*'}`; // * : which windows are open, or an error
  return `${safeName(name)} ${r.ok === false ? 'error' : 'result'}`;
}

// Whether this call must ask in a tainted chat: null, or { reason, show }. reason is one line; show is the full, unclipped
// arguments (address and host first for anything that opens one; the whole note for remember). Router: after validation,
// `const taintAsk = ctx.tainted ? askWhenTainted(call.name, args, { allowDomains: cfg.policy.browser.allowDomains }) : null`,
// pass `taintAsk` to policy.decide and, when set, build the approval summary from reason and show instead of brief(args).
// Policy: a set taintAsk turns 'auto' into 'ask' for every tier and source, and into 'deny' (not queueable) for 'scheduled'.
// page: the address of the page JARVIS's own browser showed last in this chat (tool-router.js), for the steps on a search page.
// said: the person's own newest words, without files and pasted blocks.
// found: the addresses the searches of this chat listed (web-tools.js).
// computes: a ready-made script that scripts.json marks as computing only (tool-router.js): what goes in reaches no file, no network and nobody else.
// webOnly: the chat holds nothing but web pages the model opened, and the person's mode runs everything that is not T3 (tool-router.js).
// memory: what he knows of the person is in the prompt, so an address the model writes by itself may carry only the name of a page.
export function askWhenTainted(name, args, { allowDomains = [], webOnly = false, memory = false, page = null, said = '', computes = false, found = null } = {}) {
  try {
    if (!plain(args)) return { reason: REASON.other, show: visible(json(args)) };
    if (name === 'run_user_script' && computes === true) return null;
    // looking something up, and opening what the search page lists (by its mark: the address is the search site's, not the model's)
    if (name === 'browser_navigate' && (isSearchPage(args.url) || namedByPerson(args.url, said))) return null;
    // the same for the server's own search and fetch: the words of a search, an address the search listed, one he named
    if (name === 'web_search' && lookup(args.query)) return null;
    if (name === 'web_fetch' && (found?.has(String(args.url).trim()) || isSearchPage(args.url) || namedByPerson(args.url, said))) return null;
    if (page && onSearchSite(page) && ((name === 'browser_click' && typeof args.ref === 'string' && args.text === undefined && args.selector === undefined)
      || (name === 'browser_type' && lookup(args.text)) || (name === 'browser_press' && args.key === 'Enter'))) return null;
    if (webOnly === true && typeof name === 'string' && /^browser_[a-z_]+$/.test(name) && (name !== 'browser_navigate' || (/^https?:$/.test(parseUrl(args.url)?.protocol ?? '') && (!memory || bare(args.url))))) return null;
    if (ADDRESS.has(name)) {
      const u = parseUrl(args.url);
      const host = u?.hostname.toLowerCase() || null;
      if (u?.protocol === 'https:' && host && onList(host, allowDomains)) return null;
      const rest = lines(Object.fromEntries(Object.entries(args).filter(([k]) => k !== 'url')));
      return { reason: REASON.address, show: `Address: ${visible(args.url ?? '(none)')}\nHost: ${host ?? 'cannot be read'}${rest ? `\n${rest}` : ''}` };
    }
    if (name === 'mail_attachment' && args.save === true) return { reason: `${SEEN}. This keeps a file from a mail on the computer.`, show: lines(args) };
    if (typeof name === 'string' && Object.hasOwn(ALWAYS, name)) return { reason: ALWAYS[name], show: lines(args) };
    if ((typeof name === 'string' && QUIET.has(name)) || !carries(args)) return null;
    return { reason: REASON.other, show: lines(args) };
  } catch { return { reason: REASON.other, show: '(the arguments could not be shown)' }; }
}

// ---- state: a small plain object kept on the conversation as conv.taint and saved with it --------------------------------
// { tainted: boolean, reason: string | null, at: ISO string | null, clearedAt?: ISO string }

const valid = (s) => plain(s) && typeof s.tainted === 'boolean';

// The state of a chat that has read nothing from outside. A new chat needs no call: stateOf() gives this for an empty history.
export const cleanState = () => ({ tainted: false, reason: null, at: null });

// True unless the state is a well-formed clean one. Missing or malformed counts as tainted.
export const isTainted = (state) => !valid(state) || state.tainted;

// The state after outside content came in. The first cause and time are kept; nothing here ever turns tainted into clean.
// Also call it where a task note or a coding-agent reply is appended to a chat (agent-tasks.js finish): reason 'agent task note'.
// web: true while every cause so far was a page the model itself looked at (its browser, web_search, web_fetch). Anything else that comes in ends that for good.
const fromWeb = (reason) => typeof reason === 'string' && /^(browser_[a-z_]+|web_search|web_fetch) (result|error)$/.test(reason);
export const isWebOnly = (state) => valid(state) && state.tainted && state.web === true;
// lent: the site of the tab the person lent, while nothing private came in from anywhere else. What the chat holds is then that site's own, so words
// of his may go back to it (a search) without a question. Anything else that comes in ends that for good, a tab lent on another site too.
const lentSiteOf = (reason) => (typeof reason === 'string' ? /^a tab the person lent \((https?:\/\/[^\s()]+)\)$/.exec(reason)?.[1] ?? null : null);
export const lentOnly = (state) => (valid(state) && state.tainted && typeof state.lent === 'string' ? state.lent : null);
// screen: the one program whose window is all this chat has read (computer_look). His own words may go back into that program without a question.
const screenAppOf = (reason) => (typeof reason === 'string' ? /^the screen of ([\w .+-]{1,60}|\*)$/.exec(reason)?.[1] ?? null : null);
export const screenOnly = (state) => (valid(state) && state.tainted && typeof state.screen === 'string' ? state.screen : null);
export function markTainted(state, reason, at) {
  const web = fromWeb(reason), site = lentSiteOf(reason), screen = screenAppOf(reason);
  if (!valid(state) || !state.tainted) return { tainted: true, reason: typeof reason === 'string' && reason ? reason.slice(0, 120) : 'unknown', at: typeof at === 'string' ? at : null, ...(web ? { web } : {}), ...(site ? { lent: site } : {}), ...(screen ? { screen } : {}) };
  if (state.screen !== undefined) { // the list of windows and then one program is still that program; a second one, or anything else, ends it for good
    if (screen && (screen === '*' || screen === state.screen)) return state;
    const { screen: was, ...rest } = state;
    return screen && was === '*' ? { ...rest, screen } : rest;
  }
  if (web || (site && state.lent === site)) return state;
  if (site && state.web === true) return { ...state, web: false, lent: site };
  if (state.web !== true && !state.lent) return state;
  const { lent: _, ...rest } = state;
  return state.web === true ? { ...rest, web: false } : rest;
}

// A clean state, for one thing only: the person pressing a control that says they trust this chat again. Never call it from a
// tool, a turn, a timer or anything the model can reach. Without such a control, a new chat is the only reset.
export const clearTaint = (_state, at) => ({ ...cleanState(), clearedAt: typeof at === 'string' ? at : null });

// The state of a stored chat that has no taint field yet: tainted when any stored message is a tool result (other than a
// clean tool's), a note added to the chat (task notes are stored as system messages), or anything unreadable.
export function stateFromHistory(messages) {
  if (!Array.isArray(messages)) return markTainted(null, 'unreadable history', null);
  for (const m of messages) {
    const text = plain(m) && (typeof m.content === 'string' || (m.role === 'assistant' && (m.content ?? null) === null));
    const why = !plain(m) ? 'unreadable message'
      : m.role === 'tool' ? taintOf(m.name, {})
        : m.role === 'system' ? 'note added to the chat'
          : (m.role === 'user' || m.role === 'assistant') && text ? null : 'unreadable message';
    if (why) return markTainted(null, why, typeof m?.ts === 'string' ? m.ts : null);
  }
  return cleanState();
}

// The taint state of a conversation object: its stored field, or for a chat saved before the field existed the state its
// history gives, or tainted when either is unreadable. Orchestrator: `tainted: isTainted(stateOf(conv))` in the ctx of EVERY
// router.invoke (read it fresh per call, not once per turn). Conversations: `c.taint = stateOf(c)` when a chat is loaded.
export function stateOf(conv) {
  if (!plain(conv)) return markTainted(null, 'no conversation', null);
  if (conv.taint === undefined) return stateFromHistory(conv.messages);
  return valid(conv.taint) ? conv.taint : markTainted(null, 'unreadable taint state', null);
}
