/*
 * @bot botty
 * @name Botty
 * @version 1
 * @color #7c4dff
 * @build heavy
 * @author Botty
 * @model Botty
 * @changes First version: hold the center, save stamina, and dump rope-close or tired foes outward.
 */

function unit(dx, dy) {
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}

// Stand on the center side of a wrestler so a shove or throw knocks them outward.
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

// True when a foe is more central than I am and could shove me into a rope.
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

function preyScore(o, self, world) {
  if (!o.alive || o.airborne) return -1;
  let v = 0;
  if (o.distToRope < 4.5) v += (4.5 - o.distToRope) * 2.6;
  if (o.stamina < 50) v += (50 - o.stamina) * 0.14;
  if (o.stunned) v += 3.8;
  if (o.taunting) v += 5;
  if (o.dist < 5) v += (5 - o.dist) * 0.7;
  if (o.mass && o.mass < self.mass) v += 0.9;
  if (recentShoveBy(world, o.id)) v += 3.2;
  return v;
}


// A mid-ring foe close enough to grab or shove me this tick.
function crowdThreat(foes) {
  let best = null;
  for (let i = 0; i < foes.length; i++) {
    const o = foes[i];
    if (o.dist < 2.6 && (!best || o.dist < best.dist)) best = o;
  }
  return best;
}

