// Settings > Prompts: the two texts that go to the model before a chat starts, kept apart. The system prompt is the app's own (read only);
// the personalisation text is the user's. With the JARVIS server on both live on the PC (GET /api/prompt, POST /api/prompt/personal; the
// text is data/profile.md); in local mode the system prompt is config/system-prompt.md and the personalisation is kept in this browser.
import localSystem from '../../config/system-prompt.md?raw';
import { serverMode, serverFetch, onLink } from './server-link.js';
import { currentPage } from './whiteboard-mode.js';
import { LOCAL_PERSONAL_KEY } from './personal.js';

const $ = (id) => document.getElementById(id);
const sys = $('prompt-system');
const area = $('prompt-personal');
const status = $('prompt-status');
if (sys && area) {
  let max = 3000;
  let saved = '';
  const say = (t) => { status.textContent = t; };
  const dirty = () => { const left = max - area.value.length; say(area.value === saved ? '' : left < 200 ? `Unsaved. ${left} characters left.` : 'Unsaved'); };
  area.addEventListener('input', dirty);
  // Nothing can be saved until the box holds what was read from where it would be saved to: an empty or other text would overwrite it.
  let from = ''; // 'server' or 'local'
  const lock = () => { area.disabled = $('prompt-save').disabled = from !== (serverMode() ? 'server' : 'local'); };
  lock();

  async function paint() {
    if (currentPage() !== 'settings') return;
    lock();
    // words typed here and not saved yet stay in the box; they belong to the place they were read from
    const draft = () => from === (serverMode() ? 'server' : 'local') && area.value !== saved;
    if (serverMode()) {
      try {
        const r = await serverFetch('/prompt');
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        max = j.max ?? max;
        $('prompt-system-note').textContent = `Read only. Built from the app's text and live facts about the ${String(j.target).toUpperCase()}.${j.notes ? ` ${j.notes} remembered note${j.notes === 1 ? '' : 's'} are added after it.` : ''}`;
        sys.textContent = j.system;
        $('prompt-personal-note').textContent = 'Sent after the system prompt in every chat. Saved on the PC and used on every device.';
        const keep = draft();
        saved = j.personal ?? '';
        if (!keep) area.value = saved;
        area.maxLength = max;
        from = 'server';
        lock();
        dirty();
        return;
      } catch { sys.textContent = 'The server did not answer.'; say('Not saved: the server is not reachable'); return; }
    }
    $('prompt-system-note').textContent = 'Read only. This is the text the app sends when the JARVIS server is off.';
    $('prompt-personal-note').textContent = 'Sent after the system prompt in every chat. Saved in this browser only; turn on the JARVIS server to keep it on the PC.';
    sys.textContent = localSystem.trim();
    const keep = draft();
    try { saved = localStorage.getItem(LOCAL_PERSONAL_KEY) ?? ''; } catch { saved = ''; }
    if (!keep) area.value = saved;
    area.maxLength = max;
    from = 'local';
    lock();
    dirty();
  }

  $('prompt-save').addEventListener('click', async () => {
    const text = area.value;
    if (serverMode()) {
      try {
        const r = await serverFetch('/prompt/personal', { method: 'POST', body: JSON.stringify({ text }) });
        if (!r.ok) throw new Error(String(r.status));
        saved = (await r.json()).personal ?? text.trim();
      } catch { say('Not saved: the server did not accept it'); return; }
    } else {
      try { localStorage.setItem(LOCAL_PERSONAL_KEY, text.trim()); saved = text.trim(); } catch { say('Not saved: browser storage is blocked'); return; }
    }
    area.value = saved;
    say('Saved. It applies to the next message.');
  });

  document.addEventListener('jarvis:page', paint);
  onLink((e) => { if (e.type === 'state' || e.type === 'settings') paint(); });
  paint();
}
