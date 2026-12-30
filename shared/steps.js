// Plain-words descriptions of what JARVIS is doing, for the steps row in the chat. Pure functions, used by the UI (what a call is about
// to do, from its tool name and arguments) and by the server (a one-line summary and a short preview of what came back).
// Nothing here is ever sent to the model or used for a decision: it is display text only.

const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const clipText = (s, n) => { const t = one(s); return t.length > n ? `${t.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : t; };
const q = (s, n = 60) => `"${clipText(s, n)}"`;
const host = (u) => { try { const x = new URL(u); return clipText(x.host + (x.pathname === '/' ? '' : x.pathname), 60); } catch { return clipText(u, 60); } };
const base = (p) => { const t = one(p).replace(/[\\/]+$/, ''); const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\')); return i >= 0 && i < t.length - 1 ? `${t.slice(i + 1)}` : t; };
const inAcct = (a) => (a.account ? ` (${clipText(a.account, 30)})` : '');
const days = (n) => (n ? `the next ${n} day${Number(n) === 1 ? '' : 's'}` : 'the next few days');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// The line under a reply that has nothing to show yet. phase: queued | loading | processing (sent, nothing back yet) | cut (the thought ran over
// its budget and was sent again) | writing (a tool call is being written). LM Studio reports no prompt progress over its API and says nothing
// while it is busy with something else, so 'processing' must not claim the prompt is being read.
export function phaseText(phase, { model, tool } = {}) {
  if (phase === 'loading') return `Loading ${String(model ?? '').split('/').pop() || 'the model'}...`;
  if (phase === 'queued') return 'Waiting for the model to finish another request...';
  if (phase === 'cut') return 'Thought too long, writing the answer...';
  if (phase !== 'writing') return 'Waiting for the model...';
  if (tool === 'recall') return 'Thinking back...';
  if (tool === 'set_tasks') return 'Planning the next step...';
  if (/command|shell|powershell|terminal/.test(tool ?? '')) return 'Writing commands...';
  if (/^(write|edit|append|create)_|_(write|edit)$/.test(tool ?? '')) return 'Writing a file...';
  if (/search|fetch/.test(tool ?? '')) return 'Preparing a search...';
  return tool ? `Preparing ${tool.replace(/_/g, ' ')}...` : 'Preparing an action...';
}

// name -> (args) -> [while it runs, once it is done]
const T = {
  // the guarded browser
  browser_navigate: (a) => [`Opening ${host(a.url)}`, `Opened ${host(a.url)}`],
  browser_read: () => ['Reading the page', 'Read the page'],
  browser_click: (a) => (a.ref && !a.text ? ['Clicking on the page', 'Clicked on the page'] : [`Clicking ${q(a.text ?? a.selector ?? 'an element')}`, `Clicked ${q(a.text ?? a.selector ?? 'an element')}`]),
  browser_type: (a) => [`Typing ${q(a.text ?? '', 50)}`, `Typed ${q(a.text ?? '', 50)}`],
  browser_press: (a) => [`Pressing ${a.key ?? 'a key'}`, `Pressed ${a.key ?? 'a key'}`],
  browser_screenshot: () => ['Taking a screenshot of the page', 'Took a screenshot of the page'],
  browser_history: (a) => (a.go === 'reload' ? ['Reloading the page', 'Reloaded the page'] : [`Going ${a.go === 'forward' ? 'forward' : 'back'} a page`, `Went ${a.go === 'forward' ? 'forward' : 'back'} a page`]),
  browser_select: (a) => [`Choosing ${q(a.option)}`, `Chose ${q(a.option)}`],
  browser_hover: () => ['Pointing at something on the page', 'Pointed at something on the page'],
  browser_scroll: () => ['Scrolling the page', 'Scrolled the page'],
  browser_wait: (a) => [a.text ? `Waiting for ${q(a.text)}` : 'Waiting for the page', a.text ? `Waited for ${q(a.text)}` : 'Waited for the page'],
  browser_tabs: (a) => ({ new: ['Opening a new tab', 'Opened a new tab'], switch: ['Switching tabs', 'Switched tabs'], close: ['Closing a tab', 'Closed a tab'] }[a.do] ?? ['Looking at the open tabs', 'Looked at the open tabs']),
  browser_dialog: (a) => (a.accept ? ['Saying yes to the page', 'Said yes to the page'] : ['Saying no to the page', 'Said no to the page']),
  browser_upload: (a) => [`Giving the page ${q(base(a.file), 50)}`, `Gave the page ${q(base(a.file), 50)}`],
  browser_save_download: () => ['Saving the download', 'Saved the download'],
  browser_resume: () => ['Continuing in the browser', 'Continued in the browser'],
  browser_close: () => ['Closing the browser page', 'Closed the browser page'],
  // the coding agent
  agent_task: (a) => [`Handing a task to the coding agent: ${q(a.prompt, 90)}`, `Started the coding agent on: ${q(a.prompt, 90)}`],
  // mail, calendar, drive
  google_gmail_search: (a) => [`Searching Gmail${inAcct(a)} for ${q(a.query)}`, `Searched Gmail${inAcct(a)} for ${q(a.query)}`],
  google_gmail_read: (a) => [`Reading ${a.ids?.length > 1 ? `${a.ids.length} emails` : 'an email'}${inAcct(a)}`, `Read ${a.ids?.length > 1 ? `${a.ids.length} emails` : 'an email'}${inAcct(a)}`],
  google_calendar_events: (a) => [`Checking Google Calendar${inAcct(a)} for ${days(a.days)}`, `Checked Google Calendar${inAcct(a)} for ${days(a.days)}`],
  google_drive_search: (a) => [`Searching Google Drive${inAcct(a)} for ${q(a.query)}`, `Searched Google Drive${inAcct(a)} for ${q(a.query)}`],
  google_drive_read: (a) => [`Reading a Drive file${inAcct(a)}`, `Read a Drive file${inAcct(a)}`],
  microsoft_mail_search: (a) => [`Searching Outlook${inAcct(a)} for ${q(a.query ?? (a.unread ? 'unread mail' : 'recent mail'))}`, `Searched Outlook${inAcct(a)} for ${q(a.query ?? (a.unread ? 'unread mail' : 'recent mail'))}`],
  microsoft_mail_read: (a) => [`Reading ${a.ids?.length > 1 ? `${a.ids.length} Outlook emails` : 'an Outlook email'}${inAcct(a)}`, `Read ${a.ids?.length > 1 ? `${a.ids.length} Outlook emails` : 'an Outlook email'}${inAcct(a)}`],
  microsoft_calendar_events: (a) => [`Checking the Outlook calendar${inAcct(a)} for ${days(a.days)}`, `Checked the Outlook calendar${inAcct(a)} for ${days(a.days)}`],
  microsoft_onedrive_search: (a) => [`Searching OneDrive${inAcct(a)} for ${q(a.query)}`, `Searched OneDrive${inAcct(a)} for ${q(a.query)}`],
  apple_mail_search: (a) => [`Searching iCloud Mail${inAcct(a)} for ${q(a.query ?? (a.unread ? 'unread mail' : 'recent mail'))}`, `Searched iCloud Mail${inAcct(a)} for ${q(a.query ?? (a.unread ? 'unread mail' : 'recent mail'))}`],
  apple_mail_read: (a) => [`Reading ${a.ids?.length > 1 ? `${a.ids.length} iCloud emails` : 'an iCloud email'}${inAcct(a)}`, `Read ${a.ids?.length > 1 ? `${a.ids.length} iCloud emails` : 'an iCloud email'}${inAcct(a)}`],
  apple_calendar_events: (a) => [`Checking the iCloud calendar${inAcct(a)} for ${days(a.days)}`, `Checked the iCloud calendar${inAcct(a)} for ${days(a.days)}`],
  github_repos: (a) => [`Listing your GitHub repositories${a.query ? ` for ${q(a.query)}` : ''}`, `Listed your GitHub repositories${a.query ? ` for ${q(a.query)}` : ''}`],
  github_search: (a) => [`Searching GitHub for ${q(a.query ?? 'open issues and pull requests')}`, `Searched GitHub for ${q(a.query ?? 'open issues and pull requests')}`],
  github_read_issue: (a) => [`Reading ${clipText(a.repo, 60)}#${a.number}`, `Read ${clipText(a.repo, 60)}#${a.number}`],
  github_read_file: (a) => [`Reading ${clipText(a.path || 'the top folder', 60)} in ${clipText(a.repo, 60)}`, `Read ${clipText(a.path || 'the top folder', 60)} in ${clipText(a.repo, 60)}`],
  notion_search: (a) => [`Searching Notion for ${q(a.query ?? 'recent pages')}`, `Searched Notion for ${q(a.query ?? 'recent pages')}`],
  notion_read: () => ['Reading a Notion page', 'Read a Notion page'],
  // changes in the connected accounts
  mail_send: (a) => (a.draft ? [`Saving a draft to ${clipText([].concat(a.to ?? []).join(', '), 60)}`, `Saved a draft to ${clipText([].concat(a.to ?? []).join(', '), 60)}`] : [`Sending an email to ${clipText([].concat(a.to ?? []).join(', '), 60)}`, `Sent an email to ${clipText([].concat(a.to ?? []).join(', '), 60)}`]),
  mail_change: (a) => { const n = plural(a.ids?.length ?? 1, 'email'); return ({ archive: [`Archiving ${n}`, `Archived ${n}`], trash: [`Moving ${n} to the trash`, `Moved ${n} to the trash`], mark_read: [`Marking ${n} as read`, `Marked ${n} as read`], mark_unread: [`Marking ${n} as unread`, `Marked ${n} as unread`], star: [`Starring ${n}`, `Starred ${n}`], unstar: [`Unstarring ${n}`, `Unstarred ${n}`] })[a.do] ?? [`Changing ${n}`, `Changed ${n}`]; },
  calendar_change: (a) => { const t = a.title ? ` ${q(a.title, 50)}` : ''; return a.do === 'create' ? [`Adding${t || ' an event'} to your calendar`, `Added${t || ' an event'} to your calendar`] : a.do === 'delete' ? ['Deleting a calendar event', 'Deleted a calendar event'] : [`Changing a calendar event${t}`, `Changed a calendar event${t}`]; },
  drive_write: (a) => { const w = a.service === 'microsoft' ? 'OneDrive' : 'Google Drive'; return ({ create: [`Creating ${q(a.name, 50)} in ${w}`, `Created ${q(a.name, 50)} in ${w}`], append: [`Adding to a file in ${w}`, `Added to a file in ${w}`], replace: [`Replacing a file in ${w}`, `Replaced a file in ${w}`], rename: [`Renaming a file in ${w} to ${q(a.name, 50)}`, `Renamed a file in ${w} to ${q(a.name, 50)}`], trash: [`Moving a file in ${w} to the trash`, `Moved a file in ${w} to the trash`] })[a.do] ?? [`Changing a file in ${w}`, `Changed a file in ${w}`]; },
  github_issue_write: (a) => { const at = `${clipText(a.repo, 60)}${a.number ? `#${a.number}` : ''}`; return ({ create: [`Opening an issue in ${at}`, `Opened an issue in ${at}`], comment: [`Commenting on ${at}`, `Commented on ${at}`], close: [`Closing ${at}`, `Closed ${at}`], reopen: [`Reopening ${at}`, `Reopened ${at}`] })[a.do] ?? [`Editing ${at}`, `Edited ${at}`]; },
  github_file_write: (a) => { const f = `${clipText(a.path, 60)} in ${clipText(a.repo, 60)}`; return a.do === 'delete' ? [`Deleting ${f}`, `Deleted ${f}`] : [`Committing ${f}`, `Committed ${f}`]; },
  github_pull_request: (a) => { const at = `${clipText(a.repo, 60)}${a.number ? `#${a.number}` : ''}`; return a.do === 'create' ? [`Opening a pull request in ${at}`, `Opened a pull request in ${at}`] : a.do === 'merge' ? [`Merging ${at}`, `Merged ${at}`] : [`Editing ${at}`, `Edited ${at}`]; },
  notion_write: (a) => ({ create: [`Creating ${q(a.title, 50)} in Notion`, `Created ${q(a.title, 50)} in Notion`], append: ['Adding text to a Notion page', 'Added text to a Notion page'], edit: ['Editing a Notion page', 'Edited a Notion page'], set: ['Changing the properties of a Notion page', 'Changed the properties of a Notion page'], trash: ['Moving a Notion page to the trash', 'Moved a Notion page to the trash'] })[a.do] ?? ['Changing Notion', 'Changed Notion'],
  // files and folders
  list_dir: (a) => [`Listing the folder ${q(a.path, 70)}`, `Listed the folder ${q(a.path, 70)}`],
  read_file: (a) => [`Reading ${q(base(a.path), 50)}`, `Read ${q(base(a.path), 50)}`],
  search_files: (a) => [`Searching ${q(a.path, 50)} for files matching ${q(a.pattern, 40)}`, `Searched ${q(a.path, 50)} for files matching ${q(a.pattern, 40)}`],
  file_info: (a) => [`Checking ${q(base(a.path), 50)}`, `Checked ${q(base(a.path), 50)}`],
  copy_file: (a) => [`Copying ${q(base(a.from), 40)} to ${q(a.to, 50)}`, `Copied ${q(base(a.from), 40)} to ${q(a.to, 50)}`],
  move_file: (a) => [`Moving ${q(base(a.from), 40)} to ${q(a.to, 50)}`, `Moved ${q(base(a.from), 40)} to ${q(a.to, 50)}`],
  trash_file: (a) => [`Moving ${q(base(a.path), 50)} to the trash`, `Moved ${q(base(a.path), 50)} to the trash`],
  zip_folder: (a) => [`Zipping ${q(base(a.path), 50)}`, `Zipped ${q(base(a.path), 50)}`],
  find_duplicates: (a) => [`Looking for duplicate files in ${q(a.path, 60)}`, `Looked for duplicate files in ${q(a.path, 60)}`],
  git_status: (a) => [`Checking git status in ${q(a.path ?? '.', 50)}`, `Checked git status in ${q(a.path ?? '.', 50)}`],
  git_diff: (a) => [`Reading the git diff in ${q(a.path ?? '.', 50)}`, `Read the git diff in ${q(a.path ?? '.', 50)}`],
  // apps and the computer
  open_app: (a) => [`Opening ${a.app ?? 'an app'}`, `Opened ${a.app ?? 'an app'}`],
  focus_app: (a) => [`Switching to ${a.app ?? 'an app'}`, `Switched to ${a.app ?? 'an app'}`],
  close_app: (a) => [`Closing ${a.app ?? 'an app'}`, `Closed ${a.app ?? 'an app'}`],
  open_url: (a) => [`Opening ${host(a.url)} in the browser`, `Opened ${host(a.url)} in the browser`],
  open_file: (a) => [`Opening ${q(base(a.path), 50)}`, `Opened ${q(base(a.path), 50)}`],
  open_folder: (a) => [`Opening the folder ${q(a.path, 60)}`, `Opened the folder ${q(a.path, 60)}`],
  set_volume: (a) => [`Setting the volume to ${a.level}%`, `Set the volume to ${a.level}%`],
  set_brightness: (a) => [`Setting the brightness to ${a.level}%`, `Set the brightness to ${a.level}%`],
  keep_awake: (a) => [`Keeping the computer awake for ${plural(a.minutes ?? 0, 'minute')}`, `Kept the computer awake for ${plural(a.minutes ?? 0, 'minute')}`],
  ping: (a) => [`Pinging ${a.host}`, `Pinged ${a.host}`],
  spotlight_search: (a) => [`Searching this Mac for ${q(a.query)}`, `Searched this Mac for ${q(a.query)}`],
  list_top_processes: () => ['Checking which programs use the most CPU', 'Checked which programs use the most CPU'],
  kill_process: (a) => [`Ending process ${a.pid}`, `Ended process ${a.pid}`],
  find_files: (a) => (a.name || a.type ? [`Looking for ${q([a.name, a.type].filter(Boolean).join(' '), 60)} in your files`, `Looked for ${q([a.name, a.type].filter(Boolean).join(' '), 60)} in your files`] : [`Looking in ${a.path ? q(a.path, 60) : 'your folders'}`, `Looked in ${a.path ? q(a.path, 60) : 'your folders'}`]),
  read_document: (a) => [`Reading ${q(base(a.path), 50)}${a.part > 1 ? `, part ${a.part}` : ''}`, `Read ${q(base(a.path), 50)}${a.part > 1 ? `, part ${a.part}` : ''}`],
  search_text: (a) => [`Searching ${a.path ? q(base(a.path), 50) : 'your files'} for ${q(a.text, 60)}`, `Searched ${a.path ? q(base(a.path), 50) : 'your files'} for ${q(a.text, 60)}`],
  query_table: (a) => [`Working through the table ${q(base(a.path), 50)}`, `Worked through the table ${q(base(a.path), 50)}`],
  computer_look: (a) => (a.app ? [`Looking at ${a.app}`, `Looked at ${a.app}`] : ['Looking at which windows are open', 'Looked at which windows are open']),
  computer_act: (a) => { const w = { click: ['Clicking', 'Clicked'], double: ['Double clicking', 'Double clicked'], right: ['Right clicking', 'Right clicked'], type: [`Typing ${q(a.text ?? '', 50)}`, `Typed ${q(a.text ?? '', 50)}`], key: [`Pressing ${a.text ?? 'a key'}`, `Pressed ${a.text ?? 'a key'}`], scroll: ['Scrolling', 'Scrolled'], undo: ['Undoing the last step', 'Undid the last step'] }[a.do] ?? ['Working in a program', 'Worked in a program']; return w; },
  run_shown: (a) => [`Doing ${q(a.name, 50)} as you showed`, `Did ${q(a.name, 50)} as you showed`],
  mail_attachment: (a) => [`Opening the attachment${a.name ? ` ${q(a.name, 50)}` : ''}`, `Opened the attachment${a.name ? ` ${q(a.name, 50)}` : ''}`],
  microsoft_onedrive_read: () => ['Reading a file in OneDrive', 'Read a file in OneDrive'],
  edit_file: (a) => [`Changing ${q(base(a.path), 50)}`, `Changed ${q(base(a.path), 50)}`],
  make_document: (a) => [`Making ${q(base(a.path), 50)}`, `Made ${q(base(a.path), 50)}`],
  transfer_file: (a) => [`Sending ${q(base(a.path), 50)} to the other computer`, `Sent ${q(base(a.path), 50)} to the other computer`],
  cancel_reminder: () => ['Cancelling a reminder', 'Cancelled a reminder'],
  run_user_script: (a) => [`Running your script ${q(a.name)}`, `Ran your script ${q(a.name)}`],
  run_shortcut: (a) => [`Running the shortcut ${q(a.name)}`, `Ran the shortcut ${q(a.name)}`],
  remember: (a) => [`Saving a memory: ${q(a.text, 80)}`, `Saved a memory: ${q(a.text, 80)}`],
  recall: (a) => [`Thinking back: ${q(a.query, 60)}`, `Thought back: ${q(a.query, 60)}`],
  forget: (a) => [`Forgetting ${q(a.note, 60)}`, `Forgot ${q(a.note, 60)}`],
  set_timer: (a) => [`Setting a ${plural(a.minutes ?? 0, 'minute')} timer${a.label ? ` for ${q(a.label, 30)}` : ''}`, `Set a ${plural(a.minutes ?? 0, 'minute')} timer${a.label ? ` for ${q(a.label, 30)}` : ''}`],
  set_reminder: (a) => [`Setting a reminder: ${q(a.text, 60)}`, `Set a reminder: ${q(a.text, 60)}`],
  show_notification: (a) => [`Showing a notification: ${q(a.title ?? a.text, 50)}`, `Showed a notification: ${q(a.title ?? a.text, 50)}`],
  write_file: (a) => [`Writing ${q(base(a.path), 50)}`, `Wrote ${q(base(a.path), 50)}`],
  edit_file: (a) => [`Editing ${q(base(a.path), 50)}`, `Edited ${q(base(a.path), 50)}`],
  run_command: (a) => [`Running ${clipText(a.command ?? 'a command', 70)}`, `Ran ${clipText(a.command ?? 'a command', 70)}`],
  run_routine: (a) => [`Running the routine ${q(a.name)}`, `Ran the routine ${q(a.name)}`],
  use_skill: (a) => [`Reading the skill ${q(a.name)}`, `Read the skill ${q(a.name)}`],
  web_search: (a) => [`Searching the web for ${q(a.query)}`, `Searched the web for ${q(a.query)}`],
  web_fetch: (a) => [`Reading ${host(a.url)}`, `Read ${host(a.url)}`],
  screenshot: () => ['Taking a screenshot of the screen', 'Took a screenshot of the screen'],
  list_action_categories: () => ['Looking up which tools are available', 'Looked up which tools are available'],
};

// Fallback for the many other tools: "get_system_info" -> "Reading system info", "list_dir" style names get their verb turned around.
const VERBS = { get: ['Reading', 'Read'], list: ['Listing', 'Listed'], set: ['Setting', 'Set'], open: ['Opening', 'Opened'], close: ['Closing', 'Closed'], start: ['Starting', 'Started'],
  stop: ['Stopping', 'Stopped'], check: ['Checking', 'Checked'], show: ['Showing', 'Showed'], toggle: ['Switching', 'Switched'], clear: ['Clearing', 'Cleared'], find: ['Looking for', 'Looked for'],
  run: ['Running', 'Ran'], cancel: ['Cancelling', 'Cancelled'], install: ['Installing', 'Installed'], flush: ['Flushing', 'Flushed'], empty: ['Emptying', 'Emptied'], create: ['Creating', 'Created'] };
const generic = (name, a) => {
  const [v, ...rest] = String(name).split('_');
  const object = rest.join(' ');
  const [doing, did] = VERBS[v] ?? [null, null];
  const key = Object.entries(a ?? {}).find(([, x]) => typeof x === 'string' && x)?.[1];
  const tail = key ? ` (${clipText(key, 50)})` : '';
  if (doing) return [`${doing} ${object}${tail}`.trim(), `${did} ${object}${tail}`.trim()];
  const human = String(name).replace(/_/g, ' ');
  return [`Using ${human}${tail}`, `Used ${human}${tail}`];
};

// { doing, did }: the same step as it runs and once it is finished.
export function describeCall(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  let pair;
  try { pair = (T[name] ?? ((x) => generic(name, x)))(a); } catch { pair = generic(name, {}); }
  return { doing: pair[0], did: pair[1] };
}

// What the coding agent (OpenCode or Claude Code) does inside a task: one line per tool it uses.
export function describeAgentTool(tool, input) {
  const a = input && typeof input === 'object' ? input : {};
  const t = String(tool ?? '').toLowerCase();
  const file = a.filePath ?? a.file_path ?? a.path;
  switch (t) {
    case 'bash': return a.description ? `Ran a command: ${clipText(a.description, 80)}` : `Ran a command: ${clipText(a.command, 100)}`;
    case 'read': return `Read ${clipText(file, 80)}`;
    case 'edit': case 'multiedit': case 'patch': return `Edited ${clipText(file, 80)}`;
    case 'write': return `Wrote ${clipText(file, 80)}`;
    case 'grep': return `Searched the code for ${q(a.pattern ?? a.query)}`;
    case 'glob': return `Looked for files matching ${q(a.pattern)}`;
    case 'list': case 'ls': return `Listed ${clipText(a.path ?? '.', 80)}`;
    case 'webfetch': return `Fetched ${host(a.url)}`;
    case 'websearch': return `Searched the web for ${q(a.query)}`;
    case 'todowrite': case 'todoread': return 'Updated its plan';
    case 'task': return `Started a helper: ${clipText(a.description ?? a.prompt, 80)}`;
    default: return clipText(`Used ${t || 'a tool'}${file ? ` on ${file}` : ''}`, 100);
  }
}

// ---- results ----------------------------------------------------------------------------------------------------------------------
const LISTS = ['events', 'messages', 'files', 'items', 'results', 'entries', 'matches', 'threads', 'apps', 'windows', 'processes', 'devices', 'memories', 'tasks', 'schedules'];
const count = (v) => (Array.isArray(v) ? v.length : null);
const noun = (key) => ({ events: 'event', messages: 'message', files: 'file', items: 'item', results: 'result', entries: 'entry', matches: 'match', threads: 'thread', apps: 'app', windows: 'window', processes: 'process', devices: 'device', memories: 'memory', tasks: 'task', schedules: 'schedule' })[key] ?? 'item';

// { summary: one line, detail: a short preview of the answer } from a tool's data (or its error).
export function summarizeResult(name, data, error) {
  if (error) return { summary: clipText(error, 140), detail: clipText(error, 500) };
  if (data === undefined || data === null) return { summary: 'Done', detail: '' };
  const detail = (() => { try { return clipText(typeof data === 'string' ? data : JSON.stringify(data), 500); } catch { return ''; } })();
  if (typeof data === 'string') return { summary: clipText(data, 120) || 'Done', detail };
  if (Array.isArray(data)) return { summary: data.length === 0 ? 'Nothing found' : plural(data.length, 'item'), detail };
  if (typeof data !== 'object') return { summary: clipText(String(data), 80), detail };
  if (/^browser_/.test(name) && typeof data.page === 'string') return { summary: clipText(data.question ? `The page asks: ${data.question}` : data.title || data.url || 'Done', 100), detail: clipText(`${data.url ?? ''}\n${data.page}`, 500) };
  if (name === 'browser_read' && typeof data.text === 'string') return { summary: `${data.title ? `${clipText(data.title, 60)}: ` : ''}${data.text.length.toLocaleString('en-US')} characters of text`, detail };
  if (name === 'agent_task' && data.taskId) return { summary: `Started task ${data.taskId}${data.state === 'queued' ? ' (waiting for the one running)' : ''}`, detail };
  if (name === 'recall' && Array.isArray(data.found)) return { summary: data.found.length ? `${plural(data.found.length, 'thing')} from before` : 'Nothing comes back', detail: clipText(data.found.map((f) => f.text).join('\n'), 500) };
  for (const k of LISTS) if (count(data[k]) !== null) { const n = data[k].length; return { summary: n === 0 ? `No ${noun(k)}s` : plural(n, noun(k)), detail }; }
  if (typeof data.exitCode === 'number') return { summary: data.exitCode === 0 ? 'Finished' : `Exited with code ${data.exitCode}`, detail };
  for (const k of ['summary', 'message', 'status', 'title', 'text', 'name']) if (typeof data[k] === 'string' && data[k]) return { summary: clipText(data[k], 120), detail };
  const keys = Object.keys(data);
  return { summary: keys.length ? clipText(keys.slice(0, 4).map((k) => `${k}: ${typeof data[k] === 'object' ? '…' : data[k]}`).join(', '), 120) : 'Done', detail };
}

// What a saved tool message says about how the call went (the router writes "[PC] name finished:", "... failed:", "... was not run:").
export const resultState = (content) => { const s = String(content).slice(0, 300); return /needs approval and nobody/.test(s) ? 'queued' : /did not approve/.test(s) ? 'denied' : /Cancelled before|^The server stopped during this step/.test(s) ? 'stopped' : /\] \S+ finished:/.test(s) ? 'ok' : 'failed'; };

// A saved tool message ("[PC] name finished:\n<untrusted ...>{json}</untrusted>") back into a summary, for chats that are reopened.
export function summarizeSaved(name, content) {
  const text = String(content ?? '');
  const ok = /\] \S+ finished:/.test(text.slice(0, 300));
  const inner = text.match(/<untrusted[^>]*>\n?([\s\S]*?)\n?<\/untrusted[^>]*>/)?.[1] ?? text.replace(/^\[[^\]]*\]\s*\S+\s+(finished|failed|was not run):?\s*/, '');
  if (!ok) return { summary: clipText(inner, 140), detail: clipText(inner, 500) };
  try { return summarizeResult(name, JSON.parse(inner)); } catch { return { summary: clipText(inner, 120) || 'Done', detail: clipText(inner, 500) }; }
}

