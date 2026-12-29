// Which web pages a coding task may fetch without asking in Auto (F1-1). The danger of a fetch is its address: a task that was talked into
// it can write text of the project into it, and whoever runs that site reads it in the site's log. So a fetch goes by itself only where
// nobody else can read the address: official documentation and package sites (policy.json opencode.fetchHosts, exact names), an address the
// person wrote in the task himself, and plain pages of a site he approved in this task. Anything else asks, once per site.
const LONG = 400; // of an address on a listed site
const PLAIN = 120; // of a path on a site approved in this task
const KEYLIKE = /[A-Za-z0-9+/_=]{32,}/; // a run without a dash or a dot: a key or encoded text, not the words of a page's name

const parse = (raw) => { try { return new URL(String(raw ?? '').trim()); } catch { return null; } };
const plain = (u) => !!u && u.protocol === 'https:' && !u.port && !u.username && !u.password && u.hostname.includes('.');

// the addresses in what the person wrote
const written = (text) => String(text ?? '').split(/[\s<>"'`()[\]{}]+/).map((w) => (/^https?:\/\//i.test(w) ? parse(w.replace(/[.,;:!?]+$/, '')) : null)).filter(Boolean);

/** -> why this address needs no question, or null. approved: sites (host names) the person said yes to in this task */
export function quietFetch(raw, { hosts = [], prompt = '', approved = new Set() } = {}) {
  const u = parse(raw);
  if (!plain(u)) return null;
  const host = u.hostname.toLowerCase();
  if (written(prompt).some((w) => w.href.replace(/^http:/, 'https:') === u.href)) return 'you gave this address in the task';
  // an address inside the address can send the request on to another site
  const rest = `${u.pathname}${u.search}`;
  if (/%2f%2f|https?(?::|%3a)|\/\//i.test(rest)) return null;
  if (hosts.includes(host) && u.href.length <= LONG) return 'official documentation or packages';
  if (approved.has(host) && !u.search && u.pathname.length <= PLAIN && !KEYLIKE.test(u.pathname)) return 'you approved this site in this task';
  return null;
}

export const hostOf = (raw) => { const u = parse(raw); return plain(u) ? u.hostname.toLowerCase() : null; };

// Claude Code runs without anybody to ask: its rules name whole sites, so the listed ones and those the person wrote in the task.
export const claudeFetchRules = ({ hosts = [], prompt = '' } = {}) => [...new Set([...hosts, ...written(prompt).filter((u) => /^https?:$/.test(u.protocol)).map((u) => u.hostname.toLowerCase())])].filter((h) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)).map((h) => `WebFetch(domain:${h})`);
