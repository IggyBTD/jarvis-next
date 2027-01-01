// The saved chats. A saved chat is a conversation on the server, which keeps it: this window lists, opens, renames, deletes and changes
// them, and holds the pure helpers (titles, markdown export).
import { serverFetch, chatLock, LOCKED_SAYS } from './server-link.js';
const api = async (path, init) => { const r = await serverFetch(path, init); if (!r.ok) throw new Error(r.status === 423 ? LOCKED_SAYS : `The server said ${r.status}.`); return r.json(); };
const listed = () => { if (chatLock.status !== 'open') throw new Error(LOCKED_SAYS); return api('/conversations'); };

const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((p) => (p.type === 'text' ? p.text : '[image]')).join('\n') : '');
export { textOf };

export function sessionTitle(history) {
  const first = history.find((m) => m.role === 'user');
  const line = textOf(first?.content).split(/\n/)[0].trim();
  return line.length <= 60 ? line || 'Untitled' : `${line.slice(0, 57).replace(/\s+\S*$/, '')}...`;
}

export function toMarkdown(name, history) {
  const out = [`# ${name}`, ''];
  for (const m of history) {
    if (m.role === 'user') out.push(`**You:** ${textOf(m.content)}`, '');
    else if (m.role === 'assistant' && textOf(m.content)) out.push(`**JARVIS:** ${textOf(m.content)}`, '');
    else if (m.role === 'assistant' && m.tool_calls) out.push(`_JARVIS used: ${m.tool_calls.map((c) => c.function.name).join(', ')}_`, '');
    else if (m.role === 'tool') out.push('```', (m.result?.detail ?? textOf(m.content)).slice(0, 1500), '```', '');
  }
  return out.join('\n');
}

export const listSessions = async () => (await listed()).conversations.map((c) => ({ id: c.id, name: c.title || 'Untitled', updated: Date.parse(c.updatedAt), created: Date.parse(c.updatedAt), messages: c.messages, pinned: c.pinned, project: c.project ?? undefined, mode: c.mode === 'code' ? 'code' : 'chat', ...(c.private ? { private: true } : {}) }));
export const loadSession = async (id) => (await api(`/conversations/${id}`)).messages;
export const deleteSession = (id) => api(`/conversations/${id}`, { method: 'DELETE' });
// Changes what the list shows of a chat (rename, pin, project) without touching its messages.
export const patchSession = (id, patch) => api(`/conversations/${id}`, { method: 'PATCH', body: JSON.stringify({ title: patch.name, pinned: patch.pinned, project: patch.project }) });

// What the server can do to a chat besides adding to it (server/core/chat-edit.js). A refusal carries the server's own reason and its
// status; a failure with no status means no answer came.
async function edit(id, what, body, signal) {
  const r = await serverFetch(`/conversations/${id}/${what}`, { method: 'POST', body: JSON.stringify(body), signal });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(r.status === 423 ? LOCKED_SAYS : out.error ?? `The server said ${r.status}.`), { status: r.status });
  return out;
}
export const cutChat = (id, at) => edit(id, 'back', { at }); // -> { text, images } of the message it was cut before
export const copyChat = (id, title) => edit(id, 'copy', { title }); // -> { id, title }
export const askAside = (id, question, signal) => edit(id, 'ask', { question }, signal); // -> { text }
export const compactChat = (id, focus) => edit(id, 'compact', { focus }); // -> { removed, summary? }
export const chatImage = async (id, name) => (await api(`/conversations/${id}/images/${name}`)).url; // one attached picture, as a data: URL
