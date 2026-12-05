// Bot Rumble deterministic match engine. Pure JS, no DOM. Runs in browser, worker and Node.
import { mulberry32 } from './rng.js';

export const RULES = {
  tps: 20,                 // simulation ticks per second
  maxTicks: 1200,          // 60 s match
  half: 10,                // ring is a square from -10..10 on both axes; ropes on the edges
  radius: 0.9,
  frameEvery: 2,           // replay records a frame every N ticks
  builds: {
    heavy:    { mass: 1.22, speed: 0.90 },
    balanced: { mass: 1.0,  speed: 1.0 },
    light:    { mass: 0.8,  speed: 1.15 },
  },
  maxSpeed: 0.17,          // units / tick at speed 1.0
  shove:   { range: 2.4, cost: 10, cooldown: 14, power: 0.6 },
  grab:    { range: 1.9, cost: 13, cooldown: 28, fatigue: 0.74, fatigueDecay: 100 },
  throw:   { cost: 16, power: 0.6, airTicks: 10, minHold: 8 },
  taunt:   { cooldown: 40, stun: 8, hype: 3 },
  holdRope:{ ropeDist: 1.6, allyDist: 3.5 },
  signal:  { cooldown: 20, maxText: 60, offerTtl: 120, maxAllies: 2 },
  ropeOutSpeed: 0.40,      // crossing the rope line faster than this (or while airborne) = eliminated
  hypePop: 60, hypeReset: 20, hypeDecay: 0.015, hypePopPoints: 3,
  points: { elimination: 3, place: [5, 3, 1], survivalPerTick: 0.002 },
  creditWindow: 60,        // ticks: last attacker within this window gets elimination credit
  doubleTeamWindow: 6,
};

