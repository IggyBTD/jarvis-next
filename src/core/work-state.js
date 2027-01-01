// What the agent is working on: the task checklist. Pure state, no DOM, so node can test it. panel-tasks.js draws it; the server's
// messages fill it (server-ui.js), and /tasks clears it.
import { parseTasks } from '../../shared/tasks.js';

export { parseTasks };

let tasks = [];
const taskListeners = new Set();

export const getTasks = () => tasks.map((t) => ({ ...t }));
export const onTasks = (cb) => { taskListeners.add(cb); return () => taskListeners.delete(cb); };
export function setTasks(list) {
  const r = parseTasks(list);
  if (r.error) return r;
  tasks = r.tasks;
  taskListeners.forEach((cb) => cb(getTasks()));
  return { count: tasks.length };
}

export const clearTasks = () => setTasks([]);

const MARK = { todo: '[ ]', doing: '[~]', done: '[x]' };
export const formatTasks = (list = tasks) => list.map((t, i) => `${i + 1}. ${MARK[t.status]} ${t.text}`).join('\n');
export const taskSummary = (list = tasks) => `${list.filter((t) => t.status === 'done').length} of ${list.length} done`;
