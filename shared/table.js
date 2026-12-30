// Tables from CSV, Excel or JSON, and questions to them answered by code: which rows, grouped how, added up to what. The model names columns
// and conditions; it never does the sums. Pure: no I/O. The one place it can be wrong is how a file writes numbers and dates (1.234 or 12/01/2026),
// so that is decided for a whole column at once and said in the answer when the column alone cannot tell.

const plain = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function parseCsv(text) {
  const src = text.replace(/^\ufeff/, ''), told = /^sep=(.)\r?\n/i.exec(src), body = told ? src.slice(told[0].length) : src;
  const sample = body.slice(0, 20_000).replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 40);
  // the separator that cuts the most lines into the same number of cells
  const score = (d) => { const n = sample.map((l) => l.split(d).length - 1), most = Math.max(...n.filter((x) => x).map((x) => n.filter((y) => y === x).length * 100 + x), 0); return most; };
  const sep = told?.[1] ?? [';', '\t', ',', '|'].map((d) => [d, score(d)]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) { if (c !== '"') cell += c; else if (body[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else if (c === '"' && !cell.trim()) { cell = ''; quoted = true; } else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && body[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return { rows, comma: sep === ';' }; // files with ; come from places that write 1,5
}

const BARE = /^[+-]?(?:\d[\d.,'\s\u00a0\u202f]*|\.\d+)(?:e[+-]?\d+)?$/i;
const strip = (t) => { let s = t.trim().replace(/[−–]/g, '-'), sign = 1; if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); } const percent = /%\s*$/.test(s); s = s.replace(/%\s*$/, '').replace(/^([+-]?)\s*(?:[€$£¥]|EUR|USD|GBP|CHF)\s*([+-]?)/i, '$1$2').replace(/(?:[€$£¥]|EUR|USD|GBP|CHF)$/i, '').trim(); if (/^[^-].*-$/.test(s)) { sign = -1; s = s.slice(0, -1); } return { s, sign, percent }; };
// Whether a column writes the decimals with a comma: true, false, or null when nothing in it tells.
function decimalComma(texts) {
  let sure = null, only = null;
  for (const t of texts) {
    const d = t.lastIndexOf('.'), c = t.lastIndexOf(',');
    if (d >= 0 && c >= 0) { sure = c > d; break; }
    const k = c >= 0 ? ',' : d >= 0 ? '.' : null; if (!k) continue;
    const parts = t.replace(/^[+-]/, '').split(k);
    if (parts.length > 2) { sure = k !== ','; break; } // 1.234.567: the dots group, so a comma would be the decimal one
    if (parts[1].length !== 3 || parts[0].length > 3 || parts[0] === '' || /^0\d*$/.test(parts[0])) { sure = k === ','; break; }
    only = k; // 1.234 alone: one thousand or one and a bit
  }
  return { sure, only };
}
const dateOf = (t) => {
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]+(\d{1,2}:\d{2}(?::\d{2})?).*)?$/.exec(t); if (m) return { y: +m[1], a: +m[2], b: +m[3], iso: true, time: m[4] };
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[T ,]+(\d{1,2}:\d{2}(?::\d{2})?).*)?$/.exec(t); return m ? { y: m[3].length === 2 ? 2000 + +m[3] : +m[3], a: +m[1], b: +m[2], iso: false, time: m[4] } : null;
};
const two = (n) => String(n).padStart(2, '0');

/**
 * rows: arrays of texts. typed: numbers are already written the way a program writes them (Excel, JSON).
 * @returns {{ columns: { name, type: 'number' | 'date' | 'text', filled: number }[], data: (number | string | null)[][], headerRow, notes: string[] }}
 */