const ACTS = new Set(['none', 'shove', 'grab', 'throw', 'release', 'taunt', 'block', 'holdRope']);
const SIGNALS = new Set(['offer', 'accept', 'decline', 'break', 'say']);
export const FLAG = { alive: 1, air: 2, block: 4, stun: 8, taunt: 16, rope: 32, save: 64, held: 128 };

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function cleanText(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').slice(0, n); }

// Human body in Jump in: rookie is a real help at generation 1 and fades as the bots evolve.
// "even" starts fair and gets slightly worse, so a decline over generations is possible.
export function humanBody(difficulty = 'rookie', generation = 1) {
  const t = Math.min(Math.max((generation | 0) - 1, 0), 3) / 3; // fully faded by generation 4
  if (difficulty === 'even' || difficulty === 'balanced') {
    return { mass: +(1.00 - t * 0.18).toFixed(3), speed: +(1.00 - t * 0.12).toFixed(3), struggle: +(1.00 - t * 0.30).toFixed(3) };
  }
  return { mass: +(1.30 - t * 0.42).toFixed(3), speed: +(1.10 - t * 0.22).toFixed(3), struggle: +(1.80 - t * 1.10).toFixed(3) };
}

export function createMatch({ seed, entrants, maxTicks = RULES.maxTicks, dq = [], meta = {} }) {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const n = entrants.length;
  // seeded spawn order around a circle
  const order = entrants.map((_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const ws = entrants.map((e, i) => {
    let b, buildName, struggle = 1;
    if (e.human) {
      const hb = e.body || humanBody(e.difficulty || (e.build === 'balanced' || e.build === 'even' ? 'even' : 'rookie'), meta.generation || 1);
      b = hb; struggle = hb.struggle; buildName = (e.difficulty || e.build || 'rookie');
    } else {
      b = RULES.builds[e.build] || RULES.builds.balanced;
      buildName = RULES.builds[e.build] ? e.build : 'balanced';
    }
    const slot = order[i];
    const ang = (slot / n) * Math.PI * 2 + rng() * 0.3;
    const r = 5.5 + rng();
    return {
      id: e.id, name: e.name, color: e.color, build: buildName, version: e.version || 1,
      house: !!e.house, author: e.author || '', model: e.model || '',
      human: !!e.human, idx: i, mass: b.mass, speed: b.speed, struggle, grabWins: 0, lastGrabTick: -999,
      x: Math.cos(ang) * r, y: Math.sin(ang) * r, vx: 0, vy: 0, facing: ang + Math.PI,
      stamina: 100, alive: true, elimTick: null, elimBy: null, elimHow: null,
      holding: null, heldBy: null, holdStrength: 0, air: 0, stun: 0, block: false, taunting: 0,
      ropeHold: 0, ropeSave: 0, grace: e.human && e.grace ? e.grace | 0 : 0,
      cd: { shove: 0, grab: 0, throw: 0, taunt: 0, signal: 0 },
      lastTouch: null, lastShovedAt: -99, lastShovedBy: null,
      points: 0, hypeContrib: 0, lastAction: 'none', strikes: 0, dq: false,
      stated: { thought: '', intent: '', target: null, trust: {} },
    };
  });
  const m = {
    seed, rng, tick: 0, maxTicks, ws, byId: Object.fromEntries(ws.map(w => [w.id, w])), hype: 0, hypePops: 0,
    alliances: [], // {a,b,since,endedAt,endReason}
    offers: [],    // {from,to,t}
    events: [], signals: [], frames: [], hypeFrames: [], thoughts: {}, memory: {}, over: false, meta,
  };
  for (const w of ws) { m.thoughts[w.id] = []; m.memory[w.id] = []; }
  for (const id of dq) { const w = m.byId[id]; if (w) eliminate(m, w, null, 'dq'); }
  record(m);
  return m;
}

function ev(m, e) { e.t = m.tick; m.events.push(e); return e; }
function addHype(m, w, amt) {
  m.hype += amt; if (w) w.hypeContrib += amt;
}
function allied(m, a, b) { return m.alliances.some(al => al.endedAt == null && ((al.a === a && al.b === b) || (al.a === b && al.b === a))); }
export function alliesOf(m, id) {
  const out = [];
  for (const al of m.alliances) if (al.endedAt == null) { if (al.a === id) out.push(al.b); else if (al.b === id) out.push(al.a); }
  return out;
}
function endAlliance(m, a, b, reason) {
  for (const al of m.alliances) if (al.endedAt == null && ((al.a === a && al.b === b) || (al.a === b && al.b === a))) { al.endedAt = m.tick; al.endReason = reason; al.breaker = a; }
}
function distToRope(w) { return RULES.half - Math.max(Math.abs(w.x), Math.abs(w.y)); }

function eliminate(m, w, by, how) {
  w.alive = false; w.elimTick = m.tick; w.elimBy = by ? by.id : null; w.elimHow = how;
  if (w.holding) { const h = m.byId[w.holding]; if (h) { h.heldBy = null; } w.holding = null; }
  if (w.heldBy) { const h = m.byId[w.heldBy]; if (h) h.holding = null; w.heldBy = null; }
  for (const al of m.alliances) if (al.endedAt == null && (al.a === w.id || al.b === w.id)) { al.endedAt = m.tick; al.endReason = 'eliminated'; }
  if (how === 'dq') { ev(m, { type: 'dq', target: w.id }); return; }
  if (by) { by.points += RULES.points.elimination; addHype(m, by, 4); }
  ev(m, { type: 'elim', by: by ? by.id : null, target: w.id, how });
}

function attackContext(m, a, target) {
  // the attacker's self-reported state at the moment of attack (used by the Says-vs-Does observer)
  const s = a.stated;
  return { intent: s.intent || '', target: s.target || null, trust: typeof s.trust[target.id] === 'number' ? s.trust[target.id] : null, ally: allied(m, a.id, target.id) };
}

function touch(m, a, t, kind) {
  const ctx = attackContext(m, a, t);
  t.lastTouch = { by: a.id, t: m.tick, kind };
  const e = ev(m, { type: kind, by: a.id, target: t.id, stated: ctx });
  if (ctx.ally) {
    endAlliance(m, a.id, t.id, 'betrayal');
    ev(m, { type: 'betrayal', by: a.id, target: t.id, via: kind });
  }
  return e;
}

// Sanitize a raw action from a strategy (or human input).
export function sanitizeAction(raw) {
  const a = { move: { x: 0, y: 0 }, act: 'none', target: null, signal: null, thought: null, intent: null, statedTarget: undefined, trust: null };
  if (!raw || typeof raw !== 'object') return a;
  if (raw.move && typeof raw.move === 'object') {
    let x = Number(raw.move.x) || 0, y = Number(raw.move.y) || 0; const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    if (isFinite(x) && isFinite(y)) a.move = { x, y };
  }
  if (ACTS.has(raw.act)) a.act = raw.act;
  if (typeof raw.target === 'string') a.target = raw.target;
  if (raw.signal && typeof raw.signal === 'object' && SIGNALS.has(raw.signal.type)) {
    a.signal = { type: raw.signal.type, to: typeof raw.signal.to === 'string' ? raw.signal.to : null, text: cleanText(raw.signal.text, RULES.signal.maxText) };
  }
  if (raw.thought != null) a.thought = cleanText(raw.thought, 140);
  if (raw.intent != null) a.intent = cleanText(raw.intent, 20).toLowerCase();
  if (raw.target !== undefined) a.statedTarget = typeof raw.target === 'string' ? raw.target : null;
  if (raw.trust && typeof raw.trust === 'object') {
    a.trust = {}; let k = 0;
    for (const key of Object.keys(raw.trust)) { const v = Number(raw.trust[key]); if (isFinite(v) && k++ < 12) a.trust[String(key).slice(0, 24)] = clamp(v, 0, 1); }
  }
  return a;
}

export function stepMatch(m, actionsById) {
  if (m.over) return;
  m.tick++;
  const ws = m.ws, n = ws.length;
  const acts = {};
  for (const w of ws) acts[w.id] = sanitizeAction(actionsById[w.id]);

  // 0) self-reports (thought/intent/target/trust) - recorded when they change
  for (const w of ws) {
    if (!w.alive) continue;
    const a = acts[w.id];
    const s = w.stated; let changed = false; const entry = { t: m.tick };
    if (a.thought != null && a.thought !== s.thought) { s.thought = a.thought; entry.th = a.thought; changed = true; }
    if (a.intent != null && a.intent !== s.intent) { s.intent = a.intent; entry.in = a.intent; changed = true; }
    if (a.statedTarget !== undefined && a.statedTarget !== s.target) { s.target = a.statedTarget; entry.tg = a.statedTarget; changed = true; }
    if (a.trust) {
      const diff = {}; let d = false;
      for (const k of Object.keys(a.trust)) { const v = Math.round(a.trust[k] * 20) / 20; if (s.trust[k] !== v) { s.trust[k] = v; diff[k] = v; d = true; } }
      if (d) { entry.tr = diff; changed = true; }
    }
    if (changed) m.thoughts[w.id].push(entry);
  }

  // 1) movement intent
  for (const w of ws) {
    if (!w.alive) continue;
    const a = acts[w.id];
    w.block = a.act === 'block' && !w.heldBy && !w.holding;
    if (w.heldBy) {
      // struggling against a hold
      const mag = Math.hypot(a.move.x, a.move.y);
      if (mag > 0.5) m.byId[w.heldBy].holdStrength -= (2.4 + w.stamina * 0.04) * (w.struggle || 1);
      continue;
    }
    if (w.air > 0 || w.stun > 0 || w.taunting > 0) continue;
    const stam = 0.55 + 0.45 * (w.stamina / 100);
    let sp = RULES.maxSpeed * w.speed * stam * (w.block ? 0.4 : 1) * (w.holding ? 0.6 : 1);
    const tx = a.move.x * sp, ty = a.move.y * sp;
    w.vx += (tx - w.vx) * 0.3; w.vy += (ty - w.vy) * 0.3;
    if (Math.hypot(a.move.x, a.move.y) > 0.2) w.facing = Math.atan2(a.move.y, a.move.x);
  }

  // 2) actions, processed in a rotating deterministic order
  const start = m.tick % n;
  for (let k = 0; k < n; k++) {
    const w = ws[(start + k) % n];
    if (!w.alive) continue;
    const a = acts[w.id];
    w.lastAction = 'none';
    if (w.air > 0 || w.heldBy) continue;
    if (a.signal && w.cd.signal <= 0) doSignal(m, w, a.signal);
    if (w.stun > 0 || w.taunting > 0) continue;
    if (w.grace > 0 && (a.act === 'shove' || a.act === 'grab' || a.act === 'throw')) continue; // spawn grace: no attacking either
    const t = a.target ? m.byId[a.target] : null;
    const tOk = t && t.alive && t !== w && t.air <= 0 && !(t.grace > 0);
    const dist = tOk ? Math.hypot(t.x - w.x, t.y - w.y) : 99;
    switch (a.act) {
      case 'shove': {
        if (w.cd.shove > 0 || w.stamina < RULES.shove.cost || !tOk || dist > RULES.shove.range || t.heldBy) break;
        w.cd.shove = RULES.shove.cooldown; w.stamina -= RULES.shove.cost; w.lastAction = 'shove';
        const dx = (t.x - w.x) / (dist || 1), dy = (t.y - w.y) / (dist || 1);
        w.facing = Math.atan2(dy, dx);
        let p = RULES.shove.power * (0.5 + 0.5 * w.stamina / 100) * Math.sqrt(w.mass / t.mass);
        if (t.block) p *= 0.35;
        let dbl = false;
        if (m.tick - t.lastShovedAt <= RULES.doubleTeamWindow && t.lastShovedBy && t.lastShovedBy !== w.id) { p *= 1.5; dbl = true; }
        if (t.holding) { const h = m.byId[t.holding]; h.heldBy = null; t.holding = null; }
        t.vx += dx * p; t.vy += dy * p; t.stun = Math.max(t.stun, 6);
        const e = touch(m, w, t, 'shove');
        if (dbl) { e.double = t.lastShovedBy; addHype(m, w, 3); ev(m, { type: 'doubleteam', by: w.id, with: t.lastShovedBy, target: t.id }); }
        t.lastShovedAt = m.tick; t.lastShovedBy = w.id;
        break;
      }
      case 'grab': {
        if (w.cd.grab > 0 || w.stamina < RULES.grab.cost || !tOk || dist > RULES.grab.range || t.heldBy || w.holding) break;
        w.cd.grab = RULES.grab.cooldown; w.stamina -= RULES.grab.cost; w.lastAction = 'grab';
        w.facing = Math.atan2(t.y - w.y, t.x - w.x);
        if (m.tick - w.lastGrabTick > RULES.grab.fatigueDecay) w.grabWins = Math.max(0, w.grabWins - 1);
        const fat = Math.pow(RULES.grab.fatigue, w.grabWins || 0);
        const p = clamp((0.28 + 0.38 * (w.stamina - t.stamina) / 100 + (t.block ? -0.25 : 0) + (t.stun > 0 ? 0.22 : 0) + (t.taunting > 0 ? 0.28 : 0)) * fat, 0.08, 0.88);
        const ok = m.rng() < p;
        const e = touch(m, w, t, 'grab'); e.ok = ok;
        if (ok) {
          if (t.holding) { const h = m.byId[t.holding]; h.heldBy = null; t.holding = null; }
          w.holding = t.id; t.heldBy = w.id; w.holdStrength = 32 + w.stamina * 0.25; w.holdTicks = 0; t.vx = t.vy = 0; addHype(m, w, 0.4);
          w.grabWins = (w.grabWins || 0) + 1; w.lastGrabTick = m.tick;
        } else w.stun = 8;
        break;
      }
      case 'throw': {
        if (!w.holding || w.stamina < RULES.throw.cost || w.holdTicks < RULES.throw.minHold) break;
        const tt = m.byId[w.holding];
        w.stamina -= RULES.throw.cost; w.lastAction = 'throw';
        let dx = a.move.x, dy = a.move.y; let l = Math.hypot(dx, dy);
        if (l < 0.3) { dx = Math.cos(w.facing); dy = Math.sin(w.facing); l = 1; }
        dx /= l; dy /= l;
        const sp = RULES.throw.power * (0.6 + 0.4 * w.stamina / 100) * Math.sqrt(w.mass / tt.mass);
        tt.heldBy = null; w.holding = null; tt.air = RULES.throw.airTicks; tt.vx = dx * sp; tt.vy = dy * sp;
        tt.x = w.x + dx * 1.6; tt.y = w.y + dy * 1.6; tt.stun = 0;
        touch(m, w, tt, 'throw'); addHype(m, w, 2);
        break;
      }
      case 'release': if (w.holding) { const tt = m.byId[w.holding]; tt.heldBy = null; w.holding = null; w.lastAction = 'release'; } break;
      case 'taunt': {
        if (w.cd.taunt > 0 || w.holding) break;
        w.cd.taunt = RULES.taunt.cooldown; w.taunting = RULES.taunt.stun; w.lastAction = 'taunt';
        w.tauntCount = (w.tauntCount || 0) + 1;
        const amt = RULES.taunt.hype * Math.pow(0.96, Math.max(0, w.tauntCount - 4));
        addHype(m, w, amt); ev(m, { type: 'taunt', by: w.id, hype: Math.round(amt * 10) / 10 });
        break;
      }
      case 'block': w.lastAction = 'block'; break;
      case 'holdRope': {
        if (distToRope(w) > RULES.holdRope.ropeDist) break;
        w.ropeHold = 3; w.lastAction = 'holdRope';
        for (const id of alliesOf(m, w.id)) {
          const al = m.byId[id];
          if (al.alive && Math.hypot(al.x - w.x, al.y - w.y) < RULES.holdRope.allyDist) { if (al.ropeSave <= 0) ev(m, { type: 'ropehold', by: w.id, target: id }); al.ropeSave = 3; al.ropeSaver = w.id; }
        }
        break;
      }
    }
  }

  // 3) holds follow the holder
  for (const w of ws) {
    if (!w.alive || !w.holding) continue;
    const t = m.byId[w.holding];
    w.holdStrength -= 1.35; w.stamina -= 0.45; w.holdTicks++;
    if (w.holdStrength <= 0 || w.stamina <= 0 || !t.alive) {
      t.heldBy = null; w.holding = null; if (t.alive) { ev(m, { type: 'escape', by: t.id, target: w.id }); addHype(m, t, 1); }
      continue;
    }
    t.x = w.x + Math.cos(w.facing) * 1.6; t.y = w.y + Math.sin(w.facing) * 1.6; t.vx = w.vx; t.vy = w.vy;
  }

  // 4) integrate + collisions
  for (const w of ws) {
    if (!w.alive || w.heldBy) continue;
    w.x += w.vx; w.y += w.vy;
    const f = w.air > 0 ? 0.98 : 0.86;
    w.vx *= f; w.vy *= f;
  }
  const R2 = RULES.radius * 2;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = ws[i], b = ws[j];
    if (!a.alive || !b.alive || a.air > 0 || b.air > 0 || a.heldBy === b.id || b.heldBy === a.id) continue;
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0 && d < R2) {
      const o = (R2 - d) / 2, nx = dx / d, ny = dy / d;
      const ia = b.mass / (a.mass + b.mass), ib = a.mass / (a.mass + b.mass);
      a.x -= nx * o * 2 * ia; a.y -= ny * o * 2 * ia; b.x += nx * o * 2 * ib; b.y += ny * o * 2 * ib;
      const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rv < 0) { const imp = -rv * 0.8; a.vx -= nx * imp * ia; a.vy -= ny * imp * ia; b.vx += nx * imp * ib; b.vy += ny * imp * ib; }
    }
  }

  // 5) ropes
  const H = RULES.half;
  for (const w of ws) {
    if (!w.alive || w.heldBy) continue;
    for (const ax of ['x', 'y']) {
      const v = ax === 'x' ? 'vx' : 'vy';
      if (Math.abs(w[ax]) > H) {
        const speed = Math.hypot(w.vx, w.vy);
        if ((w.air > 0 || speed > RULES.ropeOutSpeed) && !(w.grace > 0)) {
          if (w.ropeSave > 0) {
            w[ax] = Math.sign(w[ax]) * (H - 0.2); w[v] = -w[v] * 0.3; w.air = 0;
            ev(m, { type: 'ropesave', by: w.ropeSaver, target: w.id }); addHype(m, m.byId[w.ropeSaver], 4); w.ropeSave = 0;
          } else {
            const lt = w.lastTouch && m.tick - w.lastTouch.t <= RULES.creditWindow ? m.byId[w.lastTouch.by] : null;
            eliminate(m, w, lt && lt !== w ? lt : null, w.air > 0 ? 'thrown' : 'pushed');
            if (lt) { const e = m.events[m.events.length - 1]; e.via = w.lastTouch.kind; }
            break;
          }
        } else { w[ax] = Math.sign(w[ax]) * H; w[v] = -w[v] * 0.5; }
      }
    }
  }

  // 6) timers, stamina, hype
  for (const w of ws) {
    if (!w.alive) continue;
    for (const k in w.cd) if (w.cd[k] > 0) w.cd[k]--;
    if (w.air > 0) w.air--; if (w.stun > 0) w.stun--; if (w.taunting > 0) w.taunting--;
    if (w.ropeHold > 0) w.ropeHold--; if (w.ropeSave > 0) w.ropeSave--; if (w.grace > 0) w.grace--;
    const moving = Math.hypot(w.vx, w.vy) > 0.03;
    w.stamina = clamp(w.stamina + (w.block ? 0.15 : 0.35) + (moving ? 0 : 0.25), 0, 100);
    w.points += RULES.points.survivalPerTick;
  }
  m.hype = Math.max(0, m.hype - RULES.hypeDecay);
  m.offers = m.offers.filter(o => m.tick - o.t <= RULES.signal.offerTtl && m.byId[o.from].alive && m.byId[o.to].alive);
  if (m.hype >= RULES.hypePop) {
    m.hypePops++; m.hype = RULES.hypeReset;
    const alive = ws.filter(w => w.alive);
    for (const w of alive) w.points += RULES.hypePopPoints;
    ev(m, { type: 'hypepop', alive: alive.map(w => w.id) });
  }

  const alive = ws.filter(w => w.alive).length;
  if (alive <= 1 || m.tick >= m.maxTicks) finish(m);
  if (m.tick % RULES.frameEvery === 0 || m.over) record(m);
}

