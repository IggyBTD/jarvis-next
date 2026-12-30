// web_search and web_fetch for the model, run by the server itself (what src-tauri/src/web.rs does for the app without it). A page is
// read only over http and https and only from a public address: each address and every redirect is checked (checkUrl of the browser
// guard), and the connection is made to what the checked lookup returns, so a name cannot point somewhere else in between. The router
// wraps what comes back as untrusted, and it marks the chat like a page of the browser tools (taint.js).
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { checkUrl, isPrivateAddress, lookup as dnsLookup } from '../../sidecars/browser-guard/guard.js';
import { dropBlocks, replaceTags } from '../../shared/markup.js';
import { namedByPerson } from './taint.js';
import { noBlocks } from '../memory/text.js';

const MAX_BODY = 3 * 1024 * 1024;
const MAX_TEXT = 6000; // about 1.7K tokens: the window holds a few pages and the chat
const TIMEOUT = 15_000; // for the whole fetch, redirects and all
const MAX_REDIRECTS = 5;
const HITS = 8;
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) JARVIS';

// IPv4 written as ::a.b.c.d is no public address either
const inside = (a) => isPrivateAddress(a) || (net.isIPv6(a) && /^::(?!ffff:)/i.test(a));

// One request, no redirects followed. The body is cut at MAX_BODY. -> { status, headers, body }
export function send(url, { lookup, signal, headers }) {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, { headers, lookup, signal, agent: false }, (res) => {
      const chunks = [];
      let size = 0;
      const done = () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).subarray(0, MAX_BODY) });
      res.on('data', (c) => { chunks.push(c); size += c.length; if (size >= MAX_BODY) { done(); req.destroy(); } });
      res.on('end', done);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/gi, (all, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()];
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const oneLine = (s, max) => decode(replaceTags(String(s ?? ''), '')).replace(/\s+/g, ' ').trim().slice(0, max);

const DROP = ['script', 'style', 'noscript', 'svg', 'nav', 'header', 'footer', 'template', 'iframe', 'title'];
const CLOSE = Object.fromEntries(DROP.map((n) => [n, new RegExp(`</${n}\\s*>`, 'gi')]));
const COMMENT_END = /-->/g;

// The readable text of a page: scripts, styles, navigation and the like dropped, blocks on their own lines. In one pass each
// (shared/markup.js): the page is somebody else's.
export function htmlToText(html) {
  let s = dropBlocks(html, /<!--/g, () => COMMENT_END, ' ');
  s = dropBlocks(s, new RegExp(`<(${DROP.join('|')})\\b`, 'gi'), (m) => CLOSE[m[1].toLowerCase()], ' ');
  s = s.replace(/<(?=\/?(?:br|p|div|li|h[1-6]|tr|section|article|pre|blockquote)\b)/gi, '\n<');
  return decode(replaceTags(s, '')).replace(/[ \t\r\u00a0]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

export function htmlTitle(html) {
  const open = /<title\b/i.exec(html);
  const from = open ? html.indexOf('>', open.index) + 1 : 0;
  if (!from) return '';
  const close = /<\/title/gi;
  close.lastIndex = from;
  const end = close.exec(html);
  return end ? oneLine(html.slice(from, end.index), 200) : '';
}

// Results from DuckDuckGo's plain HTML page. Its links go through a redirect (/l/?uddg=<address>), which is unwrapped; ads are left out.
export function parseDuckDuckGo(html, limit = HITS) {
  const hits = [];
  let last = null;
  for (const part of html.split(/<a(?=\s)/i)) {
    const end = part.indexOf('>');
    if (end < 0) continue;
    const tag = part.slice(0, end);
    const kind = /\sclass="([^"]*)"/i.exec(tag)?.[1] ?? '';
    const isLink = /\bresult__a\b/.test(kind);
    if (!isLink && !/\bresult__snippet\b/.test(kind)) continue;
    const close = part.search(/<\/a\s*>/i);
    const text = part.slice(end + 1, close < 0 ? end + 1 : close);
    if (!isLink) { if (last && !last.snippet) last.snippet = oneLine(text, 300); continue; }
    if (hits.length >= limit) break;
    let url = decode(/\shref="([^"]*)"/i.exec(tag)?.[1] ?? '');
    const wrapped = url.split('uddg=')[1];
    if (wrapped !== undefined) { try { url = decodeURIComponent(wrapped.split('&')[0]); } catch { url = ''; } }
    last = null;
    if (!/^https?:\/\//i.test(url) || url.length > 2000 || url.includes('duckduckgo.com/y.js')) continue;
    last = { title: oneLine(text, 200), url, snippet: '' };
    hits.push(last);
  }
  return hits;
}

