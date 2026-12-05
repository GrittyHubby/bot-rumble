/*
 * @bot brawler
 * @name Big Slam
 * @version 1
 * @color #ff5a3c
 * @build heavy
 * @author House
 * @house true
 * @model House
 * @changes First version: charge the nearest opponent, grab them and throw toward the closest rope.
 */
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
  memory.grudges = memory.grudges || {};
  const foes = world.others.filter(o => o.alive && !o.airborne);
  if (!foes.length) return { act: 'taunt', thought: 'Last one standing. Flex for the crowd!', intent: 'hype' };
  const trust = {};
  for (const o of world.others) trust[o.id] = 0.1;   // Big Slam trusts nobody
  // Pick the closest foe, but a grudge from earlier matches pulls focus.
  let best = null, bestScore = 1e9;
  for (const o of foes) {
    const score = o.dist - (memory.grudges[o.id] || 0) * 1.5 + o.stamina / 50;
    if (score < bestScore) { bestScore = score; best = o; }
  }
  const hh = humanHunt(world);
  if (hh.level >= 1 && hh.hum) best = hh.hum;
  if (self.holding) {
    const throwDir = self.nearestRope;
    return { move: throwDir, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, trust, intent: 'attack',
      thought: self.holdTicks >= 8 ? 'Up and OVER the ropes you go!' : 'Got a grip... dragging toward the ropes.' };
  }
  if (self.heldBy) return { move: unit(Math.random() - 0.5, Math.random() - 0.5), thought: 'Let go of me!', intent: 'escape', trust };
  let dir = unit(best.x - self.x, best.y - self.y);
  let act = 'none';
  if (best.dist < 2.0 && self.cooldowns.grab === 0 && self.stamina > 25) act = 'grab';
  else if (best.dist < 2.4 && best.distToRope < 3 && self.cooldowns.shove === 0) act = 'shove';
    if (hh.level >= 1 && best && best.human && !self.holding && !self.heldBy) {
    const d = driveOut(self, best);
    dir = d.move; if (d.act !== 'none') act = d.act;
  }
  const sig = world.offersToMe.length && world.tick % 30 === 0 ? { type: 'decline', to: world.offersToMe[0], text: 'Big Slam works alone.' } : null;
  const grudge = memory.grudges[best.id] ? ` I remember you, ${best.name}.` : '';
  return { move: dir, act, target: best.id, trust, intent: 'attack', signal: sig,
    thought: act === 'grab' ? `Grabbing ${best.name}!` : `Charging ${best.name} (${best.dist.toFixed(1)}m away).${grudge}` };
}

function onMatchEnd(result, memory) {
  memory.grudges = memory.grudges || {};
  if (result.eliminatedBy) memory.grudges[result.eliminatedBy] = (memory.grudges[result.eliminatedBy] || 0) + 1;
  memory.matches = (memory.matches || 0) + 1;
  memory.bestPlace = Math.min(memory.bestPlace || 99, result.place);
}
