// JARVIS's own box for "are you sure?" and for a new name, in place of the browser's grey ones: a title, one sentence, Cancel and
// an action named after what it does. Enter and Esc work (the dialog's own), and the focus goes back to where it was.
import '../ui/ask.css';

/** -> null when cancelled; else the trimmed name (when `value` was given) or true */
// note: one more line, in small print. type: a word to be typed before the action can be pressed, for what can never be undone (-> true)
export function ask({ title, text, note = '', action, value, type = '', danger = false, max = 80 }) {
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const dialog = el('dialog', { id: 'ask-dialog' });
  const form = el('form', { method: 'dialog' });
  const field = value === undefined && !type ? null : el('input', { type: 'text', className: 'av-input', value: value ?? '', maxLength: max, spellcheck: false, autocomplete: 'off', autocapitalize: type ? 'characters' : '', ariaLabel: type ? `Type ${type} to confirm` : 'Name' });
  const typed = () => !type || field.value.trim().toUpperCase() === type.toUpperCase();
  const cancel = el('button', { type: 'button', className: 'av-btn', textContent: 'Cancel' });
  const ok = el('button', { type: 'submit', className: `av-btn ${danger ? 'danger' : 'primary'}`, textContent: action, disabled: !typed() });
  if (type) field.addEventListener('input', () => { ok.disabled = !typed(); });
  const foot = el('div', { className: 'ask-foot' });
  foot.append(cancel, ok);
  form.append(el('h2', { id: 'ask-title', textContent: title }), el('p', { id: 'ask-text', textContent: text }), ...(note ? [el('p', { id: 'ask-note', textContent: note })] : []), ...(field ? [field] : []), foot);
  dialog.append(form);
  dialog.setAttribute('aria-labelledby', 'ask-title');
  dialog.setAttribute('aria-describedby', note ? 'ask-text ask-note' : 'ask-text');
  return new Promise((done) => {
    let answer = null;
    form.addEventListener('submit', (e) => {
      const name = field?.value.trim();
      if (field && (!name || !typed())) { e.preventDefault(); field.focus(); return; }
      answer = field && !type ? name : true;
    });
    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('keydown', (e) => e.stopPropagation()); // Esc closes the box, not the reply or panel behind it
    dialog.addEventListener('close', () => { dialog.remove(); done(answer); });
    document.body.append(dialog);
    dialog.showModal();
    if (field) { field.focus(); field.select(); } else (danger ? cancel : ok).focus();
  });
}
