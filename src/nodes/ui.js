// What the nodes design adds on top of the shared modules: the line under the greeting and the interface switch (Nodes or
// Classic). The node mesh, the reply stamp and the rest of the page are the shared modules' own (node-mesh.js in kit mode,
// chat-ui.js, shell.js).
import { serverMode, onLink } from '../core/server-link.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

// --- the line under the greeting says where JARVIS runs: here, or on the PC through the JARVIS server ---------------------
const greetSub = $('greet-sub');
const paintWhere = () => {
  if (!greetSub) return;
  greetSub.textContent = serverMode()
    ? 'Talking to JARVIS on your PC through the JARVIS server.'
    : 'Running on this PC. Nothing leaves it unless you switch the internet on.';
};
onLink(paintWhere);
paintWhere();

// --- interface switch --------------------------------------------------------------------------
document.querySelectorAll('[data-ui]').forEach((b) => b.addEventListener('click', () => {
  store.set('jarvis.ui', b.dataset.ui);
  if (b.dataset.ui === 'classic') location.href = './classic.html';
}));
