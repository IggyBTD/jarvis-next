// The task list of a long job: what the model sends (set_tasks), checked the same way by the server, the local app and the cards that draw it.
// Pure functions, no DOM.
export const STATUSES = ['todo', 'doing', 'done'];
export const MAX_TASKS = 30;
const MAX_TEXT = 160;
const SAME = { in_progress: 'doing', 'in progress': 'doing', running: 'doing', pending: 'todo', complete: 'done', completed: 'done', finished: 'done' };

// Accepts what a small model sends: strings, or { text, status }. Returns { tasks } or { error }.
export function parseTasks(list) {
  if (!Array.isArray(list)) return { error: 'tasks must be a list' };
  if (list.length > MAX_TASKS) return { error: `at most ${MAX_TASKS} tasks` };
  const out = [];
  for (const item of list) {
    const raw = typeof item === 'string' ? { text: item } : item;
    const text = String(raw?.text ?? raw?.task ?? '').trim().slice(0, MAX_TEXT);
    if (!text) return { error: 'every task needs text' };
    const said = String(raw?.status ?? 'todo').toLowerCase();
    const status = SAME[said] ?? said;
    if (!STATUSES.includes(status)) return { error: `status must be one of ${STATUSES.join(', ')}` };
    out.push({ text, status });
  }
  if (out.filter((t) => t.status === 'doing').length > 1) return { error: 'only one task can be doing at a time' };
  return { tasks: out };
}
export const cleanTitle = (t) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, 200) : '');
