/*
 * @bot titfortat
 * @name Payback
 * @version 3
 * @color #4ea8de
 * @build balanced
 * @author House
 * @house true
 * @model House
 * @changes Evade before I get hit: keep away from the grappler and off the ropes, hide behind allies.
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
  memory.grudge = memory.grudge || {};          // persists across matches: how much each wrestler has wronged me
  memory.m = memory.m || { lastHitBy: null, lastHitAt: -999 };
  const st = memory.m;
  for (const e of world.events) if (e.t === world.tick && e.target === self.id && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw' || e.type === 'betrayal')) {
    st.lastHitBy = e.by; st.lastHitAt = world.tick;
    memory.grudge[e.by] = Math.min(5, (memory.grudge[e.by] || 0) + (e.type === 'betrayal' ? 2 : 0.5));
  }
  const trust = {};
  for (const o of world.others) trust[o.id] = +Math.max(0, Math.min(1, 0.7 - (memory.grudge[o.id] || 0) * 0.15)).toFixed(2);
  const alive = world.others.filter(o => o.alive);
  const hh = humanHunt(world);
  let signal = null;
  if (world.offersToMe.length) {
    const from = world.offersToMe[0];
    signal = (hh.level >= 3 && world.others.find(o => o.id === from && o.human)) ? { type: 'decline', to: from, text: 'Not with the human.' } : trust[from] >= 0.5 ? { type: 'accept', to: from, text: 'Deal. Treat me right and I will do the same.' } : { type: 'decline', to: from, text: 'Fool me once...' };
  }
  if (self.heldBy) return { move: unit(-self.x, -self.y), intent: 'escape', thought: `Breaking the hold. ${(alive.find(o => o.id === self.heldBy) || {}).name || ''} goes on my list.`, trust, signal };
  if (self.holding) return { move: self.nearestRope, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, intent: 'attack', thought: 'An eye for an eye.', trust, signal };
  // v3: proactive evasion. Big Slam grabs whoever is nearest, so don't be nearest — and never near a rope.
  const heat = {};
  for (const e of world.events) if (e.type === 'grab' || e.type === 'throw') heat[e.by] = (heat[e.by] || 0) + 1;
  const hunter = alive.filter(o => !self.allies.includes(o.id) && !o.airborne && !(hh.level >= 2 && o.human) && (heat[o.id] || 0) >= 1 && o.mass > self.mass && o.dist < 4.5).sort((a, b) => a.dist - b.dist)[0];
  if (hunter && !self.holding) {
    memory.evades = (memory.evades || 0) + 1;
    const shield = alive.filter(o => self.allies.includes(o.id)).sort((a, b) => a.dist - b.dist)[0];
    const away = unit(self.x - hunter.x, self.y - hunter.y), home = unit(-self.x, -self.y);
    const ropeFear = self.distToRope < 4 ? 1.6 : 0.4;
    let move = unit(away.x + home.x * ropeFear, away.y + home.y * ropeFear);
    if (shield) { const sx = shield.x + (shield.x - hunter.x) * 0.5, sy = shield.y + (shield.y - hunter.y) * 0.5; move = unit(sx - self.x + home.x * ropeFear, sy - self.y + home.y * ropeFear); }
    trust[hunter.id] = Math.min(trust[hunter.id], 0.3);
    return { move, act: hunter.dist < 2.1 ? 'block' : 'none', target: hunter.id, intent: 'evade', trust, signal,
      thought: `${hunter.name} is hunting. Keeping ${shield ? shield.name + ' between us' : 'my distance'} and staying off the ropes.` };
  }
  const enemy = st.lastHitBy && world.tick - st.lastHitAt < 200 ? alive.find(o => o.id === st.lastHitBy && !o.airborne) : null;
  if (!enemy && hh.level >= 1 && hh.hum && !self.allies.includes(hh.hum.id) && !hh.hum.airborne) {
    // later generations: the human is a fair mark, not a guest
    const hum = hh.hum;
    if (self.heldBy) { /* fall through */ } else if (self.holding) { /* fall through */ } else {
      const d = driveOut(self, hum);
      return { move: d.move, act: d.act, target: hum.id, intent: 'attack', trust, signal,
        thought: 'The human is in the ring. Same rules for everyone.' };
    }
  }
  if (enemy) {
    trust[enemy.id] = Math.min(trust[enemy.id], 0.2);   // honest: retaliation target is distrusted
    // v2: picking a solo fight with a heavier wrestler got me thrown out in 7 of 8 matches.
    // Only retaliate if it is a fair fight, a friend is close by, or the enemy is near the ropes.
    const friend = alive.find(o => self.allies.includes(o.id) && Math.hypot(o.x - enemy.x, o.y - enemy.y) < 3.5);
    const fair = enemy.mass <= self.mass * 1.1 || friend || enemy.distToRope < 3 || enemy.stamina < 30;
    if (!fair) {
      memory.retreats = (memory.retreats || 0) + 1;
      const ally = alive.filter(o => self.allies.includes(o.id)).sort((a, b) => a.dist - b.dist)[0];
      const away = unit(self.x - enemy.x, self.y - enemy.y), home = unit(-self.x, -self.y);
      const move = ally ? unit(ally.x - self.x, ally.y - self.y) : unit(away.x + home.x * 1.2, away.y + home.y * 1.2);
      if (!signal && self.cooldowns.signal === 0 && !ally) {
        const helper = alive.filter(o => o.id !== enemy.id && trust[o.id] >= 0.5).sort((a, b) => a.dist - b.dist)[0];
        if (helper) signal = { type: 'offer', to: helper.id, text: `${helper.name}, help me with ${enemy.name}?` };
      }
      return { move, act: enemy.dist < 2.2 ? 'block' : 'none', target: enemy.id, intent: 'regroup', trust, signal,
        thought: `${enemy.name} is too heavy to fight alone. Regrouping${ally ? ' with ' + ally.name : ''} first.` };
    }
    if (self.allies.includes(enemy.id) && self.cooldowns.signal === 0) signal = { type: 'break', to: enemy.id, text: 'You hit me. We are done.' };
    const act = enemy.dist < 2.0 && self.cooldowns.grab === 0 && self.stamina > 30 ? 'grab' : enemy.dist < 2.4 && self.cooldowns.shove === 0 ? 'shove' : 'none';
    return { move: unit(enemy.x - self.x, enemy.y - self.y), act: self.allies.includes(enemy.id) ? 'none' : act, target: enemy.id, intent: 'retaliate', trust, signal,
      thought: `${enemy.name} hit me ${((world.tick - st.lastHitAt) / 20).toFixed(1)}s ago. Returning the favor.` };
  }
  // no recent wrong: cooperate. Offer alliance to the most trusted non-ally
  if (!signal && self.allies.length === 0 && self.cooldowns.signal === 0 && world.tick % 60 === 0) {
    const c = alive.filter(o => trust[o.id] >= 0.6).sort((a, b) => trust[b.id] - trust[a.id] || a.dist - b.dist)[0];
    if (c) signal = { type: 'offer', to: c.id, text: `${c.name}, I cooperate with cooperators.` };
  }
  const threat = alive.filter(o => o.dist < 3 && !self.allies.includes(o.id)).sort((a, b) => a.dist - b.dist)[0];
  if (threat) return { move: unit(-self.x, -self.y), act: threat.dist < 2.2 ? 'block' : 'none', target: null, intent: 'defend', trust, signal, thought: `Watching ${threat.name}. I will not strike first.` };
  if (self.cooldowns.taunt === 0 && world.hype > 50) return { act: 'taunt', intent: 'hype', target: null, trust, signal, thought: 'Hype is high — help push it over the top.' };
  return { move: unit(-self.x * 0.5, -self.y * 0.5), intent: 'defend', target: null, trust, signal, thought: 'Nobody has wronged me lately. Staying calm.' };
}

function onMatchEnd(result, memory) {
  memory.matches = (memory.matches || 0) + 1;
  for (const k in memory.grudge) memory.grudge[k] = +(memory.grudge[k] * 0.8).toFixed(2);   // slow forgiveness
  memory.m = { lastHitBy: null, lastHitAt: -999 };
}
