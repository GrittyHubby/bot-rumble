// Runs whole matches synchronously with compiled strategies. Shared by the Node baker and the Web Worker.
import { createMatch, stepMatch, buildView, matchResult, toReplay } from './engine.js';
import { hashStr } from './rng.js';

export const LIMITS = { decideMs: 15, strikesToDQ: 5, memoryBytes: 64 * 1024, snapshotEvery: 100 };

function now() { return (typeof performance !== 'undefined' ? performance : Date).now(); }

export function cloneMemory(mem) {
  try {
    const s = JSON.stringify(mem == null ? {} : mem);
    if (s.length > LIMITS.memoryBytes) return { __truncated: true, note: `memory exceeded ${LIMITS.memoryBytes} bytes and was reset` };
    return JSON.parse(s);
  } catch (e) { return { __error: 'memory not JSON-serializable: ' + e.message }; }
}

function snap(mem) {
  const s = JSON.stringify(mem);
  return s.length > 12000 ? { __preview: s.slice(0, 12000) + '…' } : JSON.parse(s);
}

// entrants: [{id,name,color,build,version, strategy (compiled)}]; memories: {id: obj}
export function runMatch({ seed, entrants, memories, meta, dq = [], onCalling, timeLimit = LIMITS.decideMs }) {
  const m = createMatch({ seed, entrants, dq, meta });
  const mem = {};
  for (const e of entrants) {
    mem[e.id] = cloneMemory(memories[e.id] || {});
    e.strategy.setSeed(hashStr(seed + ':' + e.id));
    m.memory[e.id].push({ t: 0, m: snap(mem[e.id]) });
  }
  const errors = {};
  while (!m.over) {
    const actions = {};
    for (const e of entrants) {
      const w = m.byId[e.id];
      if (!w.alive) continue;
      const { self, world } = buildView(m, e.id);
      if (onCalling) onCalling(e.id, m.tick);
      const t0 = now();
      try { actions[e.id] = e.strategy.decide(self, world, mem[e.id]); }
      catch (err) { actions[e.id] = null; errors[e.id] = (errors[e.id] || 0) + 1; if (errors[e.id] <= 3) m.events.push({ t: m.tick, type: 'error', by: e.id, text: String(err && err.message || err).slice(0, 120) }); }
      const dt = now() - t0;
      if (dt > timeLimit) {
        actions[e.id] = null; w.strikes++;
        m.events.push({ t: m.tick, type: 'slow', by: e.id, ms: Math.round(dt) });
        if (w.strikes >= LIMITS.strikesToDQ) { w.dq = true; w.alive = false; w.elimTick = m.tick; w.elimHow = 'dq'; m.events.push({ t: m.tick, type: 'dq', target: e.id, text: 'too slow' }); }
      }
    }
    stepMatch(m, actions);
    if (m.tick % LIMITS.snapshotEvery === 0 || m.over) for (const e of entrants) m.memory[e.id].push({ t: m.tick, m: snap(mem[e.id]) });
  }
  for (const e of entrants) {
    if (e.strategy.onMatchEnd) {
      try { e.strategy.onMatchEnd(matchResult(m, e.id), mem[e.id]); } catch (err) { /* ignore */ }
    }
    mem[e.id] = cloneMemory(mem[e.id]);
    m.memory[e.id].push({ t: m.tick + 1, m: snap(mem[e.id]), afterMatchEnd: true });
  }
  return { replay: toReplay(m), memories: mem };
}