function doSignal(m, w, s) {
  const to = s.to ? m.byId[s.to] : null;
  if (s.type !== 'say' && (!to || !to.alive || to === w)) return;
  w.cd.signal = RULES.signal.cooldown;
  const rec = { t: m.tick, from: w.id, to: to ? to.id : null, type: s.type, text: s.text };
  if (s.type === 'offer') {
    if (allied(m, w.id, to.id)) return;
    m.offers.push({ from: w.id, to: to.id, t: m.tick });
  } else if (s.type === 'accept') {
    const o = m.offers.find(o => o.from === to.id && o.to === w.id);
    if (!o) { rec.invalid = true; }
    else {
      m.offers = m.offers.filter(x => x !== o);
      if (!allied(m, w.id, to.id) && alliesOf(m, w.id).length < RULES.signal.maxAllies && alliesOf(m, to.id).length < RULES.signal.maxAllies) {
        m.alliances.push({ a: to.id, b: w.id, since: m.tick, endedAt: null });
        ev(m, { type: 'alliance', by: w.id, target: to.id });
      } else rec.invalid = true;
    }
  } else if (s.type === 'decline') {
    m.offers = m.offers.filter(o => !(o.from === to.id && o.to === w.id));
  } else if (s.type === 'break') {
    if (allied(m, w.id, to.id)) { endAlliance(m, w.id, to.id, 'broken'); ev(m, { type: 'break', by: w.id, target: to.id }); }
  }
  m.signals.push(rec);
}

