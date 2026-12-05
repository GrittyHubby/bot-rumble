// Shared "human in the ring" assists, used by Jump in (live.js) and by the survival simulator.
// None of this runs in bot-only generations, which stay at machine speed and fully deterministic.
import { mulberry32 } from './rng.js';

export const GRACE_TICKS = 100;          // 5 s of game time: invulnerable, invisible to bots, can't attack
export const TIME_SCALES = { gentle: 0.45, normal: 0.6, brisk: 0.8, real: 1 };

// How forgiving the bots are toward the human. delay = ticks of stale info about you (reaction time);
// whiff = chance a bot's attack on you is fumbled; iframes = after a bot lands an attack on you, other
// attacks on you are fumbled for this many ticks (recovery time, so six bots can't chain-shove you out).
export function assistFor({ practice = false, gen = 1, difficulty = 'rookie' } = {}) {
  let a;
  if (practice) a = { delay: 12, whiff: 0.55, iframes: 30 };
  else {
    const g = Math.max(1, gen | 0);
    a = g <= 1 ? { delay: 8, whiff: 0.15, iframes: 20 } : g === 2 ? { delay: 8, whiff: 0.3, iframes: 22 } : g === 3 ? { delay: 7, whiff: 0.3, iframes: 26 } : g === 4 ? { delay: 6, whiff: 0.25, iframes: 24 } : { delay: 5, whiff: 0.2, iframes: 22 };
  }
  if (difficulty === 'even') a = { delay: Math.max(1, a.delay - 3), whiff: a.whiff * 0.5, iframes: Math.round(a.iframes * 0.6) };
  return { ...a, grace: GRACE_TICKS };
}

// Keeps a short history of the human's public state so bots see where you WERE `delay` ticks ago.
export function makeAssist(cfg, seed) {
  const hist = []; let lastHit = -999;
  const rng = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  return {
    cfg,
    record(m) {
      const h = m.byId.human; if (!h) return;
      hist.push({ x: h.x, y: h.y, vx: h.vx, vy: h.vy, facing: h.facing });
      if (hist.length > 40) hist.shift();
    },
    // mutate a bot view: replace the human's position with the delayed one
    delayView(view) {
      if (!cfg.delay || !hist.length) return view;
      const o = view.world.others.find(x => x.human);
      if (!o) return view;
      const old = hist[Math.max(0, hist.length - 1 - cfg.delay)];
      const half = view.world.half;
      o.x = +old.x.toFixed(3); o.y = +old.y.toFixed(3); o.vx = +old.vx.toFixed(3); o.vy = +old.vy.toFixed(3); o.facing = +old.facing.toFixed(3);
      o.distToRope = +(half - Math.max(Math.abs(old.x), Math.abs(old.y))).toFixed(3);
      o.dist = +Math.hypot(old.x - view.self.x, old.y - view.self.y).toFixed(3);
      return view;
    },
    // fumble some attacks aimed at the human (throws of a held human are never blocked by recovery time)
    filterAction(a, tick = 0) {
      if (!a || a.target !== 'human' || !(a.act === 'shove' || a.act === 'grab')) return a;
      if (cfg.iframes && tick - lastHit < cfg.iframes) return { ...a, act: 'none' };
      if (cfg.whiff && rng() < cfg.whiff) return { ...a, act: 'none' };
      return a;
    },
    // call after stepMatch with the new events so recovery time starts when an attack actually lands
    noteEvents(events, from) {
      for (let i = from; i < events.length; i++) { const e = events[i]; if (e.target === 'human' && (e.type === 'shove' || (e.type === 'grab' && e.ok) || e.type === 'throw')) lastHit = e.t; }
    },
  };
}
