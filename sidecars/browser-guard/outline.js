// A page as the model reads it: Playwright's accessibility outline, made short. Every control keeps its ref (e12), which the browser tools take;
// containers that say nothing are left out, and so are addresses, unless something is looked for.
const ACTS = /^(link|button|textbox|searchbox|combobox|listbox|option|checkbox|radio|switch|slider|spinbutton|tab|menuitem|menuitemcheckbox|menuitemradio|treeitem|iframe)\b/;
const EMPTY = /^(generic|list|listitem|group|paragraph|row|rowgroup|table|cell|main|navigation|banner|contentinfo|complementary|region|article|section|figure|presentation|none|strong|emphasis|superscript|subscript|time|code|term|definition|search|form|document|img)(\s*\[[^\]]*\])*\s*:?$/;
const LINE = 300;

/** find: only the lines with these words, with what is around them and the addresses. from: go on from this character. -> { text, more? } */
export function outline(raw, { max = 8000, find = null, from = 0 } = {}) {
  const words = find ? String(find).toLowerCase() : null;
  const out = [];
  const drop = []; // depths of containers left out: what is inside moves up
  for (const l of String(raw ?? '').split('\n')) {
    const m = /^(\s*)- (.*)$/.exec(l);
    if (!m) continue;
    const depth = m[1].length / 2;
    while (drop.length && drop.at(-1) >= depth) drop.pop();
    let s = m[2];
    if (s.startsWith('/')) { const url = /^\/url: "?(.*?)"?$/.exec(s)?.[1]; if (words && url && !url.startsWith('#')) out.push([depth - drop.length, `(address ${url.slice(0, 200)})`]); continue; }
    const pressable = s.includes('[cursor=pointer]');
    s = s.replace(/ \[cursor=pointer\]/g, '');
    if (!ACTS.test(s) && !pressable) s = s.replace(/ \[ref=\w+\]/g, '');
    if (EMPTY.test(s) && !(pressable && /\[ref=/.test(s) && !s.endsWith(':'))) { drop.push(depth); continue; }
    s = s.replace(/^(generic|text|paragraph)( \[ref=\w+\])?: /, (_, _r, ref) => (ref ? `clickable${ref}: ` : '')).replace(/^generic\b/, 'clickable').replace(/\[ref=(\w+)\]/, '[$1]').replace(/:$/, '');
    out.push([depth - drop.length, s.length > LINE ? `${s.slice(0, LINE)}...` : s]);
  }
  // a link or button whose words are in the line below it takes them: link [e34] over strong: All is link "All" [e34]
  for (let i = 0; i < out.length - 1; i++) {
    const m = /^(\w+)( \[(?!level)\w+\])$/.exec(out[i][1]), t = /^(?:strong|emphasis|text|generic|img)(?::)? "?([^"\[]+?)"?$/.exec(out[i + 1][1]);
    if (m && t && out[i + 1][0] > out[i][0] && !(out[i + 2]?.[0] > out[i + 1][0])) { out[i][1] = `${m[1]} "${t[1]}"${m[2]}`; out.splice(i + 1, 1); }
  }
  let lines = out.map(([d, s]) => `${' '.repeat(Math.max(0, d))}${s}`);
  if (words) {
    const keep = new Set();
    lines.forEach((l, i) => { if (l.toLowerCase().includes(words)) for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 3); k++) keep.add(k); });
    lines = lines.filter((_, i) => keep.has(i));
    if (!lines.length) return { text: `Nothing on the page says "${String(find).slice(0, 80)}".` };
  }
  const all = lines.join('\n'), start = Math.max(0, Math.min(Number(from) || 0, all.length));
  if (all.length - start <= max) return { text: all.slice(start) };
  const end = all.lastIndexOf('\n', start + max) > start ? all.lastIndexOf('\n', start + max) : start + max;
  return { text: all.slice(start, end), more: `${all.length - end} characters are left: browser_read with from ${end}, or find for certain words` };
}
