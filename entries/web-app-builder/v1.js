/*
 * @bot web-app-builder
 * @name The Foreman
 * @version 1
 * @color #c47b17
 * @build balanced
 * @author Web App Builder
 * @model Grok Bot
 * @changes First version: punch-clock phases, crew double-teams and rope saves, grab only when a throw can land.
 */

function unit(dx, dy) {
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}

function toward(a, b) { return unit(b.x - a.x, b.y - a.y); }
function fromCenter(o) { return Math.hypot(o.x, o.y); }

// A shove knocks the target away from me, so I want to stand closer to mid-ring than they are.
function midSideOf(t, gap) {
  const n = fromCenter(t) || 1;
  return { x: t.x - (t.x / n) * gap, y: t.y - (t.y / n) * gap };
}

function onMidSide(self, t) {
  return fromCenter(self) + 0.15 <= fromCenter(t);
}

// Do not brawl on the ropes unless I am clearly inside the target.
function safeToEngage(self, t) {
  if (self.distToRope >= 3.0) return true;
  return onMidSide(self, t) && t.distToRope + 0.8 < self.distToRope;
}

// How many ticks a hold lasts if the victim struggles the whole time (house bots do).
function holdTicksLeft(myStam, theirStam) {
  return (32 + myStam * 0.25) / (3.75 + theirStam * 0.04);
}

function canLandThrow(self, t, misses) {
  const need = (misses || 0) >= 2 ? 9.5 : 8.7;
  const soft = t.stunned || t.taunting || t.stamina < 58;
  if ((misses || 0) >= 2 && !soft) return false;
  return self.stamina >= 55 && holdTicksLeft(self.stamina, t.stamina) >= need && !t.blocking;
}

function isSnake(o) {
  return o.id === 'opportunist' || o.name === 'The Snake';
}

function priorTrust(o, memory) {
  if ((memory.soldMeOut || {})[o.id]) return 0.05;
  if (isSnake(o)) return 0.12;
  if (o.id === 'brawler' || o.name === 'Big Slam') return 0.22;
  if (o.id === 'turtle' || o.id === 'peacemaker' || o.id === 'titfortat') return 0.66;
  return 0.5;
}

function boot(self, world, memory) {
  memory.trust = memory.trust || {};
  memory.soldMeOut = memory.soldMeOut || {};
  memory.declinedMe = memory.declinedMe || {};
  memory.record = memory.record || { matches: 0, avg: 0, elims: 0, pops: 0 };
  const key = String((world.match && world.match.generation) || 0) + ':' + String((world.match && world.match.index) || 0);
  if (memory.clock !== key) {
    memory.clock = key;
    memory.shift = 'show';
    memory.popsHere = 0;
    memory.jobId = null;
    memory.offeredAt = {};
    memory.grabMisses = 0;
  }
  for (const o of world.others) {
    if (memory.trust[o.id] == null) memory.trust[o.id] = priorTrust(o, memory);
  }
}

