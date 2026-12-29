// A file from the active computer to the other one, and a mail's file to the active computer. In pieces, since an agent takes 1 MB a request.
// io is the narrow handle tool-router.js gives to tools marked `files`: out(from, path, offset), in(to, body), other.
import { newId } from '../../shared/util.js';

const PIECE = 480 * 1024;
const need = (r) => { if (!r?.ok) throw new Error(/unknown action|unsupported/.test(r?.error ?? '') ? 'the helper on that computer is older than this app: update it' : r?.error ?? 'no answer from the computer'); return r.data; };
export async function put(io, to, name, bytes) {
  const id = newId('f').replace(/[^\w-]/g, '').slice(0, 40);
  for (let offset = 0; ; offset += PIECE) {
    const piece = bytes.subarray(offset, offset + PIECE), done = offset + piece.length >= bytes.length;
    const r = need(await io.in(to, { name, id, offset, data: piece.toString('base64'), done }));
    if (done) return r;
  }
}
export function registerTransfer(router, { machines }) {
  router.register({
    name: 'transfer_file', files: true, available: () => Object.keys(machines).length > 1,
    async handler({ path }, { caps, target }) {
      const to = Object.keys(machines).find((m) => m !== target), parts = [];
      if (!to) throw new Error('there is no other computer');
      let got; do { got = need(await caps.files.out(target, { path, offset: parts.reduce((n, b) => n + b.length, 0) })); parts.push(Buffer.from(got.data, 'base64')); } while (!got.done && parts.length < 200);
      return { ...(await put(caps.files, to, got.name, Buffer.concat(parts))), on: machines[to].label };
    },
  });
}
