// The files that come with a mail: read one as text, or keep it on the active computer. The services say how to fetch it (their own
// register functions give back `attachment`); this file picks the right one, reads it, and hands it to file-transfer.js when it is to be kept.
import { put } from './file-transfer.js';
import { onePart, readable, textFromBytes } from '../../shared/doc-text.js';

const MAX = 25 * 1024 * 1024;
const plain = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
export function chooser(name) {
  return (list) => {
    if (!list.length) throw new Error('that mail has no attachments');
    const names = list.map((x) => x.name).join(', '), want = name && plain(name);
    const hit = want ? list.filter((x) => plain(x.name) === want) : list, close = hit.length ? hit : list.filter((x) => plain(x.name).includes(want));
    if (!close.length) throw new Error(`that mail has no attachment "${name}". It has: ${names}`);
    if (close.length > 1 && !hit.length || (!want && close.length > 1)) throw new Error(`that mail has several attachments, give the name of one: ${names}`);
    if (close[0].size > MAX) throw new Error('the attachment is larger than 25 MB');
    return close[0];
  };
}

/** services: { google|microsoft|apple: { attachment(account, id, choose), accounts } } */
export function registerAttachmentTools(router, { services }) {
  const cache = new Map(); // the last two, so that the next part of one is not fetched again
  router.register({
    name: 'mail_attachment', tierOf: (a) => (a.save === true ? 'T2' : 'T1'), available: () => Object.values(services).some((s) => s.accounts.connected().length > 0), files: true,
    async handler({ service, account, id, name, part, save, from_page: fromPage }, ctx) {
      const key = JSON.stringify([service, account, id, name]);
      if (!cache.has(key)) { cache.set(key, await services[service].attachment(account, id, chooser(name))); if (cache.size > 2) cache.delete(cache.keys().next().value); }
      const x = cache.get(key);
      if (save) return { name: x.name, ...(await put(ctx.caps.files, ctx.target, x.name, x.bytes)) };
      readable(x.name, x.bytes.length, x.mime);
      const got = await textFromBytes(x.name, x.bytes, { mime: x.mime, fromPage });
      return { name: x.name, ...(got.pages ? { pages: got.pages } : {}), ...onePart(got.text, part) };
    },
  });
}
