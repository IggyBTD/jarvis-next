// What the nodes design adds on top of the shared modules: the interface switch (Nodes or Classic). The node mesh, the
// reply stamp and the rest of the page are the shared modules' own (node-mesh.js in kit mode, chat-ui.js, shell.js).
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

// --- interface switch --------------------------------------------------------------------------
document.querySelectorAll('[data-ui]').forEach((b) => b.addEventListener('click', () => {
  store.set('jarvis.ui', b.dataset.ui);
  if (b.dataset.ui === 'classic') location.href = './classic.html';
}));
