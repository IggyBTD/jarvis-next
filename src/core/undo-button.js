// The Undo button under the run row of JARVIS's latest step in a program, on the desktop and the phone (styles: src/ui/run.css). Which chat
// has one comes from the server (computer.offer, and the state after a reconnect); the page is redrawn often, so the button is put back where
// it belongs whenever lines are added.
export function createUndoButton({ root, chatId, press, onLink }) {
  const offers = new Map(); // chat -> { id, name }
  function sync() {
    const offer = offers.get(chatId());
    const last = offer && [...root.querySelectorAll('li[data-tool="computer_act"], li[data-tool="run_shown"]')].at(-1);
    const host = last?.closest('.steps-box')?.parentElement ?? null;
    for (const line of root.querySelectorAll('.undo-line[data-state="ask"]')) if (line.parentElement !== host || line.dataset.offer !== offer.id) line.remove();
    if (!host || [...host.querySelectorAll('.undo-line')].some((l) => l.dataset.offer === offer.id)) return;
    const line = document.createElement('div'), button = document.createElement('button'), what = document.createElement('span');
    line.className = 'undo-line'; line.dataset.state = 'ask'; line.dataset.offer = offer.id;
    button.type = 'button'; button.className = 'undo-btn'; button.textContent = 'Undo'; button.setAttribute('aria-label', `Undo: ${offer.name}`);
    what.className = 'undo-what'; what.textContent = offer.name; what.setAttribute('role', 'status');
    // the message field keeps the focus: losing it shrinks the composer under the finger and the press would miss
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => {
      line.dataset.state = 'sent'; button.disabled = true;
      if (!press(offer.id)) said(offer.id, 'Not connected. Nothing was changed.');
    });
    line.append(button, what);
    host.append(line);
  }
  // after the press the line says what became of it, and stays until the chat is drawn anew
  function said(id, message) {
    for (const line of root.querySelectorAll('.undo-line')) if (line.dataset.offer === id) { line.dataset.state = 'said'; line.querySelector('button')?.remove(); line.querySelector('.undo-what').textContent = message; }
  }
  onLink((e, state) => {
    if (e.type === 'computer.offer') { if (e.offer) offers.set(e.convId, e.offer); else offers.delete(e.convId); sync(); }
    else if (e.type === 'state') { offers.clear(); for (const o of state.undo ?? []) offers.set(o.convId, o.offer); sync(); }
    else if (e.type === 'computer.undone') said(e.offer, e.message);
  });
  new MutationObserver(sync).observe(root, { childList: true, subtree: true });
}
