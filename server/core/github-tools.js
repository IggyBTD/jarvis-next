// GitHub: repositories, issues, pull requests and files, with a fine-grained token (the page links to a form that has the permissions filled
// in; a token for reading only works too, and GitHub then refuses the changes). The github_*_write and github_pull_request tools change
// things: each goes through the router's approval, and what removes something, merges, or sets what runs on GitHub's machines is T3.
import { AuthError, loadToken } from '../digest/google.js';
import { unknownWhen } from './writes/outcome.js';
import { clip } from '../../shared/util.js';
import { accountPicker, pickOne, cut } from './account-pick.js';

const API = 'https://api.github.com';
const TEXT = 5000;
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

export function tidyGithub(t) {
  if (/^gh[pousr]_/.test(t)) throw Object.assign(new Error('That is a classic token, which reaches everything in the account. Make a fine-grained one (it starts with github_pat_).'), { status: 400 });
  if (!/^github_pat_\w{20,300}$/.test(t)) throw Object.assign(new Error('That is not a GitHub fine-grained token: it starts with github_pat_.'), { status: 400 });
  return t;
}

export function createGithub({ token, tokenFile, fetchImpl = fetch, base = API }) {
  return {
    async api(path, { method = 'GET', body } = {}) {
      let t = token;
      if (!t) { try { t = loadToken(tokenFile)?.token; } catch { /* unreadable */ } }
      if (!t) throw new AuthError('The saved GitHub token cannot be read.');
      const asked = fetchImpl(`${base}${path}`, { method, headers: { authorization: `Bearer ${t}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'jarvis', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      const res = await (method === 'GET' ? asked : asked.catch(unknownWhen('GitHub made the change', 'on GitHub')));
      if (res.ok) return res.status === 204 ? null : res.json();
      if (res.status === 401) throw new AuthError('GitHub does not accept this token (wrong, deleted or past its end date).');
      const said = (await res.json().catch(() => ({})))?.message ?? '';
      if (res.status === 429 || (res.status === 403 && /rate limit/i.test(said))) throw new Error('GitHub asks to wait a while before more requests.');
      throw Object.assign(new Error(res.status === 403 ? (method === 'GET' ? `this token may not read that (${clip(said, 120)})` : `this token may not change that (${clip(said, 120)}). On GitHub, under Settings, Developer settings, Fine-grained tokens, the user can edit the JARVIS token and set Contents, Issues and Pull requests to Read and write`) : `GitHub answered ${res.status}${said ? `: ${clip(said, 160)}` : ''}`), { status: res.status });
    },
  };
}
export async function checkGithub({ token }, opts = {}) {
  const me = await createGithub({ token, ...opts }).api('/user');
  return { email: me.login };
}

export function registerGithubTools(router, { accounts, create = createGithub }) {
  const { gather, firstOf } = accountPicker({ service: 'GitHub', accounts, clientFor: (a) => create({ tokenFile: a.tokenFile }) });
  const reg = (name, handler) => router.register({ name, handler, available: () => accounts.connected().length > 0 });

  reg('github_repos', ({ account, query, max = 20 }) => gather(account, async (g, who) => {
    // ponytail: the 100 repositories pushed to last; page through if someone has more
    const all = await g.api('/user/repos?sort=pushed&per_page=100');
    const w = query?.toLowerCase();
    const hit = all.filter((r) => !w || `${r.full_name} ${r.description ?? ''}`.toLowerCase().includes(w));
    return cut(hit.slice(0, max).map((r) => ({ account: who, repo: r.full_name, description: clip(r.description ?? '', 160), private: r.private, language: r.language, pushed: r.pushed_at, openIssues: r.open_issues_count })), hit.length > max || all.length === 100);
  }));

  reg('github_search', ({ account, query = 'is:open involves:@me', max = 10 }) => gather(account, async (g, who) => {
    // GitHub wants to be told which of the two it should look for, so without a word on it both are asked
    const asks = /\bis:(issue|pr|pull-request)\b|\btype:(issue|pr)\b/.test(query) ? [query] : [`${query} is:issue`, `${query} is:pull-request`];
    const found = (await Promise.all(asks.map((q) => g.api(`/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=${max}`)))).flatMap((r) => r.items ?? []);
    return found.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, max)
      .map((i) => ({ account: who, repo: i.repository_url?.split('/repos/')[1] ?? '', number: i.number, type: i.pull_request ? 'pull request' : 'issue', state: i.state, title: i.title, by: i.user?.login, updated: i.updated_at, comments: i.comments, labels: (i.labels ?? []).map((l) => l.name) }));
  }));

  reg('github_read_issue', ({ account, repo, number }) => firstOf(account, async (g, who) => {
    const at = `/repos/${enc(repo)}/issues/${number}`;
    const i = await g.api(at);
    // the last page may hold only one or two: the one before it fills the ten
    const pages = Math.ceil(i.comments / 10);
    const last = i.comments ? (await Promise.all([pages - 1, pages].filter((n) => n > 0).map((n) => g.api(`${at}/comments?per_page=10&page=${n}`)))).flat().slice(-10) : [];
    return { account: who, repo, number, type: i.pull_request ? 'pull request' : 'issue', state: i.state, title: i.title, by: i.user?.login, created: i.created_at, labels: (i.labels ?? []).map((l) => l.name), text: clip(i.body ?? '', TEXT),
      comments: i.comments, lastComments: last.map((c) => ({ by: c.user?.login, at: c.created_at, text: clip(c.body ?? '', 700) })) };
  }));

  reg('github_read_file', ({ account, repo, path = '', ref }) => firstOf(account, async (g, who) => {
    if (path.split('/').some((s) => s === '..' || s === '.')) throw new Error('the path must be inside the repository');
    const f = await g.api(`/repos/${enc(repo)}/contents/${enc(path.replace(/^\/+|\/+$/g, ''))}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`);
    if (Array.isArray(f)) return { account: who, repo, folder: path || '/', entries: f.slice(0, 200).map((x) => (x.type === 'dir' ? `${x.name}/` : x.name)) };
    const raw = f.encoding === 'base64' ? Buffer.from(f.content ?? '', 'base64') : null;
    if (!raw?.length || raw.includes(0)) return { account: who, repo, path: f.path, size: f.size, note: 'Not a text file, or too large to read here.' };
    return { account: who, repo, path: f.path, size: f.size, text: clip(raw.toString('utf8'), TEXT) };
  }));
}

// ---- changes -----------------------------------------------------------------------------------------------------------------------------
export const githubTiers = {
  github_issue_write: () => 'T2',
  // a workflow file is code that GitHub runs with the repository's secrets
  github_file_write: (a) => (a.do === 'write' && !/(^|\/)\.github\/(workflows|actions)(\/|$)/i.test(String(a.path).split('/').filter((s) => s && s !== '.').join('/')) ? 'T2' : 'T3'),
  github_pull_request: (a) => (['create', 'edit'].includes(a.do) ? 'T2' : 'T3'),
};
export function registerGithubWrites(router, { accounts, create = createGithub }) {
  const one = (account) => { const a = pickOne({ service: 'GitHub', accounts, account }); return { g: create({ tokenFile: a.tokenFile }), account: a.email || a.name }; };
  const reg = (name, dryRun, handler) => router.register({ name, tierOf: githubTiers[name], dryRun, handler, available: () => accounts.connected().length > 0 });
  const need = (args, ...keys) => { for (const k of keys) if (args[k] === undefined || args[k] === '') throw new Error(`Give ${k} to ${args.do}.`); };
  const some = (args, keys) => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  // What the card showed, by the call it is about (the router gives the same arguments to the preview and to the change): the yes is for
  // that file and that head of a pull request, not for what is there by the time of the click.
  const shown = new WeakMap();

  reg('github_issue_write', async (args) => {
    const { g, account } = one(args.account);
    if (args.do === 'create') return { account, then: `a new issue in ${args.repo}` };
    need(args, 'number');
    const i = await g.api(`/repos/${enc(args.repo)}/issues/${args.number}`);
    return { account, [i.pull_request ? 'pullRequest' : 'issue']: `${i.title} (by ${i.user?.login}, ${i.state})` };
  }, async (args) => {
    const { g, account } = one(args.account);
    const at = `/repos/${enc(args.repo)}/issues`;
    if (args.do === 'create') { need(args, 'title'); const i = await g.api(at, { method: 'POST', body: some(args, ['title', 'body', 'labels', 'assignees']) }); return { status: 'Created', account, number: i.number, link: i.html_url }; }
    need(args, 'number');
    if (args.do === 'comment') { need(args, 'body'); const c = await g.api(`${at}/${args.number}/comments`, { method: 'POST', body: { body: args.body } }); return { status: 'Comment added', account, link: c.html_url }; }
    const body = args.do === 'edit' ? some(args, ['title', 'body', 'labels', 'assignees']) : { state: args.do === 'close' ? 'closed' : 'open' };
    if (!Object.keys(body).length) throw new Error('Nothing to change was given.');
    const i = await g.api(`${at}/${args.number}`, { method: 'PATCH', body });
    return { status: { edit: 'Changed', close: 'Closed', reopen: 'Reopened' }[args.do], account, link: i.html_url };
  });

  // What the change would be, worked out from the file as it is now: used for the card and again for the change itself.
  async function plan(args) {
    const { g, account } = one(args.account);
    const path = args.path.replace(/^\/+|\/+$/g, '');
    if (!path || path.split('/').some((s) => s === '..' || s === '.')) throw new Error('the path must be a file inside the repository');
    const at = `/repos/${enc(args.repo)}`;
    const main = (await g.api(at)).default_branch;
    const branch = args.branch ?? main;
    const missing = (e) => { if (e.status === 404) return null; throw e; };
    const known = branch === main ? true : !!(await g.api(`${at}/git/ref/heads/${enc(branch)}`).catch(missing));
    const f = await g.api(`${at}/contents/${enc(path)}?ref=${encodeURIComponent(known ? branch : main)}`).catch(missing);
    if (Array.isArray(f)) throw new Error('that is a folder, not a file');
    let text = args.content;
    if (args.do === 'delete') { if (!f) throw new Error('there is no such file'); } else if (args.find !== undefined) {
      if (!f || f.encoding !== 'base64') throw new Error(f ? 'the file is too large to change here' : 'there is no such file to change');
      const now = Buffer.from(f.content, 'base64');
      if (now.includes(0) || !Buffer.from(now.toString('utf8')).equals(now)) throw new Error('that is not a text file');
      // the model writes plain line ends; a file with Windows ones keeps them
      const eol = (s) => (now.includes('\r\n') ? s.replace(/\r?\n/g, '\r\n') : s);
      const parts = now.toString('utf8').split(eol(args.find));
      if (parts.length !== 2) throw new Error(parts.length === 1 ? 'the text in find is not in the file' : `the text in find is in the file ${parts.length - 1} times: give more of the text around it`);
      text = parts.join(eol(args.replace ?? ''));
    } else if (text === undefined) throw new Error('Give content for the whole file, or find and replace to change part of it.');
    return { g, account, at, path, branch, main, known, f, text };
  }
  reg('github_file_write', async (args) => {
    const { account, path, branch, main, known, f, text } = await plan(args);
    shown.set(args, f?.sha ?? null);
    return { account, repo: args.repo, branch: branch === main ? `${branch} (the main branch)` : known ? branch : `${branch} (a new branch from ${main})`, file: path, then: args.do === 'delete' ? 'the file is deleted' : !f ? 'a new file' : args.find !== undefined ? 'one place in the file changes' : `the whole file is replaced (${f.size} bytes now, ${Buffer.byteLength(text)} after)` };
  }, async (args) => {
    const { g, account, at, path, branch, main, known, f, text } = await plan(args);
    if (shown.has(args) && shown.get(args) !== (f?.sha ?? null)) throw new Error('the file changed while the question was open, so nothing was changed. Read it again and ask again.');
    if (!known) await g.api(`${at}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: (await g.api(`${at}/git/ref/heads/${enc(main)}`)).object.sha } });
    const body = { message: args.message, branch, ...(f ? { sha: f.sha } : {}), ...(args.do === 'delete' ? {} : { content: Buffer.from(text).toString('base64') }) };
    const r = await g.api(`${at}/contents/${enc(path)}`, { method: args.do === 'delete' ? 'DELETE' : 'PUT', body });
    return { status: args.do === 'delete' ? 'Deleted' : f ? 'Changed' : 'Created', account, path, branch, commit: r.commit?.sha?.slice(0, 10), link: r.commit?.html_url };
  });

  reg('github_pull_request', async (args) => {
    const { g, account } = one(args.account);
    if (args.do === 'create') { need(args, 'title', 'head'); return { account, then: `a new pull request in ${args.repo}: ${args.head} into ${args.base ?? (await g.api(`/repos/${enc(args.repo)}`)).default_branch}` }; }
    need(args, 'number');
    const p = await g.api(`/repos/${enc(args.repo)}/pulls/${args.number}`);
    shown.set(args, p.head?.sha);
    return { account, pullRequest: `${p.title} (by ${p.user?.login}, ${p.state})`, from: p.head?.ref, into: p.base?.ref, changes: `${p.changed_files} files, +${p.additions} -${p.deletions}`, ...(args.do === 'merge' ? { mergeable: p.mergeable ?? 'not known yet', then: `merged into ${p.base?.ref}` } : {}) };
  }, async (args) => {
    const { g, account } = one(args.account);
    const at = `/repos/${enc(args.repo)}/pulls`;
    if (args.do === 'create') {
      need(args, 'title', 'head');
      const p = await g.api(at, { method: 'POST', body: { ...some(args, ['title', 'body', 'head', 'draft']), base: args.base ?? (await g.api(`/repos/${enc(args.repo)}`)).default_branch } });
      return { status: 'Created', account, number: p.number, link: p.html_url };
    }
    need(args, 'number');
    if (args.do === 'edit') { const body = some(args, ['title', 'body', 'base']); if (!Object.keys(body).length) throw new Error('Nothing to change was given.'); const p = await g.api(`${at}/${args.number}`, { method: 'PATCH', body }); return { status: 'Changed', account, link: p.html_url }; }
    const r = await g.api(`${at}/${args.number}/merge`, { method: 'PUT', body: { merge_method: args.method ?? 'merge', ...(shown.get(args) ? { sha: shown.get(args) } : {}) } }); // GitHub refuses when the head moved
    return { status: 'Merged', account, commit: r.sha?.slice(0, 10) };
  });
}