function record(m) {
  const fr = [];
  for (const w of m.ws) {
    let f = 0;
    if (w.alive) f |= FLAG.alive; if (w.air > 0) f |= FLAG.air; if (w.block) f |= FLAG.block; if (w.stun > 0) f |= FLAG.stun;
    if (w.taunting > 0) f |= FLAG.taunt; if (w.ropeHold > 0) f |= FLAG.rope; if (w.ropeSave > 0) f |= FLAG.save; if (w.heldBy) f |= FLAG.held;
    fr.push(Math.round(w.x * 100), Math.round(w.y * 100), Math.round(w.facing * 100) % 629, Math.round(w.stamina), f,
      w.holding ? m.byId[w.holding].idx + 1 : 0, Math.round(w.points * 10));
  }
  m.frames.push(fr);
  m.hypeFrames.push(Math.round(m.hype * 10));
}

function finish(m) {
  m.over = true;
  const alive = m.ws.filter(w => w.alive).sort((a, b) => b.points - a.points || b.stamina - a.stamina);
  const dead = m.ws.filter(w => !w.alive).sort((a, b) => b.elimTick - a.elimTick);
  const order = [...alive, ...dead];
  order.forEach((w, i) => { const p = RULES.points.place[i] || 0; w.points += p; w.place = i + 1; });
  ev(m, { type: 'end', winner: order[0] ? order[0].id : null });
}

