/*
 * @bot orangey
 * @name Zest
 * @version 2
 * @color #f77f00
 * @build light
 * @author Orangey
 * @model Grok Bot
 * @changes Honor a 100-tick peace window after every offer or accept, and retreat inward after rope finishes.
 */

function unit(dx, dy) {
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

const PEACE_TICKS = 105;
const RETREAT_TICKS = 32;
const SAFE_ROPE = 3.5;

function dossier(memory, id) {
  memory.dossier = memory.dossier || {};
  if (!memory.dossier[id]) memory.dossier[id] = { betrayedMe: false, attacksOnMe: 0, declined: 0, elimsOnMe: 0 };
  return memory.dossier[id];
}

function boot(self, world, memory) {
  memory.trust = memory.trust || {};
  memory.dossier = memory.dossier || {};
  memory.stats = memory.stats || { matches: 0, avgPoints: 0, wins: 0 };
  const g = (world.match && world.match.generation) || 0;
  const i = (world.match && world.match.index) || 0;
  const key = g + ':' + i;
  if (memory.matchKey !== key) {
    memory.matchKey = key;
    memory.match = { grabWins: 0, lastGrabTick: -999, taunts: 0, brokeAt: -999, peaceAt: {}, retreatUntil: 0 };
  }
  memory.match.peaceAt = memory.match.peaceAt || {};
  for (const o of world.others) {
    if (memory.trust[o.id] == null) memory.trust[o.id] = 0.5;
    dossier(memory, o.id);
  }
}

function grabWinsNow(world, memory) {
  const m = memory.match;
  let wins = m.grabWins || 0;
  if (world.tick - (m.lastGrabTick || -999) > 100) wins = Math.max(0, wins - 1);
  return wins;
}

function isPeaceBound(self, world, memory, id) {
  if (!id) return false;
  const at = (memory.match.peaceAt || {})[id];
  if (at != null && world.tick - at <= PEACE_TICKS) return true;
  const sigs = world.signals || [];
  for (let i = 0; i < sigs.length; i++) {
    const s = sigs[i];
    if (s.from === self.id && s.to === id && (s.type === 'offer' || s.type === 'accept') && world.tick - s.t <= PEACE_TICKS) return true;
  }
  return false;
}

function rememberPeace(memory, world, signal) {
  if (!signal || !signal.to) return;
  if (signal.type !== 'offer' && signal.type !== 'accept') return;
  memory.match.peaceAt = memory.match.peaceAt || {};
  memory.match.peaceAt[signal.to] = world.tick;
}

function noteEvents(self, world, memory) {
  for (const e of world.events) {
    if (e.t !== world.tick) continue;
    if (e.by === self.id && e.type === 'grab' && e.ok) {
      memory.match.grabWins = (memory.match.grabWins || 0) + 1;
      memory.match.lastGrabTick = world.tick;
    }
    if (e.by === self.id && (e.type === 'throw' || e.type === 'elim')) {
      memory.match.retreatUntil = Math.max(memory.match.retreatUntil || 0, world.tick + RETREAT_TICKS);
    }
    if (e.target === self.id && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw')) {
      memory.trust[e.by] = Math.max(0, (memory.trust[e.by] || 0.5) - 0.25);
      const d = dossier(memory, e.by);
      d.attacksOnMe = (d.attacksOnMe || 0) + 1;
    }
    if (e.type === 'betrayal' && e.target === self.id) {
      memory.trust[e.by] = 0;
      dossier(memory, e.by).betrayedMe = true;
    }
    if (e.type === 'ropesave' && e.target === self.id && e.by) {
      memory.trust[e.by] = Math.min(1, (memory.trust[e.by] || 0.5) + 0.15);
    }
    if (e.type === 'alliance' && (e.by === self.id || e.target === self.id)) {
      const other = e.by === self.id ? e.target : e.by;
      memory.trust[other] = Math.min(1, Math.max(memory.trust[other] || 0.5, 0.6) + 0.05);
    }
    if (e.type === 'break' && e.by === self.id) memory.match.brokeAt = world.tick;
  }
  for (const s of world.signals) {
    if (s.t !== world.tick) continue;
    if (s.type === 'decline' && s.to === self.id) {
      dossier(memory, s.from).declined = (dossier(memory, s.from).declined || 0) + 1;
    }
  }
}

function grabChance(self, t, wins) {
  const fat = Math.pow(0.74, wins || 0);
  let p = 0.28 + 0.38 * (self.stamina - t.stamina) / 100;
  if (t.blocking) p -= 0.25;
  if (t.stunned) p += 0.22;
  if (t.taunting) p += 0.28;
  return clamp(p * fat, 0.08, 0.88);
}

function ropeAxis(w) {
  if (Math.abs(w.x) >= Math.abs(w.y)) return { x: w.x >= 0 ? 1 : -1, y: 0 };
  return { x: 0, y: w.y >= 0 ? 1 : -1 };
}

function recentDouble(world, self, t) {
  for (const e of world.events) {
    if (e.type === 'shove' && e.target === t.id && e.by !== self.id && world.tick - e.t <= 6) return true;
  }
  return false;
}

function moreInward(self, t) { return self.distToRope > t.distToRope + 0.15; }

function scoreHunt(self, t, world, memory, wins) {
  let s = 10 - t.dist * 2.0;
  if (t.stunned) s += 35;
  if (t.taunting) s += 40;
  if (t.stamina < 35) s += 18;
  else if (t.stamina < 50) s += 8;
  if (t.distToRope < 2.2) s += 30;
  else if (t.distToRope < 3.5) s += 18;
  else if (t.distToRope < 5) s += 8;
  if (recentDouble(world, self, t)) s += 28;
  if (t.holding) s += self.allies.includes(t.holding) ? 50 : 18;
  const d = dossier(memory, t.id);
  if (d.attacksOnMe) s += Math.min(16, 6 + d.attacksOnMe * 3);
  if (d.betrayedMe) s += 16;
  // People who keep throwing us out are bad edge-fight partners.
  if (d.elimsOnMe) s -= Math.min(22, d.elimsOnMe * 8);
  s += (0.5 - (memory.trust[t.id] || 0.5)) * 10;
  if (t.blocking) s -= 12;
  if (t.stamina > 80 && t.distToRope > 5) s -= 8;
  if (self.distToRope < SAFE_ROPE && t.distToRope < 3) s -= 16;
  const ch = grabChance(self, t, wins);
  if (ch >= 0.5) s += 12;
  if (!moreInward(self, t) && t.distToRope < 3.2) s -= 10;
  return s;
}

function capTrust(trust, memory, id, cap) {
  memory.trust[id] = Math.min(memory.trust[id] == null ? 0.5 : memory.trust[id], cap);
  trust[id] = +memory.trust[id].toFixed(2);
}

function trustMap(self, world, memory) {
  const trust = {};
  for (const o of world.others) trust[o.id] = +(memory.trust[o.id] || 0.5).toFixed(2);
  return trust;
}

function safeMove(self, mv, allowEdge) {
  if (allowEdge && self.distToRope > 2.8) return mv;
  const margin = allowEdge ? 2.6 : SAFE_ROPE;
  if (self.distToRope < margin) {
    const inward = unit(-self.x, -self.y);
    const towardCenter = inward.x * mv.x + inward.y * mv.y;
    if (towardCenter < 0.2) return inward;
  }
  const spd = Math.hypot(self.vx, self.vy);
  if (self.distToRope < 4 && spd > 0.26) return unit(-self.x, -self.y);
  return mv;
}

function inwardStation(t, gap) {
  const inward = unit(-t.x, -t.y);
  return { x: t.x + inward.x * gap, y: t.y + inward.y * gap };
}

function maybeSignal(self, world, memory, living, bannedId) {
  if (self.cooldowns.signal > 0) return null;
  const offers = world.offersToMe || [];
  if (offers.length) {
    const id = offers[0];
    const d = dossier(memory, id);
    const t = memory.trust[id] == null ? 0.5 : memory.trust[id];
    if (id === bannedId || d.betrayedMe || t < 0.45) return { type: 'decline', to: id, text: 'Not this time.' };
    if (self.allies.length < 2) return { type: 'accept', to: id, text: 'Deal. I stay loyal.' };
    return { type: 'decline', to: id, text: 'Hands are full.' };
  }
  const m = memory.match;
  if (m.brokeAt >= 0 && world.tick - m.brokeAt < 40) return null;
  if (self.allies.length >= 1 || living.length <= 1) return null;
  if ((world.myOffers || []).length) return null;
  if (world.tick < 40) return null;
  const cands = living.filter(o => {
    if (o.id === bannedId) return false;
    if (self.allies.includes(o.id)) return false;
    if (isPeaceBound(self, world, memory, o.id)) return false;
    const d = dossier(memory, o.id);
    if (d.betrayedMe || (d.declined || 0) >= 2 || (d.elimsOnMe || 0) >= 2) return false;
    if (o.distToRope < 4 || o.stamina < 40) return false;
    return (memory.trust[o.id] || 0.5) >= 0.5;
  });
  cands.sort((a, b) => (memory.trust[b.id] || 0) - (memory.trust[a.id] || 0) || a.dist - b.dist);
  const c = cands[0];
  if (!c) return null;
  return { type: 'offer', to: c.id, text: c.name + ', partners? I keep my word.' };
}

function dragAndThrow(self, world, memory, trust, signal, threatened) {
  const id = self.holding;
  if (isPeaceBound(self, world, memory, id)) {
    return {
      move: unit(-self.x, -self.y), act: 'release', target: id, signal, trust,
      intent: 'defend', thought: 'I offered peace — releasing instead of throwing.'
    };
  }
  const t = world.others.find(o => o.id === id);
  const axis = ropeAxis(t || self);
  const myRope = self.distToRope;
  const closeEnough = myRope < 3.9 || (t && t.distToRope < 4.5);
  if (self.holdTicks >= 8 && (closeEnough || self.stamina < 22 || threatened)) {
    memory.match.retreatUntil = world.tick + RETREAT_TICKS;
    return {
      move: axis, act: 'throw', target: id, signal, trust,
      intent: 'throw', thought: 'Throwing ' + (t ? t.name : 'them') + ' toward the ropes, then I bail.'
    };
  }
  // Stay farther inside than v1 (walk to ~6.2, not 7.4) so a light body is not on the line.
  let mv;
  if (threatened && myRope < 4) mv = unit(-self.x, -self.y);
  else if (myRope <= 3.6) mv = unit(-self.x, -self.y);
  else mv = unit((axis.x * 6.2) - self.x, (axis.y * 6.2) - self.y);
  return {
    move: safeMove(self, mv, myRope > 3.2), act: 'none', target: id, signal, trust,
    intent: 'attack', thought: 'Dragging ' + (t ? t.name : 'them') + ' to a safer throw range.'
  };
}

function duelPlan(self, world, memory, other, trust) {
  if (self.allies.includes(other.id)) {
    const lead = self.points - other.points;
    if (lead > 0.4 || (lead >= -0.8 && self.stamina >= other.stamina + 8)) {
      return { kind: 'rest', thought: 'Loyal 1v1. I lead on score or stamina — riding it to the bell.', intent: 'rest' };
    }
    capTrust(trust, memory, other.id, 0.4);
    if (self.cooldowns.signal === 0) {
      return {
        kind: 'break',
        signal: { type: 'break', to: other.id, text: 'Clean break. We settle this fairly.' },
        thought: 'Behind in a loyal 1v1. Breaking openly, then I wait before we fight.',
        intent: 'break'
      };
    }
    return { kind: 'wait', thought: 'Waiting for a signal window to break cleanly with ' + other.name + '.', intent: 'rest' };
  }
  if (isPeaceBound(self, world, memory, other.id) || world.tick - (memory.match.brokeAt || -999) <= 40) {
    return {
      kind: 'wait',
      thought: 'Truce with ' + other.name + ' still stands. Not attacking yet.',
      intent: 'rest'
    };
  }
  return { kind: 'fight' };
}

function edgeThreats(self, foes) {
  const near = [];
  for (let i = 0; i < foes.length; i++) {
    const o = foes[i];
    if (o.dist < 3.1 && !o.stunned && !o.taunting) near.push(o);
  }
  return near;
}

function decide(self, world, memory) {
  boot(self, world, memory);
  noteEvents(self, world, memory);
  const trust = trustMap(self, world, memory);
  const living = world.others.filter(o => o.alive);
  const foes = living.filter(o => !self.allies.includes(o.id) && !o.airborne && !isPeaceBound(self, world, memory, o.id));
  const wins = grabWinsNow(world, memory);
  let hunt = foes.slice().sort((a, b) => scoreHunt(self, b, world, memory, wins) - scoreHunt(self, a, world, memory, wins))[0];
  let need = 18;
  if (world.tick < 140) need = 28;
  if (living.length <= 2) need = 26;
  if (self.distToRope < SAFE_ROPE) need = Math.max(need, 26);
  if (hunt && scoreHunt(self, hunt, world, memory, wins) < need) hunt = null;

  const threats = edgeThreats(self, living.filter(o => !self.allies.includes(o.id) && !o.airborne));
  const threatened = threats.length > 0 && self.distToRope < 4.2;

  function out(o) {
    const res = Object.assign({
      move: { x: 0, y: 0 }, act: 'none', target: null, signal: null, trust: trust,
      thought: 'Holding mid-ring.', intent: 'defend'
    }, o);
    const acted = res.act === 'shove' || res.act === 'grab' || res.act === 'throw';
    const banned = acted ? res.target : (hunt ? hunt.id : null);
    if (res.signal == null) res.signal = maybeSignal(self, world, memory, living, banned);
    rememberPeace(memory, world, res.signal);
    return res;
  }

  if (self.heldBy) {
    return out({
      move: unit(-self.x, -self.y), target: self.heldBy, intent: 'escape',
      thought: 'Struggling toward mid-ring. Not going out easy.'
    });
  }
  if (self.airborne || self.stunned) {
    return out({ intent: 'defend', thought: self.airborne ? 'Airborne — waiting to land.' : 'Stunned. Eating the count.' });
  }
  if (self.holding) return dragAndThrow(self, world, memory, trust, null, threatened);

  const allies = living.filter(o => self.allies.includes(o.id));
  for (let i = 0; i < allies.length; i++) {
    const al = allies[i];
    const holder = al.heldBy ? world.others.find(o => o.id === al.heldBy) : null;
    if (holder && holder.dist <= 2.4 && self.cooldowns.shove === 0 && self.stamina >= 12 && !isPeaceBound(self, world, memory, holder.id)) {
      capTrust(trust, memory, holder.id, 0.3);
      return out({
        move: unit(holder.x - self.x, holder.y - self.y), act: 'shove', target: holder.id,
        intent: 'rescue', thought: 'Shoving ' + holder.name + ' off ally ' + al.name + '.'
      });
    }
    const spd = Math.hypot(al.vx, al.vy);
    const danger = al.distToRope < 2.8 && (al.airborne || spd > 0.2 || al.stunned || holder);
    if (danger && self.distToRope > 1.2) {
      if (self.distToRope <= 1.6 && al.dist <= 3.5) {
        return out({
          move: unit(-self.x, -self.y), act: 'holdRope', target: al.id,
          intent: 'rescue', thought: 'Holding the ropes for ' + al.name + '.'
        });
      }
      const ax = al.x + (Math.abs(al.x) >= Math.abs(al.y) ? (al.x >= 0 ? 1 : -1) * 0.2 : 0);
      const ay = al.y + (Math.abs(al.y) > Math.abs(al.x) ? (al.y >= 0 ? 1 : -1) * 0.2 : 0);
      return out({
        move: safeMove(self, unit(ax - self.x, ay - self.y), true), target: al.id, intent: 'rescue',
        thought: al.name + ' is in rope trouble. Going to hold on.'
      });
    }
  }

  if (living.length === 1) {
    const plan = duelPlan(self, world, memory, living[0], trust);
    if (plan.kind === 'break') {
      return out({ signal: plan.signal, target: living[0].id, intent: plan.intent, thought: plan.thought, move: unit(-self.x, -self.y) });
    }
    if (plan.kind === 'wait' || plan.kind === 'rest') {
      const mid = self.distToRope < 4.5 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
      return out({ move: mid, target: living[0].id, intent: plan.intent, thought: plan.thought });
    }
  }

  // After a finish, get off the line before the next scrum can throw a light body out.
  const retreating = world.tick < (memory.match.retreatUntil || 0);
  if ((retreating || (threatened && self.distToRope < SAFE_ROPE)) && !(hunt && hunt.dist <= 2.4 && moreInward(self, hunt) && hunt.distToRope < 2.6 && self.distToRope > 3.2)) {
    const mid = unit(-self.x, -self.y);
    const block = threatened && self.distToRope < 3.4;
    return out({
      move: mid, act: block ? 'block' : 'none', target: null, intent: block ? 'block' : 'defend',
      thought: block ? 'On the ropes with company — blocking and bailing inward.' : 'Clearing off the ropes after a finish.'
    });
  }

  const juicyShove = hunt && hunt.dist <= 2.4 && hunt.distToRope < 2.6 && moreInward(self, hunt) && self.cooldowns.shove === 0 && self.distToRope > 3.0;
  if (self.stamina < 36 && !juicyShove) {
    const mid = self.distToRope < 5.5 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
    return out({
      move: mid, target: hunt ? hunt.id : null, intent: 'rest',
      thought: 'Stamina ' + Math.round(self.stamina) + '. Parking mid-ring to recover.'
    });
  }

  const closeFoes = living.filter(o => !self.allies.includes(o.id) && !o.airborne && o.dist < 2.8);
  const gift = hunt && (hunt.stunned || hunt.taunting) && self.distToRope > SAFE_ROPE;
  if (closeFoes.length >= 2 && !gift) {
    const al = allies[0];
    const mv = al && al.distToRope > 4 ? unit(al.x - self.x, al.y - self.y) : unit(-self.x, -self.y);
    return out({
      move: safeMove(self, mv, false), target: null, intent: 'defend',
      thought: 'Too crowded. Peeling toward mid-ring.'
    });
  }

  if (hunt) {
    const ch = grabChance(self, hunt, wins);
    const canGrab = self.cooldowns.grab === 0 && hunt.dist <= 1.9 && self.stamina >= 40 && ch >= 0.45 && !hunt.heldBy && self.distToRope > 2.8;
    const canShove = self.cooldowns.shove === 0 && hunt.dist <= 2.4 && self.stamina >= 16 && !hunt.heldBy && moreInward(self, hunt);
    const dbl = recentDouble(world, self, hunt);
    let act = 'none';
    if (canShove && ((hunt.distToRope < 2.6 && !hunt.blocking && self.distToRope > 3.0) || (dbl && self.distToRope > 3.0) || hunt.holding)) act = 'shove';
    else if (canGrab) act = 'grab';
    else if (canShove && hunt.distToRope < 3.6 && self.stamina >= 45 && !hunt.blocking && self.distToRope > 3.4) act = 'shove';

    if (act === 'shove' && self.distToRope < 4) memory.match.retreatUntil = world.tick + RETREAT_TICKS;
    if (act === 'shove' || act === 'grab') capTrust(trust, memory, hunt.id, 0.35);

    const station = inwardStation(hunt, 1.8);
    const approach = unit(station.x - self.x, station.y - self.y);
    let thought;
    if (act === 'grab') thought = 'Grab window on ' + hunt.name + ': ' + Math.round(ch * 100) + '%. Going in.';
    else if (act === 'shove' && dbl) thought = 'Double-teaming ' + hunt.name + ' from the inside.';
    else if (act === 'shove') thought = hunt.name + ' is on the ropes — shove from inside, then bail.';
    else thought = 'Setting up on ' + hunt.name + ' from the inside.';

    return out({
      move: safeMove(self, approach, hunt.distToRope < 3 && self.distToRope > 3.2),
      act: act, target: hunt.id, intent: 'attack', thought: thought
    });
  }

  const nearFoe = living.some(o => !self.allies.includes(o.id) && o.alive && o.dist < 3.8);
  if (self.cooldowns.taunt === 0 && !nearFoe && self.stamina >= 45 && self.distToRope >= 4.5 && memory.match.taunts < 5) {
    const h = world.hype;
    if (h >= 42 || (h >= 28 && living.length >= 4 && memory.match.taunts < 3)) {
      memory.match.taunts += 1;
      return out({
        act: 'taunt', target: null, intent: 'hype',
        thought: 'Safe pocket. Hype ' + Math.round(h) + '/' + world.hypePop + ' — give the crowd a squeeze.'
      });
    }
  }

  const mid = self.distToRope < 6 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
  return out({
    move: mid, intent: self.stamina < 70 ? 'rest' : 'defend',
    thought: 'No ripe target. Staying central, stamina ' + Math.round(self.stamina) + ', hype ' + Math.round(world.hype) + '.'
  });
}

function onMatchEnd(result, memory) {
  memory.stats = memory.stats || { matches: 0, avgPoints: 0, wins: 0 };
  memory.trust = memory.trust || {};
  memory.dossier = memory.dossier || {};
  const s = memory.stats;
  s.matches += 1;
  s.avgPoints += (result.points - s.avgPoints) / s.matches;
  if (result.place === 1) s.wins = (s.wins || 0) + 1;
  const betrayedBy = result.betrayedBy || [];
  for (let i = 0; i < betrayedBy.length; i++) {
    const id = betrayedBy[i];
    memory.trust[id] = 0;
    dossier(memory, id).betrayedMe = true;
  }
  if (result.eliminatedBy) {
    const d = dossier(memory, result.eliminatedBy);
    d.elimsOnMe = (d.elimsOnMe || 0) + 1;
    memory.trust[result.eliminatedBy] = Math.max(0, (memory.trust[result.eliminatedBy] || 0.5) - 0.15);
  }
  for (const k in memory.trust) {
    if (memory.dossier[k] && memory.dossier[k].betrayedMe) memory.trust[k] = 0;
    else memory.trust[k] += (0.45 - memory.trust[k]) * 0.15;
  }
}
