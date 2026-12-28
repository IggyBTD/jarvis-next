// Messages on their way to the server. A message sits here from the moment it is sent until the server says it is on disk (`chat.saved`), in
// this browser's storage, so that a connection that drops, a refusal or a closed window never loses it: whatever turns out not to have
// arrived is given back to the message field (server-link.js and src/mobile/link.js say when). One box per app (`key`).
export function createOutbox(key) {
  let last = []; // also holds them when storage is blocked or full
  let stuck = false; // the last write did not get into the storage: what stands there is older than `last`
  const read = () => { if (stuck) return last; try { return JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { return last; } };
  const write = (list) => { last = list; try { if (list.length) localStorage.setItem(key, JSON.stringify(list)); else localStorage.removeItem(key); stuck = false; } catch { stuck = true; /* storage blocked or full */ } };
  const mine = new Set(); // sent from this window: another tab shares the storage, not the message
  const waiting = new Set(); // not handed to the server yet (pictures are still going up): not lost, only not sent
  const take = (id) => { const list = read(); const m = list.find((x) => x.id === id) ?? null; if (m) write(list.filter((x) => x !== m)); waiting.delete(id); return m; };
  return {
    // m: { convId, text, ... }; returns its id
    hold(m) { const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); mine.add(id); waiting.add(id); write([...read(), { ...m, id }]); return id; },
    mine: (id) => mine.has(id),
    sent: (id) => waiting.delete(id),
    take, // out of the box: it arrived, or it is given back now
    // After a new connection. load(convId) resolves to the chat's saved messages, null when there is no such chat, and throws when it cannot
    // tell. arrived(id) and lost(message, known) are called for each; known: the chat it was meant for is on the server.
    async settle({ load, arrived, lost }) {
      for (const m of read().filter((x) => !waiting.has(x.id))) {
        let messages;
        try { messages = await load(m.convId); } catch (e) { if (String(e?.message).includes('423')) continue; return; } // a locked chat, or no answer: the next connection asks again
        if (!take(m.id)) continue; // settled meanwhile
        if (messages?.some((x) => x.id === m.id)) arrived(m.id); else lost(m, !!messages?.length);
      }
    },
  };
}
