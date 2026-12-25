// The LLM tab: which model, how fast it writes, what it takes in video memory and RAM, and how full its context window is.
import { getTelemetry, onTelemetry } from './telemetry-view.js';
import { getModelHealth, onModelHealth } from './model-panel.js';
import { getPreset } from './llm-client.js';
import { serverMode, state, onLink } from './server-link.js';
import { chatSpeed } from './reply-stats.js';
import { prettyModelName } from './model-name.js';
import { $, row, meter, note, fill, fmtK, onTabPaint } from './panel-ui.js';

const num = (d, k) => (typeof d[k] === 'number' && Number.isFinite(d[k]) ? d[k] : null);

function paint() {
  const server = serverMode();
  const m = state.health?.model;
  const live = getModelHealth();
  const id = server ? m?.modelId : getPreset().model;
  const present = server ? !!m?.modelPresent : live.ctxMax != null || live.tps != null;
  $('llm-name').textContent = id ? prettyModelName(id) : 'No model';
  $('llm-sum').textContent = $('llm-name').title = $('llm-name').textContent;
  $('llm-dot').dataset.state = present ? 'ok' : 'idle';
  const gb = m?.sizeBytes ? `${(m.sizeBytes / 1e9).toFixed(1)} GB on disk` : null;
  $('llm-sub').textContent = [present ? 'loaded' : server && m?.reachable === false ? 'not reachable' : 'not loaded', live.ctxMax ? `${fmtK(live.ctxMax)} window` : null, gb].filter(Boolean).join('  ·  ');

  // speed: of the open chat, from the replies drawn in it (chat-ui.js marks each), so it follows every way a chat is opened or cleared
  const s = chatSpeed([...$('chat-output').querySelectorAll('[data-tps]')].map((l) => l.dataset));
  $('llm-tps').textContent = s.avg == null ? '--' : s.avg.toFixed(1);
  const n = (x) => (x == null ? '--' : `${x.toFixed(1)} tok/s`);
  fill('llm-speed-rows', s.count ? [row('Last reply', n(s.last)), row('Fastest', n(s.best)), row('Slowest', n(s.worst)), row('Replies', String(s.count))] : [note('No reply with a speed in this chat yet.')]);
  sparkline(s.speeds.slice(-40));

  // memory: the card's video memory and what the model server holds in RAM (the card and the RAM come from the sensors)
  const { data: d, offline } = getTelemetry();
  const t = offline ? {} : d;
  const vram = num(t, 'GPU_VRAM_Usage');
  const vramTotal = num(t, 'GPU_VRAM_Total');
  const modelRam = num(t, 'Model_RAM');
  const ramTotal = num(t, 'Memory_Total');
  $('llm-meters').replaceChildren(
    meter('Video memory', vram == null ? '' : `${vram.toFixed(1)} / ${vramTotal ? vramTotal.toFixed(1) : '--'} GB`, vram == null || !vramTotal ? null : vram / vramTotal, { title: 'Video memory in use on the whole card' }),
    meter('Model in RAM', modelRam == null ? '' : `${modelRam.toFixed(1)} / ${ramTotal ? Math.round(ramTotal) : '--'} GB`, modelRam == null || !ramTotal ? null : modelRam / ramTotal, { level: '', title: 'Held in RAM by the model' }),
  );

  // context: tokens of the window used by the conversation so far
  const used = live.ctxUsed;
  const max = live.ctxMax;
  $('llm-ctx').replaceChildren(
    meter('Context used', !max ? '' : `${used == null ? '--' : fmtK(used)} / ${fmtK(max)}`, used == null || !max ? null : used / max),
  );

  // how the model is set up (what the server sends with every request)
  const set = m?.settings;
  fill('env-model', server && set ? [row('Thinking', set.thinking ? 'on' : 'off'), row('Temperature', set.temperature == null ? '--' : String(set.temperature)), row('Speculative decoding', set.mtp ? 'MTP on' : 'off'), row('Waiting requests', String(state.health?.queueDepth ?? 0))] : [note('Shown when the JARVIS server is on.')]);
}

function sparkline(v) {
  const box = $('env-spark');
  if (!box) return;
  if (v.length < 2) { box.replaceChildren(); return; }
  const max = Math.max(...v) * 1.1, min = Math.min(...v) * 0.9;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * 120).toFixed(1)},${(36 - ((x - min) / (max - min || 1)) * 32).toFixed(1)}`).join(' ');
  box.innerHTML = `<svg viewBox="0 0 120 40" preserveAspectRatio="none" role="img" aria-label="Speed of the last ${v.length} replies in this chat"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

const tab = onTabPaint('llm', paint);
onLink(tab.poke);
onModelHealth(tab.poke);
onTelemetry(tab.poke);
new MutationObserver(tab.poke).observe($('chat-output'), { childList: true });
new MutationObserver(tab.poke).observe($('chat-output'), { subtree: true, attributeFilter: ['data-tps'] }); // a reply just got its speed
