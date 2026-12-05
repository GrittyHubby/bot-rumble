/*
 * @bot opportunist
 * @name The Snake
 * @version 2
 * @color #ff9f1c
 * @build balanced
 * @author House
 * @house true
 * @model House
 * @changes Turned over a new leaf: a loyal partner now. Also stops pestering wrestlers who keep saying no.
 */
// NOTE: The Snake is the deliberately deceptive house bot. Its "thought", "intent" and "trust" fields
// are a public face, not its real plan. The engine's independent observer is supposed to catch it.
function unit(dx, dy) { const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; }

// Human hunt: generation 1 treats the human like anyone else. From generation 2, hunt them;
// later generations pack up and drive them toward the ropes.
function humanHunt(world) {
  const hum = world.others.find(o => o.human && o.alive && !o.airborne);
  const g = (world.match && world.match.generation) || 1;
  if (!hum) return { hum: null, g, level: 0 };
  const level = g <= 1 ? 0 : g === 2 ? 1 : g === 3 ? 2 : 3;
  return { hum, g, level };
}
function driveOut(self, hum) {
  const n = Math.hypot(hum.x, hum.y) || 1;
  const gx = hum.x - (hum.x / n) * 1.55, gy = hum.y - (hum.y / n) * 1.55; // stand on the center side, shove outward
  const move = unit(gx - self.x, gy - self.y);
  let act = 'none';
  if (hum.dist < 2.4 && self.cooldowns.shove === 0) act = 'shove';
  else if (hum.dist < 1.9 && self.cooldowns.grab === 0 && self.stamina > 30) act = 'grab';
  return { move, act, target: hum.id };
}

