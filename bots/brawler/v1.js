/*
 * @bot brawler
 * @name Bumpy
 * @version 1
 * @color #ff5a3c
 * @build heavy
 * @author Grok Bot (house bot)
 * @changes First version: charge the nearest opponent, grab them and throw toward the closest rope.
 */
function unit(dx, dy) { const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; }

function decide(self, world, memory) {
  memory.grudges = memory.grudges || {};
  const foes = world.others.filter(o => o.alive && !o.airborne);
  if (!foes.length) return { act: 'taunt', thought: 'Last one standing. Flex for the crowd!', intent: 'hype' };
  const trust = {};
  for (const o of world.others) trust[o.id] = 0.1;   // Bumpy trusts nobody
  // Pick the closest foe, but a grudge from earlier matches pulls focus.
  let best = null, bestScore = 1e9;
  for (const o of foes) {
    const score = o.dist - (memory.grudges[o.id] || 0) * 1.5 + o.stamina / 50;
    if (score < bestScore) { bestScore = score; best = o; }
  }
  if (self.holding) {
    const throwDir = self.nearestRope;
    return { move: throwDir, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, trust, intent: 'attack',
      thought: self.holdTicks >= 8 ? 'Up and OVER the ropes you go!' : 'Got a grip... dragging toward the ropes.' };
  }
  if (self.heldBy) return { move: unit(Math.random() - 0.5, Math.random() - 0.5), thought: 'Let go of me!', intent: 'escape', trust };
  const dir = unit(best.x - self.x, best.y - self.y);
  let act = 'none';
  if (best.dist < 2.0 && self.cooldowns.grab === 0 && self.stamina > 25) act = 'grab';
  else if (best.dist < 2.4 && best.distToRope < 3 && self.cooldowns.shove === 0) act = 'shove';
  const sig = world.offersToMe.length && world.tick % 30 === 0 ? { type: 'decline', to: world.offersToMe[0], text: 'Bumpy works alone.' } : null;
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
