// Slash commands typed in the chat box. They run locally, are never sent to the model,
// and only the user can issue them (the model has no way to call them).
import { copyClipboard, isSetUp, NOT_SET_UP } from './server-link.js';
import { getSkills } from './skills.js';
import { getThinking, setThinking } from './effort-ui.js';
import { isWhiteboardMode, enterWhiteboardMode, exitWhiteboardMode } from './whiteboard-mode.js';
import { openArtifact, openPanelIds } from './whiteboard.js';
import { visibleArtifacts, getArtifact, keyOf, isVisible } from './artifacts.js';
import { attachmentNames, removeAttachment } from './attachments.js';
import { SHORTCUTS } from './shortcuts.js';

// chat-ui.js lends the commands the parts of the conversation they act on (history, transcript).
let host = {};
export const registerCommandHost = (h) => { host = h; };

const handlers = {

  jarvis() { document.dispatchEvent(new CustomEvent('jarvis:mode')); return ''; },
  async think(args) {
    const a = args.trim().toLowerCase();
    if (a && a !== 'on' && a !== 'off') return 'Usage: /think [on|off]';
    setThinking(a ? a === 'on' : !getThinking());
    return `Thinking is ${getThinking() ? 'on' : 'off'}.`;
  },

  async stop() {
    return 'Nothing is running. (/stop ends a running turn; it is handled while JARVIS is busy.)';
  },

  async help(args) {
    const q = args.trim().replace(/^\//, '').toLowerCase();
    const list = q ? searchCommands(q) : COMMANDS;
    if (!list.length) return `No command matches "${q}". Type / to browse them.`;
    const width = Math.max(...list.map((c) => usage(c).length)) + 2;
    const rows = [];
    for (const g of GROUPS) {
      const inGroup = list.filter((c) => c.group === g);
      if (!inGroup.length) continue;
      rows.push(g, ...inGroup.map((c) => `  ${usage(c).padEnd(width)}${c.desc}`));
    }
    return `${rows.join('\n')}\n\nType / in the message field to search them as you type.`;
  },

  async clear() {
    return host.clear ? host.clear() : 'Nothing to clear here.';
  },

  async new() {
    return host.clear ? host.clear() : 'Nothing to clear here.';
  },

  async context() { return host.context ? host.context() : 'No conversation yet.'; },
  async compact(args) { return host.compact ? host.compact(args.trim()) : 'Nothing to compact.'; },
  async plan(args) { return host.plan ? host.plan(args) : 'Plan mode is not available here.'; },
  async tasks(args) { return host.tasks ? host.tasks(args) : 'No tasks.'; },
  async rewind(args) { return host.rewind ? host.rewind(args) : 'Nothing to rewind.'; },
  async sessions() { return host.sessions(); },
  async resume(args) { return host.resume(args); },
  async rename(args) { return host.rename(args.trim()); },
  async branch(args) { return host.branch(args.trim()); },
  async export() { return host.export(); },
  async btw() { return 'Usage: /btw <question>. It sees this conversation, answers briefly, and is not added to it.'; },
  async skills() { return host.skills ? host.skills() : 'No skills.'; },
  async skill(args) {
    const [name] = args.trim().split(/\s+/);
    return name ? `Type /${name} <task> to run that skill.` : handlers.skills();
  },
  // /clip [mac|pc]: puts the other computer's clipboard on this one's, or this one's on the named one. With no argument the
  // clipboard goes away from this computer: a window on the PC itself sends to the Mac, any other window sends to the PC.
  async clip(args) {
    if (!isSetUp()) return NOT_SET_UP;
    const here = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? 'pc' : 'mac';
    const to = args.trim().toLowerCase() || (here === 'pc' ? 'mac' : 'pc');
    if (to !== 'pc' && to !== 'mac') return 'Usage: /clip mac (the PC clipboard to the Mac) or /clip pc (the Mac clipboard to the PC).';
    return (await copyClipboard(to === 'mac' ? 'pc' : 'mac', to)).message;
  },

  async retry() {
    return host.retry ? host.retry() : 'Nothing to retry.';
  },

  async copy(args) {
    const all = args.trim().toLowerCase() === 'all';
    const text = host.transcript ? host.transcript(all) : '';
    if (!text) return 'Nothing to copy yet.';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return 'The clipboard refused the copy.';
    }
    return all ? 'Copied the whole conversation.' : 'Copied the last reply.';
  },

  async keys() {
    return SHORTCUTS.map((s) => `${s.keys.padEnd(20)}${s.does}`).join('\n');
  },

  async time() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  },

  async date() {
    return new Date().toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  },

  async whiteboard() {
    if (isWhiteboardMode()) { exitWhiteboardMode(); return 'Whiteboard closed. The panels stay where they are.'; }
    enterWhiteboardMode();
    return 'Whiteboard open.';
  },

  async panels() {
    const ids = openPanelIds();
    return ids.length ? `Open on the whiteboard: ${ids.join(', ')}` : 'No panels are open.';
  },

  async artifacts() {
    const list = visibleArtifacts();
    return list.length ? list.map((a) => `${a.id}  ${a.type}  ${a.title}`).join('\n') : 'No artifacts in this session yet.';
  },

  async open(args) {
    const id = args.trim();
    if (!id) return 'Usage: /open <artifact id> (see /artifacts)';
    const key = keyOf(id) ?? id;
    const found = getArtifact(key);
    if (!found || !isVisible(found)) return `No artifact "${id}". See /artifacts.`;
    openArtifact(key);
    return `Opened ${id}.`;
  },

  async attach() {
    document.getElementById('attach-pc')?.click();
    return 'Choose the files to attach.';
  },

  async attachments() {
    const files = attachmentNames();
    return files.length ? files.map((n, i) => `${i + 1}  ${n}`).join('\n') : 'Nothing is attached.';
  },

  async detach() {
    const n = attachmentNames().length;
    for (let i = n - 1; i >= 0; i--) removeAttachment(i);
    return n ? `Removed ${n} attachment(s).` : 'Nothing is attached.';
  },

  async reload() {
    setTimeout(() => location.reload(), 150);
    return 'Reloading. The chat is kept on the server.';
  },
};