// ---- the one-line summary of a stretch of steps, worded the way Claude's own transcript does it ("Ran 2 commands, read a file") -------
// Each tool belongs to a group; a group says what was done, with a count when it matters. Order is the order they first happened.
const READONLY = /^(get|list|check|battery|cpu|memory|disk|gpu|temperatures|uptime|installed|pending|network|wifi|public|open_ports|tailscale|defender|port_in_use)/;
const GROUPS = [
  [/^(browser|web)_/, 'web', () => 'browsed the web'],
  [/^(google_gmail_search|microsoft_mail_search|apple_mail_search)$/, 'mailsearch', () => 'searched your email'],
  [/^(google_gmail_read|microsoft_mail_read|apple_mail_read)$/, 'mailread', (n) => (n === 1 ? 'read an email' : `read ${n} emails`)],
  [/^(google|microsoft|apple)_calendar/, 'calendar', () => 'checked your calendar'],
  [/^(google_drive|microsoft_onedrive)/, 'drive', () => 'searched your files'],
  [/^mail_send$/, 'mailsend', (n) => (n === 1 ? 'wrote an email' : `wrote ${n} emails`)],
  [/^mail_change$/, 'mailchange', () => 'tidied your email'],
  [/^calendar_change$/, 'calchange', () => 'changed your calendar'],
  [/^drive_write$/, 'drivechange', () => 'changed your files'],
  [/^github_(issue_write|file_write|pull_request)$/, 'githubchange', () => 'made changes on GitHub'],
  [/^notion_write$/, 'notionchange', () => 'made changes in Notion'],
  [/^github_/, 'github', () => 'looked on GitHub'],
  [/^notion_/, 'notion', () => 'looked in Notion'],
  [/^(read_file|read_document)$/, 'fileread', (n) => (n === 1 ? 'read a file' : `read ${n} files`)],
  [/^(find_files|search_text|query_table|list_dir|search_files|file_info|find_duplicates)$/, 'filelook', () => 'looked through your files'],
  [/^(copy_file|move_file|trash_file|zip_folder|write_file|edit_file|make_document|transfer_file)$/, 'filechange', (n) => (n === 1 ? 'changed a file' : `changed ${n} files`)],
  [/^(computer_|run_shown$)/, 'computer', () => 'used a program on your screen'],
  [/^agent_task$/, 'agent', () => 'started the coding agent'],
  [/^(open_app|focus_app|close_app|open_url|open_file|open_folder)$/, 'app', (n) => (n === 1 ? 'opened an app or page' : `opened ${n} apps or pages`)],
  [/^(set_|toggle_|mute|unmute|keep_awake|lock_screen)/, 'setting', (n) => (n === 1 ? 'changed a setting' : `changed ${n} settings`)],
  [/^(remember|forget|list_memories|recall)$/, 'memory', () => 'used your memory'],
  [/^(git_|spotlight_search|run_user_script|run_shortcut|run_command|run_routine)/, 'command', (n) => (n === 1 ? 'ran a command' : `ran ${n} commands`)],
];
const groupOf = (name) => {
  const hit = GROUPS.find(([re]) => re.test(name));
  if (hit) return hit;
  return READONLY.test(name) ? [null, 'check', () => 'checked your computer'] : [null, 'tool', (n) => (n === 1 ? 'used a tool' : `used ${n} tools`)];
};
// The icon in front of a step (icons/icon-map.json), by its group above
const ICON = { web: 'globe', mailsearch: 'mail', mailread: 'mail', mailsend: 'mail', mailchange: 'mail', calendar: 'calendar', calchange: 'calendar', drive: 'folder', drivechange: 'edit', github: 'github', githubchange: 'github', notion: 'notion', notionchange: 'notion',
  fileread: 'file', filelook: 'search', filechange: 'edit', computer: 'computer', agent: 'code', app: 'apps', setting: 'sliders', memory: 'memory', command: 'terminal', check: 'system', tool: 'plug' };
