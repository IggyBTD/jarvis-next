// What the agent is working on: the task checklist and plan mode. Pure state, no DOM, so node can
// test it. The UI (cli-page.js, chat-ui.js) subscribes; the model changes it through the
// set_tasks and submit_plan actions (actions.js); the user through /plan and /tasks.
import { parseTasks } from '../../shared/tasks.js';

export { parseTasks };

let tasks = [];
let planMode = false;
const taskListeners = new Set();
const planListeners = new Set();

export const getTasks = () => tasks.map((t) => ({ ...t }));
export const onTasks = (cb) => { taskListeners.add(cb); return () => taskListeners.delete(cb); };
export const isPlanMode = () => planMode;
export const onPlanMode = (cb) => { planListeners.add(cb); return () => planListeners.delete(cb); };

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

// Permission mode: normal follows the rules; careful asks before every change (permissions.js
// effectFloor). Plan mode is the third stop of the composer's cycle (Shift+Tab).
let permMode = 'normal';
const modeListeners = new Set();
export const getPermMode = () => permMode;
export const onPermMode = (cb) => { modeListeners.add(cb); return () => modeListeners.delete(cb); };
export function setPermMode(mode) {
  if (permMode === mode || !['normal', 'careful'].includes(mode)) return;
  permMode = mode;
  modeListeners.forEach((cb) => cb(mode));
}
// normal -> careful -> plan -> normal
export function cycleMode() {
  if (planMode) { setPlanMode(false); setPermMode('normal'); } else if (permMode === 'careful') setPlanMode(true); else setPermMode('careful');
}

export function setPlanMode(on) {
  if (planMode === on) return;
  planMode = on;
  planListeners.forEach((cb) => cb(on));
}

// Actions that change things; refused while plan mode is on. Reads, searches and the plan itself pass.
export const PLAN_BLOCKED = ['edit_file', 'write_file', 'run_command'];
export const planRefusal = (actionName) => (planMode && PLAN_BLOCKED.includes(actionName)
  ? 'Plan mode is on: you may read and search, but not change anything. Finish your research, then call submit_plan with the steps; the user will approve it'
  : null);

// Extra system-prompt text for this turn: the task list (so it survives compaction) and plan mode.
export function workContext() {
  const parts = [];
  if (planMode) {
    parts.push('<plan-mode>\nPlan mode is ON. Do not change anything. Read and search to understand the task, then call submit_plan once with a short summary and the ordered steps (each step one concrete action). Do not start the work until the user approves the plan.\n</plan-mode>');
  }
  if (tasks.length) parts.push(`<tasks>\nYour current task list (change it with set_tasks; keep exactly one task doing while you work):\n${formatTasks()}\n</tasks>`);
  return parts.join('\n\n');
}
