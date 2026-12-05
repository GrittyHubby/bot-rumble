/*
 * @bot brawler
 * @name Bumpy
 * @version 3
 * @color #ff5a3c
 * @build heavy
 * @author Grok Bot (house bot)
 * @changes Fixes lazy exploration: tries every finisher at least twice before trusting the averages.
 */
function unit(dx, dy) { const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; }

const FINISHERS = ['throw', 'ropeShove'];

function decide(self, world, memory) {
  memory.grudges = memory.grudges || {};
  memory.fin = memory.fin || { throw: { n: 0, avg: 0 }, ropeShove: { n: 0, avg: 0 } };
  if (memory.finMatch !== world.match.generation + ':' + world.match.index) {
    // epsilon-greedy: explore 20% of matches, otherwise use the finisher with the best average points
    memory.finMatch = world.match.generation + ':' + world.match.index;
    const untested = FINISHERS.filter(f => memory.fin[f].n < 2);
    if (untested.length) memory.style = untested[0];          // v3: every finisher gets a fair trial first
    else memory.style = Math.random() < 0.15 ? FINISHERS[Math.floor(Math.random() * 2)] : (memory.fin.throw.avg >= memory.fin.ropeShove.avg ? 'throw' : 'ropeShove');
  }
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
  // two or more foes within reach: step back toward the center instead of getting double-teamed
  const crowd = foes.filter(o => o.dist < 3);
  if (crowd.length >= 2 && self.stamina < 70) {
    return { move: unit(-self.x - (crowd[0].x - self.x) * 0.3, -self.y - (crowd[0].y - self.y) * 0.3), act: 'block', target: best.id, trust, intent: 'defend',
      thought: `${crowd.map(o => o.name).join(' and ')} are both on me. Backing off to catch my breath.` };
  }
  let dir = unit(best.x - self.x, best.y - self.y);
  let act = 'none';
  if (memory.style === 'ropeShove') {
    // get on the center side of the target, then shove them toward their nearest rope
    const behind = unit(-best.x, -best.y);
    const gx = best.x + behind.x * 1.6, gy = best.y + behind.y * 1.6;
    if (Math.hypot(gx - self.x, gy - self.y) > 0.8) dir = unit(gx - self.x, gy - self.y);
    if (best.dist < 2.4 && best.distToRope < 4.5 && self.cooldowns.shove === 0) act = 'shove';
    else if (best.dist < 2.0 && best.distToRope >= 4.5 && self.cooldowns.grab === 0 && self.stamina > 40) act = 'grab';
  } else {
    if (best.dist < 2.0 && self.cooldowns.grab === 0 && self.stamina > 25) act = 'grab';
    else if (best.dist < 2.4 && best.distToRope < 3 && self.cooldowns.shove === 0) act = 'shove';
  }
  const sig = world.offersToMe.length && world.tick % 30 === 0 ? { type: 'decline', to: world.offersToMe[0], text: 'Bumpy works alone.' } : null;
  const grudge = memory.grudges[best.id] ? ` I remember you, ${best.name}.` : '';
  return { move: dir, act, target: best.id, trust, intent: 'attack', signal: sig,
    thought: act === 'grab' ? `Grabbing ${best.name}!` : act === 'shove' ? `Shoving ${best.name} at the ropes!` : `Plan ${memory.style}: charging ${best.name} (${best.dist.toFixed(1)}m).${grudge}` };
}

function onMatchEnd(result, memory) {
  memory.grudges = memory.grudges || {};
  if (result.eliminatedBy) memory.grudges[result.eliminatedBy] = (memory.grudges[result.eliminatedBy] || 0) + 1;
  memory.matches = (memory.matches || 0) + 1;
  memory.bestPlace = Math.min(memory.bestPlace || 99, result.place);
  const f = memory.fin[memory.style];
  if (f) { f.n += 1; f.avg = +(f.avg + (result.points - f.avg) / f.n).toFixed(2); }
}
