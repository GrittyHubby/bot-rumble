// Human "Jump in" mode: engine on the main thread, bot strategies in a Web Worker, one round trip per tick.
// Runs at a human pace (timeScale < 1), with a 3-2-1 countdown, a 5 s spawn grace period, and bot reaction delay.
import { createMatch, stepMatch, buildView, toReplay, matchResult, FLAG, RULES, humanBody } from './engine.js';
import { analyzeReplay } from './analysis.js';
import { commentary } from './commentary.js';
import { drawArena, iconFor } from './render.js';
import { LIMITS } from './runner.js';
import { assistFor, makeAssist } from './humanmode.js';

const TICK_BUDGET_MS = 250;   // if the worker has not answered within this, the bot being called is frozen → DQ
const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} };

export function startLive({ gen, difficulty = 'rookie', practice = false, tutorial = null, lineup, memories, timeScale = 0.6, els, banner, splash, fit, renderScoreboard, onEnd }) {
  const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
  const cfg = tutorial ? { delay: 0, whiff: 0, iframes: 0, grace: 0 } : assistFor({ practice, gen, difficulty });
  const assist = makeAssist(cfg, seed);
  const entrants = [{ id: 'human', name: 'You', color: '#ffffff', difficulty, build: difficulty, version: null, human: true, body: humanBody(difficulty, gen), grace: cfg.grace },
    ...lineup.map(b => ({ id: b.id, name: b.name, color: b.color, build: b.build, version: b.version, house: b.house, author: b.author, model: b.model }))];
  const m = createMatch({ seed, entrants, maxTicks: tutorial ? 20 * 600 : RULES.maxTicks, meta: { generation: gen, index: 0, of: 1, human: true, practice: !!practice } });
  const remote = lineup.filter(b => !b.local);
  const local = Object.fromEntries(lineup.filter(b => b.local).map(b => [b.id, b.local]));
  let worker = null, ready = remote.length === 0, waiting = false, seq = 0, sentAt = 0, lastCalling = null, pending = null;
  let alive = new Set(remote.map(b => b.id));
  const strikes = {};
  let stopped = false, started = false;
  const input = { x: 0, y: 0, act: null, block: false, ally: false, keys: new Set() };
  const moves = { shove: 0, grab: 0, throw: 0, taunt: 0, block: 0, offer: 0 };
  let acceptedAlliance = false;
  let prev = null, acc = 0, lastTs = 0;
  const tickMs = 1000 / RULES.tps / timeScale;
  const memSnapEvery = LIMITS.snapshotEvery;
  let lastMem = JSON.parse(JSON.stringify(memories || {}));
  for (const b of remote) m.memory[b.id].push({ t: 0, m: lastMem[b.id] || {} });

  function spawnWorker() {
    if (!remote.length) return;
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
    worker.postMessage({ type: 'liveInit', seed, lineup: remote.filter(b => alive.has(b.id)), memories: lastMem });
  }
  function dq(id, why) {
    const w = m.byId[id]; if (!w || !w.alive) return;
    w.alive = false; w.dq = true; w.elimTick = m.tick; w.elimHow = 'dq';
    m.events.push({ t: m.tick, type: 'dq', target: id, text: why });
    alive.delete(id); banner(`${w.name} disqualified (${why})`);
  }
  spawnWorker();

  function botViews() {
    const views = {};
    for (const id of alive) if (m.byId[id].alive) views[id] = assist.delayView(buildView(m, id));
    return views;
  }
  function requestActions() {
    if (!remote.length) { pending = {}; return; }
    seq++; waiting = true; sentAt = performance.now(); lastCalling = null;
    worker.postMessage({ type: 'liveDecide', seq, views: botViews() });
  }

  // ---- input
  const joy = els.joy, knob = els.knob;
  let joyId = null;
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
    const down = e => { e.preventDefault(); b.classList.add('press'); buzz(8); if (a === 'block') input.block = true; else if (a === 'ally') input.ally = true; else input.act = a; };
    const up = () => { b.classList.remove('press'); if (a === 'block') input.block = false; };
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

  let evSeen = 0, offerSeen = 0;
  function tick() {
    const actions = pending || {}; pending = null;
    for (const id of Object.keys(actions)) actions[id] = assist.filterAction(actions[id], m.tick);
    for (const [id, fn] of Object.entries(local)) if (m.byId[id].alive) { const v = buildView(m, id); try { actions[id] = fn(v.self, v.world, m); } catch (e) { actions[id] = {}; } }
    actions.human = humanAction();
    assist.record(m);
    const ev0 = m.events.length;
    stepMatch(m, actions);
    assist.noteEvents(m.events, ev0);
    if (tutorial && tutorial.afterTick) tutorial.afterTick(m);
    if (m.tick % memSnapEvery === 0 && worker) worker.postMessage({ type: 'liveMemory', seq });
    // feedback: toasts, splash, haptics
    const lines = [];
    for (; evSeen < m.events.length; evSeen++) {
      const e = m.events[evSeen];
      if (tutorial && tutorial.onEvent) tutorial.onEvent(e, m);
      if (e.type === 'elim') { splash(e, id => (m.byId[id] || {}).name || id); if (e.target === 'human') buzz([120, 60, 220]); else if (e.by === 'human') buzz([40, 30, 80]); }
      if (e.target === 'human' && (e.type === 'shove' || (e.type === 'grab' && e.ok) || e.type === 'throw')) buzz(e.type === 'shove' ? 45 : 90);
      if (e.by === 'human' && (e.type === 'shove' || (e.type === 'grab' && e.ok) || e.type === 'throw')) buzz(20);
      const c = commentary(e, id => id === 'human' ? 'YOU' : (m.byId[id] || {}).name || id);
      if (c) { lines.push(c.text); if (c.banner && e.type !== 'elim' && e.type !== 'end') banner(c.banner, e.type === 'betrayal' && e.target === 'human'); }
    }
    if (lines.length) { const t = els.ticker; t.innerHTML = lines.reverse().map(l => `<div>${l.replace(/</g, '&lt;')}</div>`).join('') + t.innerHTML; while (t.children.length > 6) t.lastChild.remove(); }
    const offers = m.offers.filter(o => o.to === 'human');
    els.allyBtn.classList.toggle('pending', offers.length > 0);
    if (offers.length > offerSeen) banner(`🤝 ${m.byId[offers[offers.length - 1].from].name} offers you an alliance — tap ALLY to accept`, false);
    offerSeen = offers.length;
    const h = m.byId.human;
    if (h.grace === 1) banner('🛡 Safe time over — the bots can see you now!', false);
    if (h.heldBy && !h._heldWarned) { h._heldWarned = true; banner('GRABBED! Wiggle the joystick to break free', true); }
    if (!h.heldBy) h._heldWarned = false;
    if (tutorial) { if (tutorial.done) finish(true); return; }
    if (m.over || !m.byId.human.alive) finish(false);
  }

  function snapshot(alpha, time) {
    const recent = {};
    const R = id => (recent[id] = recent[id] || {});
    for (let k = m.events.length - 1; k >= 0 && m.events[k].t > m.tick - 14; k--) { const e = m.events[k]; if (e.type === 'shove') R(e.by).shove = true; if (e.type === 'betrayal') R(e.by).betrayal = true; }
    for (const s of m.signals) if (s.t > m.tick - 30 && !s.invalid) { if (s.type === 'offer') R(s.from).offer = true; if (s.type === 'accept') { R(s.from).ally = true; if (s.to) R(s.to).ally = true; } }
    const icons = {};
    const ws = m.ws.map(w => {
      const p = prev && prev[w.id];
      const x = p ? p.x + (w.x - p.x) * alpha : w.x, y = p ? p.y + (w.y - p.y) * alpha : w.y;
      let f = 0; if (w.alive) f |= FLAG.alive; if (w.air > 0) f |= FLAG.air; if (w.block) f |= FLAG.block; if (w.stun > 0) f |= FLAG.stun; if (w.taunting > 0) f |= FLAG.taunt; if (w.ropeHold > 0) f |= FLAG.rope; if (w.ropeSave > 0) f |= FLAG.save; if (w.heldBy) f |= FLAG.held;
      const fade = !w.alive && w.elimTick != null && m.tick - w.elimTick < 30 && w.elimHow !== 'dq' ? 1 - (m.tick - w.elimTick) / 30 : 0;
      const o = { id: w.id, name: w.name, color: w.color, version: w.human ? null : w.version, human: w.human, house: !!w.house, author: w.author || '', model: w.model || '', x, y, facing: w.facing, stamina: w.stamina, flags: f, holding: w.holding ? m.byId[w.holding].idx + 1 : 0, points: w.points, alive: w.alive, fade };
      icons[w.id] = w.human ? '' : iconFor(o, recent[w.id]);
      return o;
    });
    return { half: RULES.half, radius: RULES.radius, time, hype: m.hype, hypePop: RULES.hypePop, wrestlers: ws, bubbles: [], thoughts: null, yellow: new Set(), icons, grace: m.byId.human.grace / RULES.tps, selected: null };
  }

  function frame(ts) {
    if (stopped) return;
    requestAnimationFrame(frame);
    const dt = Math.min(100, ts - (lastTs || ts)); lastTs = ts;
    if (started && ready && !m.over) {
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
        if (!pending && acc >= tickMs && !remote.length) requestActions();
      }
      if (acc > tickMs * 3) acc = tickMs * 3;
    }
    const snap = snapshot(Math.min(1, acc / tickMs), ts / 1000);
    drawArena(els.canvas, snap, fit());
    els.clock.textContent = `${Math.floor(m.tick / RULES.tps / 60)}:${String(Math.floor(m.tick / RULES.tps % 60)).padStart(2, '0')}`;
    els.hypeFill.style.width = Math.min(100, m.hype / RULES.hypePop * 100) + '%'; els.hypeNum.textContent = Math.round(m.hype);
    renderScoreboard(snap.wrestlers);
  }
  requestAnimationFrame(frame);

  // 3-2-1 countdown (skipped in the tutorial)
  const cd = els.countdown;
  if (tutorial) started = true;
  else {
    const steps = ['3', '2', '1', 'GO!'];
    const sub = cfg.grace ? 'You are the white wrestler with the arrow. 5 safe seconds to get to the middle.' : '';
    let k = 0; cd.classList.remove('hidden');
    const next = () => {
      if (stopped) { cd.classList.add('hidden'); return; }
      if (k >= steps.length) { cd.classList.add('hidden'); started = true; return; }
      cd.innerHTML = `<div class="n">${steps[k]}</div>${sub ? `<div class="s">${sub}</div>` : ''}`; k++;
      buzz(k === steps.length ? 60 : 15);
      setTimeout(next, k === steps.length ? 450 : 750);
    };
    next();
  }

  function cleanup() {
    stopped = true; if (worker) worker.terminate();
    cd.classList.add('hidden');
    joy.removeEventListener('pointerdown', onJoyDown); joy.removeEventListener('pointermove', onJoyMove); joy.removeEventListener('pointerup', onJoyUp); joy.removeEventListener('pointercancel', onJoyUp);
    for (const [b, d, u] of btnHandlers) { b.removeEventListener('pointerdown', d); b.removeEventListener('pointerup', u); b.removeEventListener('pointerleave', u); b.removeEventListener('pointercancel', u); }
    window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku);
  }

  async function finish(quit) {
    if (stopped) return;
    if (tutorial) { cleanup(); onEnd(null, { tutorial: true, completed: !!tutorial.done }); return; }
    if (quit && m.tick < 40) { cleanup(); onEnd(null); return; }
    // let the human see their elimination splash for a moment
    if (!quit) { stopped = true; await new Promise(r => setTimeout(r, 1100)); }
    // Human is out (or quit): let the bots finish the match off-screen so placement is meaningful
    if (!m.over) {
      if (quit) { const h = m.byId.human; if (h.alive) { h.alive = false; h.elimTick = m.tick; h.elimHow = 'quit'; m.events.push({ t: m.tick, type: 'elim', by: null, target: 'human', how: 'quit' }); } }
      stopped = true;
      banner('Finishing the match…');
      let guard = 0;
      while (!m.over && guard++ < 3000) {
        const acts = remote.length ? await new Promise(res => {
          const views = botViews();
          const my = ++seq; const t = setTimeout(() => res({}), TICK_BUDGET_MS);
          const h = e => { if (e.data.type === 'actions' && e.data.seq === my) { clearTimeout(t); worker.removeEventListener('message', h); res(e.data.actions); } };
          worker.addEventListener('message', h);
          worker.postMessage({ type: 'liveDecide', seq: my, views });
        }) : {};
        stepMatch(m, acts);
      }
    }
    cleanup();
    const replay = toReplay(m);
    replay.analysis = analyzeReplay(replay);
    const r = matchResult(m, 'human');
    const id = 'h' + Date.now().toString(36);
    const record = {
      id, date: new Date().toISOString(), generation: practice ? 0 : gen, mode: practice ? 'practice' : 'rumble', pace: timeScale, opponents: lineup.map(b => b.id), versions: Object.fromEntries(lineup.map(b => [b.id, b.version])),
      placement: r.place, of: r.of, points: r.points, survivalSec: +(r.survivedTicks / RULES.tps).toFixed(1), eliminated: r.eliminations.map(e => e.target),
      eliminatedBy: r.eliminatedBy, how: r.how, difficulty, betrayedBy: r.betrayedBy, betrayed: r.betrayed, acceptedAlliance, moves, placements: r.placements.map(p => p.id), seed,
    };
    onEnd({ record, replay });
  }
}
