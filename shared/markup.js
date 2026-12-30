// Reading markup somebody else wrote (a mail, an Office file) in one pass. A lazy regex such as <style[\s\S]*?</style> goes
// back to the end of the text for every opener that has no closer, so a small crafted file held the whole process for minutes.

// Replaces every block from an `open` match to the next `closeOf(match)` match with `by`. Both are global regexes. A closer
// that was not found once is not looked for again: there is none further on either.
export function dropBlocks(s, open, closeOf, by = '') {
  const never = new Set();
  let out = '', at = 0, m;
  open.lastIndex = 0;
  while ((m = open.exec(s))) {
    const close = closeOf(m);
    if (never.has(close.source)) continue;
    close.lastIndex = open.lastIndex;
    if (!close.exec(s)) { never.add(close.source); continue; }
    out += s.slice(at, m.index) + by;
    at = open.lastIndex = close.lastIndex;
  }
  return out + s.slice(at);
}

// What s.replace(/<[^>]+>/g, by) gives, without reading to the end again for every < that is never closed.
export function replaceTags(s, by) {
  let out = '', at = 0, from = 0;
  for (;;) {
    const open = s.indexOf('<', from);
    if (open === -1) break;
    const close = s.indexOf('>', open + 1);
    if (close === -1) break;
    if (close === open + 1) { from = close; continue; } // <> is not a tag
    out += s.slice(at, open) + by;
    at = from = close + 1;
  }
  return out + s.slice(at);
}