export function makeTable(rows, { comma = false, typed = false } = {}) {
  const filled = rows.map((r) => r.filter((c) => String(c ?? '').trim()).length), body = filled.slice(0, 60).filter((n) => n), usual = body.length ? [...body].sort((a, b) => a - b)[Math.floor(body.length / 2)] : 0;
  if (!usual) throw new Error('the table is empty');
  const isNumber = (c) => { const { s } = strip(String(c)); return BARE.test(s) && /\d/.test(s); };
  // the names stand in the first full row without a number in it; a bank puts its own lines above
  const head = rows.slice(0, 40).findIndex((r, i) => filled[i] >= Math.max(1, Math.ceil(usual * 0.7)) && r.every((c) => !isNumber(c ?? '') && !dateOf(String(c ?? '').trim()))), named = head >= 0 && filled.some((n, i) => i > head && n);
  const below = rows.slice(named ? head + 1 : 0).filter((r) => r.some((c) => String(c ?? '').trim())), width = Math.min(200, below.reduce((n, r) => Math.max(n, r.length), named ? rows[head].length : 0)), used = new Map(), notes = [];
  const names = Array.from({ length: width }, (_, i) => { const n = String((named && rows[head][i]) || `column ${i + 1}`).replace(/\s+/g, ' ').trim(), k = (used.get(plain(n)) ?? 0) + 1; used.set(plain(n), k); return k > 1 ? `${n} (${k})` : n; });
  const cols = names.map((name, i) => {
    const raw = below.map((r) => String(r[i] ?? '').trim()), have = raw.filter((c) => c && !/^(?:-|n\/?a|null|none)$/i.test(c)), empty = (c) => !c || /^(?:-|n\/?a|null|none)$/i.test(c);
    if (!have.length) return { name, type: 'text', filled: 0, values: raw.map(() => null) };
    const dates = have.map(dateOf);
    if (dates.every(Boolean)) {
      const loose = dates.filter((d) => !d.iso), monthFirst = loose.some((d) => d.b > 12) && !loose.some((d) => d.a > 12);
      const show = (t) => { const d = dateOf(t), [m, day] = d.iso || monthFirst ? [d.a, d.b] : [d.b, d.a]; return m >= 1 && m <= 12 && day >= 1 && day <= 31 ? `${d.y}-${two(m)}-${two(day)}${d.time && !/^0?0:00(:00)?$/.test(d.time) ? ` ${d.time.padStart(d.time.indexOf(':') === 1 ? d.time.length + 1 : 0, '0')}` : ''}` : null; };
      const values = raw.map((c) => (empty(c) ? null : show(c)));
      if (values.filter((v) => v).length === have.length) { if (loose.length && !loose.some((d) => d.a > 12 || d.b > 12)) notes.push(`${name}: dates were read as day/month/year`); return { name, type: 'date', filled: have.length, values }; }
    }
    const bits = have.map(strip), good = bits.filter((b) => BARE.test(b.s)).length;
    // a code with a leading zero (postcode, phone) is a name and not an amount
    if (good === have.length && !have.some((c) => /^0\d+$/.test(c) || /^\+?\d{16,}$/.test(c))) {
      const { sure, only } = typed ? { sure: false, only: null } : decimalComma(bits.map((b) => b.s)), withComma = sure ?? comma;
      if (sure === null && only) notes.push(`${name}: ${bits.find((b) => b.s.includes(only)).s} was read as ${withComma === (only === ',') ? 'a number with decimals' : 'thousands'}`);
      const read = (c) => { const { s, sign, percent } = strip(c), n = Number((withComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')).replace(/['\s\u00a0\u202f]/g, '')); return Number.isFinite(n) ? (n * sign) / (percent && typed ? 100 : 1) : null; };
      return { name, type: 'number', filled: have.length, values: raw.map((c) => (empty(c) ? null : read(c))) };
    }
    if (good > have.length * 0.5 && good < have.length) notes.push(`${name}: ${good} of ${have.length} are numbers, the rest is text (${JSON.stringify(have.find((c) => !BARE.test(strip(c).s)).slice(0, 30))}), so it is text`);
    return { name, type: 'text', filled: have.length, values: raw.map((c) => c || null) };
  }).filter((c, i) => c.filled || (named && String(rows[head][i] ?? '').trim()));
  return { columns: cols.map(({ values: _, ...c }) => c), data: below.map((_, r) => cols.map((c) => c.values[r])), headerRow: named ? head + 1 : null, notes };
}

// ---- questions -------------------------------------------------------------------------------------------------------------------
const exact = (list) => { // sums of money must not end in 0.30000000000000004
  // no Math.max(...list): a column can have more rows than a call takes arguments
  const most = Math.min(12, list.reduce((n, v) => { const t = String(v); return Math.max(n, /e-(\d+)$/.test(t) ? 13 : (t.split('.')[1] ?? '').length); }, 0)); let sum = 0, lost = 0;
  for (const v of list) { const t = sum + v; lost += Math.abs(sum) >= Math.abs(v) ? sum - t + v : v - t + sum; sum = t; } return Number((sum + lost).toFixed(most > 12 ? 12 : most));
};
const tidy = (v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(12)) : v);
const CALC = { sum: 'sum', total: 'sum', average: 'average', avg: 'average', mean: 'average', count: 'count', min: 'min', minimum: 'min', lowest: 'min', max: 'max', maximum: 'max', highest: 'max', median: 'median', different: 'different', distinct: 'different', unique: 'different' };
const PART = { year: [0, 4], month: [0, 7], day: [0, 10] };