export function parseSearxng(json, limit = HITS) {
  let results;
  try { results = JSON.parse(json).results; } catch { throw new Error('the SearXNG answer is not JSON (is its JSON output on?)'); }
  return (Array.isArray(results) ? results : []).filter((r) => /^https?:\/\//i.test(r?.url ?? '') && r.url.length <= 2000).slice(0, limit)
    .map((r) => ({ title: oneLine(r.title, 200), url: r.url, snippet: oneLine(r.content, 300) }));
}

const textOf = (res) => {
  const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
  const unpack = { gzip: zlib.gunzipSync, deflate: zlib.inflateSync, br: zlib.brotliDecompressSync }[enc];
  const body = unpack ? unpack(res.body, { maxOutputLength: MAX_BODY }) : res.body;
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers['content-type'] ?? '')?.[1];
  try { return new TextDecoder(charset || 'utf-8').decode(body); } catch { return new TextDecoder().decode(body); }
};

// sites: policy.json browser (deny and allow lists, as for the browser). searxng: the owner's own instance, which may be on this
// machine. resolve and request: tests only.
export function createWeb({ sites = {}, searxng = '', resolve = dnsLookup, request = send } = {}) {
  const rules = { allow: sites.allowDomains ?? [], deny: sites.denyDomains ?? [], resolve };
  const check = async (raw) => {
    const c = await checkUrl(raw, rules);
    const host = c.ok ? new URL(raw).hostname.replace(/^\[|\]$/g, '') : '';
    return net.isIP(host) && inside(host) ? { ok: false, reason: 'private and local network addresses are blocked' } : c;
  };
  // the lookup the connection itself uses: all addresses checked, only those connected to
  const lookup = (host, options, done) => {
    Promise.resolve(resolve(host)).then((found) => {
      if (!found.length || found.some((a) => inside(a.address))) throw new Error('the host name points at a private or local address');
      const all = found.map((a) => ({ address: a.address, family: net.isIP(a.address) }));
      if (options?.all) done(null, all); else done(null, all[0].address, all[0].family);
    }).catch((e) => done(e));
  };
  const headers = { 'user-agent': AGENT, accept: 'text/html,application/xhtml+xml,text/*;q=0.9,*/*;q=0.5', 'accept-encoding': 'identity' };
  const within = (signal) => AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]);

  // a public page, redirects followed and checked one by one. -> { url, res }
  async function get(raw, signal) {
    const stop = within(signal);
    let url = String(raw).trim();
    for (let hop = 0; ; hop++) {
      const ok = await check(url);
      if (!ok.ok) throw new Error(ok.reason);
      const res = await request(new URL(url), { lookup, signal: stop, headers });
      if (res.status >= 300 && res.status < 400 && res.headers.location) {
        if (hop >= MAX_REDIRECTS) throw new Error('too many redirects');
        url = new URL(res.headers.location, url).href;
        continue;
      }
      if (res.status < 200 || res.status >= 300) throw new Error(`the site answered ${res.status}`);
      return { url, res };
    }
  }

  return {
    check,
    async search(query, { signal } = {}) {
      const q = String(query).trim();
      if (!q || q.length > 400) throw new Error('the query must be 1 to 400 characters');
      if (searxng.trim()) {
        const url = new URL(`${searxng.trim().replace(/\/+$/, '')}/search`);
        url.search = new URLSearchParams({ q, format: 'json' }).toString();
        const res = await request(url, { signal: within(signal), headers }); // the owner's own address: no guard, and no redirect is followed
        if (res.status !== 200) throw new Error(`SearXNG answered ${res.status}`);
        return parseSearxng(textOf(res));
      }
      const url = new URL('https://html.duckduckgo.com/html/');
      url.searchParams.set('q', q);
      const html = textOf((await get(url.href, signal)).res);
      const hits = parseDuckDuckGo(html);
      if (!hits.length && !html.includes('No results')) throw new Error('the search page came back without results (DuckDuckGo may be refusing automated searches; a SearXNG address in config/web.json avoids that)');
      return hits;
    },
    // the readable text of a page, MAX_TEXT characters from `start`
    async fetch(raw, { start = 0, signal } = {}) {
      const { url, res } = await get(raw, signal);
      const kind = String(res.headers['content-type'] ?? '').toLowerCase();
      const body = textOf(res);
      const html = kind.includes('html') || (!kind && body.trimStart().startsWith('<'));
      if (!html && !/^text\/|json|xml/.test(kind)) throw new Error(`not a text page (${kind || 'no type'}); PDFs and files are not read here`);
      const text = [...(html ? htmlToText(body) : body)]; // by characters, so no pair is cut in half
      const from = Math.min(start, text.length);
      return { url, title: html ? htmlTitle(body) : '', start: from, total: text.length, text: text.slice(from, from + MAX_TEXT).join('') };
    },
  };
}

