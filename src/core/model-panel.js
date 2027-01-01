// Bottom-right panel: the model loaded on the PC, as the server's health says (pushed over the socket).
import { reportService } from './service-status.js';
import { onLink, state as link } from './server-link.js';

const body = document.getElementById('model-info-body');
const tag = document.getElementById('model-info-tag');

const lastStats = new Map(); // model key -> stats from its most recent reply
let loaded = [];             // [{ model, instance }]
let unreachable = false;     // the server cannot reach LM Studio

const dash = '--';
const fmt = (n, digits = 1) => (n == null || !Number.isFinite(n) ? dash : n.toFixed(digits));
const fmtK = (n) => (n == null ? dash : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
const fmtTtl = (s) => (s == null ? 'none' : s >= 3600 ? `${(s / 3600).toFixed(1)}h` : `${Math.max(1, Math.round(s / 60))}m`);

function statCell(label, value) {
  const el = document.createElement('div');
  el.className = 'model-stat';
  const l = document.createElement('span');
  l.className = 'model-stat-label';
  l.textContent = label;
  const v = document.createElement('span');
  v.className = 'model-stat-value mono-data';
  v.textContent = value;
  el.append(l, v);
  return el;
}

// For the whiteboard's System panel: speed of the last reply and context use of the model that
// belongs to the active preset (or the first loaded one).
const healthListeners = new Set();
export function onModelHealth(cb) {
  healthListeners.add(cb);
  return () => healthListeners.delete(cb);
}
export function getModelHealth() {
  const entry = loaded[0];
  if (!entry) return {};
  const stats = lastStats.get(entry.model.key);
  return {
    tps: stats?.tps ?? null,
    ctxUsed: stats && stats.promptTokens != null ? stats.promptTokens + (stats.completionTokens ?? 0) : null,
    ctxMax: entry.instance.config?.context_length ?? entry.model.max_context_length ?? null,
  };
}

function modelCard({ model, instance }) {
  const stats = lastStats.get(model.key);
  const ctxMax = instance.config?.context_length ?? model.max_context_length;
  const ctxUsed = stats && stats.promptTokens != null
    ? stats.promptTokens + (stats.completionTokens ?? 0)
    : null;

  const card = document.createElement('div');
  card.className = 'model-card';

  const head = document.createElement('div');
  head.className = 'model-card-head';
  const name = document.createElement('span');
  name.className = 'model-name';
  name.textContent = model.display_name || model.key;
  const quant = document.createElement('span');
  quant.className = 'quant-pill';
  quant.textContent = 'server';
  head.append(name, quant);

  const grid = document.createElement('div');
  grid.className = 'model-stat-grid';
  grid.append(
    statCell('Prompt speed', stats ? `${fmt(stats.promptTps, 0)} t/s` : dash),
    statCell('Generation', stats ? `${fmt(stats.tps)} t/s` : dash),
    statCell('First token', stats ? `${fmt(stats.ttft, 2)} s` : dash),
    statCell('Context', `${fmtK(ctxUsed)} / ${fmtK(ctxMax)}`),
    statCell('Tokens out', stats ? fmtK(stats.completionTokens) : dash),
    statCell('Size', model.size_bytes ? `${(model.size_bytes / 1e9).toFixed(1)} GB` : dash),
    statCell('Parameters', model.params_string ?? dash),
    statCell('Unloads in', fmtTtl(instance.remaining_ttl_seconds)),
  );
  card.append(head, grid);
  return card;
}

function render() {
  tag.textContent = unreachable ? 'offline' : `${loaded.length} loaded`;
  body.replaceChildren();
  if (!loaded.length) {
    const none = document.createElement('div');
    none.className = 'model-note';
    none.textContent = unreachable ? 'The server cannot reach the model' : 'No model loaded on the PC';
    body.append(none);
  }
  loaded.forEach((entry) => body.append(modelCard(entry)));
  healthListeners.forEach((cb) => cb());
}

// What is loaded, its context size and the speed of its last reply.
function refresh() {
  const h = link.health;
  if (!h) { loaded = []; unreachable = link.status !== 'online'; } else {
    unreachable = !h.model?.reachable;
    loaded = h.model?.modelPresent ? [{ model: { key: h.model.modelId, display_name: h.model.modelId, max_context_length: h.model.contextLength, size_bytes: null }, instance: { id: h.model.modelId, config: { context_length: h.model.contextLength }, remaining_ttl_seconds: null } }] : [];
    if (h.last) lastStats.set(h.model.modelId, { tps: h.last.tokensPerSec, promptTokens: h.last.promptTokens, completionTokens: h.last.completionTokens, ttft: h.last.ttftMs == null ? null : h.last.ttftMs / 1000 });
  }
  if (!h) reportService('lmstudio', 'idle', 'connecting'); // nothing heard from the server yet: that is not LM Studio failing
  else reportService('lmstudio', unreachable ? 'error' : 'ok', unreachable ? 'the server cannot reach the model' : `on the PC, ${loaded.length} loaded`);
  render();
}
onLink((e) => { if (['health', 'state', 'status'].includes(e.type)) refresh(); });
refresh();
