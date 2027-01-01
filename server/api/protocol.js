// Client -> server messages (Appendix A of the build spec). Every message is JSON { type, id?, ... }; binary frames are used
// only for voice audio (shared/voice-frames.js). parseClientMessage() validates shape and size before anything acts on it.
import { validate } from '../../shared/schema.js';
import { EFFORTS } from '../../shared/effort.js';
import { MODES } from '../../shared/permission-modes.js';

export const MAX_FRAME = 1024 * 1024;
// A chat message carries the text of its attached files (up to 200,000 characters of them, shared/file-extract.js textBudget).
export const MAX_CHAT_TEXT = 300_000;
const str = (max = 200) => ({ type: 'string', minLength: 1, maxLength: max });
const optStr = (max = 200) => ({ type: 'string', maxLength: max });
const msg = (props, required = []) => ({ type: 'object', properties: { type: str(40), id: optStr(80), ...props }, required: ['type', ...required], additionalProperties: false });

// Only on a chat's first message. private: never learned from. thread: the id of the follow-up its greeting showed (GET /api/memory/greeting);
// an id only, the server looks the words up itself.
const FIRST = { private: { type: 'boolean' }, thread: str(64) };

export const CLIENT_MESSAGES = {
  hello: msg({ clientId: str(80), version: optStr(40), convId: str(64) }, ['clientId']),
  ping: msg({}),
  'chat.open': msg({ convId: str(64) }, ['convId']), // the window shows this chat now (chat-lock.js)
  'chat.send': msg({ convId: str(64), text: { type: 'string', minLength: 1, maxLength: MAX_CHAT_TEXT }, effort: { enum: EFFORTS }, think: { type: 'boolean' }, web: { type: 'boolean' }, code: { type: 'boolean' }, speak: { type: 'boolean' }, project: { type: 'string', pattern: '^[\\w-]{1,40}$' }, images: { type: 'array', items: str(64), maxItems: 8 }, ...FIRST }, ['text']), // images: names from POST /api/conversations/<id>/images; id comes back in chat.saved, or in a chat.error with `unsent`; project: the folder a new chat begins in
  'chat.abort': msg({ convId: str(64) }, ['convId']),
  'mode.set': msg({ mode: { enum: MODES }, pin: optStr(64) }, ['mode']), // pin: the owner's PIN for Bypass from a device that is not the desktop (never logged)
  'backend.set': msg({ backend: { enum: ['local', 'claude'] } }, ['backend']),
  'target.set': msg({ target: { enum: ['pc', 'mac'] } }, ['target']),
  'computer.undo': msg({ convId: str(64), offer: str(40) }, ['convId', 'offer']), // the Undo button on a step on the screen (computer-undo.js); offer: the one that was shown
  // "Show JARVIS a task" (shown-routines.js): from a window on this PC only. keep: the steps of the draft to save, by their place in it
  'teach.list': msg({}),
  'teach.start': msg({ name: str(60) }, ['name']),
  'teach.stop': msg({}),
  'teach.save': msg({ name: str(60), keep: { type: 'array', maxItems: 40, items: { type: 'object', properties: { i: { type: 'integer', minimum: 0, maximum: 39 }, value: { type: 'string', maxLength: 4000 }, ask: str(40) }, required: ['i'], additionalProperties: false } } }, ['keep']),
  'teach.discard': msg({}),
  'teach.rename': msg({ task: str(20), name: str(60) }, ['task', 'name']),
  'teach.delete': msg({ task: str(20) }, ['task']),
  'gate.reply': msg({ decision: { enum: ['approve', 'deny'] }, pin: optStr(64) }, ['id', 'decision']), // pin: for a T3 approval away from the desktop (never logged)
  'agent.task': msg({ prompt: { type: 'string', minLength: 1, maxLength: 8000 }, workspace: optStr(200) }, ['prompt']),
  'agent.abort': msg({ taskId: str(80) }, ['taskId']),
  'digest.get': msg({ date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }),
  'digest.run': msg({}),
  'voice.start': msg({ mode: { enum: ['push_to_talk', 'wake_word', 'open'] }, convId: str(64), effort: { enum: EFFORTS }, think: { type: 'boolean' }, ...FIRST }), // convId: the open chat, what is said becomes a message in it
  'voice.stop': msg({ cancel: { type: 'boolean' } }), // cancel: throw away what was said
  'voice.barge_in': msg({}),
  'action.invoke': msg({ name: str(48), args: { type: 'object' } }, ['name']),
  'wake.pc': msg({}),
  'clipboard.copy': msg({ from: { enum: ['pc', 'mac'] }, to: { enum: ['pc', 'mac'] } }, ['from', 'to']),
  // the Terminal tab; pin: the owner's PIN when the app is not the desktop on the PC (never logged)
  'term.open': msg({ cols: { type: 'integer', minimum: 10, maximum: 500 }, rows: { type: 'integer', minimum: 2, maximum: 300 }, pin: optStr(64) }, ['id', 'cols', 'rows']),
  'term.input': msg({ data: str(100_000) }, ['id', 'data']),
  'term.resize': msg({ cols: { type: 'integer', minimum: 10, maximum: 500 }, rows: { type: 'integer', minimum: 2, maximum: 300 } }, ['id', 'cols', 'rows']),
  'term.close': msg({}, ['id']),
  'reminder.dismiss': msg({ reminderId: str(80) }, ['reminderId']),
};

// msg.id is echoed in replies; gate.reply uses id as the request id.
export function parseClientMessage(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_FRAME) return { ok: false, error: 'message too large or not text' };
  let m;
  try { m = JSON.parse(raw); } catch { return { ok: false, error: 'not JSON' }; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.type !== 'string') return { ok: false, error: 'missing type' };
  if (!Object.hasOwn(CLIENT_MESSAGES, m.type)) return { ok: false, error: `unknown message type "${m.type.slice(0, 40)}"` };
  const bad = validate(CLIENT_MESSAGES[m.type], m);
  return bad.length ? { ok: false, error: bad[0], msg: m } : { ok: true, msg: m };
}

// Server -> client types that every client receives from the bus. Anything not listed here stays inside the server.
export const BROADCAST = new Set([
  'chat.delta', 'chat.reasoning', 'chat.phase', 'chat.done', 'chat.error', 'chat.title', 'chat.state', 'chat.saved', 'chat.cut', 'tool.call', 'tool.result', 'agent.step',
  'gate.request', 'gate.resolved', 'gate.queued', 'target.changed', 'telemetry', 'agent.status',
  'digest.ready', 'digest.error', 'health', 'reminder.fire', 'auth.banner', 'chat.note', 'mode', 'backend', 'memory.added', 'memory.removed', 'memory.changed', 'security.alert', 'conversations.changed', 'projects.changed', 'chat-lock.changed', 'computer.offer',
]);