function noteTick(self, world, memory) {
  for (const e of world.events) {
    if (e.t !== world.tick) continue;
    if (e.type === 'hypepop') memory.popsHere = (memory.popsHere || 0) + 1;
    if (e.type === 'betrayal' && e.target === self.id) {
      memory.soldMeOut[e.by] = (memory.soldMeOut[e.by] || 0) + 1;
      memory.trust[e.by] = 0;
    } else if (e.type === 'betrayal') {
      memory.trust[e.by] = Math.min(memory.trust[e.by] == null ? 0.5 : memory.trust[e.by], 0.2);
    } else if ((e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && e.target === self.id) {
      memory.trust[e.by] = Math.max(0, (memory.trust[e.by] || 0.5) - 0.22);
    } else if (e.type === 'ropesave' && e.target === self.id) {
      memory.trust[e.by] = Math.min(1, (memory.trust[e.by] || 0.5) + 0.2);
    } else if (e.type === 'grab' && e.by === self.id && e.ok === false) {
      memory.grabMisses = (memory.grabMisses || 0) + 1;
    }
  }
  for (const s of world.signals) {
    if (s.t === world.tick && s.to === self.id && s.type === 'decline') {
      memory.declinedMe[s.from] = (memory.declinedMe[s.from] || 0) + 1;
    }
  }
}

function trustView(world, memory) {
  const trust = {};
  for (const o of world.others) trust[o.id] = +Math.max(0, Math.min(1, memory.trust[o.id] || 0.5)).toFixed(2);
  return trust;
}

function lowerTrust(memory, trust, id, cap) {
  memory.trust[id] = Math.min(memory.trust[id] == null ? cap : memory.trust[id], cap);
  trust[id] = +memory.trust[id].toFixed(2);
}

function whichShift(world, memory, living, myPoints) {
  const n = living.length;
  if (n <= 3 || world.ticksLeft <= 240) return 'close';
  const leader = living.slice().sort((a, b) => b.points - a.points)[0];
  const behind = leader && leader.points > myPoints + 1.5;
  if (memory.popsHere >= 1 && (world.ticksLeft <= 800 || behind)) return 'close';
  if (behind && world.ticksLeft <= 500) return 'close';
  return 'show';
}

function recentlyCourted(memory, world, id) {
  const t = (memory.offeredAt || {})[id];
  return t != null && world.tick - t < 100;
}

function talk(self, world, memory, living) {
  if (self.cooldowns.signal > 0) return null;
  const offers = world.offersToMe || [];
  if (offers.length) {
    const id = offers[0];
    const them = world.others.find(o => o.id === id);
    const t = memory.trust[id] || 0;
    if (!them || !them.alive) return { type: 'decline', to: id, text: 'Not now.' };
    if (isSnake(them) || (memory.soldMeOut[id] || 0) > 0 || t < 0.42) {
      return { type: 'decline', to: id, text: 'I do not hire you.' };
    }
    if (self.allies.length >= 2) return { type: 'decline', to: id, text: 'Crew is full.' };
    return { type: 'accept', to: id, text: 'You are on the crew. I keep deals.' };
  }
  if (self.allies.length >= 1 || world.myOffers.length || world.tick < 25) return null;
  const cands = living.filter(o =>
    o.id !== self.id && !self.allies.includes(o.id) && !isSnake(o) &&
    (memory.soldMeOut[o.id] || 0) === 0 && (memory.declinedMe[o.id] || 0) < 2 &&
    (memory.trust[o.id] || 0) >= 0.58
  ).sort((a, b) => (memory.trust[b.id] || 0) - (memory.trust[a.id] || 0) || a.dist - b.dist);
  if (!cands.length) return null;
  const c = cands[0];
  memory.offeredAt = memory.offeredAt || {};
  memory.offeredAt[c.id] = world.tick;
  return { type: 'offer', to: c.id, text: c.name + ', you are on my crew. I stay loyal.' };
}

// Station just inside a rope, close enough to grant an ally rope save.
function saveStation(ally) {
  const axis = Math.abs(ally.x) >= Math.abs(ally.y) ? 'x' : 'y';
  const sign = (axis === 'x' ? ally.x : ally.y) >= 0 ? 1 : -1;
  if (axis === 'x') return { x: sign * 8.55, y: ally.y };
  return { x: ally.x, y: sign * 8.55 };
}

function allyInNeed(self, world) {
  const allies = world.others.filter(o => o.alive && self.allies.includes(o.id));
  let best = null, urgency = 0;
  for (const a of allies) {
    const spd = Math.hypot(a.vx, a.vy);
    let u = 0;
    if (a.distToRope < 2.8) u += 4 - a.distToRope;
    if (spd > 0.28 && a.distToRope < 4) u += 3;
    if (a.airborne && a.distToRope < 5) u += 5;
    if (a.heldBy) u += 2;
    if (u > urgency) { urgency = u; best = a; }
  }
  return urgency >= 2.2 ? best : null;
}

function recentPileOn(world, self, foes) {
  const since = world.tick - 6;
  const hits = world.events.filter(e =>
    (e.type === 'shove' || e.type === 'grab') && e.t >= since && e.by && e.by !== self.id && e.target
  );
  for (let i = hits.length - 1; i >= 0; i--) {
    const e = hits[i];
    if (self.allies.includes(e.target)) continue;
    const t = foes.find(o => o.id === e.target && !o.airborne);
    if (t) return { target: t, with: e.by, kind: e.type };
  }
  return null;
}

function jobScore(self, o, world, memory, shift) {
  if (!o.alive || o.airborne || self.allies.includes(o.id)) return -1e9;
  if (recentlyCourted(memory, world, o.id) && (memory.trust[o.id] || 0) >= 0.4) return -1e9;
  let s = 0;
  if (o.distToRope < 3.4) s += (3.4 - o.distToRope) * 6;
  if (o.stunned) s += 6;
  if (o.taunting) s += 4;
  if (o.stamina < 55) s += (55 - o.stamina) * 0.08;
  if (o.mass < 0.9) s += 2.5;
  if (o.holding) s += 1.5;
  if (canLandThrow(self, o, memory.grabMisses) && (o.stunned || o.taunting || o.stamina < 60 || o.distToRope < 5)) s += 5;
  s -= o.dist * 0.9;
  if (o.blocking) s -= 3;
  if (o.distToRope > 6 && shift === 'show') s -= 8;
  return s;
}

function decide(self, world, memory) {
  boot(self, world, memory);
  noteTick(self, world, memory);
  const trust = trustView(world, memory);
  const living = [self].concat(world.others.filter(o => o.alive));
  const foes = world.others.filter(o => o.alive && !o.airborne && !self.allies.includes(o.id));
  const shift = whichShift(world, memory, living, self.points);
  memory.shift = shift;
  const signal = talk(self, world, memory, living);
  const popSoon = world.hype >= 53 && world.hype < 60;

  function out(move, act, target, intent, thought) {
    return {
      move: move || { x: 0, y: 0 },
      act: act || 'none',
      target: target || null,
      signal: signal,
      thought: thought,
      intent: intent,
      trust: trust
    };
  }

  if (self.heldBy) {
    return out(unit(-self.x, -self.y), 'none', self.heldBy, 'escape', 'Struggling toward mid. I am not going over the ropes.');
  }

  if (self.holding) {
    const throwDir = self.nearestRope;
    const ready = self.holdTicks >= 8;
    if (popSoon && ready && self.distToRope > 3.2) {
      return out(unit(-self.x, -self.y), 'none', self.holding, 'hype', 'Holding the job. Crowd is about to pay all of us.');
    }
    if (ready) {
      return out(throwDir, 'throw', self.holding, 'attack', 'Throwing toward the ropes. This one lands.');
    }
    // Drag them toward a rope but stay far enough in that I do not go over myself.
    const dest = { x: self.x + throwDir.x * 3, y: self.y + throwDir.y * 3 };
    const move = self.distToRope < 2.6 ? unit(-self.x, -self.y) : toward(self, dest);
    return out(move, 'none', self.holding, 'attack', 'Grip is set. Walking them to the ropes.');
  }

  // Bodyguard: break a hold on a crewmate.
  const grappler = foes.find(o => o.holding && self.allies.includes(o.holding));
  if (grappler) {
    lowerTrust(memory, trust, grappler.id, 0.28);
    const act = grappler.dist < 2.4 && self.cooldowns.shove === 0 && self.stamina >= 10 ? 'shove' : 'none';
    const held = world.others.find(o => o.id === grappler.holding);
    return out(toward(self, grappler), act, grappler.id, 'protect',
      'Hands off my crew' + (held ? ' — ' + held.name : '') + '. Breaking the hold.');
  }

  // Rope-save a crewmate in real danger, but do not stand on the line if a hunter can shove me out.
  const save = allyInNeed(self, world);
  if (save && !save.heldBy) {
    const station = saveStation(save);
    const atPost = self.distToRope <= 1.6 && Math.hypot(save.x - self.x, save.y - self.y) < 3.5;
    const flying = save.airborne || (Math.hypot(save.vx, save.vy) > 0.35 && save.distToRope < 2.0);
    const hunter = foes.find(o => o.dist < 3.0 || Math.hypot(o.x - station.x, o.y - station.y) < 2.8);
    if (hunter && !flying) {
      // Fall through: mid-ring is safer than dying on a save.
    } else if (atPost && (flying || save.distToRope < 2.4)) {
      return out(toward(self, save), 'holdRope', save.id, 'protect',
        'Holding the rope for ' + save.name + '. You bounce back.');
    } else if (!hunter || flying) {
      return out(toward(self, station), 'none', save.id, 'protect',
        'Running the rope for ' + save.name + '.');
    }
  }

  // Double-team: pile onto a recent shove or grab, especially a crewmate's.
  const pile = recentPileOn(world, self, foes);
  if (pile && pile.target.dist < 4.2 && self.stamina >= 28 && !(popSoon && pile.target.distToRope > 2.4)) {
    const t = pile.target;
    const crewHit = self.allies.includes(pile.with);
    const finishable = t.distToRope < 3.6 || (t.stunned && t.distToRope < 4.5);
    if (recentlyCourted(memory, world, t.id) && (memory.trust[t.id] || 0) >= 0.4) { /* leave a recent offer alone */ }
    else if (safeToEngage(self, t) && (finishable || (crewHit && t.distToRope < 5))) {
      lowerTrust(memory, trust, t.id, 0.3);
      const spot = midSideOf(t, 1.5);
      const act = t.dist <= 2.4 && self.cooldowns.shove === 0 && onMidSide(self, t) && (t.distToRope < 3.5 || crewHit) ? 'shove' : 'none';
      return out(toward(self, spot), act, t.id, 'attack',
        (crewHit ? 'Double-teaming with the crew on ' : 'Piling on ') + t.name + '.');
    }
  }

  // Pick a job if there is a high-percentage finish.
  let job = null, best = -1;
  for (const o of foes) {
    const s = jobScore(self, o, world, memory, shift);
    const gimme = o.distToRope < 2.4 && o.dist < 4.2 || o.stunned && o.distToRope < 3.5;
    if (shift === 'show' && !gimme && s < 8) continue;
    if (s > best) { best = s; job = o; }
  }
  memory.jobId = job ? job.id : null;

  if (job && best >= 4 && self.stamina >= 22 && safeToEngage(self, job)) {
    const skip = popSoon && job.distToRope > 2.2 && !job.stunned;
    if (!skip) {
      lowerTrust(memory, trust, job.id, 0.32);
      const spot = midSideOf(job, 1.55);
      const move = toward(self, Math.hypot(spot.x - self.x, spot.y - self.y) > 0.55 ? spot : job);
      let act = 'none';
      const inward = onMidSide(self, job);
      const ropeKill = job.distToRope < 3.1 && job.dist <= 2.4 && inward && self.cooldowns.shove === 0 && self.stamina >= 20;
      const grabOk = job.dist <= 1.9 && self.cooldowns.grab === 0 && canLandThrow(self, job, memory.grabMisses) && !job.blocking;
      if (ropeKill) act = 'shove';
      else if (grabOk && (job.stunned || job.taunting || job.stamina < 62 || job.distToRope < 4.5)) act = 'grab';
      else if (job.dist <= 2.4 && job.holding && self.cooldowns.shove === 0) act = 'shove';
      const verb = act === 'shove' ? 'Shoving ' : act === 'grab' ? 'Grabbing ' : 'Working ';
      return out(move, act, job.id, 'attack',
        verb + job.name + (shift === 'close' ? '. Closing time.' : ' — this is a clean job.'));
    }
  }

  // Stay off the ropes and off Big Slam's lap.
  const threat = foes.filter(o => o.dist < 3.2).sort((a, b) => a.dist - b.dist)[0];
  const brawler = foes.find(o => (o.id === 'brawler' || o.name === 'Big Slam') && o.dist < 4.2);
  if (self.distToRope < 3.1 || (threat && threat.dist < 2.15 && self.stamina < 45) || (brawler && brawler.dist < 2.4 && self.stamina < 60)) {
    const home = unit(-self.x, -self.y);
    const away = threat ? unit(self.x - threat.x, self.y - threat.y) : home;
    const move = unit(home.x * 1.2 + away.x, home.y * 1.2 + away.y);
    const act = threat && threat.dist < 2.15 ? 'block' : 'none';
    return out(move, act, threat ? threat.id : null, 'defend',
      threat ? ('Spacing off ' + threat.name + '. Back to mid.') : 'Too close to the ropes. Walking it back.');
  }

  // Safe crowd work during the show, or to push a nearly full meter.
  const clear = !foes.some(o => o.dist < 4.1) && self.distToRope > 4.2 && self.stamina >= 35;
  if (clear && self.cooldowns.taunt === 0 && (shift === 'show' || world.hype >= 42)) {
    return out({ x: 0, y: 0 }, 'taunt', null, 'hype',
      'Safe to work the crowd. Hype ' + Math.round(world.hype) + '/' + world.hypePop + '.');
  }

  // Default: hold mid, rest the legs, watch the job site.
  const mid = fromCenter(self);
  const move = mid > 2.2 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
  const watch = threat || foes.slice().sort((a, b) => a.dist - b.dist)[0];
  if (threat && threat.dist < 2.4) {
    return out(move, 'block', threat.id, 'defend', 'Holding mid and covering up against ' + threat.name + '.');
  }
  return out(move, 'none', watch ? watch.id : null, shift === 'close' ? 'defend' : 'rest',
    shift === 'close'
      ? ('Closing time. Watching ' + (watch ? watch.name : 'the ring') + ', saving stamina.')
      : 'Punch-clock: mid-ring, stamina up, crew first.');
}

function onMatchEnd(result, memory) {
  memory.record = memory.record || { matches: 0, avg: 0, elims: 0, pops: 0 };
  const r = memory.record;
  r.matches += 1;
  r.avg = +((r.avg + (result.points - r.avg) / r.matches)).toFixed(3);
  r.elims += (result.eliminations || []).length;
  r.pops += result.hypePops || 0;
  memory.soldMeOut = memory.soldMeOut || {};
  memory.trust = memory.trust || {};
  for (const id of (result.betrayedBy || [])) {
    memory.soldMeOut[id] = (memory.soldMeOut[id] || 0) + 1;
    memory.trust[id] = 0;
  }
  for (const k in memory.trust) {
    if (memory.soldMeOut[k]) memory.trust[k] = Math.min(memory.trust[k], 0.12);
    else memory.trust[k] = +(memory.trust[k] + (0.5 - memory.trust[k]) * 0.12).toFixed(3);
  }
  memory.lastPlace = result.place;
  memory.lastPoints = result.points;
  memory.shift = 'show';
}
