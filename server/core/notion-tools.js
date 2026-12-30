// Notion: search by title, read a page as text, list the rows of a database (search and query are POST by Notion's design and change
// nothing), and notion_write to change pages. Best with an internal connection that reaches only the pages the person picked for it; without
// its insert and update capabilities Notion refuses the changes. Each change goes through the router's approval.
import { AuthError, loadToken } from '../digest/google.js';
import { unknownWhen } from './writes/outcome.js';
import { clip } from '../../shared/util.js';
import { onePart } from '../../shared/doc-text.js';
import { accountPicker, pickOne } from './account-pick.js';

const API = 'https://api.notion.com/v1';
const VERSION = '2026-03-11'; // this one still returns every property of a row; from 2026-12-01 only the title unless asked by name
const TEXT = 5000;

export function tidyNotion(t) {
  if (!/^(ntn|secret)_\w{20,200}$/.test(t)) throw Object.assign(new Error('That is not a Notion token: it starts with ntn_.'), { status: 400 });
  return t;
}

export function createNotion({ token, tokenFile, fetchImpl = fetch, base = API }) {
  return {
    async api(path, body, method = body ? 'POST' : 'GET') {
      let t = token;
      if (!t) { try { t = loadToken(tokenFile)?.token; } catch { /* unreadable */ } }
      if (!t) throw new AuthError('The saved Notion token cannot be read.');
      const asked = fetchImpl(`${base}${path}`, { method, headers: { authorization: `Bearer ${t}`, 'notion-version': VERSION, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      // a search is a POST too: only what makes or changes a page
      const res = await (method === 'PATCH' || (method === 'POST' && path === '/pages') ? asked.catch(unknownWhen('Notion made the change', 'in Notion')) : asked);
      if (res.ok) return res.json();
      if (res.status === 401) throw new AuthError('Notion does not accept this token (wrong or withdrawn).');
      const said = (await res.json().catch(() => ({})))?.message ?? '';
      if (res.status === 403) throw Object.assign(new Error('this connection may not do that. In Notion, open the JARVIS connection, Configuration, and turn on Read, Update and Insert content'), { status: 403 });
      throw Object.assign(new Error(res.status === 429 ? 'Notion asks to wait a moment before more requests.' : `Notion answered ${res.status}${said ? `: ${clip(said, 160)}` : ''}`), { status: res.status });
    },
  };
}
export async function checkNotion({ token }, opts = {}) {
  const n = createNotion({ token, ...opts });
  const me = await n.api('/users/me');
  const some = await n.api('/search', { page_size: 1 });
  // one workspace can have several connections, each with its own pages: the connection says which this is
  return { email: me.bot?.workspace_name || me.name || '', ...(me.id ? { identity: me.id } : {}), note: some.results?.length ? undefined : 'It cannot see any page yet: open the connection in Notion, Content access, and pick some.' };
}

const plain = (rich) => (rich ?? []).map((t) => t.plain_text ?? '').join('');
const titleOf = (o) => plain(o.title ?? Object.values(o.properties ?? {}).find((p) => p?.type === 'title')?.title) || '(untitled)';
// one property of a row, as a person would read it
export function valueOf(p) {
  const v = p?.[p?.type];
  if (v === null || v === undefined) return '';
  switch (p.type) {
    case 'title': case 'rich_text': return plain(v);
    case 'select': case 'status': return v.name ?? '';
    case 'multi_select': return v.map((x) => x.name).join(', ');
    case 'date': return v.end ? `${v.start} to ${v.end}` : v.start ?? '';
    case 'people': return v.map((x) => x.name ?? 'someone').join(', ');
    case 'files': return v.map((x) => x.name).join(', ');
    case 'relation': return v.length ? `${v.length} linked` : '';
    case 'unique_id': return `${v.prefix ? `${v.prefix}-` : ''}${v.number}`;
    case 'formula': return valueOf(v);
    case 'rollup': return v.type === 'array' ? v.array.map(valueOf).join(', ') : valueOf(v);
    case 'created_by': case 'last_edited_by': return v.name ?? '';
    default: return typeof v === 'object' ? '' : v;
  }
}

export function registerNotionTools(router, { accounts, create = createNotion }) {
  const { gather, firstOf } = accountPicker({ service: 'Notion', accounts, clientFor: (a) => create({ tokenFile: a.tokenFile }) });
  const reg = (name, handler) => router.register({ name, handler, available: () => accounts.connected().length > 0 });

  reg('notion_search', ({ account, query, max = 10 }) => gather(account, async (n, who) => {
    const r = await n.api('/search', { ...(query ? { query } : {}), page_size: max, sort: { direction: 'descending', timestamp: 'last_edited_time' } });
    return (r.results ?? []).map((o) => ({ account: who, id: o.id, type: o.object === 'data_source' ? 'database' : 'page', title: titleOf(o), edited: o.last_edited_time }));
  }));

  reg('notion_read', ({ account, id, part = 1, after }) => firstOf(account, async (n, who) => {
    try {
      const page = await n.api(`/pages/${id}`);
      const md = await n.api(`/pages/${id}/markdown?markdown_version=v2`);
      const props = Object.fromEntries(Object.entries(page.properties ?? {}).filter(([, p]) => p.type !== 'title').map(([k, p]) => [k, valueOf(p)]).filter(([, v]) => v !== '').slice(0, 25));
      return { account: who, id, title: titleOf(page), edited: page.last_edited_time, ...(Object.keys(props).length ? { properties: props } : {}), ...onePart(md.markdown ?? '', part, TEXT) };
    } catch (e) {
      if (![400, 404].includes(e.status)) throw e; // not a page: it may be a database
      const db = await n.api(`/data_sources/${id}`);
      const rows = await n.api(`/data_sources/${id}/query`, { page_size: 50, ...(after ? { start_cursor: after } : {}) });
      return { account: who, id, title: titleOf(db), type: 'database', more: !!rows.has_more, ...(rows.has_more && rows.next_cursor ? { after: rows.next_cursor } : {}),
        rows: (rows.results ?? []).map((r) => ({ id: r.id, title: titleOf(r), ...Object.fromEntries(Object.entries(r.properties ?? {}).filter(([, p]) => p.type !== 'title').map(([k, p]) => [k, clip(String(valueOf(p)), 120)]).filter(([, v]) => v !== '').slice(0, 10)) })) };
    }
  }));
}

// ---- changes -----------------------------------------------------------------------------------------------------------------------------
const rich = (s) => (s === '' ? [] : s.match(/[\s\S]{1,2000}/g).map((content) => ({ text: { content } }))); // Notion takes 2000 characters a piece
// a value as a person would write it -> what Notion wants for that type of property; '' clears it
export function propOf(type, value, name = type) {
  const v = value.trim();
  switch (type) {
    case 'title': case 'rich_text': return { [type]: rich(value) };
    case 'number': { const n = Number(v); if (v !== '' && !Number.isFinite(n)) throw new Error(`${name} takes a number`); return { number: v === '' ? null : n }; }
    case 'select': case 'status': return { [type]: v ? { name: v } : null };
    case 'multi_select': return { multi_select: v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => ({ name: x })) };
    case 'date': { const [start, end] = v.split(/\s+to\s+/); return { date: start ? { start, ...(end ? { end } : {}) } : null }; }
    case 'checkbox': return { checkbox: /^(true|yes|1|done|x)$/i.test(v) };
    case 'url': case 'email': case 'phone_number': return { [type]: v || null };
    default: throw new Error(`${name} is of the type ${type}, which JARVIS cannot set`);
  }
}
export const notionTier = (a) => (['create', 'append', 'edit', 'set'].includes(a.do) ? 'T2' : 'T3');
export function registerNotionWrites(router, { accounts, create = createNotion }) {
  const need = (args, ...keys) => { for (const k of keys) if (args[k] === undefined || args[k] === '' || args[k]?.length === 0) throw new Error(`Give ${k} to ${args.do}.`); };
  const NEEDS = { create: ['parent', 'title'], append: ['id', 'text'], edit: ['id', 'find'], set: ['id'], trash: ['id'] };
  const start = async (args) => {
    need(args, ...NEEDS[args.do]);
    const a = pickOne({ service: 'Notion', accounts, account: args.account });
    const n = create({ tokenFile: a.tokenFile });
    const id = args.parent && args.do === 'create' ? args.parent : args.id;
    let on, database = false;
    try { on = await n.api(`/pages/${id}`); } catch (e) {
      if (args.do !== 'create' || ![400, 404].includes(e.status)) throw e;
      on = await n.api(`/data_sources/${id}`); database = true; // a new row
    }
    return { n, id, on, database, account: a.email || a.name };
  };
  // the properties given by name, in the shape the page or database wants
  const props = (args, on) => {
    const out = {}, has = on.properties ?? {};
    for (const { name, value } of args.properties ?? []) {
      const key = Object.keys(has).find((k) => k.toLowerCase() === name.trim().toLowerCase());
      if (!key) throw new Error(`There is no property "${name}". There is: ${Object.keys(has).join(', ') || 'none'}.`);
      out[key] = propOf(has[key].type, value, key);
    }
    if (args.title !== undefined) out[Object.keys(has).find((k) => has[k].type === 'title') ?? 'title'] = propOf('title', args.title);
    return out;
  };
  router.register({ name: 'notion_write', tierOf: notionTier, available: () => accounts.connected().length > 0,
    dryRun: async (args) => {
      const { on, database, account } = await start(args);
      const title = titleOf(on);
      return { account, ...(args.do === 'create' ? { then: `a new ${database ? 'row in the database' : 'page inside'} ${title}` } : { page: title, then: { append: 'text is added at the end', edit: 'one piece of its text changes', set: 'its properties change', trash: 'moved to the trash' }[args.do] }) };
    },
    handler: async (args) => {
      const { n, id, on, database, account } = await start(args);
      const page = args.do === 'create' ? null : titleOf(on);
      const text = (type, how) => n.api(`/pages/${id}/markdown`, { markdown_version: 'v2', type, [type]: how }, 'PATCH');
      if (args.do === 'create') {
        if (!database && args.properties?.length) throw new Error('Only a row of a database has properties.');
        const p = await n.api('/pages', { parent: database ? { data_source_id: id } : { page_id: id }, properties: database ? props(args, on) : { title: propOf('title', args.title) }, ...(args.text ? { markdown: args.text, markdown_version: 'v2' } : {}) });
        return { status: 'Created', account, id: p.id, title: args.title, link: p.url };
      }
      if (args.do === 'append') await text('insert_content', { content: args.text, position: { type: 'end' } });
      // pages inside the page are never deleted by a change of its text
      if (args.do === 'edit') await text('update_content', { content_updates: [{ old_str: args.find, new_str: args.replace ?? '' }], allow_deleting_content: false });
      if (args.do === 'set') { const properties = props(args, on); if (!Object.keys(properties).length) throw new Error('Give properties or a title to set.'); await n.api(`/pages/${id}`, { properties }, 'PATCH'); }
      if (args.do === 'trash') await n.api(`/pages/${id}`, { in_trash: true }, 'PATCH');
      return { status: { append: 'Added text', edit: 'Changed text', set: 'Changed properties', trash: 'Moved to the trash' }[args.do], account, page, link: on.url };
    } });
}