// Every command with the text the "/" menu (command-palette.js) and /help show. Order is the order
// of the menu when nothing has been typed yet.
export const GROUPS = ['Conversation', 'Work', 'Sessions', 'View', 'Agent', 'Info'];

// A command name, or false: lets chat-ui.js tell /<skill> from a command.
export const hasCommand = (name) => !!handlers[String(name).toLowerCase()];
export const COMMANDS = [
  { group: 'Conversation', name: 'clear', desc: 'Wipe the conversation on screen and start fresh' },
  { group: 'Conversation', name: 'new', desc: 'Same as /clear: start a new conversation' },
  { group: 'Conversation', name: 'think', args: '[on|off]', desc: 'Let the model reason before answering' },
  { group: 'Conversation', name: 'retry', desc: 'Ask your last message again, dropping the old answer' },
  { group: 'Conversation', name: 'copy', args: '[all]', desc: 'Copy the last reply, or the whole conversation, to the clipboard' },
  { group: 'Conversation', name: 'stop', desc: 'End a running turn (works while JARVIS is busy)' },
  { group: 'Conversation', name: 'attach', desc: 'Choose files to attach to your next message' },
  { group: 'Conversation', name: 'attachments', desc: 'List the files attached to your next message' },
  { group: 'Conversation', name: 'detach', desc: 'Remove every attached file' },

  { group: 'Work', name: 'plan', args: '[task|off]', desc: 'Plan mode: JARVIS reads and proposes; nothing changes while it is on' },
  { group: 'Work', name: 'tasks', args: '[clear]', desc: 'Show the task checklist JARVIS keeps for a job' },
  { group: 'Work', name: 'context', desc: 'How full the context window of the model is' },
  { group: 'Work', name: 'compact', args: '[focus]', desc: 'Make notes of the older messages to free context' },
  { group: 'Work', name: 'rewind', args: '[n]', desc: 'Go back to before one of your messages, to edit it' },
  { group: 'Work', name: 'btw', args: '<question>', desc: 'A side question: sees the conversation, is not added to it' },
  { group: 'Work', name: 'skills', desc: 'List the skills in skills/ ; /<skill> <task> runs one' },
  { group: 'Sessions', name: 'sessions', desc: 'List saved conversations' },
  { group: 'Sessions', name: 'resume', args: '[n|name]', desc: 'Open a saved conversation' },
  { group: 'Sessions', name: 'rename', args: '<name>', desc: 'Name this conversation' },
  { group: 'Sessions', name: 'branch', args: '[name]', desc: 'Keep this conversation as it is and carry on in a copy' },
  { group: 'Sessions', name: 'export', desc: 'Copy this conversation to the clipboard as Markdown' },

  { group: 'View', name: 'whiteboard', desc: 'Open or close the whiteboard' },
  { group: 'View', name: 'panels', desc: 'List the panels open on the whiteboard' },
  { group: 'View', name: 'artifacts', desc: 'List the code, pages and documents made in this session' },
  { group: 'View', name: 'open', args: '<artifact id>', desc: 'Show an artifact on the whiteboard' },
  { group: 'View', name: 'reload', desc: 'Reload the app window' },
  { group: 'View', name: 'jarvis', desc: 'Open Jarvis Mode: the whole window for JARVIS and your voice (Ctrl+Shift+J)' },
  { group: 'Agent', name: 'clip', args: '[mac|pc]', desc: 'Copy one computer’s clipboard text to the other: /clip mac sends the PC’s to the Mac' },

  { group: 'Info', name: 'help', args: '[word]', desc: 'List every command, or only those matching a word' },
  { group: 'Info', name: 'keys', desc: 'List the keyboard shortcuts' },
  { group: 'Info', name: 'time', desc: 'The current time' },
  { group: 'Info', name: 'date', desc: 'Today\'s date' },
];

export const usage = (c) => `/${c.name}${c.args ? ` ${c.args}` : ''}`;

// Commands whose name or description fits what was typed after the slash, best fit first:
// name starts with it, a part of the name starts with it, name contains it, description contains it.
export function searchCommands(query) {
  const q = query.trim().replace(/^\//, '').toLowerCase();
  const all = [...COMMANDS, ...getSkills().filter((k) => !hasCommand(k.name)).map((k) => ({ group: 'Work', name: k.name, args: '<task>', desc: `Skill: ${k.description}` }))];
  if (!q) return all;
  const rank = (c) => {
    if (c.name.startsWith(q)) return 0;
    if (c.name.split(/[+-]/).some((w) => w.startsWith(q))) return 1;
    if (c.name.includes(q)) return 2;
    if (c.desc.toLowerCase().includes(q)) return 3;
    return -1;
  };
  return all.map((c, i) => ({ c, i, r: rank(c) })).filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
}

// Returns the text to show, or null when the input is not a slash command.
export async function runCommand(input) {
  const m = input.match(/^\/([\w+-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const handler = handlers[m[1].toLowerCase()];
  if (!handler) return `Unknown command /${m[1]}. Type /help.`;
  try {
    return await handler(m[2] ?? '');
  } catch (e) {
    return String(e?.message ?? e);
  }
}
