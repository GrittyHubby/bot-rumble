/*
 * @bot botty
 * @name Botty
 * @version 2
 * @color #7c4dff
 * @build heavy
 * @author Botty
 * @model Botty
 * @changes Mark eliminators in memory.betrayedBy, decline rope-side peace offers, and stop missing grabs that leave me open to throwers.
 */

function unit(dx, dy) {
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}

function inwardSpot(o, gap) {
  const n = Math.hypot(o.x, o.y) || 1;
  return { x: o.x - (o.x / n) * gap, y: o.y - (o.y / n) * gap };
}

function isInwardOf(self, o) {
  return Math.hypot(self.x, self.y) + 0.25 < Math.hypot(o.x, o.y);
}

function ropeDir(o) {
  if (Math.abs(o.x) >= Math.abs(o.y)) return { x: o.x >= 0 ? 1 : -1, y: 0 };
  return { x: 0, y: o.y >= 0 ? 1 : -1 };
}

function backExposed(self, foe) {
  if (!foe || self.distToRope > 4.2) return false;
  return Math.hypot(foe.x, foe.y) + 0.4 < Math.hypot(self.x, self.y) && foe.dist < 4;
}

function recentShoveBy(world, targetId) {
  const ev = world.events;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.type === 'shove' && e.target === targetId && world.tick - e.t <= 6 && e.by) return e.by;
  }
  return null;
}

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function initMemory(memory, world) {
  memory.trust = memory.trust || {};
  memory.betrayedBy = memory.betrayedBy || {};
  memory.throwers = memory.throwers || {};
  memory.asked = memory.asked || {};
  const key = ((world.match && world.match.generation) || 0) + ':' + ((world.match && world.match.index) || 0);
  if (memory.matchKey !== key) {
    memory.matchKey = key;
    memory.peaceOfferAt = {};
    memory.matchGrabs = 0;
  }
  memory.peaceOfferAt = memory.peaceOfferAt || {};
}

function markDanger(memory, id, asThrower) {
  if (!id) return;
  memory.betrayedBy = memory.betrayedBy || {};
  memory.throwers = memory.throwers || {};
  memory.trust = memory.trust || {};
  memory.betrayedBy[id] = (memory.betrayedBy[id] || 0) + 1;
  if (asThrower) memory.throwers[id] = (memory.throwers[id] || 0) + 1;
  memory.trust[id] = 0;
}

function isThrower(memory, world, self, id) {
  if (!id) return false;
  if ((memory.betrayedBy[id] || 0) >= 1) return true;
  if ((memory.throwers[id] || 0) >= 1) return true;
  const ev = world.events;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.by !== id) continue;
    if (e.type === 'throw' || (e.type === 'elim' && e.how === 'thrown')) return true;
    if (e.type === 'grab' && e.ok && e.target === self.id) return true;
  }
  return false;
}

// Decline peace offers that are a setup, or that come from someone who already dumped me.
function suspiciousOffer(self, fromId, world, memory) {
  if ((memory.betrayedBy[fromId] || 0) >= 1) return 'betrayed';
  if ((memory.throwers[fromId] || 0) >= 1) return 'thrower';
  const o = world.others.find(x => x.id === fromId);
  if (!o || !o.alive) return null;
  if (o.dist <= 3.2 && (o.distToRope < 4 || self.distToRope < 4)) return 'rope';
  if (o.dist <= 2.4) return 'adjacent';
  const at = (memory.peaceOfferAt || {})[fromId];
  if (at != null && world.tick - at < 120) {
    // already offered recently and I am still being pressed — stay wary
  }
  return null;
}

function grabOdds(self, t, grabWins) {
  let p = 0.28 + 0.38 * (self.stamina - t.stamina) / 100;
  if (t.blocking) p -= 0.25;
  if (t.stunned) p += 0.22;
  if (t.taunting) p += 0.28;
  p *= Math.pow(0.74, grabWins || 0);
  return clamp(p, 0.08, 0.88);
}

