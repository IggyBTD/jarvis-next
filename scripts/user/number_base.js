// A whole number in binary, octal, decimal, hexadecimal or any base from 2 to 36, and in two's complement when bits is given.
// Pure: no imports, no files, no network.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const WORDS = { binary: 2, bin: 2, octal: 8, oct: 8, decimal: 10, denary: 10, dec: 10, hexadecimal: 16, hex: 16 };
const PRE = { '0b': 2, '0o': 8, '0x': 16 };
function base(name, fallback) {
  const t = arg(name)?.toLowerCase();
  if (t === undefined) return fallback;
  const b = Object.hasOwn(WORDS, t) ? WORDS[t] : /^\d+$/.test(t) ? Number(t) : NaN;
  if (!(b >= 2 && b <= 36)) throw new Error(`${name} must be binary, octal, decimal, hex or a base from 2 to 36`);
  return b;
}

function main() {
  let text = arg('value')?.replace(/[\s_]/g, '').toLowerCase();
  if (!text) throw new Error('value is needed');
  const minus = text.startsWith('-'); if (/^[+-]/.test(text)) text = text.slice(1);
  let from = base('from', undefined);
  const pre = PRE[text.slice(0, 2)];
  if (pre && (from === undefined || from === pre)) { from = pre; text = text.slice(2); } // 0b1 with from hex stays the hex number 0b1
  from ??= 10;
  if (!text || text.length > 300) throw new Error(text ? 'value is too long' : 'value has no digits');
  if (/[.,]/.test(text)) throw new Error('only whole numbers');
  let n = 0n;
  for (const c of text) { const v = /[0-9a-z]/.test(c) ? parseInt(c, 36) : 99; if (v >= from) throw new Error(`"${c}" is not a digit in base ${from}`); n = n * BigInt(from) + BigInt(v); }
  if (minus) n = -n;
  const to = base('to', undefined), bitsText = arg('bits');
  const out = { value: arg('value'), from, decimal: String(n) };
  if (to) out[`base_${to}`] = n.toString(to).toUpperCase(); else Object.assign(out, { binary: n.toString(2), octal: n.toString(8), hex: n.toString(16).toUpperCase() });
  if (n >= 0n) out.bits_needed = n === 0n ? 1 : n.toString(2).length;
  if (bitsText) {
    const bits = /^\d+$/.test(bitsText) ? Number(bitsText) : 0;
    if (bits < 2 || bits > 128) throw new Error('bits must be a whole number from 2 to 128');
    const size = 1n << BigInt(bits), half = size >> 1n;
    if (n < -half || n >= size) throw new Error(`${n} does not fit in ${bits} bits (signed ${-half} to ${half - 1n}, unsigned 0 to ${size - 1n})`);
    const pattern = (n + size) % size, signed = pattern >= half ? pattern - size : pattern;
    out[`${bits}_bits`] = { pattern: pattern.toString(2).padStart(bits, '0'), hex: pattern.toString(16).toUpperCase().padStart(Math.ceil(bits / 4), '0'), unsigned: String(pattern), signed_twos_complement: String(signed) };
    if (n >= half && from === 10) out.note = `${n} is too large for a signed number of ${bits} bits; as one the pattern means ${signed}`;
  }
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
