// set_tasks: the checklist the model keeps for a long job. It changes nothing on any computer and nothing is stored outside the chat: the
// app draws the list from the call itself (src/core/run-row.js), so the answer only says that it was taken. Only a long, hard job shows it
// (longJob in shared/tasks.js); otherwise the list is the model's own.
import { parseTasks, STATUSES, MAX_TASKS, longJob } from '../../shared/tasks.js';

// While he uses a program the list also stands by the notch there (agent/desktop/Tasks.cs). Kept by the turn's own stop signal: it is the list of
// this turn alone, so no chat's list can come to another's work, and it goes when the turn does.
const boards = new WeakMap();
const boardOf = (ctx) => { const key = ctx?.signal ?? ctx?.conversation; if (!key) return null; if (!boards.has(key)) boards.set(key, { tasks: null, send: null, sent: '' }); return boards.get(key); };
/** send: given once the turn has something of his on the screen. Sends the list only when it is not what was sent last, and nothing waits for it. */
export function showTasks(ctx, send) {
  const b = boardOf(ctx); if (!b) return;
  if (send) b.send = send;
  if (!b.send || !b.tasks || (!b.sent && !longJob(b.tasks, ctx.actions ?? 0))) return;
  const list = JSON.stringify(b.tasks);
  if (list === b.sent || (!b.sent && b.tasks.every((t) => t.status === 'done'))) return;
  b.sent = list;
  Promise.resolve(b.send(b.tasks)).then((r) => { if (r?.data?.taken === false) b.sent = ''; }).catch(() => {}); // only for the eye: a failure is not the step's
}

export function registerTaskList(router) {
  router.register({
    name: 'set_tasks', category: 'meta', tier: 'T0', alwaysOn: true,
    description: 'Keep your checklist for a job of three or more steps. JARVIS shows it to the user only when the job is long. A task is a real piece of work: finding, opening and reading one file is one task. Send the WHOLE list every time; it replaces the old one. At most one task is doing.',
    params: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 200, description: 'One short sentence: what you are about to do. The same every time.' },
        tasks: { type: 'array', maxItems: MAX_TASKS, items: { type: 'object', properties: { text: { type: 'string', maxLength: 200 }, status: { type: 'string', maxLength: 20, description: STATUSES.join(', ') } }, required: ['text'], additionalProperties: false } },
      },
      required: ['tasks'], additionalProperties: false,
    },
    handler({ tasks }, ctx) {
      const r = parseTasks(tasks);
      if (r.error) return { error: r.error };
      const board = boardOf(ctx);
      if (board) { board.tasks = r.tasks; showTasks(ctx); }
      return { kept: true, done: r.tasks.filter((t) => t.status === 'done').length, of: r.tasks.length };
    },
  });
}
