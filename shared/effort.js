// Effort: how much work the model is asked to put into an answer. It is a note on the newest user message (the system prompt stays the
// same, so the model server keeps its cache), and for a model that is allowed to think (a profile whose thinking is "effort") it also
// fixes how much it may think: the level sent to the model server on every request and the most thinking, in tokens, before the
// server cuts it off and has the model answer from its notes (server/core/llm-client.js).
export const EFFORTS = ['low', 'medium', 'high', 'max'];
export const DEFAULT_EFFORT = 'medium';
export const EFFORT_LABELS = { low: 'Low', medium: 'Medium', high: 'High', max: 'Max' };
// Levels are the ones Bonsai's maker names: medium is its short one, and it does not support low (docs/overthinking-2026-12-24.md).
export const THINK_BY_EFFORT = {
  low: { level: 'none', budget: 0 },
  medium: { level: 'medium', budget: 1500 },
  high: { level: 'medium', budget: 6000 },
  max: { level: 'high', budget: 12000 },
};
// How much of that one message gets, as the `think` of llm-client: false, true (the whole budget) or a number of tokens. Only Medium looks at
// the message (need: shared/think-need.js); Low never thinks, High and Max always do. Spoken: at most a short one, silence is no conversation.
// step: the model calls of this message so far, this one included; failed: a tool of the last step did not work.
export const SHORT_THINK = 600;
export function thinkFor({ effort = DEFAULT_EFFORT, think = true, need = 'full', step = 1, failed = false, spoken = false, own = false }) {
  if (think === false) return false;
  if (own) return spoken && effort === 'medium' ? SHORT_THINK : true; // a model with its own levels is not read by the words
  if (EFFORTS.includes(effort) && effort !== 'medium') return true;
  if (need === 'none') return failed || step > 4 ? SHORT_THINK : false; // it went wrong, or it is no single action after all
  return need === 'short' || spoken ? SHORT_THINK : true;
}
export const EFFORT_HINTS = {
  low: 'Answers at once, without thinking',
  medium: 'The default: thinks only when the message needs it, and not for long',
  high: 'Thinks longer, researches what could use it, checks its work',
  max: 'Thinks the longest, researches everything, plans, checks thoroughly',
};
const NOTES = {
  low: '[Effort: low. Answer briefly and directly, without overthinking.]',
  high: '[Effort: high. Research anything that could benefit from it, and anything that seems untrue before you rely on it. Then do the work the request needs and check it briefly.]',
  max: '[Effort: max. Research what the request is about, and research everything involved in depth. Then make a plan for the best way to carry out the request, carry it out, and check the result thoroughly afterwards.]',
};
export const effortNote = (effort) => NOTES[effort] ?? '';