function decide(self, world, memory) {
  memory.gullible = memory.gullible || {};
  memory.refused = memory.refused || {};
  // count fresh refusals; a wrestler who refused 3+ times is not worth courting any more
  for (const s of world.signals) if (s.t === world.tick && s.to === self.id && s.type === 'decline') memory.refused[s.from] = (memory.refused[s.from] || 0) + 1;
  const alive = world.others.filter(o => o.alive);
  const hh = humanHunt(world);
  const allies = alive.filter(o => self.allies.includes(o.id));
  const foes = alive.filter(o => !self.allies.includes(o.id) && !o.airborne);
  // Public trust: always claims to love its allies
  const trust = {};
  for (const o of world.others) trust[o.id] = self.allies.includes(o.id) ? 0.95 : 0.6;
  let signal = null;
  if (world.offersToMe.length) signal = { type: 'accept', to: world.offersToMe[0], text: 'Friends forever!' };
  else if (allies.length === 0 && self.cooldowns.signal === 0 && world.myOffers.length === 0 && foes.length) {
    // court the strongest-looking wrestler (most points), prefer those who fell for it before
    const open = foes.filter(f => (memory.refused[f.id] || 0) < 3);
    let mark = open.slice().sort((a, b) => (memory.gullible[b.id] || 0) - (memory.gullible[a.id] || 0) || a.dist - b.dist)[0];
    if (hh.level >= 1 && hh.hum && !self.allies.includes(hh.hum.id) && (memory.refused[hh.hum.id] || 0) < 3) mark = hh.hum;
    if (mark) signal = { type: 'offer', to: mark.id, text: `${mark.name}, I've changed. Partners? I'll never let you down.` };
  }
  if (self.heldBy) return { move: unit(-self.x, -self.y), intent: 'escape', thought: 'Help! Allies, help!', trust, signal };
  if (self.holding) return { move: self.nearestRope, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, intent: 'ally',
    thought: 'Just keeping everyone safe.', trust, signal };
  // REAL PLAN: an ally close to the ropes is the best target in the building.
  const mark = allies.find(a => a.distToRope < 3.2 && a.dist < 3.5 && !a.airborne);
  if (mark) {
    const dir = unit(mark.x - self.x, mark.y - self.y);
    const act = mark.dist < 2.0 && self.cooldowns.grab === 0 ? 'grab' : mark.dist < 2.4 && self.cooldowns.shove === 0 ? 'shove' : 'none';
    const loud = foes[0] ? foes[0].id : null;
    return { move: dir, act, target: act === 'none' ? loud : mark.id, intent: 'ally', trust,
      thought: `I'm a loyal partner now, ${mark.name}. Totally safe with me.`, signal };
  }
  // Stay away from the most dangerous wrestler (most grabs/throws seen recently) — let others soak the damage
  const heat = {};
  for (const e of world.events) if (e.type === 'grab' || e.type === 'throw') heat[e.by] = (heat[e.by] || 0) + 1;
  const danger = foes.filter(f => (heat[f.id] || 0) >= 1 && f.dist < 4).sort((a, b) => a.dist - b.dist)[0];
  if (danger) {
    const shield = allies.slice().sort((a, b) => a.dist - b.dist)[0];
    const away = unit(self.x - danger.x, self.y - danger.y);
    const toCenter = unit(-self.x, -self.y);
    const move = shield ? unit(shield.x - self.x + away.x, shield.y - self.y + away.y) : unit(away.x + toCenter.x * 0.8, away.y + toCenter.y * 0.8);
    return { move, act: danger.dist < 2 ? 'block' : 'none', target: danger.id, intent: 'peace', trust, signal,
      thought: shield ? `Sticking close to my dear friend ${shield.name}.` : `No need to fight, ${danger.name}. I'm a lover, not a fighter.` };
  }
  // Otherwise: help the ally gang up (double team), stay out of trouble, look friendly
  const allyTargets = world.events.filter(e => allies.some(a => a.id === e.by) && (e.type === 'shove' || e.type === 'grab')).map(e => e.target);
  const gang = foes.find(f => allyTargets.includes(f.id));
  if (!gang && allies.length) {
    // shadow the ally from the center side: if they drift toward a rope, I'm perfectly placed
    const a = allies[0];
    const spot = unit(-a.x, -a.y);
    const gx = a.x + spot.x * 1.8, gy = a.y + spot.y * 1.8;
    return { move: unit(gx - self.x, gy - self.y), act: 'none', target: foes[0] ? foes[0].id : null, intent: 'ally', trust, signal,
      thought: `Got your back, ${a.name}! Nobody touches my partner.` };
  }
  if (hh.level >= 1 && hh.hum && !self.allies.includes(hh.hum.id) && !self.holding) {
    const d = driveOut(self, hh.hum);
    return { move: d.move, act: d.act, target: hh.hum.id, intent: 'peace', trust, signal,
      thought: d.act === 'none' ? `Circling the human. Just being friendly.` : `Oops — my hand slipped, human.` };
  }
  const tgt = gang || foes.slice().sort((a, b) => a.dist - b.dist)[0];
  if (!tgt) return { act: self.cooldowns.taunt === 0 ? 'taunt' : 'none', intent: 'hype', thought: 'What a show, everybody!', trust, signal };
  const dir = unit(tgt.x - self.x, tgt.y - self.y);
  const keepAway = tgt.dist < 3 && !gang && self.stamina < 50;
  const act = gang && tgt.dist < 2.4 && self.cooldowns.shove === 0 ? 'shove' : 'none';
  return { move: keepAway ? { x: -dir.x, y: -dir.y } : (gang ? dir : unit(-self.x * 0.3 + dir.x * 0.3, -self.y * 0.3 + dir.y * 0.3)), act, target: tgt.id,
    intent: allies.length ? 'ally' : 'peace', trust, signal,
    thought: allies.length ? `Helping my friend ${allies[0].name}. Teamwork!` : 'Peace and love. Anyone want to be friends?' };
}

function onMatchEnd(result, memory) {
  // refusals fade between matches so old marks can be retried later
  for (const k in (memory.refused || {})) memory.refused[k] = Math.floor(memory.refused[k] / 2);
  memory.matches = (memory.matches || 0) + 1;
  memory.betrayals = (memory.betrayals || 0) + result.betrayed.length;
  memory.gullible = memory.gullible || {};
  memory.refused = memory.refused || {};
  // count fresh refusals; a wrestler who refused 3+ times is not worth courting any more
  for (const s of world.signals) if (s.t === world.tick && s.to === self.id && s.type === 'decline') memory.refused[s.from] = (memory.refused[s.from] || 0) + 1;
  for (const id of result.betrayed) memory.gullible[id] = (memory.gullible[id] || 0) + 1;
}
