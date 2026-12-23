// Tokens per day for the Code home. A token here is one the model WROTE (replies, thinking and tool calls). The prompt is
// left out on purpose: the whole chat is re-sent every turn, so counting it would grow with the length of a chat, not with the work done.

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const estimate = (m) => Math.ceil(((typeof m.content === 'string' ? m.content.length : (m.content ?? []).reduce((n, p) => n + (p.text?.length ?? 0), 0))
  + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0)) / 3.5); // the server's own chars-per-token guess

// One saved chat as { day: [measured, estimated] }. A reply with stats carries the measured count of its whole turn (every
// request in it), so it replaces the estimates of that turn's earlier messages; a turn without stats is estimated from its text.
export function chatDays(messages, fallback = Date.now()) {
  const days = {};
  const add = (m, i, n) => { if (n) (days[dayKey(new Date(m.ts ?? fallback))] ??= [0, 0])[i] += n; };
  let pending = [];
  const flush = () => { pending.forEach((m) => add(m, 1, estimate(m))); pending = []; };
  for (const m of messages) {
    if (m.role === 'user') flush();
    else if (m.role !== 'assistant') continue;
    else if (m.stats?.completionTokens) { add(m, 0, m.stats.completionTokens); pending = []; }
    else pending.push(m);
  }
  flush();
  return days;
}

// Heat shade 0 to 4 by rank among the days that have any, so one huge day does not flatten the rest.
export function levelsOf(values) {
  const used = values.filter((n) => n > 0).sort((a, b) => a - b);
  return (n) => (n > 0 ? Math.ceil(((used.lastIndexOf(n) + 1) / used.length) * 4) : 0);
}
