// Settings > Chat lock: set, change or remove the PIN.
import { chatLock, serverMode, onLink } from './server-link.js';

const root = document.getElementById('set-lock-root');
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

function pinRow(id, label) {
  const input = el('input', { type: 'password', id, className: 'set-input', inputMode: 'numeric', autocomplete: 'off', maxLength: 12 });
  return { input, row: el('div', { className: 'set-row' }, el('label', { htmlFor: id, textContent: label }), input) };
}

let said = '';
let painted = '';
function paint() {
  const state = !serverMode() ? 'local' : chatLock.status === 'unknown' || !chatLock.supported ? 'away' : chatLock.set ? 'set' : 'none';
  if (state === painted && !said) return; // what is being typed stays
  painted = state;
  if (state === 'local' || state === 'away') {
    root.replaceChildren(el('p', { textContent: state === 'local' ? 'The lock is part of the JARVIS server. Turn the server on to use it.' : 'Connect to the JARVIS server to set the lock.' }));
    return;
  }
  const set = state === 'set';
  const now = set ? pinRow('lock-current', 'Current PIN') : null;
  const next = pinRow('lock-new', set ? 'New PIN (4 to 12 digits)' : 'PIN (4 to 12 digits)');
  const says = el('span', { className: 'does', textContent: said || (set ? 'The lock is on.' : 'The lock is off.') });
  says.setAttribute('role', 'status');
  said = '';
  const save = el('button', { type: 'submit', className: 'av-btn', textContent: set ? 'Change PIN' : 'Set PIN' });
  const off = set ? el('button', { type: 'button', className: 'av-btn danger', textContent: 'Remove lock' }) : null;
  async function send(pin, done) {
    const out = await chatLock.setPin(now?.input.value, pin);
    if (!out.ok) { says.textContent = out.until ? 'Too many wrong tries. Try again later.' : out.error; return; }
    said = done;
    painted = '';
    paint();
  }
  const form = el('form', { className: 'lock-form' }, ...(now ? [now.row] : []), next.row, el('div', { className: 'set-row' }, says, el('span', { className: 'wb-controls' }, ...(off ? [off] : []), save)));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!/^\d{4,12}$/.test(next.input.value)) { says.textContent = 'The PIN is 4 to 12 digits.'; next.input.focus(); return; }
    send(next.input.value, set ? 'The PIN is changed.' : 'The lock is on.');
  });
  off?.addEventListener('click', () => send(null, 'The lock is off.'));
  root.replaceChildren(form);
}

chatLock.onChange(() => { if (!said) paint(); });
onLink((e) => { if (e.type === 'settings' || e.type === 'status') paint(); });
document.addEventListener('jarvis:settings-section', (e) => { if (e.detail.section === 'lock') { painted = ''; paint(); } });
paint();
