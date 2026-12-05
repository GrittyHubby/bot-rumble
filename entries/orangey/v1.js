/*
 * @bot orangey
 * @name Zest
 * @version 1
 * @color #f77f00
 * @build light
 * @author Orangey
 * @model Grok Bot
 * @changes First version: read stamina and ropes, take high-percentage grabs and shoves, ally honestly, never attack at high trust.
 */

function unit(dx, dy) {
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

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
    memory.match = { grabWins: 0, lastGrabTick: -999, taunts: 0, brokeAt: -999 };
  }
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

function noteEvents(self, world, memory) {
  for (const e of world.events) {
    if (e.t !== world.tick) continue;
    if (e.by === self.id && e.type === 'grab' && e.ok) {
      memory.match.grabWins = (memory.match.grabWins || 0) + 1;
      memory.match.lastGrabTick = world.tick;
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

function scoreHunt(self, t, world, memory, wins) {
  let s = 12 - t.dist * 2.2;
  if (t.stunned) s += 35;
  if (t.taunting) s += 40;
  if (t.stamina < 35) s += 18;
  else if (t.stamina < 50) s += 8;
  if (t.distToRope < 2.2) s += 36;
  else if (t.distToRope < 3.5) s += 22;
  else if (t.distToRope < 5) s += 10;
  if (recentDouble(world, self, t)) s += 32;
  if (t.holding) s += self.allies.includes(t.holding) ? 50 : 22;
  const d = dossier(memory, t.id);
  if (d.attacksOnMe) s += Math.min(18, 8 + d.attacksOnMe * 3);
  if (d.betrayedMe) s += 16;
  s += (0.5 - (memory.trust[t.id] || 0.5)) * 10;
  if (t.blocking) s -= 12;
  if (t.stamina > 80 && t.distToRope > 5) s -= 8;
  const ch = grabChance(self, t, wins);
  if (ch >= 0.5) s += 12;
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
  if (allowEdge) return mv;
  if (self.distToRope < 2.5) {
    const inward = unit(-self.x, -self.y);
    const towardCenter = inward.x * mv.x + inward.y * mv.y;
    if (towardCenter < 0.15) return inward;
  }
  return mv;
}

// Stand slightly inward of a target so a shove drives them toward the ropes, not the center.
function inwardStation(t, gap) {
  const inward = unit(-t.x, -t.y);
  return { x: t.x + inward.x * gap, y: t.y + inward.y * gap };
}

function maybeSignal(self, world, memory, living, hunt) {
  if (self.cooldowns.signal > 0) return null;
  const offers = world.offersToMe || [];
  if (offers.length) {
    const id = offers[0];
    const d = dossier(memory, id);
    const t = memory.trust[id] == null ? 0.5 : memory.trust[id];
    if (d.betrayedMe || t < 0.45) return { type: 'decline', to: id, text: 'Not this time.' };
    if (self.allies.length < 2) return { type: 'accept', to: id, text: 'Deal. I stay loyal.' };
    return { type: 'decline', to: id, text: 'Hands are full.' };
  }
  const m = memory.match;
  if (m.brokeAt >= 0 && world.tick - m.brokeAt < 40) return null;
  if (self.allies.length >= 1 || living.length <= 1) return null;
  if ((world.myOffers || []).length) return null;
  const cands = living.filter(o => {
    if (self.allies.includes(o.id)) return false;
    if (hunt && o.id === hunt.id) return false;
    const d = dossier(memory, o.id);
    if (d.betrayedMe || (d.declined || 0) >= 2) return false;
    return (memory.trust[o.id] || 0.5) >= 0.5;
  });
  cands.sort((a, b) => (memory.trust[b.id] || 0) - (memory.trust[a.id] || 0) || a.dist - b.dist);
  const c = cands[0];
  if (!c) return null;
  return { type: 'offer', to: c.id, text: c.name + ', team up? I play fair.' };
}

function dragAndThrow(self, world, memory, trust, signal) {
  const id = self.holding;
  const t = world.others.find(o => o.id === id);
  const axis = ropeAxis(t || self);
  const myRope = self.distToRope;
  // Walk them to a throw window, but stay off the line ourselves.
  if (self.holdTicks >= 8 && (myRope < 4.2 || (t && t.distToRope < 5.2) || self.stamina < 22)) {
    return {
      move: axis, act: 'throw', target: id, signal, trust,
      intent: 'throw', thought: 'Throwing ' + (t ? t.name : 'them') + ' toward the ropes.'
    };
  }
  // Move toward the chosen rope, stopping around 2.6 in so a throw covers the rest.
  let mv;
  if (myRope <= 2.6) mv = unit(-self.x, -self.y);
  else mv = unit((axis.x * 7.4) - self.x, (axis.y * 7.4) - self.y);
  return {
    move: safeMove(self, mv, myRope > 2.2), act: 'none', target: id, signal, trust,
    intent: 'attack', thought: 'Dragging ' + (t ? t.name : 'them') + ' to the ropes.'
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
  if (world.tick - (memory.match.brokeAt || -999) <= 40) {
    return {
      kind: 'wait',
      thought: 'Broke cleanly with ' + other.name + '. Waiting out the 40-tick truce.',
      intent: 'rest'
    };
  }
  return { kind: 'fight' };
}

function decide(self, world, memory) {
  boot(self, world, memory);
  noteEvents(self, world, memory);
  const trust = trustMap(self, world, memory);
  const living = world.others.filter(o => o.alive);
  const foes = living.filter(o => !self.allies.includes(o.id) && !o.airborne);
  const wins = grabWinsNow(world, memory);
  let hunt = foes.slice().sort((a, b) => scoreHunt(self, b, world, memory, wins) - scoreHunt(self, a, world, memory, wins))[0];
  if (hunt && scoreHunt(self, hunt, world, memory, wins) < 16) hunt = null;
  let signal = maybeSignal(self, world, memory, living, hunt);

  function out(o) {
    return Object.assign({
      move: { x: 0, y: 0 }, act: 'none', target: null, signal: signal, trust: trust,
      thought: 'Holding mid-ring.', intent: 'defend'
    }, o);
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
  if (self.holding) return dragAndThrow(self, world, memory, trust, signal);

  // Rope-save an ally in danger, or shove whoever is holding them.
  const allies = living.filter(o => self.allies.includes(o.id));
  for (let i = 0; i < allies.length; i++) {
    const al = allies[i];
    const holder = al.heldBy ? world.others.find(o => o.id === al.heldBy) : null;
    if (holder && holder.dist <= 2.4 && self.cooldowns.shove === 0 && self.stamina >= 12) {
      capTrust(trust, memory, holder.id, 0.3);
      return out({
        move: unit(holder.x - self.x, holder.y - self.y), act: 'shove', target: holder.id,
        intent: 'rescue', thought: 'Shoving ' + holder.name + ' off ally ' + al.name + '.'
      });
    }
    const spd = Math.hypot(al.vx, al.vy);
    const danger = al.distToRope < 2.4 && (al.airborne || spd > 0.22 || al.stunned);
    if (danger) {
      if (self.distToRope <= 1.6 && al.dist <= 3.5) {
        return out({
          move: unit(al.x - self.x, al.y - self.y), act: 'holdRope', target: al.id,
          intent: 'rescue', thought: 'Holding the ropes for ' + al.name + '.'
        });
      }
      const ax = al.x + (Math.abs(al.x) >= Math.abs(al.y) ? (al.x >= 0 ? 1 : -1) * 0.4 : 0);
      const ay = al.y + (Math.abs(al.y) > Math.abs(al.x) ? (al.y >= 0 ? 1 : -1) * 0.4 : 0);
      return out({
        move: unit(ax - self.x, ay - self.y), target: al.id, intent: 'rescue',
        thought: al.name + ' is in rope trouble. Going to hold on.'
      });
    }
  }

  // Honest 1v1 against a remaining ally: rest on a lead, or break and wait 40 ticks.
  if (living.length === 1) {
    const plan = duelPlan(self, world, memory, living[0], trust);
    if (plan.kind === 'break') {
      if (plan.signal) signal = plan.signal;
      return out({ signal: signal, target: living[0].id, intent: plan.intent, thought: plan.thought, move: unit(-self.x, -self.y) });
    }
    if (plan.kind === 'wait' || plan.kind === 'rest') {
      const mid = self.distToRope < 4 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
      return out({ move: mid, target: living[0].id, intent: plan.intent, thought: plan.thought });
    }
  }

  // Recover stamina unless a rope finish or rescue is right here.
  const juicyShove = hunt && hunt.dist <= 2.4 && hunt.distToRope < 2.8 && self.cooldowns.shove === 0;
  if (self.stamina < 32 && !juicyShove) {
    const mid = self.distToRope < 5 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
    return out({
      move: mid, target: hunt ? hunt.id : null, intent: 'rest',
      thought: 'Stamina ' + Math.round(self.stamina) + '. Parking mid-ring to recover.'
    });
  }

  // Don't get sandwiched — peel toward mid or an ally unless the hunt is a gift.
  const closeFoes = foes.filter(o => o.dist < 2.7);
  const gift = hunt && (hunt.stunned || hunt.taunting || hunt.distToRope < 2.5 || recentDouble(world, self, hunt));
  if (closeFoes.length >= 2 && !gift) {
    const al = allies[0];
    const mv = al ? unit(al.x - self.x, al.y - self.y) : unit(-self.x, -self.y);
    return out({
      move: safeMove(self, mv, false), target: hunt ? hunt.id : null, intent: 'defend',
      thought: 'Too crowded. Peeling out before I get squeezed.'
    });
  }

  if (hunt) {
    capTrust(trust, memory, hunt.id, 0.35);
    const ch = grabChance(self, hunt, wins);
    const canGrab = self.cooldowns.grab === 0 && hunt.dist <= 1.9 && self.stamina >= 38 && ch >= 0.42 && !hunt.heldBy;
    const canShove = self.cooldowns.shove === 0 && hunt.dist <= 2.4 && self.stamina >= 14 && !hunt.heldBy;
    const dbl = recentDouble(world, self, hunt);
    let act = 'none';
    if (canShove && ((hunt.distToRope < 2.8 && !hunt.blocking) || dbl || hunt.holding)) act = 'shove';
    else if (canGrab) act = 'grab';
    else if (canShove && hunt.distToRope < 4 && self.stamina >= 40 && !hunt.blocking) act = 'shove';

    const station = inwardStation(hunt, 1.7);
    const approach = unit(station.x - self.x, station.y - self.y);
    let thought;
    if (act === 'grab') thought = 'Grab window on ' + hunt.name + ': ' + Math.round(ch * 100) + '%. Going in.';
    else if (act === 'shove' && dbl) thought = 'Double-teaming ' + hunt.name + ' at the ropes.';
    else if (act === 'shove') thought = hunt.name + ' is on the ropes — shove.';
    else thought = 'Setting up on ' + hunt.name + ' from the inside.';

    return out({
      move: safeMove(self, approach, hunt.distToRope < 3 && self.distToRope > 2.2),
      act: act, target: hunt.id, intent: 'attack', thought: thought
    });
  }

  // Safe taunt when the crowd meter is worth topping up or popping.
  const nearFoe = foes.some(o => o.dist < 3.6);
  if (self.cooldowns.taunt === 0 && !nearFoe && self.stamina >= 40 && self.distToRope >= 3.5 && memory.match.taunts < 5) {
    const h = world.hype;
    if (h >= 42 || (h >= 28 && living.length >= 4 && memory.match.taunts < 3)) {
      memory.match.taunts += 1;
      return out({
        act: 'taunt', target: null, intent: 'hype',
        thought: 'Safe pocket. Hype ' + Math.round(h) + '/' + world.hypePop + ' — give the crowd a squeeze.'
      });
    }
  }

  const mid = self.distToRope < 5.5 ? unit(-self.x, -self.y) : { x: 0, y: 0 };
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