const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
const listed = (d) => (d?.results ? (d.results.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`).join('\n') || 'No results.') : JSON.stringify(d));
const paged = (d) => {
  if (typeof d?.text !== 'string') return JSON.stringify(d);
  const end = d.start + [...d.text].length;
  return `${d.url}\n${d.title}\n\n${d.text}${end < d.total ? `\n[more: characters ${end} of ${d.total}; continue with start ${end}]` : ''}`;
};

// Names, parameters and tier are in config/server/actions.json.
export function registerWebTools(router, web) {
  const chats = new WeakMap(); // conversation -> the addresses its searches listed (and where those led): no question for these
  const found = (conv) => chats.get(conv) ?? null;
  const note = (conv, urls) => { if (conv) { const set = chats.get(conv) ?? new Set(); for (const u of urls) set.add(u); chats.set(conv, set); } };

  router.register({
    name: 'web_search', category: 'web', found, render: listed,
    async handler({ query }, ctx) {
      try {
        const results = await web.search(query, { signal: ctx.signal });
        note(ctx.conversation, results.map((h) => h.url));
        return { query, results };
      } catch (e) { return { error: e.message }; }
    },
  });
  router.register({
    name: 'web_fetch', category: 'web', found, render: paged,
    async handler({ url, start = 0 }, ctx) {
      const address = url.trim();
      const said = (ctx.conversation?.messages ?? []).filter((m) => m.role === 'user').slice(-3).map((m) => noBlocks(m.content)).join('\n');
      const known = found(ctx.conversation)?.has(address) || namedByPerson(address, said);
      // in a chat that read outside content the router has asked already; in a clean one an address that could carry data asks, as in the browser
      if (!known && !ctx.tainted) {
        const c = await web.check(address);
        if (c.ok && c.ask) {
          const answer = await ctx.escalate({ action: 'web_fetch', args: { url: address, reason: c.ask }, tier: 'T2', summary: `Read an unusual address: ${address}` });
          if (!answer.approved) return { error: `The user did not approve (${answer.decision}). Do not retry it.` };
        }
      }
      try {
        const page = await web.fetch(address, { start, signal: ctx.signal });
        if (known) note(ctx.conversation, [page.url]);
        return page;
      } catch (e) { return { error: e.message }; }
    },
  });
}
