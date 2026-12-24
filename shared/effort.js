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
  medium: { level: 'medium', budget: 2500 },
  high: { level: 'medium', budget: 6000 },
  max: { level: 'high', budget: 12000 },
};
export const EFFORT_HINTS = {
  low: 'Answers at once, without thinking',
  medium: 'The default: a short think, then the answer',
  high: 'Thinks longer, researches what could use it, checks its work',
  max: 'Thinks the longest, researches everything, plans, checks thoroughly',
};
const NOTES = {
  low: '[Effort: low. Answer briefly and directly, without overthinking.]',
  high: '[Effort: high. Research anything that could benefit from it, and anything that seems untrue before you rely on it. Then do the work the request needs and check it briefly.]',
  max: '[Effort: max. Research what the request is about, and research everything involved in depth. Then make a plan for the best way to carry out the request, carry it out, and check the result thoroughly afterwards.]',
};
export const effortNote = (effort) => NOTES[effort] ?? '';
