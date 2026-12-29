// An IPv4 network from its address and prefix or mask: range, broadcast, hosts, and whether an address is in it.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const read = (t) => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec((t ?? '').trim()); if (!m || m.slice(1).some((x) => +x > 255)) throw new Error(`"${t}" is not an address like 192.168.1.10`); return m.slice(1).reduce((a, x) => a * 256 + +x, 0); };
const say = (n) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');
function main() {
  const [ip, rest] = (arg('address') ?? '').split(/[/\s]+/), given = rest ?? arg('mask');
  if (!given) throw new Error('address needs a prefix or mask, like 192.168.1.10/26');
  let bits = Number(given);
  if (given.includes('.')) { const m = read(given), z = 2 ** 32 - m; bits = 32 - Math.log2(z); if (!Number.isInteger(bits)) throw new Error(`${given} is not a mask`); }
  if (!(Number.isInteger(bits) && bits >= 0 && bits <= 32)) throw new Error('the prefix is a whole number from 0 to 32');
  const n = read(ip), size = 2 ** (32 - bits), net = Math.floor(n / size) * size, last = net + size - 1, out = { network: `${say(net)}/${bits}`, mask: say(2 ** 32 - size), first_host: say(size > 2 ? net + 1 : net), last_host: say(size > 2 ? last - 1 : last), broadcast: size > 2 ? say(last) : 'none', hosts: size > 2 ? size - 2 : size, private: [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]].some(([a, b]) => n >= read(a) && n < read(a) + 2 ** (32 - b)) };
  const split = number('split'); if (split !== undefined) { const b = bits + Math.ceil(Math.log2(split)); if (!(split >= 2) || b > 32) throw new Error('it cannot be split into that many'); const s = 2 ** (32 - b); out.split = { prefix: b, hosts_each: s > 2 ? s - 2 : s, networks: Array.from({ length: Math.min(2 ** (b - bits), 16) }, (_, i) => `${say(net + i * s)}/${b}`) }; }
  if (arg('contains')) { const c = read(arg('contains')); out.contains = c >= net && c <= last; }
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
