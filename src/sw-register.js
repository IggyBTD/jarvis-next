// Saves the app's files on this device (src/sw.js) so it opens with the PC off. Browsers only allow this on HTTPS or localhost; on plain
// http the call is skipped and the app works as before. The dev server is left alone: a saved copy would hide every edit.
export function saveShell() {
  if (import.meta.env?.DEV || !('serviceWorker' in navigator) || !window.isSecureContext || !/^https?:$/.test(location.protocol)) return;
  const go = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true }); // after the page has loaded, so saving never slows it
}
