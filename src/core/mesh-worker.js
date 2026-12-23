// The loading icon, drawn in its own thread. In the page it had to share its frames with a reply being laid out and stuttered whenever the
// page was busy; here nothing the page does can hold it up. node-mesh.js hands over the canvas and says when it moves, rests or changes
// colour. The loop runs only while an icon is on screen and moving.
import { step, project, draw, feed, forget, setColours, isBusy } from './mesh-core.js';

const icons = new Map(); // id -> { ctx, size, visible, frozen, restAt }
let raf = 0, last = 0, calm = false;

const paintOnce = (icon) => { if (icon.size) draw(icon.ctx, icon.size, project(1), 1); };
const live = () => [...icons.values()].filter((i) => i.visible && i.size && !i.frozen);

function frame(now) {
  raf = requestAnimationFrame(frame);
  if (last && now - last < 8) return; // never under the screen's own 60; a 144 to 240 Hz screen gets every second one, the rest is only heat
  const on = live();
  if (!on.length) { cancelAnimationFrame(raf); raf = 0; last = 0; return; }
  const dt = Math.min((now - (last || now)) / 1000, 0.05);
  last = now;
  step(dt, now / 1000);
  const pts = project(now / 1000);
  for (const i of on) { draw(i.ctx, i.size, pts, now / 1000); if (i.restAt && now > i.restAt && !isBusy()) i.frozen = true; } // the last picture stays
}
const start = () => { if (!raf && !calm && live().length) raf = requestAnimationFrame(frame); };

const DO = {
  add({ id, canvas }) { icons.set(id, { ctx: canvas.getContext('2d'), canvas, size: 0, visible: false, frozen: false, restAt: 0 }); },
  size({ id, size, px }) { // size in CSS pixels, px the backing store in device pixels (node-mesh.js)
    const i = icons.get(id);
    i.size = size;
    i.canvas.width = i.canvas.height = px;
    i.ctx.setTransform(px / size, 0, 0, px / size, 0, 0);
    paintOnce(i); // a new size clears the picture
  },
  seen({ id, on }) { icons.get(id).visible = on; },
  rest({ id, on, ms }) {
    const i = icons.get(id);
    i.frozen = false;
    i.restAt = on ? performance.now() + ms : 0;
    if (on && (calm || !i.size)) { i.frozen = true; paintOnce(i); }
  },
  feed({ text, weight }) { if (!calm && live().length) feed(text, weight); },
  calm({ on }) { calm = on; if (on) { cancelAnimationFrame(raf); raf = 0; last = 0; forget(); icons.forEach(paintOnce); } },
  colours({ colours }) { setColours(colours); if (!raf) icons.forEach(paintOnce); },
};
onmessage = ({ data }) => { DO[data.do](data); start(); };
postMessage('ready');
