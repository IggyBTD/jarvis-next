// App zoom: Ctrl + / Ctrl - / Ctrl 0 and Ctrl + wheel. 50% to 200% in 10% steps, kept between launches.
// CSS zoom.
const KEY = 'jarvis.zoom';
const STEP = 0.1;
let level = 1;
try { level = Number(localStorage.getItem(KEY)) || 1; } catch { /* storage blocked */ }

function apply() {
  level = Math.min(2, Math.max(0.5, Math.round(level * 10) / 10));
  try { localStorage.setItem(KEY, String(level)); } catch { /* storage blocked */ }
  document.documentElement.style.zoom = String(level);
  document.dispatchEvent(new CustomEvent('jarvis:zoom', { detail: { level } }));
}

export const zoomBy = (dir) => { level += dir * STEP; apply(); };
export const zoomReset = () => { level = 1; apply(); };
export const getZoom = () => level;
// The CSS zoom of the page. getBoundingClientRect, clientX and innerWidth are pixels of the window; what is written
// into a style is multiplied by the zoom. So anything placed by such a number is divided by this first.
export const pageZoom = () => document.documentElement.currentCSSZoom ?? (Number(document.documentElement.style.zoom) || 1);
if (level !== 1) apply();