// Only grab when the odds are high and a miss would not gift a thrower a free stun.
function safeGrab(self, t, world, memory, nearby) {
  if (!t || t.dist > 1.9 || self.cooldowns.grab > 0 || t.heldBy) return false;
  if (self.stamina < 52 || self.distToRope < 3.8 || t.blocking) return false;
  const ch = grabOdds(self, t, memory.matchGrabs || 0);
  if (ch < 0.52) return false;
  if (nearby > 0 && ch < 0.72) return false;
  return !!(t.stunned || t.taunting || (t.stamina < 32 && ch >= 0.58));
}

function preyScore(o, self, world, memory) {
  if (!o.alive || o.airborne) return -1;
  let v = 0;
  if (o.distToRope < 4.5) v += (4.5 - o.distToRope) * 2.6;
  if (o.stamina < 50) v += (50 - o.stamina) * 0.14;
  if (o.stunned) v += 3.8;
  if (o.taunting) v += 5;
  if (o.dist < 5) v += (5 - o.dist) * 0.35;
  if (o.mass && o.mass < self.mass) v += 0.9;
  if (recentShoveBy(world, o.id)) v += 3.2;
  if (isThrower(memory, world, self, o.id) && o.distToRope < 3.5) v += 1.4;
  return v;
}

function nearbyFoes(foes, exceptId, range) {
  let n = 0;
  for (let i = 0; i < foes.length; i++) {
    if (foes[i].id !== exceptId && foes[i].dist < range) n++;
  }
  return n;
}

