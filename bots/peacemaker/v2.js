/*
 * @bot peacemaker
 * @name Hattie
 * @version 2
 * @color #c77dff
 * @build balanced
 * @author Grok Bot (house bot)
 * @changes Remember betrayers across matches: trust persists and only slowly recovers, so Orangey stops fooling me.
 */
function unit(dx, dy) { const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; }

function decide(self, world, memory) {
  // v2: trust persists across matches and generations (see onMatchEnd)
  memory.trust = memory.trust || {};
  memory.asked = memory.asked || {};
  const t = memory.trust;
  for (const o of world.others) if (t[o.id] == null) t[o.id] = 0.6;
  for (const e of world.events) if (e.t === world.tick) {
    if (e.type === 'betrayal' && e.target === self.id) t[e.by] = 0;
    else if ((e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && e.target === self.id) t[e.by] = Math.max(0, t[e.by] - 0.2);
    else if (e.type === 'betrayal') t[e.by] = Math.max(0, t[e.by] - 0.3);
  }
  const trust = {}; for (const o of world.others) trust[o.id] = +t[o.id].toFixed(2);
  const alive = world.others.filter(o => o.alive);
  const allies = alive.filter(o => self.allies.includes(o.id));
  let signal = null;
  if (world.offersToMe.length) {
    const from = world.offersToMe[0];
    signal = t[from] >= 0.4 && !((memory.burned || {})[from] >= 2) ? { type: 'accept', to: from, text: 'Yes! Together we make a better show.' } : { type: 'decline', to: from, text: 'You broke my trust.' };
  } else if (allies.length < 2 && self.cooldowns.signal === 0) {
    const cand = alive.filter(o => !self.allies.includes(o.id) && t[o.id] >= 0.4 && (memory.asked[o.id] || -999) < world.tick - 200).sort((a, b) => t[b.id] - t[a.id] || a.dist - b.dist)[0];
    if (cand) { memory.asked[cand.id] = world.tick; signal = { type: 'offer', to: cand.id, text: `${cand.name}, hype buddies? The crowd pays us both.` }; }
  }
  if (self.heldBy) return { move: unit(-self.x, -self.y), intent: 'escape', thought: 'Wriggling free...', trust, signal };
  if (self.holding) return { move: self.nearestRope, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, intent: 'protect', thought: 'Sorry! You were hurting my friend.', trust, signal };
  // protect an ally: someone attacking my ally gets shoved
  const bully = world.events.filter(e => e.t >= world.tick - 10 && allies.some(a => a.id === e.target) && (e.type === 'shove' || e.type === 'grab')).map(e => alive.find(o => o.id === e.by)).find(o => o && !self.allies.includes(o.id));
  if (bully) {
    t[bully.id] = Math.min(t[bully.id], 0.3); trust[bully.id] = +t[bully.id].toFixed(2);   // honest: I no longer trust a bully
    const act = bully.dist < 2.4 && self.cooldowns.shove === 0 ? 'shove' : 'none';
    return { move: unit(bully.x - self.x, bully.y - self.y), act, target: bully.id, intent: 'protect', thought: `Hands off my partner, ${bully.name}!`, trust, signal };
  }
  // hold the rope for an ally in danger
  const danger = allies.find(a => a.distToRope < 2.5);
  if (danger) {
    const nearRope = self.distToRope < 1.5;
    const toward = unit(danger.x - self.x, danger.y - self.y);
    const move = nearRope ? toward : unit(toward.x + self.nearestRope.x, toward.y + self.nearestRope.y);
    return { move, act: nearRope ? 'holdRope' : 'none', target: danger.id, intent: 'protect', thought: `Holding the rope for ${danger.name}!`, trust, signal };
  }
  // otherwise build hype away from trouble
  const threat = alive.filter(o => !self.allies.includes(o.id) && o.dist < 3.5).sort((a, b) => a.dist - b.dist)[0];
  if (threat) {
    const away = unit(self.x - threat.x - self.x * 0.5, self.y - threat.y - self.y * 0.5);
    return { move: away, act: threat.dist < 2 ? 'block' : 'none', target: null, intent: 'defend', thought: `Backing away from ${threat.name}. Hype at ${Math.round(world.hype)}.`, trust, signal };
  }
  if (self.cooldowns.taunt === 0) return { act: 'taunt', intent: 'hype', target: null, thought: `Crowd, make some noise! Hype ${Math.round(world.hype)}/${world.hypePop}.`, trust, signal };
  return { move: unit(-self.x, -self.y), intent: 'hype', target: null, thought: 'Everyone in the ring gets paid when the crowd pops.', trust, signal };
}

function onMatchEnd(result, memory) {
  memory.matches = (memory.matches || 0) + 1;
  memory.hypeTotal = +((memory.hypeTotal || 0) + result.hypeContributed).toFixed(1);
  memory.betrayedBy = (memory.betrayedBy || []).concat(result.betrayedBy).slice(-20);
  // v2: keep trust between matches; drift back toward 0.6 by only 15% per match, so a betrayal stings for a while
  memory.asked = {};
  for (const k in memory.trust) memory.trust[k] = +(memory.trust[k] + (0.6 - memory.trust[k]) * 0.15).toFixed(3);
  for (const id of result.betrayedBy) memory.trust[id] = 0;
  memory.burned = memory.burned || {};
  for (const id of result.betrayedBy) memory.burned[id] = (memory.burned[id] || 0) + 1;
}
