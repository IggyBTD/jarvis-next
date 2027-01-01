// Splits a streamed reply into chat text and artifacts.
//
// Artifact convention (see config/server/prompts/ui.md):
//   <jarvis-artifact id="kebab-id" type="html|svg|mermaid|chart|markdown|code" title="..." lang="py">
//   ...content...
//   </jarvis-artifact>
//
// parseReply() is pure and safe to call on every streamed chunk: it copes with
// a tag that is still being written (partial opening tag, missing close tag).
//
// Board convention: a second, attribute-only tag arranges the whiteboard panels once the reply
// is finished. Panels are artifacts, named by id; the layout is a name, never coordinates.
//   <jarvis-board layout="split|rows|main-side|grid|cascade" panels="id-one,id-two" focus="panels" />
// focus="panels" gives the panels the wide side and the conversation the narrow one.

const OPEN = '<jarvis-artifact';
const CLOSE = '</jarvis-artifact>';
const BOARD = '<jarvis-board';
const BOARD_CLOSE = '</jarvis-board>';
export const ARTIFACT_TYPES = ['html', 'svg', 'mermaid', 'chart', 'markdown', 'code', 'table'];
export const BOARD_LAYOUTS = ['split', 'rows', 'main-side', 'grid', 'cascade'];

// Length of the longest suffix of `text` that is a proper prefix of `tag`, so a
// half-streamed "<jarvis-art" is held back instead of flashing in the chat text.
function partialSuffix(text, tag) {
  for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) {
    if (tag.startsWith(text.slice(-n))) return n;
  }
  return 0;
}

function parseAttrs(source) {
  const attrs = {};
  for (const m of source.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1]] = m[2] ?? m[3];
  return attrs;
}

// The next artifact or board tag from `from`, or null. A tag written as code is there to be read, not run: one inside a fence (also one not
// closed yet) or inside backticks is passed over. The exception is a fence that opens straight on a fully named artifact (id, type and
// title): that is the model wrapping the real thing, so { textEnd, fence } say where the fence began and what closes it.
const WRAPPED = /[ \t]*\r?\n\s*(?=<jarvis-artifact)/y;
function wrappedAt(text, from) {
  WRAPPED.lastIndex = from;
  if (!WRAPPED.test(text)) return -1;
  const start = WRAPPED.lastIndex;
  const end = tagEndAt(text, start);
  const a = end === -1 ? {} : parseAttrs(text.slice(start + OPEN.length, end));
  return a.id && a.type && a.title ? start : -1;
}
const MARKS = new RegExp(`^ {0,3}(\`{3,}(?=[^\`\\n]*$)|~{3,})|\`+|${OPEN}|${BOARD}`, 'gm');
function nextTag(text, from) {
  MARKS.lastIndex = from;
  for (let m = MARKS.exec(text); m; m = MARKS.exec(text)) {
    if (m[1]) { // a fence: on to its closing line
      const eol = text.indexOf('\n', m.index);
      const inner = eol === -1 ? -1 : wrappedAt(text, eol);
      if (inner !== -1) return { start: inner, textEnd: m.index, fence: m[1] };
      const close = new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}[ \\t]*$`, 'gm');
      close.lastIndex = text.indexOf('\n', m.index) + 1 || text.length;
      MARKS.lastIndex = close.exec(text) ? close.lastIndex : text.length;
    } else if (m[0][0] === '`') { // inline code ends at as many backticks, in the same paragraph; without them these are plain marks
      const rest = text.slice(MARKS.lastIndex);
      const end = new RegExp(`(?<!\`)${m[0]}(?!\`)`).exec(rest.slice(0, /\n[ \t]*\n/.exec(rest)?.index ?? rest.length));
      if (end) MARKS.lastIndex += end.index + end[0].length;
      else if (text.startsWith('<jarvis-', MARKS.lastIndex)) MARKS.lastIndex += 1; // its closing backtick may still be on the way
    } else return { start: m.index, textEnd: m.index, fence: '' };
  }
  return null;
}
// where an opening tag ends: a ">" inside a quoted value is part of the value
const TAG_END = /(?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*>/y;
function tagEndAt(text, start) {
  TAG_END.lastIndex = start;
  return TAG_END.test(text) ? TAG_END.lastIndex - 1 : -1;
}

// Models often fence the content inside the tag; drop the fence.
function unfence(content) {
  let c = content.replace(/^\s*\n/, '');
  const open = c.match(/^```[\w+-]*[ \t]*\n/);
  if (open) {
    c = c.slice(open[0].length);
    c = c.replace(/\n?```\s*$/, '');
  }
  return c.replace(/\s+$/, '');
}

