// set_tasks: the checklist the model keeps for a long job. It changes nothing on any computer and nothing is stored outside the chat: the
// app draws the list from the call itself (src/core/run-row.js), so the answer only says that it was taken.
import { parseTasks, STATUSES, MAX_TASKS } from '../../shared/tasks.js';

export function registerTaskList(router) {
  router.register({
    name: 'set_tasks', category: 'meta', tier: 'T0', alwaysOn: true,
    description: 'Show the user a checklist for a job of three or more steps. Send the WHOLE list every time; it replaces the old one. At most one task is doing.',
    params: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 200, description: 'One short sentence: what you are about to do. The same every time.' },
        tasks: { type: 'array', maxItems: MAX_TASKS, items: { type: 'object', properties: { text: { type: 'string', maxLength: 200 }, status: { type: 'string', maxLength: 20, description: STATUSES.join(', ') } }, required: ['text'], additionalProperties: false } },
      },
      required: ['tasks'], additionalProperties: false,
    },
    handler({ tasks }) {
      const r = parseTasks(tasks);
      if (r.error) return { error: r.error };
      return { shown: true, done: r.tasks.filter((t) => t.status === 'done').length, of: r.tasks.length };
    },
  });
}