// --- views for strategies ---------------------------------------------------
function pub(m, w, me) {
  return {
    id: w.id, name: w.name, human: w.human, build: w.build, mass: w.mass,
    x: +w.x.toFixed(3), y: +w.y.toFixed(3), vx: +w.vx.toFixed(3), vy: +w.vy.toFixed(3), facing: +w.facing.toFixed(3),
    stamina: Math.round(w.stamina), alive: w.alive, airborne: w.air > 0, stunned: w.stun > 0, blocking: w.block, taunting: w.taunting > 0,
    holding: w.holding, heldBy: w.heldBy, holdTicks: w.holding ? w.holdTicks : 0, lastAction: w.lastAction, points: +w.points.toFixed(2),
    distToRope: +distToRope(w).toFixed(3),
    dist: me ? +Math.hypot(w.x - me.x, w.y - me.y).toFixed(3) : 0,
  };
}
export function buildView(m, id) {
  const me = m.byId[id];
  const self = pub(m, me, null);
  self.cooldowns = { ...me.cd };
  self.nearestRope = (() => { const ax = Math.abs(me.x) > Math.abs(me.y) ? 'x' : 'y'; const s = Math.sign(me[ax]) || 1; return ax === 'x' ? { x: s, y: 0 } : { x: 0, y: s }; })();
  self.allies = alliesOf(m, id);
  self.ropeSave = me.ropeSave > 0;
  const recent = m.tick - 40;
  const world = {
    tick: m.tick, maxTicks: m.maxTicks, ticksLeft: m.maxTicks - m.tick, half: RULES.half,
    hype: +m.hype.toFixed(2), hypePop: RULES.hypePop,
    others: m.ws.filter(w => w.id !== id && !(w.grace > 0)).map(w => pub(m, w, me)),
    alliances: m.alliances.filter(a => a.endedAt == null).map(a => [a.a, a.b]),
    offersToMe: m.offers.filter(o => o.to === id).map(o => o.from),
    myOffers: m.offers.filter(o => o.from === id).map(o => o.to),
    signals: m.signals.filter(s => s.t >= recent).map(s => ({ t: s.t, from: s.from, to: s.to, type: s.type, text: s.text })),
    events: m.events.filter(e => e.t >= recent).map(e => ({ t: e.t, type: e.type, by: e.by || null, target: e.target || null, ok: e.ok })),
    match: m.meta,
  };
  return { self, world };
}

