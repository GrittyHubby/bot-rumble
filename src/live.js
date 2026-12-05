// Human "Jump in" mode: engine on the main thread, bot strategies in a Web Worker, one round trip per tick.
import { createMatch, stepMatch, buildView, toReplay, matchResult, FLAG, RULES, humanBody } from './engine.js';
import { analyzeReplay } from './analysis.js';
import { commentary, signalBubble } from './commentary.js';
import { drawArena } from './render.js';
import { LIMITS } from './runner.js';

const TICK_BUDGET_MS = 250;   // if the worker has not answered within this, the bot being called is frozen → DQ

export function startLive({ gen, difficulty = 'rookie', lineup, memories, speed, els, banner, renderScoreboard, onEnd }) {
  const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
  const entrants = [{ id: 'human', name: 'You', color: '#ffffff', difficulty, build: difficulty, version: null, human: true, body: humanBody(difficulty, gen) },
    ...lineup.map(b => ({ id: b.id, name: b.name, color: b.color, build: b.build, version: b.version, house: b.house, author: b.author, model: b.model }))];
  const m = createMatch({ seed, entrants, meta: { generation: gen, index: 0, of: 1, human: true } });
  let worker = null, ready = false, waiting = false, seq = 0, sentAt = 0, lastCalling = null, pending = null;
  let alive = new Set(lineup.map(b => b.id));
  const strikes = {};
  let stopped = false;
  const input = { x: 0, y: 0, act: null, block: false, ally: false, keys: new Set() };
  const moves = { shove: 0, grab: 0, throw: 0, taunt: 0, block: 0, offer: 0 };
  let acceptedAlliance = false;
  let prev = null, acc = 0, lastTs = 0;
  const tickMs = 1000 / RULES.tps / speed;
  const memSnapEvery = LIMITS.snapshotEvery;
  let lastMem = JSON.parse(JSON.stringify(memories || {}));
  for (const b of lineup) m.memory[b.id].push({ t: 0, m: lastMem[b.id] || {} });

  function spawnWorker() {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    ready = false; waiting = false;
    worker.onmessage = e => {
      const d = e.data;
      if (d.type === 'liveReady') ready = true;
      else if (d.type === 'calling') lastCalling = d.bot;
      else if (d.type === 'actions' && d.seq === seq) {
        waiting = false; pending = d.actions;
        for (const [id, ms] of Object.entries(d.ms)) if (ms > LIMITS.decideMs) { strikes[id] = (strikes[id] || 0) + 1; if (strikes[id] >= LIMITS.strikesToDQ) dq(id, 'too slow'); }
      } else if (d.type === 'memory') {
        lastMem = { ...lastMem, ...d.memories };
        for (const id of Object.keys(d.memories)) if (m.memory[id]) m.memory[id].push({ t: m.tick, m: d.memories[id] });
      }
    };
    worker.postMessage({ type: 'liveInit', seed, lineup: lineup.filter(b => alive.has(b.id)), memories: lastMem });
  }
  function dq(id, why) {
    const w = m.byId[id]; if (!w || !w.alive) return;
    w.alive = false; w.dq = true; w.elimTick = m.tick; w.elimHow = 'dq';
    m.events.push({ t: m.tick, type: 'dq', target: id, text: why });
    alive.delete(id); banner(`${w.name} disqualified (${why})`);
  }
  spawnWorker();

  function requestActions() {
    const views = {};
    for (const id of alive) if (m.byId[id].alive) views[id] = buildView(m, id);
    seq++; waiting = true; sentAt = performance.now(); lastCalling = null;
    worker.postMessage({ type: 'liveDecide', seq, views });
  }

  // ---- input
  const joy = els.joy, knob = els.knob;
  let joyId = null, jc = null;
  const joyMove = (cx, cy) => {
    const r = joy.getBoundingClientRect(); const ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    let dx = cx - ox, dy = cy - oy; const max = r.width / 2; const l = Math.hypot(dx, dy);
    if (l > max) { dx *= max / l; dy *= max / l; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    input.x = dx / max; input.y = dy / max; if (Math.hypot(input.x, input.y) < 0.15) input.x = input.y = 0;
  };
  const onJoyDown = e => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); joyMove(e.clientX, e.clientY); e.preventDefault(); };
  const onJoyMove = e => { if (e.pointerId === joyId) joyMove(e.clientX, e.clientY); };
  const onJoyUp = e => { if (e.pointerId === joyId) { joyId = null; knob.style.transform = ''; input.x = input.y = 0; } };
  joy.addEventListener('pointerdown', onJoyDown); joy.addEventListener('pointermove', onJoyMove);
  joy.addEventListener('pointerup', onJoyUp); joy.addEventListener('pointercancel', onJoyUp);
  const btnHandlers = [];
  for (const b of els.btns) {
    const a = b.dataset.a;
    const down = e => { e.preventDefault(); b.classList.add('press'); if (a === 'block') input.block = true; else if (a === 'ally') input.ally = true; else input.act = a; };
    const up = e => { b.classList.remove('press'); if (a === 'block') input.block = false; };
    b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointerleave', up); b.addEventListener('pointercancel', up);
    btnHandlers.push([b, down, up]);
  }
  const KEYS = { j: 'grab', k: 'throw', l: 'shove', t: 'taunt' };
  const kd = e => {
    const k = e.key.toLowerCase(); if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    input.keys.add(k);
    if (KEYS[k]) input.act = KEYS[k]; if (k === ' ') input.block = true; if (k === 'f') input.ally = true;
  };
  const ku = e => { const k = e.key.toLowerCase(); input.keys.delete(k); if (k === ' ') input.block = false; };
  window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
  els.quit.onclick = () => finish(true);

  function humanAction() {
    const me = m.byId.human;
    let x = input.x, y = input.y;
    const K = input.keys;
    if (K.has('a') || K.has('arrowleft')) x = -1; if (K.has('d') || K.has('arrowright')) x = 1;
    if (K.has('w') || K.has('arrowup')) y = -1; if (K.has('s') || K.has('arrowdown')) y = 1;
    const foes = m.ws.filter(w => w.alive && w.id !== 'human' && w.air <= 0);
    // aim assist: nearest foe in a 70° cone in front, else nearest overall
    let target = null, bd = 1e9;
    for (const f of foes) {
      const d = Math.hypot(f.x - me.x, f.y - me.y); let da = Math.atan2(f.y - me.y, f.x - me.x) - me.facing; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      const score = d + (Math.abs(da) < 1.2 ? 0 : 2.5);
      if (score < bd) { bd = score; target = f; }
    }
    const a = { move: { x, y }, act: input.block ? 'block' : 'none', target: target ? target.id : null };
    if (input.act) {
      a.act = input.act; if (input.act === 'throw' && me.holding) a.target = me.holding;
      if (moves[input.act] != null) moves[input.act]++;
      input.act = null;
    } else if (input.block) moves.block++;
    if (input.ally) {
      input.ally = false;
      const offers = m.offers.filter(o => o.to === 'human');
      if (offers.length) { a.signal = { type: 'accept', to: offers[0].from, text: 'Deal!' }; acceptedAlliance = true; }
      else if (target) { a.signal = { type: 'offer', to: target.id, text: 'Team up?' }; moves.offer++; }
    }
    return a;
  }

  let evSeen = 0;
  function tick() {
    const actions = pending || {}; pending = null;
    actions.human = humanAction();
    stepMatch(m, actions);
    if (m.tick % memSnapEvery === 0 && worker) worker.postMessage({ type: 'liveMemory', seq });
    // ticker + banners
    const lines = [];
    for (; evSeen < m.events.length; evSeen++) {
      const e = m.events[evSeen];
      const c = commentary(e, id => (m.byId[id] || {}).name || id);
      if (c) { lines.push(c.text); if (c.banner) banner(c.banner, e.type === 'betrayal' && e.target === 'human'); }
    }
    if (lines.length) { const t = els.ticker; t.innerHTML = lines.reverse().map(l => `<div>${l.replace(/</g, '&lt;')}</div>`).join('') + t.innerHTML; while (t.children.length > 6) t.lastChild.remove(); }
    els.allyBtn.classList.toggle('pending', m.offers.some(o => o.to === 'human'));
    const h = m.byId.human;
    if (h.heldBy && !h._heldWarned) { h._heldWarned = true; banner('GRABBED! Wiggle the joystick to break free', true); }
    if (!h.heldBy) h._heldWarned = false;
    if (m.over || !m.byId.human.alive && !m.over && fastForward()) finish(false);
  }
  // when the human is out, simulate the rest quickly so placement is fair
  function fastForward() { return true; }

  function snapshot(alpha, time) {
    const ws = m.ws.map(w => {
      const p = prev && prev[w.id];
      const x = p ? p.x + (w.x - p.x) * alpha : w.x, y = p ? p.y + (w.y - p.y) * alpha : w.y;
      let f = 0; if (w.alive) f |= FLAG.alive; if (w.air > 0) f |= FLAG.air; if (w.block) f |= FLAG.block; if (w.stun > 0) f |= FLAG.stun; if (w.taunting > 0) f |= FLAG.taunt; if (w.ropeHold > 0) f |= FLAG.rope; if (w.ropeSave > 0) f |= FLAG.save; if (w.heldBy) f |= FLAG.held;
      const fade = !w.alive && w.elimTick != null && m.tick - w.elimTick < 30 && w.elimHow !== 'dq' ? 1 - (m.tick - w.elimTick) / 30 : 0;
      return { id: w.id, name: w.name, color: w.color, version: w.human ? null : w.version, human: w.human, house: !!w.house, author: w.author || '', model: w.model || '', x, y, facing: w.facing, stamina: w.stamina, flags: f, holding: w.holding ? m.byId[w.holding].idx + 1 : 0, points: w.points, alive: w.alive, fade };
    });
    const bubbles = m.signals.filter(s => s.t > m.tick - 40 && !s.invalid).map(s => ({ id: s.from, text: signalBubble(s), kind: 'speech' }));
    return { half: RULES.half, radius: RULES.radius, time, hype: m.hype, hypePop: RULES.hypePop, wrestlers: ws, bubbles, thoughts: null, yellow: new Set(), selected: 'human' };
  }

  function frame(ts) {
    if (stopped) return;
    requestAnimationFrame(frame);
    const dt = Math.min(100, ts - (lastTs || ts)); lastTs = ts;
    if (ready && !m.over) {
      acc += dt;
      if (!waiting && !pending && acc >= tickMs * 0.5) requestActions();
      if (waiting && performance.now() - sentAt > TICK_BUDGET_MS) {
        // frozen strategy: DQ whoever was being called, restart the worker without it
        const culprit = lastCalling; worker.terminate();
        if (culprit) dq(culprit, 'froze'); spawnWorker();
      }
      while (pending && acc >= tickMs) {
        prev = Object.fromEntries(m.ws.map(w => [w.id, { x: w.x, y: w.y }]));
        acc -= tickMs; tick(); if (stopped) return;
      }
      if (acc > tickMs * 3) acc = tickMs * 3;
    }
    const snap = snapshot(Math.min(1, acc / tickMs), ts / 1000);
    drawArena(els.canvas, snap);
    els.clock.textContent = `${Math.floor(m.tick / RULES.tps / 60)}:${String(Math.floor(m.tick / RULES.tps % 60)).padStart(2, '0')}`;
    els.hypeFill.style.width = Math.min(100, m.hype / RULES.hypePop * 100) + '%'; els.hypeNum.textContent = Math.round(m.hype);
    renderScoreboard(snap.wrestlers);
  }
  requestAnimationFrame(frame);

  function cleanup() {
    stopped = true; if (worker) worker.terminate();
    joy.removeEventListener('pointerdown', onJoyDown); joy.removeEventListener('pointermove', onJoyMove); joy.removeEventListener('pointerup', onJoyUp); joy.removeEventListener('pointercancel', onJoyUp);
    for (const [b, d, u] of btnHandlers) { b.removeEventListener('pointerdown', d); b.removeEventListener('pointerup', u); b.removeEventListener('pointerleave', u); b.removeEventListener('pointercancel', u); }
    window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku);
  }

  async function finish(quit) {
    if (stopped) return;
    if (quit && m.tick < 40) { cleanup(); onEnd(null); return; }
    // Human is out (or quit): let the bots finish the match off-screen so placement is meaningful
    if (!m.over) {
      if (quit) { const h = m.byId.human; if (h.alive) { h.alive = false; h.elimTick = m.tick; h.elimHow = 'quit'; m.events.push({ t: m.tick, type: 'elim', by: null, target: 'human', how: 'quit' }); } }
      stopped = true;
      banner('Finishing the match…');
      let guard = 0;
      while (!m.over && guard++ < 3000) {
        const acts = await new Promise(res => {
          const views = {}; for (const id of alive) if (m.byId[id].alive) views[id] = buildView(m, id);
          const my = ++seq; const t = setTimeout(() => res({}), TICK_BUDGET_MS);
          const h = e => { if (e.data.type === 'actions' && e.data.seq === my) { clearTimeout(t); worker.removeEventListener('message', h); res(e.data.actions); } };
          worker.addEventListener('message', h);
          worker.postMessage({ type: 'liveDecide', seq: my, views });
        });
        stepMatch(m, acts);
      }
    }
    cleanup();
    const replay = toReplay(m);
    replay.analysis = analyzeReplay(replay);
    const r = matchResult(m, 'human');
    const id = 'h' + Date.now().toString(36);
    const record = {
      id, date: new Date().toISOString(), generation: gen, opponents: lineup.map(b => b.id), versions: Object.fromEntries(lineup.map(b => [b.id, b.version])),
      placement: r.place, of: r.of, points: r.points, survivalSec: +(r.survivedTicks / RULES.tps).toFixed(1), eliminated: r.eliminations.map(e => e.target),
      eliminatedBy: r.eliminatedBy, how: r.how, difficulty, betrayedBy: r.betrayedBy, betrayed: r.betrayed, acceptedAlliance, moves, placements: r.placements.map(p => p.id), seed,
    };
    onEnd({ record, replay });
  }
}