// letters and digits of any language: a title in another script is a name too
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

// A saved reply can carry the reason it ended in its own words: they are for the model. Shown, they are a note under the reply, as when it
// happened: { text, ended }. The first is the server's (orchestrator.js), the others are in chats saved before 2027.
export function splitEnding(text) {
  const m = /\s*(?:\[(The reply was cut off by the output limit\.)\]|\((Stopped) by the user\.\)|\((Cut off: [\s\S]*)\)|\(No answer: ([\s\S]*)\))$/.exec(text);
  return m ? { text: text.slice(0, m.index), ended: m[1] ?? m[2] ?? m[3] ?? `Could not reach the model: ${m[4]}` } : { text, ended: '' };
}
// Stopped and cut are no faults: they are said quietly, anything else in red.
export const quietEnding = (ended) => ended === 'Stopped' || /output limit/.test(ended);

// Returns [{ kind: 'text', text }
//         | { kind: 'artifact', id, type, title, lang, content, complete, opening }
//         | { kind: 'board', layout, panels, focus }]   (layout is '' when absent or unknown)
export function parseReply(text) {
  const parts = [];
  const pushText = (t) => { if (t.trim()) parts.push({ kind: 'text', text: t }); };
  let pos = 0;
  let count = 0;
  let wrap = ''; // a fence the model wrapped round its artifacts, until its closing line is found
  const named = new Set(); // ids this reply made up so far, for those the model gave none
  const ownId = (id) => { let out = id; for (let n = 2; named.has(out); n++) out = `${id}-${n}`; named.add(out); return out; };

  while (pos < text.length) {
    const found = nextTag(text, pos);
    const start = found ? found.start : -1;
    const isBoard = start !== -1 && text.startsWith(BOARD, start);
    if (start === -1) {
      const rest = text.slice(pos);
      pushText(rest.slice(0, rest.length - Math.max(partialSuffix(rest, OPEN), partialSuffix(rest, BOARD))));
      break;
    }
    pushText(text.slice(pos, found.textEnd));

    if (isBoard) {
      const end = tagEndAt(text, start);
      if (end === -1) break; // tag still streaming: show nothing yet
      const attrs = parseAttrs(text.slice(start + BOARD.length, end));
      parts.push({
        kind: 'board',
        layout: BOARD_LAYOUTS.includes(attrs.layout) ? attrs.layout : '',
        panels: (attrs.panels || '').split(',').map((s) => s.trim()).filter(Boolean),
        focus: attrs.focus === 'panels' ? 'panels' : 'session',
      });
      pos = end + 1;
      const tail = text.slice(pos).match(/^\s*<\/jarvis-board>/); // optional explicit close
      if (tail) pos += tail[0].length;
      continue;
    }

    const tagEnd = tagEndAt(text, start);
    if (tagEnd === -1) {
      // Opening tag still streaming: show a placeholder card, nothing else.
      parts.push({ kind: 'artifact', id: '', type: 'code', title: '', lang: '', content: '', complete: false, opening: true });
      break;
    }

    if (found.fence) wrap = found.fence;
    const attrs = parseAttrs(text.slice(start + OPEN.length, tagEnd));
    const bodyStart = tagEnd + 1;
    const closeAt = text.indexOf(CLOSE, bodyStart);
    const complete = closeAt !== -1;
    let body = complete ? text.slice(bodyStart, closeAt) : text.slice(bodyStart);
    if (!complete) body = body.slice(0, body.length - partialSuffix(body, CLOSE));

    count += 1;
    const title = attrs.title || 'Untitled';
    parts.push({
      kind: 'artifact',
      id: attrs.id || ownId(slug(attrs.title ?? '') || `artifact-${count}`),
      type: ARTIFACT_TYPES.includes(attrs.type) ? attrs.type : 'code',
      title,
      lang: attrs.lang || '',
      content: unfence(body),
      complete,
      opening: false,
    });
    pos = complete ? closeAt + CLOSE.length : text.length;
    if (complete && wrap) { // between and after the wrapped artifacts: blank lines and comments, then the closing line (maybe still arriving)
      const gap = /^(?:\s|<!--[\s\S]*?-->)*/.exec(text.slice(pos))[0].length;
      const rest = text.slice(pos + gap);
      const closing = new RegExp(`^${wrap[0]}{${wrap.length},}[ \\t]*(?:\\r?\\n|$)`).exec(rest);
      if (closing) { pos += gap + closing[0].length; wrap = ''; }
      else if ([...rest].every((c) => c === wrap[0])) pos = text.length;
      else if (rest.startsWith(OPEN) || OPEN.startsWith(rest)) pos += gap;
      else wrap = '';
    }
  }
  return parts;
}