export const stepIcon = (name) => (/^(set_timer|set_reminder|cancel_reminder|list_schedules)$/.test(name) ? 'clock' : /volume|mute|audio|^media_/.test(name) ? 'sound' : /^web_search$/.test(name) ? 'search' : ICON[groupOf(name)[1]]);
// The arguments of a call as lines to read: [['Query', 'invoices'], ...]. null when one of them is no plain value, or a text of its own.
export function plainArgs(args, between = ', ') {
  const list = Object.entries(args ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  const say = (v) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(between) : String(v));
  const flat = (v) => ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.length < 20 && v.every((x) => ['string', 'number'].includes(typeof x)));
  if (!list.every(([, v]) => flat(v) && say(v).length <= 400 && !String(v).includes('\n'))) return null;
  return list.map(([k, v]) => { const word = k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return [`${word.charAt(0).toUpperCase()}${word.slice(1)}`, say(v)]; });
}
// rows: [{ name, args, failed }] -> "Searched your email, read 2 emails and checked your computer"
export function summarizeKinds(rows) {
  const order = [];
  const seen = new Map();
  for (const r of rows) {
    const [, key, phrase] = groupOf(r.name);
    const n = key === 'mailread' ? Math.max(1, r.args?.ids?.length ?? 1) : 1;
    if (!seen.has(key)) { seen.set(key, { phrase, n: 0 }); order.push(key); }
    seen.get(key).n += n;
  }
  const parts = order.map((k) => seen.get(k).phrase(seen.get(k).n));
  const failed = rows.filter((r) => r.failed).length;
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '';
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${failed ? `, ${failed} failed` : ''}`;
}

// How the approval of a step in a program reads, on the desktop and the phone alike: a question that names the program and the step, buttons that
// say what they do, and every argument in words. null: the plain form for everything else.
export function askWords({ action, args = {} }) {
  const facts = (list) => list.filter(([, v]) => v !== undefined && v !== '');
  if (action === 'computer_use') return { title: `Let JARVIS use ${args.app}?`, yes: 'Allow in this chat', no: "Don't allow", facts: facts([['Window', args.window]]) };
  if (action === 'computer_step') return { title: `Let JARVIS ${args.step}?`, yes: 'Allow once', no: "Don't allow", facts: facts([['Program', args.app], ['Window', args.window], ['Text', args.text]]) };
  return null;
}
