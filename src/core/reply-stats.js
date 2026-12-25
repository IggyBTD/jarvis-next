// What a reply cost: the line under it, and the speed of a chat's replies together for the panel's Model card.
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));
// "49 tok/s  890 tokens  18 s  2 tools": the line under a reply
export function statsLine(s) {
  const parts = [];
  if (s.tokensPerSec) parts.push(`${s.tokensPerSec} tok/s`);
  parts.push(`${fmtK(s.completionTokens)} tokens`);
  if (s.ttftMs != null) parts.push(`${(s.ttftMs / 1000).toFixed(1)} s to first token`);
  if (s.totalMs) parts.push(`${(s.totalMs / 1000).toFixed(s.totalMs < 10000 ? 1 : 0)} s`);
  if (s.tools) parts.push(`${s.tools} tool call${s.tools === 1 ? '' : 's'}`);
  return parts.join('  \u00b7  ');
}
// The open chat's replies, oldest first, each { tokens, tps }. The average is all tokens over all the seconds spent writing them,
// so a long reply counts for more than a short one. Replies without a speed (stopped, cut off) are left out.
export function chatSpeed(replies) {
  const counted = replies.filter((r) => Number(r.tokens) > 0 && Number(r.tps) > 0);
  const speeds = counted.map((r) => Number(r.tps));
  if (!speeds.length) return { count: 0, avg: null, last: null, best: null, worst: null, speeds };
  const tokens = counted.reduce((n, r) => n + Number(r.tokens), 0);
  const secs = counted.reduce((n, r) => n + r.tokens / r.tps, 0);
  return { count: speeds.length, avg: tokens / secs, last: speeds.at(-1), best: Math.max(...speeds), worst: Math.min(...speeds), speeds };
}
