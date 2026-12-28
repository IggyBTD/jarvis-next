// One model, so default concurrency 1. Priority interactive > agent > digest, with aging so a low priority job is
// not starved forever. run(priority, fn, { signal }) holds a slot for the whole of fn (a streamed reply included) and
// releases it when fn settles, however it ends. Optionally an interactive job aborts a running lower-priority one.
// `idle` (naming a chat) is different: it never ages, any other job aborts it, and it counts neither as active nor as waiting.
export const PRIORITY = { interactive: 0, agent: 1, digest: 2, idle: 3 };

export class PreemptedError extends Error { constructor() { super('preempted by an interactive request'); this.name = 'PreemptedError'; } }

export function createQueue({ concurrency = 1, agingMs = 60_000, preempt = false, now = Date.now } = {}) {
  const waiting = [];
  const running = new Set();

  const effective = (job) => PRIORITY[job.priority] - (job.priority === 'idle' ? 0 : Math.floor((now() - job.queuedAt) / agingMs));
  const wanted = (jobs) => [...jobs].filter((j) => j.priority !== 'idle').length;
  function next() {
    while (running.size < concurrency && waiting.length) {
      let best = 0;
      for (let i = 1; i < waiting.length; i++) {
        const a = effective(waiting[i]);
        const b = effective(waiting[best]);
        if (a < b || (a === b && waiting[i].seq < waiting[best].seq)) best = i;
      }
      const job = waiting.splice(best, 1)[0];
      start(job);
    }
  }
  function start(job) {
    running.add(job);
    const ctl = new AbortController();
    job.ctl = ctl;
    const onAbort = () => ctl.abort(job.signal.reason);
    job.signal?.addEventListener('abort', onAbort, { once: true });
    job.signal?.removeEventListener('abort', job.giveUp); // the keeper's signal lives as long as the server (memory/settle.js): nothing may stay on it
    Promise.resolve().then(() => job.fn(ctl.signal)).then(job.resolve, job.reject).finally(() => {
      job.signal?.removeEventListener('abort', onAbort);
      running.delete(job);
      next();
    });
  }

  let seq = 0;
  return {
    run(priority, fn, { signal } = {}) {
      if (!(priority in PRIORITY)) return Promise.reject(new Error(`unknown priority ${priority}`));
      if (signal?.aborted) return Promise.reject(signal.reason ?? Object.assign(new Error('aborted'), { name: 'AbortError' }));
      return new Promise((resolve, reject) => {
        const giveUp = () => {
          const i = waiting.indexOf(job);
          if (i !== -1) { waiting.splice(i, 1); reject(signal.reason ?? Object.assign(new Error('aborted'), { name: 'AbortError' })); }
        };
        const job = { priority, fn, signal, resolve, reject, queuedAt: now(), seq: seq++, giveUp };
        waiting.push(job);
        signal?.addEventListener('abort', giveUp, { once: true });
        if (preempt && priority === 'interactive' && running.size >= concurrency) {
          const victim = [...running].filter((j) => j.priority !== 'interactive').sort((a, b) => PRIORITY[b.priority] - PRIORITY[a.priority])[0];
          victim?.ctl.abort(new PreemptedError());
        }
        if (priority !== 'idle') for (const j of running) if (j.priority === 'idle') j.ctl.abort(new PreemptedError());
        next();
      });
    },
    depth: () => wanted(waiting),
    active: () => wanted(running),
    snapshot: () => ({ waiting: waiting.map((j) => j.priority), running: [...running].map((j) => j.priority) }),
  };
}