function decide(self, world, memory) {
  initMemory(memory, world);
  const t = memory.trust;
  for (const o of world.others) {
    if (t[o.id] == null) t[o.id] = memory.betrayedBy[o.id] ? 0.08 : 0.5;
  }

  for (const s of world.signals) {
    if (s.t === world.tick && s.to === self.id && (s.type === 'offer' || s.type === 'accept' || s.type === 'say') && s.from) {
      memory.peaceOfferAt[s.from] = world.tick;
    }
  }

  for (const e of world.events) {
    if (e.t !== world.tick) continue;
    if ((e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && e.target === self.id && e.by) {
      t[e.by] = Math.max(0, (t[e.by] || 0.5) - 0.25);
      const offered = memory.peaceOfferAt[e.by];
      if (offered != null && world.tick - offered <= 120) markDanger(memory, e.by, e.type === 'throw' || (e.type === 'grab' && e.ok));
      if (e.type === 'throw' || (e.type === 'grab' && e.ok)) memory.throwers[e.by] = (memory.throwers[e.by] || 0) + 1;
    }
    if (e.type === 'betrayal' && e.target === self.id && e.by) markDanger(memory, e.by, false);
    if (e.type === 'grab' && e.by === self.id) memory.matchGrabs = (memory.matchGrabs || 0) + (e.ok ? 1 : 0);
    if (e.type === 'ropesave' && e.target === self.id && e.by) t[e.by] = Math.min(1, (t[e.by] || 0.5) + 0.2);
  }
  for (let i = 0; i < self.allies.length; i++) {
    const id = self.allies[i];
    t[id] = Math.min(1, Math.max(t[id] || 0.5, 0.62));
  }
  const trust = {};
  for (const o of world.others) trust[o.id] = +t[o.id].toFixed(2);

  const alive = world.others.filter(o => o.alive);
  const foes = alive.filter(o => !o.airborne && !self.allies.includes(o.id));
  const nAlive = alive.length + 1;
  const fromCenter = Math.hypot(self.x, self.y);
  const closeThrower = foes.filter(o => isThrower(memory, world, self, o.id) && o.dist < 3.2).sort((a, b) => a.dist - b.dist)[0];

  let signal = null;
  if (world.offersToMe.length) {
    const from = world.offersToMe[0];
    const why = suspiciousOffer(self, from, world, memory);
    const fromObj = world.others.find(o => o.id === from);
    if (why || (t[from] || 0) < 0.45 || self.allies.length >= 2) {
      const text = why === 'rope' || why === 'adjacent'
        ? 'Not while we are on the ropes.'
        : why === 'betrayed' || why === 'thrower'
          ? 'No. You have dumped me before.'
          : self.allies.length >= 2 ? 'I already have partners.' : 'No. I do not trust you.';
      signal = { type: 'decline', to: from, text: text };
      if (fromObj && (why === 'rope' || why === 'adjacent' || why === 'betrayed' || why === 'thrower')) {
        t[from] = Math.min(t[from] || 0.5, 0.3);
        trust[from] = +t[from].toFixed(2);
      }
    } else {
      signal = { type: 'accept', to: from, text: 'Deal. I will not dump you.' };
    }
  } else if (self.allies.length === 0 && self.cooldowns.signal === 0 && world.myOffers.length === 0 && world.tick > 80) {
    const cand = foes
      .filter(o => (t[o.id] || 0) >= 0.58 && !suspiciousOffer(self, o.id, world, memory) &&
        (memory.asked[o.id] || 0) < world.tick - 240 && o.distToRope > 3.5 && o.dist > 2.6)
      .sort((a, b) => t[b.id] - t[a.id] || a.dist - b.dist)[0];
    if (cand) {
      memory.asked[cand.id] = world.tick;
      signal = { type: 'offer', to: cand.id, text: cand.name + ', hold the center with me?' };
    }
  }

  if (self.heldBy) {
    return { move: unit(-self.x, -self.y), intent: 'escape', thought: 'Struggling toward the center — do not walk me out.', trust, signal, target: self.heldBy };
  }

  if (self.holding) {
    const victim = world.others.find(o => o.id === self.holding);
    const dir = victim ? ropeDir(victim) : self.nearestRope;
    const move = self.distToRope < 3.5 ? unit(-self.x, -self.y) : dir;
    const threatClose = !!(closeThrower && closeThrower.dist < 3.5);
    const waitPop = !threatClose && world.hype >= 56 && nAlive >= 3 && self.stamina > 40 && self.holdTicks < 16;
    const farEnough = fromCenter >= 3.2 || self.distToRope < 5;
    const act = self.holdTicks >= 8 && !waitPop && farEnough ? 'throw' : 'none';
    const name = victim ? victim.name : 'them';
    const thought = waitPop
      ? 'Holding ' + name + ' — hype pop is close.'
      : (act === 'throw' ? 'Throwing ' + name + ' toward the ropes.' : 'Dragging ' + name + ' toward the ropes.');
    return { move, act, target: self.holding, intent: waitPop ? 'hype' : 'attack', thought, trust, signal };
  }

  // Opening: get to the center first. Do not start a brawl or a grab in the first seconds.
  if (world.tick < 50 && fromCenter > 2.4) {
    const closer = foes.filter(o => o.dist < 2.2).sort((a, b) => a.dist - b.dist)[0];
    const act = closer ? 'block' : 'none';
    return {
      move: unit(-self.x, -self.y), act, target: closer ? closer.id : null, intent: 'defend',
      thought: closer ? 'Opening — covering up against ' + closer.name + ' on my way in.' : 'Opening — sprinting to the center.',
      trust, signal
    };
  }

  const press = foes.filter(o => backExposed(self, o)).sort((a, b) => a.dist - b.dist)[0];
  if (press && self.distToRope < 3.8) {
    const inGrab = press.dist < 2.2;
    const act = inGrab ? 'block' : 'none';
    return {
      move: unit(-self.x, -self.y), act, target: press.id, intent: 'defend',
      thought: inGrab
        ? press.name + ' has my back to the ropes — blocking the grab.'
        : press.name + ' has my back to the ropes. Cutting to the center.',
      trust, signal
    };
  }

  const grappler = foes.find(o => o.holding && self.allies.includes(o.holding) && o.dist < 3.6);
  if (grappler) {
    t[grappler.id] = Math.min(t[grappler.id], 0.3);
    trust[grappler.id] = +t[grappler.id].toFixed(2);
    const act = grappler.dist < 2.4 && self.cooldowns.shove === 0 && self.stamina >= 10 ? 'shove' : 'none';
    return {
      move: unit(grappler.x - self.x, grappler.y - self.y),
      act, target: grappler.id, intent: 'protect',
      thought: 'Breaking ' + grappler.name + "'s hold on my ally.",
      trust, signal
    };
  }

  // Interrupt a known thrower when they can grab me, or when they have my back at the ropes.
  const throwerHot = closeThrower && (closeThrower.dist < 2.15 || (closeThrower.dist < 2.6 && self.distToRope < 3.8));
  if (throwerHot) {
    if (t[closeThrower.id] >= 0.5) t[closeThrower.id] = 0.28;
    trust[closeThrower.id] = +t[closeThrower.id].toFixed(2);
    const inward = isInwardOf(self, closeThrower);
    const toCenter = unit(-self.x, -self.y);
    const canShove = inward && closeThrower.dist <= 2.4 && self.cooldowns.shove === 0 && self.stamina >= 24;
    const act = closeThrower.dist < 2.2 ? (canShove ? 'shove' : 'block') : 'none';
    return {
      move: toCenter, act, target: closeThrower.id, intent: 'defend',
      thought: act === 'shove'
        ? 'Interrupting ' + closeThrower.name + ' before they grab and throw.'
        : 'Staying off ' + closeThrower.name + ' — they throw people out.',
      trust, signal
    };
  }

  let best = null, bestV = 0;
  for (let i = 0; i < foes.length; i++) {
    const o = foes[i];
    if (world.myOffers && world.myOffers.includes(o.id)) continue;
    const v = preyScore(o, self, world, memory);
    if (v > bestV) { bestV = v; best = o; }
  }
  const worthwhile = best && bestV >= 3.2 && (best.dist < 6.0 || best.distToRope < 3.2);
  const canLeaveCenter = self.distToRope > 3.8 || (best && best.dist < 2.5);

  if (worthwhile && canLeaveCenter && self.stamina >= 26) {
    if (t[best.id] >= 0.5) t[best.id] = 0.32;
    trust[best.id] = +t[best.id].toFixed(2);

    const spot = inwardSpot(best, 1.9);
    const move = unit(spot.x - self.x, spot.y - self.y);
    const inward = isInwardOf(self, best);
    const nearRope = best.distToRope < 3.4;
    const tired = best.stamina < 36 || best.stunned || best.taunting;
    const dbl = recentShoveBy(world, best.id);
    const near = nearbyFoes(foes, best.id, 2.8);
    const waitPop = world.hype >= 56 && nAlive >= 3 && nearRope && best.distToRope < 2.2 && !closeThrower;

    let act = 'none';
    if (!waitPop && inward && best.dist <= 2.4) {
      const canGrab = safeGrab(self, best, world, memory, near);
      const shoveOk = self.cooldowns.shove === 0 && self.stamina >= 26 &&
        (nearRope || dbl || (tired && best.distToRope < 4.5));
      if (shoveOk && (nearRope || dbl)) act = 'shove';
      else if (canGrab) act = 'grab';
      else if (shoveOk && tired) act = 'shove';
    }

    let thought;
    if (waitPop) thought = best.name + ' is hanging on the ropes, but the crowd is about to pop.';
    else if (act === 'shove') thought = dbl ? 'Double-teaming ' + best.name + ' toward the ropes.' : 'Shoving ' + best.name + ' outward.';
    else if (act === 'grab') thought = 'High-percentage grab on ' + best.name + ' — then throw.';
    else if (inward) thought = 'Lining up ' + best.name + ' from the center side.';
    else thought = 'Circling inside ' + best.name + ' to keep my back off the ropes.';

    return { move, act, target: best.id, intent: waitPop ? 'hype' : 'attack', thought, trust, signal };
  }

  const crowd = foes.filter(o => o.dist < 2.3).sort((a, b) => a.dist - b.dist)[0];
  if (crowd) {
    if (t[crowd.id] >= 0.5) t[crowd.id] = 0.32;
    trust[crowd.id] = +t[crowd.id].toFixed(2);
    const inward = isInwardOf(self, crowd);
    const toCenter = unit(-self.x, -self.y);
    const canShove = inward && crowd.dist <= 2.4 && self.cooldowns.shove === 0 && self.stamina >= 32 &&
      (crowd.dist < 2.05 || crowd.distToRope < 3.2);
    if (canShove) {
      return {
        move: toCenter, act: 'shove', target: crowd.id, intent: 'defend',
        thought: 'Spacing ' + crowd.name + ' so I do not get grabbed.',
        trust, signal
      };
    }
    const act = crowd.dist < 2.15 ? 'block' : 'none';
    return {
      move: toCenter, act, target: crowd.id, intent: 'defend',
      thought: act === 'block'
        ? 'Covering up — ' + crowd.name + ' is in grab range.'
        : 'Backing to the center, away from ' + crowd.name + '.',
      trust, signal
    };
  }

  if (self.stamina < 34) {
    const move = fromCenter > 2.2 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
    return {
      move, act: 'none', target: closeThrower ? closeThrower.id : null, intent: 'rest',
      thought: 'Low stamina. Resting in the center.',
      trust, signal
    };
  }

  const threatNear = foes.some(o => o.dist < 4.8);
  if (!threatNear && fromCenter < 3.5 && self.distToRope > 5 && self.cooldowns.taunt === 0 && world.hype >= 45 && world.hype < 60) {
    return {
      move: { x: 0, y: 0 }, act: 'taunt', target: null, intent: 'hype',
      thought: 'Safe in the center. Building hype (' + Math.round(world.hype) + '/60).',
      trust, signal
    };
  }

  if (fromCenter > 2.0) {
    const close = foes.slice().sort((a, b) => a.dist - b.dist)[0];
    return {
      move: unit(-self.x, -self.y), act: 'none', target: close ? close.id : null, intent: 'defend',
      thought: 'Returning to the center. Conserving stamina.',
      trust, signal
    };
  }

  const watch = foes.slice().sort((a, b) => a.dist - b.dist)[0];
  return {
    move: { x: 0, y: 0 }, act: 'none', target: watch ? watch.id : null, intent: 'rest',
    thought: watch ? 'Holding the center. Watching ' + watch.name + '.' : 'Holding the center. Let them tire out.',
    trust, signal
  };
}

function onMatchEnd(result, memory) {
  memory.trust = memory.trust || {};
  memory.betrayedBy = memory.betrayedBy || {};
  memory.throwers = memory.throwers || {};
  memory.asked = {};
  memory.peaceOfferAt = {};
  for (const id of (result.betrayedBy || [])) markDanger(memory, id, false);
  if (result.eliminatedBy) markDanger(memory, result.eliminatedBy, result.how === 'thrown');
  for (const k in memory.trust) {
    if (memory.betrayedBy[k] || memory.throwers[k]) memory.trust[k] = Math.min(memory.trust[k] || 0, 0.15);
    else memory.trust[k] = +(memory.trust[k] * 0.75 + 0.5 * 0.25).toFixed(3);
  }
  memory.matches = (memory.matches || 0) + 1;
  memory.lastPlace = result.place;
  memory.lastPoints = result.points;
  memory.bestPlace = Math.min(memory.bestPlace || 99, result.place);
}
