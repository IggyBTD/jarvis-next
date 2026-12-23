// What the services JARVIS depends on are doing, so a failure shows WHERE it comes from. Sources call reportService(); the
// sidebar foot (one line, the list in a menu) and Settings draw them (shell.js), one flat mark per state: ok, error, waiting (no answer yet, being
// connected to) or off (not in use).
const SERVICES = [
  ['lmstudio', 'LM Studio'],
  ['sensors', 'Sensors'],
  ['voice', 'Voice'],
  ['server', 'JARVIS server'],
];

const status = new Map(SERVICES.map(([id, label]) => [id, { label, state: 'waiting', detail: 'no answer yet' }]));

// Sources report 'idle' both for a service that is off and for one on its way; these details mean on its way.
const ON_ITS_WAY = new Set(['starting', 'connecting', 'offline']);

// state: 'ok' | 'error' | 'idle' (shown as waiting or off). detail is a few plain words.
export function reportService(id, state, detail = '') {
  const s = status.get(id);
  if (!s) return;
  s.state = state === 'idle' ? (ON_ITS_WAY.has(detail) ? 'waiting' : 'off') : state;
  s.detail = detail;
}

export const getServices = () => [...status].map(([id, s]) => ({ id, ...s }));

// All of them in one short true sentence, and the state its mark shows. A service that is off is not a fault, and is not said to run.
export function servicesLine(services) {
  const [bad, waiting, off] = ['error', 'waiting', 'off'].map((state) => services.filter((s) => s.state === state));
  if (services.some((s) => s.id === 'server' && s.state === 'waiting' && s.detail === 'offline')) return { state: 'error', text: 'JARVIS server offline' }; // first: with it gone, nothing else said here can be relied on
  const name = (some, noun = '') => (some.length === 1 ? some[0].label : `${some.length}${noun}`);
  if (bad.length) return { state: 'error', text: `${name(bad, ' services')} not ${bad.some((s) => s.id === 'voice') ? 'working' : 'answering'}` }; // voice also fails on the microphone
  if (waiting.length) return { state: 'waiting', text: `Waiting for ${name(waiting, ' services').replace(/^[SV]/, (c) => c.toLowerCase())}` }; // sensors and voice are plain words
  if (off.length === services.length) return { state: 'off', text: 'All services off' };
  return { state: 'ok', text: off.length ? `${name(off)} off, the rest running` : 'All services running' };
}
