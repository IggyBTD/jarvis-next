// Settings > Prompts: the two texts that go to the model before a chat starts, kept apart. The system prompt is the app's own (read only);
// the personalisation text is the user's. Both live on the PC (GET /api/prompt, POST /api/prompt/personal; the text is data/profile.md).
import { serverFetch, onLink } from './server-link.js';
import { currentPage } from './whiteboard-mode.js';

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
  let read = false;
  const lock = () => { area.disabled = $('prompt-save').disabled = !read; };
  lock();

  async function paint() {
    if (currentPage() !== 'settings') return;
    lock();
    // words typed here and not saved yet stay in the box
    const draft = () => read && area.value !== saved;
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
      read = true;
      lock();
      dirty();
    } catch { sys.textContent = 'The server did not answer.'; say('Not saved: the server is not reachable'); }
  }

  $('prompt-save').addEventListener('click', async () => {
    const text = area.value;
    try {
      const r = await serverFetch('/prompt/personal', { method: 'POST', body: JSON.stringify({ text }) });
      if (!r.ok) throw new Error(String(r.status));
      saved = (await r.json()).personal ?? text.trim();
    } catch { say('Not saved: the server did not accept it'); return; }
    area.value = saved;
    say('Saved. It applies to the next message.');
  });

  document.addEventListener('jarvis:page', paint);
  onLink((e) => { if (e.type === 'state' || e.type === 'settings') paint(); });
  paint();
}
