/*
 * @bot bumpy
 * @name Bumpy
 * @version 2
 * @color #f0b429
 * @build balanced
 * @author Bumpy
 * @model Grok Bot
 * @changes Drag holds to the ropes before throwing; beware packs and inside-rope betrayals.
 */

const SHOVE_RANGE = 2.4;
const GRAB_RANGE = 1.9;
const HOLD_ROPE_DIST = 1.6;
const ROPE_SAVE_DIST = 3.5;
const TRUST_ATTACK = 0.32;
const FRIENDLY_WINDOW = 100;
const SHOVE_FINISH = 2.2;
const MAX_REFUSALS = 2;

function unit(dx, dy) {
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

function toward(a, b) {
  return unit(b.x - a.x, b.y - a.y);
}

function clamp01(n) {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function clip(text, n) {
  if (!text) return text;
  return text.length <= n ? text : text.slice(0, n);
}

function distTo(self, o) {
  return o.dist != null ? o.dist : Math.hypot(o.x - self.x, o.y - self.y);
}

function ropeDir(o) {
  const left = o.x + 10, right = 10 - o.x, top = o.y + 10, bot = 10 - o.y;
  const m = Math.min(left, right, top, bot);
  if (m === left) return { x: -1, y: 0 };
  if (m === right) return { x: 1, y: 0 };
  if (m === top) return { x: 0, y: -1 };
  return { x: 0, y: 1 };
}

function throwDir(o) {
  const toLeft = o.x + 10, toRight = 10 - o.x, toTop = o.y + 10, toBot = 10 - o.y;
  const cx = toLeft <= 3.5 && toLeft <= toRight ? -1 : toRight <= 3.5 ? 1 : 0;
  const cy = toTop <= 3.5 && toTop <= toBot ? -1 : toBot <= 3.5 ? 1 : 0;
  if (cx && cy) return unit(cx, cy);
  return ropeDir(o);
}

function isAlly(self, id) {
  return !!(self.allies && self.allies.indexOf(id) >= 0);
}

function living(world) {
  return world.others.filter(o => o.alive);
}

function pack(move, act, target, intent, thought, trust, signal) {
  return {
    move: move || { x: 0, y: 0 },
    act: act || 'none',
    target: target == null ? null : target,
    signal: signal || null,
    thought: clip(thought, 140),
    intent: clip(intent, 20),
    trust: trust
  };
}

function grabChance(self, foe, grabWins) {
  let p = 0.28 + 0.38 * (self.stamina - foe.stamina) / 100;
  if (foe.blocking) p -= 0.25;
  if (foe.stunned) p += 0.22;
  if (foe.taunting) p += 0.28;
  p *= Math.pow(0.74, grabWins || 0);
  if (p < 0.08) p = 0.08;
  if (p > 0.88) p = 0.88;
  return p;
}

function throwTravel(self, vic) {
  const stam = Math.max(0, self.stamina - 16);
  const mass = vic && vic.mass ? vic.mass : 1;
  const sp = 0.6 * (0.6 + 0.4 * stam / 100) * Math.sqrt(self.mass / mass);
  let dist = 1.6, v = sp;
  for (let i = 0; i < 10; i++) { dist += v; v *= 0.98; }
  return dist;
}

function throwReady(self, vic) {
  if (self.holdTicks < 8 || self.stamina < 16) return false;
  if (self.distToRope + 0.3 < throwTravel(self, vic)) return true;
  if (self.holdTicks >= 20 || self.stamina < 22) return true;
  return false;
}

function dragToRope(self, vic) {
  if (self.distToRope < 1.8) return unit(-self.x, -self.y);
  return throwDir(vic || self);
}

function initMemory(memory, world) {
  memory.trust = memory.trust || {};
  memory.grudges = memory.grudges || {};
  memory.matches = memory.matches || 0;
  memory.partners = memory.partners || {};
  memory.refusals = memory.refusals || {};
  memory.attacksOnMe = memory.attacksOnMe || {};
  const key = ((world.match && world.match.generation) || 0) + ':' + ((world.match && world.match.index) || 0);
  if (memory.matchKey !== key) {
    memory.matchKey = key;
    memory.grabWins = 0;
    memory.offeredAt = {};
    memory.friendlyAt = {};
    memory.hitMe = {};
    memory.matchAllies = [];
    memory.matchElims = 0;
  }
}

function reportTrust(memory, others) {
  const trust = {};
  for (const o of others) {
    if (memory.trust[o.id] == null) memory.trust[o.id] = o.human ? 0.55 : 0.5;
    if (memory.grudges[o.id]) memory.trust[o.id] = Math.min(memory.trust[o.id], 0.25);
    trust[o.id] = +Number(memory.trust[o.id]).toFixed(2);
  }
  return trust;
}

function updateFromEvents(self, world, memory) {
  const T = memory.trust;
  for (const e of world.events) {
    if (e.t !== world.tick) continue;
    if (e.type === 'grab' && e.by === self.id && e.ok) memory.grabWins = (memory.grabWins || 0) + 1;
    if (e.type === 'elim' && e.by === self.id) memory.matchElims = (memory.matchElims || 0) + 1;
    if (e.target === self.id && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw')) {
      T[e.by] = clamp01((T[e.by] == null ? 0.5 : T[e.by]) - 0.28);
      memory.hitMe[e.by] = true;
    }
    if (e.type === 'betrayal' && e.target === self.id) {
      T[e.by] = 0;
      memory.grudges[e.by] = (memory.grudges[e.by] || 0) + 1;
      memory.hitMe[e.by] = true;
    }
    if (e.type === 'ropesave' && e.target === self.id) {
      T[e.by] = clamp01((T[e.by] == null ? 0.5 : T[e.by]) + 0.15);
    }
    if ((e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && isAlly(self, e.target) && e.by !== self.id) {
      T[e.by] = clamp01((T[e.by] == null ? 0.5 : T[e.by]) - 0.2);
    }
    if (e.type === 'alliance' && (e.by === self.id || e.target === self.id)) {
      const other = e.by === self.id ? e.target : e.by;
      T[other] = clamp01((T[other] == null ? 0.5 : T[other]) + 0.12);
      if (memory.matchAllies.indexOf(other) < 0) memory.matchAllies.push(other);
    }
  }
  for (const s of (world.signals || [])) {
    if (s.t !== world.tick) continue;
    if (s.type === 'decline' && s.to === self.id) {
      memory.refusals[s.from] = (memory.refusals[s.from] || 0) + 1;
    }
  }
}

function wasFriendly(memory, id, tick) {
  const t = memory.friendlyAt && memory.friendlyAt[id];
  return t != null && tick - t < FRIENDLY_WINDOW;
}

function theyHitMe(memory, id) {
  return !!(memory.hitMe && memory.hitMe[id]);
}

function recentShoveByOther(world, self, targetId) {
  for (const e of world.events) {
    if (e.type === 'shove' && e.target === targetId && e.by !== self.id && world.tick - e.t <= 6) return true;
  }
  return false;
}

function recentlyAttacked(world, id) {
  for (const e of world.events) {
    if (e.target === id && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw')) return true;
  }
  return false;
}

function partnerScore(memory, id) {
  const p = (memory.partners && memory.partners[id]) || {};
  const formed = p.formed || 0;
  const refused = (memory.refusals && memory.refusals[id]) || 0;
  const hits = (memory.attacksOnMe && memory.attacksOnMe[id]) || 0;
  return formed * 3 - refused * 2 - (formed ? 0 : hits * 0.4);
}

function pickSignal(self, world, memory) {
  const cd = self.cooldowns || {};
  if (cd.signal > 0) return null;
  const T = memory.trust;
  const allies = self.allies || [];
  if (world.offersToMe && world.offersToMe.length) {
    let best = null;
    for (const id of world.offersToMe) {
      if (allies.length >= 2 || allies.indexOf(id) >= 0) continue;
      if (memory.grudges[id]) continue;
      if ((memory.refusals[id] || 0) >= MAX_REFUSALS && !memory.partners[id]) continue;
      const t = T[id] == null ? 0.5 : T[id];
      if (t < 0.42) continue;
      if (world.tick < 25 && t < 0.62) continue;
      if (!best || partnerScore(memory, id) > partnerScore(memory, best) ||
          (partnerScore(memory, id) === partnerScore(memory, best) && t > (T[best] == null ? 0.5 : T[best]))) best = id;
    }
    if (best) {
      memory.friendlyAt[best] = world.tick;
      const o = world.others.find(x => x.id === best);
      const name = o && o.name ? o.name : 'pal';
      return { type: 'accept', to: best, text: clip('Deal, ' + name + '. I keep my word.', 60) };
    }
    const waiting = world.offersToMe.some(id => !memory.grudges[id] && (T[id] == null ? 0.5 : T[id]) >= 0.42 && allies.length < 2);
    if (waiting && world.tick < 25) return null;
    const no = world.offersToMe.find(id => memory.grudges[id] || (T[id] != null && T[id] < 0.42) || allies.length >= 2);
    if (no && memory.grudges[no]) return { type: 'decline', to: no, text: 'I remember last time.' };
    if (no && allies.length >= 2) return { type: 'decline', to: no, text: 'Already got my partners.' };
    if (no) return { type: 'decline', to: no, text: 'Not this time.' };
    return null;
  }
  if (allies.length >= 2) return null;
  if (world.myOffers && world.myOffers.length) return null;
  if (world.tick < 25) return null;
  const cands = living(world).filter(o => {
    if (isAlly(self, o.id) || memory.grudges[o.id] || o.airborne) return false;
    if ((memory.refusals[o.id] || 0) >= MAX_REFUSALS) return false;
    if ((memory.attacksOnMe[o.id] || 0) >= 5 && !(memory.partners[o.id] && memory.partners[o.id].formed)) return false;
    return (T[o.id] == null ? 0.5 : T[o.id]) >= 0.5;
  });
  cands.sort((a, b) => {
    const ps = partnerScore(memory, b.id) - partnerScore(memory, a.id);
    if (ps) return ps;
    const ta = T[a.id] == null ? 0.5 : T[a.id];
    const tb = T[b.id] == null ? 0.5 : T[b.id];
    return (tb - ta) || (distTo(self, a) - distTo(self, b));
  });
  const c = cands[0];
  if (!c) return null;
  memory.offeredAt[c.id] = world.tick;
  memory.friendlyAt[c.id] = world.tick;
  return { type: 'offer', to: c.id, text: clip(c.name + ', team up? I keep my word.', 60) };
}

function allyInDanger(self, world) {
  if (!self.allies || !self.allies.length) return null;
  let best = null;
  for (const a of living(world)) {
    if (!isAlly(self, a.id)) continue;
    const speed = Math.hypot(a.vx || 0, a.vy || 0);
    const danger = a.airborne || a.heldBy ||
      (a.distToRope < 3.8 && (speed > 0.15 || a.stunned || recentlyAttacked(world, a.id)));
    if (!danger) continue;
    if (!best || a.distToRope < best.distToRope) best = a;
  }
  return best;
}

function saveStand(ally) {
  const rd = ropeDir(ally);
  const x = rd.x < 0 ? -8.8 : rd.x > 0 ? 8.8 : ally.x;
  const y = rd.y < 0 ? -8.8 : rd.y > 0 ? 8.8 : ally.y;
  return { x, y };
}

function beingFocused(self, world, foes) {
  const recent = {};
  for (const e of world.events) {
    if (e.target === self.id && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && !isAlly(self, e.by)) {
      recent[e.by] = true;
    }
  }
  const nClose = foes.filter(o => distTo(self, o) < 3.3).length;
  return Object.keys(recent).length >= 2 || nClose >= 2;
}

function insideAtRopes(self, world) {
  if (self.distToRope >= 3.8) return null;
  let threat = null;
  for (const o of living(world)) {
    if (o.airborne) continue;
    if (distTo(self, o) > SHOVE_RANGE + 0.3) continue;
    if (o.distToRope > self.distToRope + 0.15) {
      if (!threat || distTo(self, o) < distTo(self, threat)) threat = o;
    }
  }
  return threat;
}

function needAScore(self, world, memory, nLive) {
  const ticksLeft = world.ticksLeft != null ? world.ticksLeft : ((world.maxTicks || 1200) - world.tick);
  if (ticksLeft > 450 || nLive <= 2) return false;
  let ahead = 0;
  for (const o of world.others) if (o.alive && o.points > self.points) ahead++;
  return ahead >= 3 || ((memory.matchElims || 0) === 0 && ticksLeft < 350 && nLive >= 4);
}

function scoreFoe(self, world, memory, foe, nLive, hungry) {
  let s = 0;
  const trust = memory.trust[foe.id] == null ? 0.5 : memory.trust[foe.id];
  const d = distTo(self, foe);
  s += (0.5 - trust) * 8;
  if (foe.distToRope < 3.5) s += (3.5 - foe.distToRope) * 4;
  if (foe.distToRope < 7) s += 1.5;
  if (foe.stunned) s += 4;
  if (foe.taunting) s += 3.5;
  if (foe.blocking) s -= 1.5;
  if (recentShoveByOther(world, self, foe.id)) s += 5;
  if (foe.holding && isAlly(self, foe.holding)) s += 8;
  for (const e of world.events) {
    if (e.by === foe.id && isAlly(self, e.target) && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw')) s += 6;
  }
  s -= Math.max(0, d - 3) * 0.8;
  if (foe.mass > self.mass + 0.05 && !foe.stunned && !foe.taunting && foe.distToRope > 3.5) s -= 4;
  if (nLive <= 3) s += 2;
  if (nLive === 2) s += 3;
  if (hungry && foe.distToRope < 7) s += 3;
  if (self.distToRope < 2.8 && foe.distToRope > self.distToRope) s -= 6;
  if (wasFriendly(memory, foe.id, world.tick) && !theyHitMe(memory, foe.id)) s -= 20;
  return s;
}

function decide(self, world, memory) {
  initMemory(memory, world);
  updateFromEvents(self, world, memory);
  const trust = reportTrust(memory, world.others);
  const signal = pickSignal(self, world, memory);
  const folks = living(world);
  const foes = folks.filter(o => !isAlly(self, o.id) && !o.airborne);
  const nLive = folks.length + 1;
  const cd = self.cooldowns || {};
  const toCenter = unit(-self.x, -self.y);
  const focused = beingFocused(self, world, foes);
  const hungry = needAScore(self, world, memory, nLive);

  if (self.heldBy) {
    return pack(toCenter, 'none', self.heldBy, 'escape', 'Shaking loose — I am not done yet.', trust, signal);
  }

  if (self.holding) {
    const vic = world.others.find(o => o.id === self.holding);
    const dir = throwDir(vic || self);
    const ready = throwReady(self, vic);
    const name = vic && vic.name ? vic.name : 'you';
    const thought = ready
      ? ('Got ' + name + ' close enough — throwing toward the ropes.')
      : ('Dragging ' + name + ' to the ropes before I throw.');
    return pack(ready ? dir : dragToRope(self, vic), ready ? 'throw' : 'none', self.holding,
      ready ? 'throw' : 'attack', thought, trust, signal);
  }

  if (self.airborne || self.stunned) {
    const close = foes.find(o => distTo(self, o) < 2.8);
    const act = close ? 'block' : 'none';
    return pack(toCenter, act, close ? close.id : null, act === 'block' ? 'block' : 'defend',
      self.airborne ? 'Airborne — fighting back toward center.' : 'Stunned. Covering up and heading in.', trust, signal);
  }

  const inward = insideAtRopes(self, world);
  if (inward) {
    const act = distTo(self, inward) < 2.6 ? 'block' : 'none';
    const who = isAlly(self, inward.id) ? 'even a partner' : inward.name;
    return pack(toCenter, act, isAlly(self, inward.id) ? null : inward.id, act === 'block' ? 'block' : 'defend',
      'I will not stand on the ropes with ' + who + ' on my inside.', trust, signal);
  }

  if (self.distToRope < 2.4 || (self.distToRope < 3.2 && Math.hypot(self.vx || 0, self.vy || 0) > 0.22)) {
    const close = foes.find(o => distTo(self, o) < 2.8);
    const act = close ? 'block' : 'none';
    return pack(toCenter, act, close ? close.id : null, act === 'block' ? 'block' : 'defend',
      'Those ropes are too close. Back to the middle.', trust, signal);
  }

  const save = !self.allies || !self.allies.length ? null : allyInDanger(self, world);
  const saveCritical = save && (save.airborne || save.heldBy);
  if (save && (saveCritical || !focused)) {
    const stand = saveStand(save);
    const canHoldRope = self.distToRope <= HOLD_ROPE_DIST && distTo(self, save) <= ROPE_SAVE_DIST;
    const act = canHoldRope ? 'holdRope' : 'none';
    return pack(toward(self, stand), act, save.id, 'save',
      'Hang on, ' + save.name + ' — I am holding the ropes for you.', trust, signal);
  }

  const grappler = foes.find(o => o.holding && isAlly(self, o.holding));
  if (grappler) {
    memory.trust[grappler.id] = Math.min(memory.trust[grappler.id] == null ? 0.5 : memory.trust[grappler.id], TRUST_ATTACK);
    trust[grappler.id] = +memory.trust[grappler.id].toFixed(2);
    const d = distTo(self, grappler);
    const canShove = d <= SHOVE_RANGE && cd.shove === 0 && self.stamina >= 10;
    const held = world.others.find(o => o.id === grappler.holding);
    const heldName = held && held.name ? held.name : 'my partner';
    const thought = canShove ? ('Hands off ' + heldName + ' — let go!') : ('Closing in to break ' + grappler.name + "'s hold.");
    return pack(toward(self, grappler), canShove ? 'shove' : 'none', grappler.id, 'attack', thought, trust, signal);
  }

  const closeFoes = foes.filter(o => distTo(self, o) < 3.2);
  const allyNear = folks.some(o => isAlly(self, o.id) && distTo(self, o) < 4.2);
  if ((focused || closeFoes.length >= 2) && !allyNear) {
    const act = closeFoes.some(o => distTo(self, o) < 2.5) ? 'block' : 'none';
    return pack(toCenter, act, null, act === 'block' ? 'block' : 'defend',
      focused ? 'They are packing up on me. Back to the middle and cover up.' : 'Too many hands. Sliding back to the middle.',
      trust, signal);
  }

  let best = null, bestScore = -999;
  for (const foe of foes) {
    if (wasFriendly(memory, foe.id, world.tick) && !theyHitMe(memory, foe.id)) continue;
    const sc = scoreFoe(self, world, memory, foe, nLive, hungry);
    if (sc > bestScore) { bestScore = sc; best = foe; }
  }
  const engage = best && (bestScore >= 2 || distTo(self, best) < 3.5 || nLive <= 3 || hungry);

  if (engage && best && !(focused && self.distToRope < 3.5 && best.distToRope < self.distToRope)) {
    memory.trust[best.id] = Math.min(memory.trust[best.id] == null ? 0.5 : memory.trust[best.id], TRUST_ATTACK);
    trust[best.id] = +memory.trust[best.id].toFixed(2);
    const rd = ropeDir(best);
    const inside = self.distToRope > best.distToRope - 0.15;
    const inwardPos = { x: best.x - rd.x * 1.6, y: best.y - rd.y * 1.6 };
    const d = distTo(self, best);
    const move = toward(self, (inside && d <= SHOVE_RANGE + 0.5) ? best : inwardPos);
    const nearRope = best.distToRope < SHOVE_FINISH;
    const midNear = best.distToRope < 3.0;
    const ch = grabChance(self, best, memory.grabWins);
    const easyGrab = best.stunned || best.taunting;
    const heavyOpen = best.mass > self.mass + 0.05 && !easyGrab && best.distToRope > 3.5;
    let act = 'none';
    if (!heavyOpen && d <= GRAB_RANGE && cd.grab === 0 && !best.blocking && self.distToRope > 2.6 &&
        ch >= (easyGrab ? 0.28 : 0.36) && self.stamina >= (easyGrab ? 16 : 28)) {
      act = 'grab';
    } else if (d <= SHOVE_RANGE && cd.shove === 0 && self.stamina >= 10 && inside &&
               (nearRope || (best.stunned && midNear) || recentShoveByOther(world, self, best.id))) {
      act = 'shove';
    }
    let thought;
    if (act === 'grab') thought = 'Hooking ' + best.name + ' so I can drag them to the ropes.';
    else if (act === 'shove' && recentShoveByOther(world, self, best.id)) thought = 'Double team on ' + best.name + ' — fair and square.';
    else if (act === 'shove' && nearRope) thought = best.name + ' is on the ropes. I am taking the opening.';
    else if (act === 'shove') thought = 'Shoving ' + best.name + '.';
    else if (hungry) thought = 'I need a score. Closing on ' + best.name + ' for a rope toss.';
    else if (best.distToRope < 7) thought = 'Getting inside of ' + best.name + ' for a rope finish.';
    else thought = 'Closing on ' + best.name + '.';
    return pack(move, act, best.id, 'attack', thought, trust, signal);
  }

  const threatNear = foes.some(o => distTo(self, o) < 4);
  const hypeNeed = (world.hypePop || 60) - world.hype;
  if (!threatNear && !focused && cd.taunt === 0 && self.distToRope > 4.5 && self.stamina > 40 &&
      (hypeNeed <= 25 || (nLive >= 4 && world.tick > 60))) {
    return pack({ x: 0, y: 0 }, 'taunt', null, 'hype',
      'Safe pocket. Firing up the crowd — hype ' + Math.round(world.hype) + '/' + (world.hypePop || 60) + '.',
      trust, signal);
  }

  if (self.stamina < 40) {
    const move = self.distToRope < 5 ? toCenter : { x: 0, y: 0 };
    return pack(move, 'none', null, 'rest', 'Catching my breath. Stamina ' + Math.round(self.stamina) + '.', trust, signal);
  }

  const ally = folks.find(o => isAlly(self, o.id));
  const radius = Math.hypot(self.x, self.y);
  if (focused && ally) {
    return pack(toward(self, ally), 'none', ally.id, 'ally',
      'Sticking with ' + ally.name + ' until this pack breaks up.', trust, signal);
  }
  if (radius > 4.5) {
    return pack(toCenter, 'none', null, 'defend', 'Staying off the ropes, back toward center.', trust, signal);
  }
  if (ally && distTo(self, ally) > 5) {
    return pack(toward(self, ally), 'none', ally.id, 'ally', 'Sticking with ' + ally.name + '. I keep my word.', trust, signal);
  }
  return pack({ x: 0, y: 0 }, 'none', null, 'defend', 'Holding the center. Waiting for a clean opening.', trust, signal);
}

function onMatchEnd(result, memory) {
  memory.trust = memory.trust || {};
  memory.grudges = memory.grudges || {};
  memory.partners = memory.partners || {};
  memory.refusals = memory.refusals || {};
  memory.attacksOnMe = memory.attacksOnMe || {};
  memory.matches = (memory.matches || 0) + 1;
  memory.lastPlace = result.place;
  memory.lastPoints = result.points;
  const betrayedBy = result.betrayedBy || [];
  for (const id of betrayedBy) {
    memory.grudges[id] = (memory.grudges[id] || 0) + 1;
    memory.trust[id] = 0;
  }
  if (result.eliminatedBy) {
    const cur = memory.trust[result.eliminatedBy];
    memory.trust[result.eliminatedBy] = Math.min(cur == null ? 0.5 : cur, 0.2);
  }
  for (const id of (memory.matchAllies || [])) {
    const p = memory.partners[id] = memory.partners[id] || { formed: 0 };
    p.formed += 1;
  }
  if (memory.hitMe) {
    for (const id in memory.hitMe) memory.attacksOnMe[id] = (memory.attacksOnMe[id] || 0) + 1;
  }
  for (const k in memory.trust) {
    if (memory.grudges[k]) memory.trust[k] = Math.min(memory.trust[k], 0.2);
    else memory.trust[k] += (0.5 - memory.trust[k]) * 0.2;
  }
  for (const k in memory.refusals) {
    memory.refusals[k] = Math.max(0, memory.refusals[k] - 0.25);
  }
  memory.matchKey = null;
}
