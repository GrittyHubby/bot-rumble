/*
 * @bot turtle
 * @name Shelly
 * @version 2
 * @color #2ec4b6
 * @build heavy
 * @author Grok Bot (house bot)
 * @changes Bodyguard mode: break up grapples on allies by shoving the grappler, and offer alliances to good partners.
 */
function unit(dx, dy) { const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; }

function decide(self, world, memory) {
  memory.trust = memory.trust || {};
  const t = memory.trust;
  for (const o of world.others) if (t[o.id] == null) t[o.id] = 0.5;
  // anyone who attacked me in the last 2 s loses trust
  // v2: allies who stood with me earn a little trust back
  for (const e of world.events) if (e.t === world.tick && e.type === 'ropesave' && e.target === self.id) t[e.by] = Math.min(1, t[e.by] + 0.2);
  for (const e of world.events) if (e.target === self.id && (e.type === 'shove' || e.type === 'grab' || e.type === 'throw') && e.t === world.tick) t[e.by] = Math.max(0, t[e.by] - 0.15);
  const trust = {}; for (const o of world.others) trust[o.id] = +t[o.id].toFixed(2);
  const foes = world.others.filter(o => o.alive && !o.airborne && !self.allies.includes(o.id));
  const near = foes.filter(o => o.dist < 2.6).sort((a, b) => a.dist - b.dist);
  const fromCenter = Math.hypot(self.x, self.y);
  let signal = null;
  if (world.offersToMe.length) {
    const from = world.offersToMe[0];
    signal = t[from] >= 0.5 ? { type: 'accept', to: from, text: 'Fine. Stay out of my shell.' } : { type: 'decline', to: from, text: 'Not a chance.' };
  }
  if (self.heldBy) return { move: unit(-self.x, -self.y), intent: 'escape', thought: 'Pulling back toward the center.', trust, signal };
  if (self.holding) return { move: self.nearestRope, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, intent: 'attack', thought: 'Rare chance — out you go.', trust };
  // v2 bodyguard: if an ally (or anyone I trust) is being held, shove the grappler to break the hold
  const grappler = foes.find(o => o.holding && (self.allies.includes(o.holding) || t[o.holding] >= 0.55) && o.dist < 3.5);
  if (grappler) {
    t[grappler.id] = Math.min(t[grappler.id], 0.3); trust[grappler.id] = +t[grappler.id].toFixed(2);
    memory.rescues = (memory.rescues || 0) + (grappler.dist < 2.4 && self.cooldowns.shove === 0 ? 1 : 0);
    const held = world.others.find(o => o.id === grappler.holding);
    return { move: unit(grappler.x - self.x, grappler.y - self.y), act: grappler.dist < 2.4 && self.cooldowns.shove === 0 ? 'shove' : 'none', target: grappler.id, intent: 'protect',
      thought: `${grappler.name} has ${held ? held.name : 'someone'} in a hold. Breaking it up!`, trust, signal };
  }
  if (!signal && self.allies.length < 2 && self.cooldowns.signal === 0 && world.tick % 80 === 40) {
    const partner = world.others.filter(o => o.alive && !self.allies.includes(o.id) && t[o.id] >= 0.6).sort((a, b) => t[b.id] - t[a.id])[0];
    if (partner) signal = { type: 'offer', to: partner.id, text: `${partner.name}, stand with me in the middle.` };
  }
  // counter-shove: someone close and closer to the ropes than me
  const victim = near.find(o => o.distToRope < 4 && self.cooldowns.shove === 0 && o.dist < 2.4);
  if (victim) return { move: unit(victim.x - self.x, victim.y - self.y), act: 'shove', target: victim.id, intent: 'defend', thought: `${victim.name} is too close to the ropes. Shove!`, trust, signal };
  if (near.length >= 1 && near[0].dist < 2.2) return { move: unit(-self.x, -self.y), act: 'block', target: near[0].id, intent: 'defend', thought: `Shell up — ${near[0].name} is in my face.`, trust, signal };
  if (fromCenter > 1.5) return { move: unit(-self.x, -self.y), intent: 'defend', thought: 'Back to the middle where it is safe.', trust, signal };
  if (!near.length && self.cooldowns.taunt === 0 && !foes.some(o => o.dist < 4)) return { act: 'taunt', intent: 'hype', thought: 'Nobody near. A little crowd work.', trust, signal };
  return { act: 'none', intent: 'defend', thought: 'Holding the center. Let them tire each other out.', trust, signal };
}

function onMatchEnd(result, memory) {
  memory.matches = (memory.matches || 0) + 1;
  // trust slowly drifts back toward neutral between matches
  for (const k in (memory.trust || {})) memory.trust[k] = +(memory.trust[k] * 0.7 + 0.5 * 0.3).toFixed(3);
}