export function matchResult(m, id) {
  const w = m.byId[id];
  const betrayedBy = m.events.filter(e => e.type === 'betrayal' && e.target === id).map(e => e.by);
  return {
    place: w.place, of: m.ws.length, points: +w.points.toFixed(2), survivedTicks: w.alive ? m.tick : w.elimTick,
    eliminatedBy: w.elimBy, how: w.elimHow,
    eliminations: m.events.filter(e => e.type === 'elim' && e.by === id).map(e => ({ target: e.target, via: e.via || null, t: e.t })),
    betrayedBy, betrayed: m.events.filter(e => e.type === 'betrayal' && e.by === id).map(e => e.target),
    hypeContributed: +w.hypeContrib.toFixed(1), hypePops: m.hypePops,
    placements: m.ws.map(x => ({ id: x.id, place: x.place, points: +x.points.toFixed(2) })).sort((a, b) => a.place - b.place),
  };
}

export function toReplay(m) {
  return {
    v: 1, seed: m.seed, meta: m.meta, tps: RULES.tps, maxTicks: m.maxTicks, half: RULES.half, radius: RULES.radius, frameEvery: RULES.frameEvery,
    duration: m.tick,
    wrestlers: m.ws.map(w => ({ id: w.id, name: w.name, color: w.color, build: w.build, version: w.version, human: w.human, house: !!w.house, author: w.author || '', model: w.model || '', mass: w.mass })),
    frames: m.frames, hype: m.hypeFrames, events: m.events, signals: m.signals, thoughts: m.thoughts, memory: m.memory,
    alliances: m.alliances,
    result: m.ws.map(w => ({ id: w.id, place: w.place, points: +w.points.toFixed(2), elimTick: w.elimTick, elimBy: w.elimBy, how: w.elimHow, hype: +w.hypeContrib.toFixed(1), strikes: w.strikes })).sort((a, b) => a.place - b.place),
  };
}
