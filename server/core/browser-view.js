// The Intel page's browser view: the person's own page in the guarded browser of the active computer. What it does there goes through
// router.view (tool-router.js), which writes every action but looking, the mouse and the keys to the audit log before it is sent.
import crypto from 'node:crypto';

export function createBrowserView({ view, target }) {
  return {
    // the live picture of the active computer's browser (sidecars/browser-guard/view.js), for as long as the signal lasts
    async stream(signal) { const r = await view.stream(target(), { signal }); if (r.status !== 200) throw Object.assign(new Error(r.status === 503 ? 'The browser is not running on this computer.' : 'The helper on this computer is older than this app. Restart it.'), { status: 409 }); return r.body; },
    // the site JARVIS's own tab is on, with the site's icon unless the asker has it (have: a host); for the app only, the model never gets it
    async site(have) { const r = await view.site(target()).catch(() => null); const s = r?.status === 200 ? r.json : null; return { host: s?.host ?? null, icon: s?.host && s.host !== have ? s.icon ?? null : null, loading: !!s?.loading }; },
    async shot(ifNoneMatch) {
      const machine = target();
      const st = await view.state(machine).catch(() => null);
      if (!st?.json?.running) return null;
      const r = await view.screenshot(machine);
      if (!r.json?.jpeg) return null;
      const jpeg = Buffer.from(r.json.jpeg, 'base64');
      const etag = `"${machine}-${crypto.createHash('sha1').update(jpeg).digest('hex')}"`;
      return ifNoneMatch === etag ? { unchanged: true, etag } : { jpeg, etag, url: st.json.url, target: machine };
    },
    act(body) { const { type, ...args } = body ?? {}; return view.act(target(), type, args); },
  };
}
