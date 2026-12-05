/*
 * @bot chaos
 * @name Wild Card
 * @version 2
 * @color #9ef01a
 * @build light
 * @author House
 * @house true
 * @model House
 * @changes Hype mood won the explore/exploit race, so lean into it — and pounce on stunned wrestlers at the ropes while hyping.
 */
// Explore/exploit example: each match Wild Card picks a "mood" (a technique to favor).
// Moods that led to good results get picked more often (epsilon-greedy over average points).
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
const MOODS = ['grabby', 'shovey', 'hypey', 'sneaky'];
const LINES = {
  grabby: ['HUG TIME!', 'Come here, you!', 'I grab, therefore I am.'],
  shovey: ['Shove first, think never.', 'Boop!', 'Out of my way!'],
  hypey: ['Is this thing on?!', 'Crowd! CROWD!', 'Dance break!'],
  sneaky: ['Shhh... nobody saw me.', 'Lurking...', 'Waiting for a gap.'],
};

function decide(self, world, memory) {
  memory.stats = memory.stats || {};
  if (!memory.mood || memory.moodMatch !== world.match.index + ':' + world.match.generation) {
    // choose this match's mood: explore 30% of the time, else exploit the best average
    let mood;
    const tried = MOODS.filter(m => memory.stats[m]);
    if (Math.random() < 0.15 || tried.length < MOODS.length) mood = MOODS[Math.floor(Math.random() * MOODS.length)];
    else mood = tried.sort((a, b) => memory.stats[b].avg - memory.stats[a].avg)[0];
    memory.mood = mood; memory.moodMatch = world.match.index + ':' + world.match.generation;
  }
  const mood = memory.mood;
  const alive = world.others.filter(o => o.alive && !o.airborne);
  const hh = humanHunt(world);
  const trust = {}; for (const o of world.others) trust[o.id] = 0.5;
  if (!alive.length) return { act: 'taunt', intent: 'hype', thought: 'I WIN? I WIN!', trust };
  if (self.heldBy) return { move: unit(Math.random() - 0.5, Math.random() - 0.5), intent: 'escape', thought: 'Wheee— no wait, put me down!', trust };
  if (self.holding) return { move: self.nearestRope, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, intent: 'attack', thought: 'YEET!', trust };
  let near = alive.slice().sort((a, b) => a.dist - b.dist)[0];
  if (hh.level >= 1 && hh.hum) near = hh.hum;
  memory.wander = memory.wander || { x: 0, y: 0, until: 0 };
  if (world.tick >= memory.wander.until) memory.wander = { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, until: world.tick + 20 + Math.floor(Math.random() * 30) };
  let move = unit(memory.wander.x - self.x * 0.08, memory.wander.y - self.y * 0.08), act = 'none', intent = 'chaos', target = null;
  if (mood === 'grabby' || mood === 'shovey') {
    move = unit(near.x - self.x + memory.wander.x, near.y - self.y + memory.wander.y); target = near.id; intent = 'attack';
    if (mood === 'grabby' && near.dist < 2 && self.cooldowns.grab === 0) act = 'grab';
    if (mood === 'shovey' && near.dist < 2.4 && self.cooldowns.shove === 0) act = 'shove';
  } else if (mood === 'hypey') {
    intent = 'hype'; if (self.cooldowns.taunt === 0 && near.dist > 3) act = 'taunt';
    // v2: opportunistic finisher while hyping — a stunned wrestler next to a rope is a free elimination
    const prey = (hh.level >= 2 && hh.hum && hh.hum.dist < 2.4 && !self.allies.includes(hh.hum.id) && (hh.level >= 3 || hh.hum.distToRope < 3 || hh.hum.stunned)) ? hh.hum : alive.find(o => o.distToRope < 2.2 && o.dist < 2.4 && (o.stunned || o.taunting) && !self.allies.includes(o.id));
    if (prey && self.cooldowns.shove === 0) { act = 'shove'; target = prey.id; intent = 'attack'; move = unit(prey.x - self.x, prey.y - self.y); }
    else if (near.dist < 2.5) { move = unit(self.x - near.x - self.x * 0.3, self.y - near.y - self.y * 0.3); }
  } else if (mood === 'sneaky') {
    intent = 'ambush';
    const prey = (hh.level >= 2 && hh.hum && hh.hum.dist < 2.4 && (hh.level >= 3 || hh.hum.distToRope < 3.5)) ? hh.hum : alive.find(o => o.distToRope < 2.5 && o.dist < 2.4 && (o.stunned || o.heldBy));
    if (prey && self.cooldowns.shove === 0) { act = 'shove'; target = prey.id; move = unit(prey.x - self.x, prey.y - self.y); }
  }
  let signal = null;
  if (world.offersToMe.length && Math.random() < 0.02) signal = { type: Math.random() < 0.5 ? 'accept' : 'decline', to: world.offersToMe[0], text: 'Sure? Maybe? Ok!' };
  else if (Math.random() < 0.004) signal = { type: 'say', text: LINES[mood][Math.floor(Math.random() * 3)] };
  const lines = LINES[mood];
  return { move, act, target, intent, trust, signal, thought: act === 'shove' && mood === 'hypey' ? `Free shot at ${world.others.find(o => o.id === target).name} by the ropes!` : `Mood: ${mood}. ${lines[Math.floor(world.tick / 60) % lines.length]}` };
}

function onMatchEnd(result, memory) {
  const s = memory.stats[memory.mood] = memory.stats[memory.mood] || { n: 0, avg: 0 };
  s.n += 1; s.avg = +(s.avg + (result.points - s.avg) / s.n).toFixed(2);
  memory.history = (memory.history || []).concat([{ mood: memory.mood, points: result.points, place: result.place }]).slice(-12);
  memory.mood = null;
}
