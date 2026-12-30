// From the review of 2026-12-29 (docs/decisions.md, RV).
// A home-screen launcher's token only rings the PC's starter: it opens no socket to the server and reads nothing there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, startApi, wsClient, openClient, settle } from '../rig.js';
import { request } from '../helpers.js';
import { createDevices, LOCAL } from '../../server/core/devices.js';

const pair = (devices, kind) => devices.completePairing({ code: devices.startPairing({ by: LOCAL, kind }).code, name: kind, ip: '100.64.0.2' }).token;

test('a launcher token gets no WebSocket, no health and no bundle; a socket without hello hears nothing', async () => {
  const r = await makeRig();
  const devices = createDevices({ dataDir: r.cfg.dataDir, scryptN: 1024 });
  const api = await startApi(r, { devices });
  try {
    const launcher = pair(devices, 'launcher');
    const phone = pair(devices, 'phone');
    const no = wsClient(api.wsUrl, { token: launcher });
    assert.equal(await no.opened, 403);
    assert.equal((await request(`${api.url}/health`, { headers: { authorization: `Bearer ${launcher}` } })).status, 403);
    assert.equal((await request(`${api.url}/health`, { headers: { authorization: `Bearer ${phone}` } })).status, 200);

    const quiet = wsClient(api.wsUrl, { token: phone });
    assert.equal(await quiet.opened, true);
    assert.equal(api.wsApi.clientCount(), 0, 'nobody is there to ask until it said hello');
    const talker = await openClient(api, { token: phone });
    assert.equal(api.wsApi.clientCount(), 1);
    r.bus.publish('chat.delta', { convId: 'main', text: 'secret words' });
    await talker.next((m) => m.type === 'chat.delta');
    await settle();
    assert.deepEqual(quiet.messages, []);
    await quiet.close();
    await talker.close();
  } finally { await api.close(); await r.close(); }
});