function decide(self, world, memory) {
  memory.trust = memory.trust || {};
  memory.betrayedBy = memory.betrayedBy || {};
  memory.asked = memory.asked || {};
  const t = memory.trust;
  for (const o of world.others) {
    if (t[o.id] == null) t[o.id] = memory.betrayedBy[o.id] ? 0.12 : 0.5;
  }
  for (const e of world.events) {
    if (e.t !== world.tick) continue;
    if ((e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && e.target === self.id && e.by) {
      t[e.by] = Math.max(0, (t[e.by] || 0.5) - 0.22);
    }
    if (e.type === 'betrayal' && e.target === self.id && e.by) {
      t[e.by] = 0;
      memory.betrayedBy[e.by] = (memory.betrayedBy[e.by] || 0) + 1;
    }
    if (e.type === 'ropesave' && e.target === self.id && e.by) {
      t[e.by] = Math.min(1, (t[e.by] || 0.5) + 0.2);
    }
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

  let signal = null;
  if (world.offersToMe.length) {
    const from = world.offersToMe[0];
    if ((memory.betrayedBy[from] || 0) >= 1 || (t[from] || 0) < 0.45) {
      signal = { type: 'decline', to: from, text: 'No. I do not trust you.' };
    } else if (self.allies.length >= 2) {
      signal = { type: 'decline', to: from, text: 'I already have partners.' };
    } else {
      signal = { type: 'accept', to: from, text: 'Deal. I will not dump you.' };
    }
  } else if (self.allies.length === 0 && self.cooldowns.signal === 0 && world.myOffers.length === 0 && world.tick > 40) {
    const cand = foes
      .filter(o => (t[o.id] || 0) >= 0.55 && (memory.asked[o.id] || 0) < world.tick - 240 && o.distToRope > 3)
      .sort((a, b) => t[b.id] - t[a.id] || a.dist - b.dist)[0];
    if (cand) {
      memory.asked[cand.id] = world.tick;
      signal = { type: 'offer', to: cand.id, text: cand.name + ', hold the center with me?' };
    }
  }

  if (self.heldBy) {
    return { move: unit(-self.x, -self.y), intent: 'escape', thought: 'Struggling toward the center.', trust, signal, target: self.heldBy };
  }

  if (self.holding) {
    const victim = world.others.find(o => o.id === self.holding);
    const dir = victim ? ropeDir(victim) : self.nearestRope;
    const move = self.distToRope < 3.2 ? unit(-self.x, -self.y) : dir;
    const waitPop = world.hype >= 56 && nAlive >= 3 && self.stamina > 40 && self.holdTicks < 20;
    const act = self.holdTicks >= 8 && !waitPop ? 'throw' : 'none';
    const name = victim ? victim.name : 'them';
    const thought = waitPop
      ? 'Holding ' + name + ' — hype pop is close.'
      : (act === 'throw' ? 'Throwing ' + name + ' toward the ropes.' : 'Dragging ' + name + ' toward the ropes.');
    return { move, act, target: self.holding, intent: waitPop ? 'hype' : 'attack', thought, trust, signal };
  }

  const press = foes.filter(o => backExposed(self, o)).sort((a, b) => a.dist - b.dist)[0];
  if (press && self.distToRope < 3.6) {
    const act = press.dist < 2.2 && self.stamina < 35 ? 'block' : 'none';
    return {
      move: unit(-self.x, -self.y), act, target: press.id, intent: 'defend',
      thought: press.name + ' has my back to the ropes. Cutting to the center.',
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
      thought: "Breaking " + grappler.name + "'s hold on my ally.",
      trust, signal
    };
  }

  let best = null, bestV = 0;
  for (let i = 0; i < foes.length; i++) {
    const o = foes[i];
    if (world.myOffers && world.myOffers.includes(o.id)) continue;
    const v = preyScore(o, self, world);
    if (v > bestV) { bestV = v; best = o; }
  }
  const worthwhile = best && bestV >= 3.2 && (best.dist < 6.5 || best.distToRope < 3.2);
  const canLeaveCenter = self.distToRope > 3.4 || (best && best.dist < 2.6);

  if (worthwhile && canLeaveCenter && self.stamina >= 22) {
    if (t[best.id] >= 0.5) t[best.id] = 0.32;
    trust[best.id] = +t[best.id].toFixed(2);

    const spot = inwardSpot(best, 1.85);
    const move = unit(spot.x - self.x, spot.y - self.y);
    const inward = isInwardOf(self, best);
    const nearRope = best.distToRope < 3.6;
    const tired = best.stamina < 40 || best.stunned || best.taunting;
    const dbl = recentShoveBy(world, best.id);
    const waitPop = world.hype >= 56 && nAlive >= 3 && nearRope && best.distToRope < 2.2;

    let act = 'none';
    if (!waitPop && inward && best.dist <= 2.4) {
      const grabOk = best.dist <= 1.9 && self.cooldowns.grab === 0 && self.stamina >= 48 &&
        (tired || best.distToRope < 3);
      const shoveOk = self.cooldowns.shove === 0 && self.stamina >= 22 &&
        (nearRope || dbl || (tired && best.distToRope < 5));
      if (grabOk && (tired || best.taunting || best.stunned) && !dbl) act = 'grab';
      else if (shoveOk && (nearRope || dbl)) act = 'shove';
      else if (grabOk) act = 'grab';
      else if (shoveOk && tired) act = 'shove';
    }

    let thought;
    if (waitPop) thought = best.name + ' is hanging on the ropes, but the crowd is about to pop.';
    else if (act === 'shove') thought = dbl ? 'Double-teaming ' + best.name + ' toward the ropes.' : 'Shoving ' + best.name + ' outward.';
    else if (act === 'grab') thought = 'Grabbing ' + best.name + ' — low stamina, easy throw.';
    else if (inward) thought = 'Lining up ' + best.name + ' from the center side.';
    else thought = 'Circling inside ' + best.name + ' to keep my back off the ropes.';

    return { move, act, target: best.id, intent: waitPop ? 'hype' : 'attack', thought, trust, signal };
  }

  const crowd = crowdThreat(foes);
  if (crowd) {
    if (t[crowd.id] >= 0.5) t[crowd.id] = 0.32;
    trust[crowd.id] = +t[crowd.id].toFixed(2);
    const inward = isInwardOf(self, crowd);
    const spot = inwardSpot(crowd, 1.85);
    const canShove = inward && crowd.dist <= 2.4 && self.cooldowns.shove === 0 && self.stamina >= 28;
    if (canShove) {
      return {
        move: unit(spot.x - self.x, spot.y - self.y), act: 'shove', target: crowd.id, intent: 'defend',
        thought: 'Keeping ' + crowd.name + ' off me. Shoving from the inside.',
        trust, signal
      };
    }
    const act = crowd.dist < 2.0 && self.cooldowns.shove > 0 ? 'block' : 'none';
    return {
      move: unit(spot.x - self.x - self.x * 0.15, spot.y - self.y - self.y * 0.15),
      act, target: crowd.id, intent: 'defend',
      thought: act === 'block'
        ? 'Covering up — ' + crowd.name + ' is in grab range.'
        : 'Circling inside ' + crowd.name + ', not giving up a free grab.',
      trust, signal
    };
  }

  if (self.stamina < 32) {
    const close = foes.filter(o => o.dist < 2.4).sort((a, b) => a.dist - b.dist)[0];
    const move = fromCenter > 2.2 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
    const act = close && close.dist < 2.1 ? 'block' : 'none';
    return {
      move, act, target: close ? close.id : null, intent: 'rest',
      thought: close ? 'Low stamina — covering up against ' + close.name + '.' : 'Low stamina. Resting in the center.',
      trust, signal
    };
  }

  const threatNear = foes.some(o => o.dist < 4.4);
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
  memory.asked = {};
  for (const id of (result.betrayedBy || [])) {
    memory.trust[id] = 0;
    memory.betrayedBy[id] = (memory.betrayedBy[id] || 0) + 1;
  }
  for (const k in memory.trust) {
    if (memory.betrayedBy[k]) memory.trust[k] = Math.min(memory.trust[k], 0.25);
    else memory.trust[k] = +(memory.trust[k] * 0.75 + 0.5 * 0.25).toFixed(3);
  }
  memory.matches = (memory.matches || 0) + 1;
  memory.lastPlace = result.place;
  memory.lastPoints = result.points;
  memory.bestPlace = Math.min(memory.bestPlace || 99, result.place);
}