export function queryTable(table, { where = '', group_by: groupBy = '', calc = '', sort = '', columns = '', limit = 20 } = {}) {
  const { columns: cols, data } = table, known = cols.map((c, i) => [plain(c.name), i]).sort((a, b) => b[0].length - a[0].length);
  const find = (name) => { const n = plain(name).replace(/^["'`[]|["'`\]]$/g, ''), hit = known.find(([k]) => k === n) ?? (() => { const part = known.filter(([k]) => n.length > 2 && k.includes(n)); return part.length === 1 ? part[0] : null; })(); if (!hit) throw new Error(`there is no column "${String(name).trim()}". Columns: ${cols.map((c) => c.name).join(', ')}`); return hit[1]; };
  const list = (t) => String(t ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);

  function condition(text) {
    // the name first, so that "Price in EUR > 5" is not read as Price, in, EUR
    const t = text.normalize('NFC').replace(/\s+/g, ' ').trim(), quoted = t.replace(/^["'`[]/, ''), low = plain(quoted), lead = low.length === quoted.length ? known.find(([k]) => low.startsWith(k) && /^["'`\]]?\s*(?:[<>=!]|is\b|in\b|not\b|does\b|contains\b|starts\b)/i.test(quoted.slice(k.length))) : null;
    const rest = lead ? `x${quoted.slice(lead[0].length).replace(/^["'`\]]/, '').replace(/^(?=[a-z])/i, ' ')}` : t;
    const m = /^(.+?)\s*(<=|>=|!=|<>|==|=|<|>|\bis not empty\b|\bis empty\b|\bdoes not contain\b|\bnot contains\b|\bcontains\b|\bstarts with\b|\bis not\b|\bis\b|\bin\b)\s*(.*)$/is.exec(rest);
    if (!m) throw new Error(`cannot read the condition "${text.trim()}": write it like Amount > 100, Category = Food, Name contains ana, Date >= 2026-01-01`);
    const i = lead ? lead[1] : find(m[1]), type = cols[i].type, op = m[2].toLowerCase().replace(/^(?:==|is)$/, '=').replace(/^(?:<>|is not)$/, '!='), raw = m[3].trim().replace(/^(["'])(.*)\1$/, '$2');
    if (/empty/.test(op)) return (r) => (r[i] === null) === (op === 'is empty');
    if (!raw) throw new Error(`the condition "${text.trim()}" ends too early`);
    if (/contain/.test(op)) return (r) => plain(r[i] ?? '').includes(plain(raw)) === !/not/.test(op);
    if (op === 'starts with') return (r) => plain(r[i] ?? '').startsWith(plain(raw));
    if (op === 'in') { const all = raw.replace(/^\(|\)$/g, '').split(/[|,]/).map((x) => plain(x.trim().replace(/^(["'])(.*)\1$/, '$2'))); return (r) => r[i] !== null && all.includes(plain(r[i])); }
    let want = raw;
    if (type === 'number') { want = Number(raw.replace(/[€$£%\s]/g, '')); if (!Number.isFinite(want)) throw new Error(`${cols[i].name} holds numbers, and "${raw}" is not one (write 1234.5)`); }
    if (type === 'date' && !/^\d{4}(?:-\d\d(?:-\d\d(?: \d\d:\d\d.*)?)?)?$/.test(raw)) throw new Error(`${cols[i].name} holds dates: write 2026, 2026-12 or 2026-12-31`);
    const compare = (v) => (type === 'number' ? v - want : type === 'date' ? order.compare(v.slice(0, want.length), want) : op === '=' || op === '!=' ? (plain(v) === plain(want) ? 0 : 1) : order.compare(v, want)); // a month covers all its days
    const test = { '=': (c) => c === 0, '!=': (c) => c !== 0, '<': (c) => c < 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '>=': (c) => c >= 0 }[op];
    return (r) => (r[i] === null ? op === '!=' : test(compare(r[i])));
  }
  // "and" and "or" only count outside quotes and before a new condition; or binds weaker, as everywhere
  const cut = (t, word) => { const out = []; let at = 0, quote = null; for (let i = 0; i < t.length; i++) { if (quote) { if (t[i] === quote) quote = null; } else if (t[i] === '"') quote = '"'; else { const m = word.exec(t.slice(i)); if (m && i > at) { out.push(t.slice(at, i)); i += m[0].length - 1; at = i + 1; } } } return [...out, t.slice(at)].filter((x) => x.trim()); };
  const any = cut(String(where ?? ''), /^\s+or\s+/i).map((part) => cut(part, /^(?:\s+and\s+|\s*;\s*)/i).map(condition));
  const rows = any.length ? data.filter((r) => any.some((all) => all.every((f) => f(r)))) : data;

  const keys = list(groupBy).map((t) => { const m = /^(year|month|day)(?: of)? (.+)$/i.exec(t), whole = known.find(([k]) => k === plain(t)); if (!m || whole) { const i = find(t); return { name: cols[i].name, of: (r) => r[i] ?? '(empty)' }; } const i = find(m[2]); if (cols[i].type !== 'date') throw new Error(`${cols[i].name} does not hold dates`); return { name: `${m[1].toLowerCase()} of ${cols[i].name}`, of: (r) => r[i]?.slice(...PART[m[1].toLowerCase()]) ?? '(empty)' }; });
  const sums = list(calc || (keys.length ? 'count' : '')).map((t) => {
    const m = /^(\w+)(?:\s+of)?(?:\s*\(\s*(.*?)\s*\)|\s+(.+))?$/.exec(t), what = CALC[m?.[1].toLowerCase()], name = m?.[2] || m?.[3]; if (!what) throw new Error(`cannot read "${t}" in calc: write sum Amount, average Price, count, min, max, median or different Name`);
    if (!name || name === '*') { if (what !== 'count') throw new Error(`${what} of what? Write ${what} and a column`); return { name: 'count', of: (l) => l.length }; }
    const i = find(name), { type } = cols[i]; if (['sum', 'average', 'median'].includes(what) && type !== 'number') throw new Error(`${cols[i].name} holds ${type === 'date' ? 'dates' : 'text'}, so it has no ${what}`);
    return { name: `${what} ${cols[i].name}`, of(l) { const v = l.map((r) => r[i]).filter((x) => x !== null); if (what === 'count') return v.length; if (what === 'different') return new Set(v.map(plain)).size; if (!v.length) return null; if (what === 'sum') return exact(v); if (what === 'average') return tidy(exact(v) / v.length); const s = [...v].sort(type === 'number' ? (a, b) => a - b : order.compare); return what === 'min' ? s[0] : what === 'max' ? s.at(-1) : tidy((s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2); } };
  });
  let names, out;
  if (sums.length) {
    const groups = new Map(); if (!keys.length) groups.set('', { keys: [], rows });
    if (keys.length) for (const r of rows) { const k = keys.map((x) => x.of(r)), id = JSON.stringify(k.map(plain)); if (!groups.has(id)) groups.set(id, { keys: k, rows: [] }); groups.get(id).rows.push(r); }
    names = [...keys.map((k) => k.name), ...sums.map((s) => s.name)]; out = [...groups.values()].map((g) => [...g.keys, ...sums.map((s) => s.of(g.rows))]);
    if (keys.length && !sort) out.sort((a, b) => order.compare(String(a[0]), String(b[0])));
  } else { names = cols.map((c) => c.name); out = rows; }
  const pick = (t) => { const n = plain(t), i = names.findIndex((x) => plain(x) === n); if (i >= 0) return i; const part = names.map((x, k) => [plain(x), k]).filter(([x]) => x.includes(n)); if (part.length === 1) return part[0][1]; throw new Error(`cannot sort or show by "${t}". There is: ${names.join(', ')}`); };
  if (sort) { const by = list(sort).map((t) => { const m = /^(.*?)(?:\s+(asc|desc|ascending|descending))?$/i.exec(t); return { i: pick(m[1]), down: /^desc/i.test(m[2] ?? '') }; }); out = [...out].sort((a, b) => { for (const { i, down } of by) { const [x, y] = [a[i], b[i]]; if (x === y) continue; if (x === null) return 1; if (y === null) return -1; const c = typeof x === 'number' && typeof y === 'number' ? x - y : order.compare(String(x), String(y)); if (c) return down ? -c : c; } return 0; }); }
  if (!sums.length && columns) { const show = list(columns).map(pick); names = show.map((i) => names[i]); out = out.map((r) => show.map((i) => r[i])); }
  return { rows_in_table: data.length, rows_that_fit: rows.length, columns: names, rows: out.slice(0, limit).map((r) => r.map(tidy)), ...(out.length > limit ? { shown: `${limit} of ${out.length}` } : {}) };
}

export function overview(table) {
  return { rows_in_table: table.data.length, columns: table.columns.map((c, i) => { const v = table.data.map((r) => r[i]).filter((x) => x !== null), out = { name: c.name, type: c.type }; if (v.length < table.data.length) out.empty = table.data.length - v.length; if (c.type === 'text') { const d = new Map(); for (const x of v) d.set(plain(x), x); out.different = d.size; if (d.size <= 8) out.values = [...d.values()].map((x) => x.slice(0, 40)); } else if (v.length) { const s = [...v].sort(c.type === 'number' ? (a, b) => a - b : order.compare); out.from = s[0]; out.to = s.at(-1); } return out; }), first_rows: table.data.slice(0, 3).map((r) => r.map((x) => (typeof x === 'string' ? x.slice(0, 80) : x))) };
}
