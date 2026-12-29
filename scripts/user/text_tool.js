// Text worked on exactly: check and tidy JSON, encode and decode, find patterns, replace, and compare two texts line by line.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const utf8 = (b) => { const t = new TextDecoder('utf-8', { fatal: true }); try { return t.decode(b); } catch { throw new Error('that is not text once decoded'); } };
function where(text, message) { // JSON.parse says "position 17" in most versions, or shows the place
  const at = /position (\d+)/.exec(message); if (!at) return message;
  const before = text.slice(0, Number(at[1])).split('\n'); return `${message.replace(/ \(line.*$/, '')}: line ${before.length}, column ${before.at(-1).length + 1}, near ${JSON.stringify(text.slice(Math.max(0, at[1] - 12), Number(at[1]) + 12))}`;
}
function diff(a, b) { // the longest common lines
  const [x, y] = [a.split(/\r?\n/), b.split(/\r?\n/)]; if (x.length * y.length > 4e6) throw new Error('the texts are too long to compare');
  const t = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < x.length || j < y.length) { if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; } else if (j >= y.length || (i < x.length && t[i + 1][j] >= t[i][j + 1])) out.push(`- ${i + 1}: ${x[i++]}`); else out.push(`+ ${j + 1}: ${y[j++]}`); }
  return { same: !out.length, changes: out.slice(0, 60), ...(out.length > 60 ? { note: `the first 60 of ${out.length}` } : {}) };
}
const TAKE = { emails: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, links: /https?:\/\/[^\s<>"')\]]+/g, numbers: /(?<![\w.])[+-]?\d+(?:[.,]\d+)*(?:e[+-]?\d+)?(?!\w)/gi, dates: /\b\d{4}-\d\d-\d\d\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g };
function main() {
  const text = process.env[`JARVIS_ARG_TEXT`], what = arg('do'), find = process.env[`JARVIS_ARG_FIND`], other = process.env[`JARVIS_ARG_WITH`];
  if (!text) throw new Error('text is needed');
  const words = () => text.normalize('NFC').replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.toLowerCase());
  const plain = (w) => w.normalize('NFD').replace(/\p{M}/gu, '');
  const jobs = {
    json: () => { let v; try { v = JSON.parse(text); } catch (e) { return { valid: false, problem: where(text, e.message) }; } return { valid: true, kind: Array.isArray(v) ? `list of ${v.length}` : v === null ? 'null' : typeof v === 'object' ? `object with ${Object.keys(v).join(', ')}` : typeof v, tidy: JSON.stringify(v, null, 2) }; },
    to_base64: () => Buffer.from(text, 'utf8').toString('base64'), from_base64: () => { const s = text.replace(/\s/g, ''); if (!/^[\w+/-]*={0,2}$/.test(s)) throw new Error('that is not base64'); return utf8(Buffer.from(s, 'base64')); },
    to_url: () => encodeURIComponent(text), from_url: () => decodeURIComponent(text.replace(/\+/g, ' ')),
    to_hex: () => Buffer.from(text, 'utf8').toString('hex'), from_hex: () => { const s = text.replace(/0x|[\s:]/g, ''); if (!/^([\da-f]{2})+$/i.test(s)) throw new Error('that is not hex'); return utf8(Buffer.from(s, 'hex')); },
    upper: () => text.toUpperCase(), lower: () => text.toLowerCase(), title: () => text.toLowerCase().replace(/(^|[\s(-])(\p{L})/gu, (_, a, c) => a + c.toUpperCase()),
    snake: () => words().map(plain).join('_'), kebab: () => words().map(plain).join('-'), camel: () => words().map(plain).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join(''),
    reverse: () => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].map((s) => s.segment).reverse().join(''),
    extract: () => { const re = TAKE[find]; if (!re) throw new Error(`extract needs find: ${Object.keys(TAKE).join(', ')}`); const got = [...text.matchAll(re)].map((m) => (find === 'links' ? m[0].replace(/[.,;:!?]+$/, '') : m[0])); return { count: got.length, found: [...new Set(got)] }; },
    regex: () => { if (!find) throw new Error('regex needs find, the pattern'); let re; try { re = new RegExp(find, 'gmu'); } catch (e) { throw new Error(`the pattern is not valid: ${e.message}`); } const got = [...text.matchAll(re)]; return { count: got.length, matches: got.slice(0, 50).map((m) => ({ at: m.index, text: m[0], ...(m.length > 1 ? { groups: m.slice(1) } : {}) })) }; },
    replace: () => { if (!find || other === undefined) throw new Error('replace needs find and with'); return { times: text.split(find).length - 1, result: text.split(find).join(other) }; },
    diff: () => { if (other === undefined) throw new Error('diff needs with, the second text'); return diff(text, other); },
  };
  if (!Object.hasOwn(jobs, what ?? '')) throw new Error(`do is one of ${Object.keys(jobs).join(', ')}`);
  const out = jobs[what]();
  return typeof out === 'string' ? { result: out } : out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
