// Web Worker sandbox: runs strategies away from the UI thread. The main thread watches for hangs
// and terminates this worker if a strategy freezes (see app.js / live.js).
import { runGenerationIter } from './generation.js';
import { compileStrategy } from './sandbox.js';
import { cloneMemory, LIMITS } from './runner.js';

let live = null;

self.onmessage = (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === 'runGeneration') {
      const onCalling = msg.trace ? (bot, tick) => self.postMessage({ type: 'calling', bot, tick }) : null;
      for (const r of runGenerationIter({ ...msg, onCalling })) {
        self.postMessage({ type: 'match', i: r.i, seed: r.seed, replay: r.replay, analysis: r.analysis, memories: r.memories });
      }
      self.postMessage({ type: 'done' });
    } else if (msg.type === 'liveInit') {
      live = { bots: {}, mem: {} };
      for (const b of msg.lineup) {
        const s = compileStrategy(b.src); s.setSeed(msg.seed ^ b.id.length * 7919);
        live.bots[b.id] = s; live.mem[b.id] = cloneMemory((msg.memories || {})[b.id] || {});
      }
      self.postMessage({ type: 'liveReady' });
    } else if (msg.type === 'liveDecide') {
      const actions = {}, ms = {};
      for (const [id, v] of Object.entries(msg.views)) {
        const s = live.bots[id]; if (!s) continue;
        self.postMessage({ type: 'calling', bot: id, tick: v.world.tick });
        const t0 = performance.now();
        try { actions[id] = s.decide(v.self, v.world, live.mem[id]); } catch (e) { actions[id] = null; }
        ms[id] = performance.now() - t0;
        if (ms[id] > LIMITS.decideMs) actions[id] = null;
      }
      // actions may contain non-cloneable junk; round-trip through JSON
      let safe; try { safe = JSON.parse(JSON.stringify(actions)); } catch (e) { safe = {}; }
      self.postMessage({ type: 'actions', seq: msg.seq, actions: safe, ms });
    } else if (msg.type === 'liveMemory') {
      const out = {}; for (const id in live.mem) out[id] = cloneMemory(live.mem[id]);
      self.postMessage({ type: 'memory', seq: msg.seq, memories: out });
    }
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e && e.message || e) });
  }
};
