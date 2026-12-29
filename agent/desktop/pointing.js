// "Ask about this" on the agent: the person's hotkey, what they clicked, and on to the server. Only a press of the hotkey starts it; the model has
// no way here. Nothing that was read from the screen is kept or logged.
//   helper 'hotkey' -> event point.hotkey -> the server says whether an app window can take it (command 'point')
//   helper 'chosen' (program and title only) -> refused for password and money programs, else 'take' -> event pointed
import { secret } from './rules.js';

const MODS = { alt: 1, ctrl: 2, shift: 4, win: 8 };
/** "Ctrl+Alt+Space" as RegisterHotKey takes it; null for "off" */
export function hotkeyOf(combo) {
  const keys = String(combo ?? '').toLowerCase().split('+'), key = keys.pop(), fn = /^f([1-9]|1[0-2])$/.exec(key);
  const vk = key === 'space' ? 32 : fn ? 111 + Number(fn[1]) : /^[a-z0-9]$/.test(key) ? key.toUpperCase().charCodeAt(0) : null;
  return vk === null || !keys.length || !keys.every((k) => Object.hasOwn(MODS, k)) ? null : { mods: keys.reduce((m, k) => m | MODS[k], 0), vk };
}

export function createPointing({ helper, hotkey = 'off', emit = () => {}, name = String, now = Date.now, waits = {} }) {
  const w = { first: 4000, again: 2000, longest: 300_000, server: 2000, ...waits }, keys = hotkeyOf(hotkey);
  let on = false, timer = null, pause = w.again, since = 0, asked = 0, chose = 0, unheard = null, log = () => {}, saidTaken = false, saidFailed = false;
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(register, ms); timer.unref?.(); };
  const retry = () => { if (!on) return; later(pause); pause = Math.min(pause * 2, w.longest); };
  async function register() {
    if (!on) return;
    try {
      const r = await helper.ask({ do: 'hotkey', ...keys });
      since = now();
      if (!r?.registered && !saidTaken) { saidTaken = true; log(`the hotkey ${hotkey} is taken by another program: "Ask about this" is off until it is free`); }
    } catch (e) {
      if (!saidFailed) { saidFailed = true; log(`"Ask about this" is not ready: ${String(e.message).slice(0, 300)}`); }
      retry();
    }
  }
  const tell = (say) => helper.ask({ do: 'point', say }).catch(() => {});
  helper.events?.on('ended', () => { if (!on) return; if (since && now() - since > 60_000) pause = w.again; since = 0; retry(); });
  helper.events?.on('hotkey', () => {
    if (!on) return;
    asked = now(); clearTimeout(unheard);
    unheard = setTimeout(() => { asked = 0; tell('Open JARVIS first'); }, w.server); unheard.unref?.(); // no server, or it did not answer
    emit({ type: 'point.hotkey' });
  });
  helper.events?.on('chosen', async ({ window, app, title, x, y }) => {
    const no = (a) => tell(`JARVIS does not look into ${a && !/^applicationframehost$/i.test(a) ? name(a) : 'that program'}`);
    chose = now();
    try {
      if (secret({ app, title })) return void (await no(app)); // nothing of it has been read
      const r = await helper.ask({ do: 'take', window, x, y });
      if (secret(r)) return void (await no(r.app));
      emit({ type: 'pointed', app: name(r.app), title: r.title, name: r.name, role: r.role, value: r.value ?? '', password: r.password === true, ...(r.picture ? { picture: r.picture } : {}) });
    } catch { await tell('That could not be read'); }
  });
  return {
    start({ log: say = () => {} } = {}) { log = say; if (!keys || on) return; on = true; later(w.first); },
    stop() { on = false; clearTimeout(timer); clearTimeout(unheard); },
    // the server's answer: start the pointing, say why not, or bring JARVIS forward. Each only right after what the person did.
    async command({ say, came, chat }) {
      const pressed = asked && now() - asked < 10_000, picked = chose && now() - chose < 30_000;
      if (chat !== undefined || (came ? !picked : say ? !(pressed || picked) : !pressed)) return { started: false }; // a chat means a tool: never from there
      clearTimeout(unheard); asked = 0;
      if (came) { chose = 0; return helper.ask({ do: 'point', front: true }); }
      return helper.ask({ do: 'point', ...(say ? { say: String(say).slice(0, 80) } : {}) });
    },
  };
}
