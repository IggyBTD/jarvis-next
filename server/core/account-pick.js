// Which connected accounts a reading tool covers: all of them, or the one the model named. One failing does not hide the others.
// A change always goes to exactly one account (pickOne).
import { AuthError } from '../digest/google.js';

const nameOf = (a) => a.email || a.name;
// part: what the change touches ('mail', 'calendar', 'files'), for services where a login may be for reading only (it then has no can)
export function pickOne({ service, accounts, account, part = null }) {
  const all = accounts.connected();
  if (!all.length) throw new Error(`No ${service} account is connected. Connect one under Settings, Accounts.`);
  const w = account?.trim().toLowerCase();
  const named = w ? all.filter((a) => [a.name, a.email, a.kind].some((x) => x && x.toLowerCase() === w)) : all;
  if (!named.length) throw new Error(`No connected ${service} account matches "${account}". Connected: ${all.map(nameOf).join(', ')}.`);
  const may = part ? named.filter((a) => (a.can ?? []).includes(part)) : named;
  if (!may.length) throw new Error(`JARVIS may only read the ${part} of ${named.map(nameOf).join(', ')}. The user can press Allow changes next to that ${service} account under Settings, Accounts.`);
  if (may.length > 1) throw new Error(`Several ${service} accounts are connected: say which one with account (${may.map(nameOf).join(', ')}).`);
  return may[0];
}

// marks a list of which a service has more (gather)
export const cut = (list, more) => Object.assign(list, { more: !!more });

export function accountPicker({ service, accounts, clientFor }) {
  const label = (a) => a.email || a.name;
  const why = (e) => e.message + (e instanceof AuthError ? ' Connect it again under Settings, Accounts.' : '');
  function pick(account) {
    const all = accounts.connected();
    if (!all.length) throw new Error(`No ${service} account is connected. Connect one under Settings, Accounts.`);
    if (!account) return all;
    const w = account.trim().toLowerCase();
    const hit = all.filter((a) => [a.name, a.email, a.kind].some((x) => x && x.toLowerCase() === w));
    if (!hit.length) throw new Error(`No connected account matches "${account}". Connected: ${all.map(label).join(', ')}.`);
    return hit;
  }
  return {
    async gather(account, fn) {
      const runs = await Promise.all(pick(account).map(async (a) => { try { return { items: await fn(clientFor(a), label(a)) }; } catch (e) { return { error: `${label(a)}: ${why(e)}` }; } }));
      const errors = runs.filter((r) => r.error).map((r) => r.error);
      if (errors.length === runs.length) throw new Error(errors.join('; '));
      // errors and more come before the items: a long result is cut at its end. more: a service had more than it gave (cut() marks its list)
      return { ...(errors.length ? { errors } : {}), ...(runs.some((r) => r.items?.more) ? { more: true } : {}), items: runs.flatMap((r) => r.items ?? []) };
    },
    async firstOf(account, fn) {
      const errors = [];
      for (const a of pick(account)) { try { return await fn(clientFor(a), label(a)); } catch (e) { errors.push(`${label(a)}: ${e.status === 404 ? 'not found, or this token may not see it' : why(e)}`); } }
      throw new Error(errors.join('; '));
    },
  };
}
