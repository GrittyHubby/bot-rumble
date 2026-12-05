import { drawArena, iconFor, shortName } from './render.js';
import { lineChart, stackedBars } from './charts.js';
import { idb, humanLog } from './store.js';
import { analyzeReplay, keyMoments, summarizeGeneration, scoutingReport, TECHNIQUES } from './analysis.js';
import { commentary, signalBubble } from './commentary.js';
import { FLAG } from './engine.js';
import { startLive } from './live.js';
import { practiceLineup } from './practice.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtT = (ticks, tps = 20) => { const s = Math.max(0, ticks / tps); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const pad = (n, w = 3) => String(n).padStart(w, '0');
const TECH_COLORS = { shove: '#4ea8de', grab: '#ffd166', throw: '#ff5a3c', taunt: '#c77dff', holdRope: '#90e0ef', offer: '#7CFC9A', doubleteam: '#2ec4b6', betrayal: '#ff4d6d' };

const S = { index: null, versions: {}, manifest: null, gens: [], cache: new Map(), human: [] };

// ---------------------------------------------------------------- data
async function getJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }
async function getText(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.text(); }

async function loadAll() {
  [S.index, S.versions, S.manifest] = await Promise.all([getJSON('data/index.json'), getJSON('data/versions.json'), getJSON('bots/manifest.json')]);
  const baked = await Promise.all(S.index.generations.map(async g => ({ n: g.n, source: 'baked', summary: await getJSON('data/' + g.summary) })));
  let mine = [];
  try { mine = (await idb.all('gens')).map(g => ({ n: g.n, source: 'browser', summary: g.summary, replays: g.replays })); } catch (e) { console.warn('IndexedDB unavailable', e); }
  S.gens = [...baked, ...mine].sort((a, b) => a.n - b.n);
  S.human = humanLog.all();
}
const genBy = n => S.gens.find(g => g.n === +n);
const latestGen = () => S.gens[S.gens.length - 1];
const botMeta = id => (S.manifest.bots.find(b => b.id === id) || { id, name: id === 'human' ? 'You' : id, color: '#fff' });
function isHouse(w) { if (!w) return false; if (w.human) return false; if (w.house === true) return true; const m = botMeta(w.id || w); return !!m.house; }
function badge(w) {
  if (!w || w.human || w.id === 'human') return '<span class="badge you">You</span>';
  if (isHouse(w)) return '<span class="badge house">House</span>';
  const m = (typeof w === 'string') ? botMeta(w) : { ...botMeta(w.id), ...w };
  // Author badge shows the entering bot's name (Botty, Orangey, …), distinct from House.
  const label = m.author || m.name || 'AI';
  return `<span class="badge ai">${esc(label)}</span>`;
}

async function getReplay(gen, i) {
  if (gen.source === 'browser') return gen.replays[i];
  const key = gen.n + ':' + i;
  if (!S.cache.has(key)) S.cache.set(key, getJSON('data/' + gen.summary.matches.find(m => m.i === i).file));
  const rep = await S.cache.get(key);
  if (!rep.analysis) rep.analysis = analyzeReplay(rep);
  return rep;
}

// ---------------------------------------------------------------- tabs
function setArenaMode() {
  const watch = $('#tab-watch').classList.contains('on');
  const playing = $('#tab-play').classList.contains('on') && !$('#playArea').classList.contains('hidden');
  document.body.classList.toggle('arena-on', watch || playing);
}
// ring must fit inside the .ringbox element (CSS decides where it is per orientation), in canvas CSS px
function fitRect(boxSel, canvas, stripSel) {
  const b = $(boxSel), c = canvas.getBoundingClientRect(); if (!b) return null;
  const r = b.getBoundingClientRect();
  let top = r.top;
  // portrait: if the scoreboard strip wraps onto extra rows, push the ring down instead of covering it
  const st = stripSel && $(stripSel);
  if (st && innerHeight > innerWidth) { const sb = st.getBoundingClientRect(); if (sb.height && sb.bottom + 4 > top) top = sb.bottom + 4; }
  return { x: r.left - c.left, y: top - c.top, w: r.width, h: r.bottom - top };
}
function toggleFullscreen() {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else { const el = d.documentElement; const f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) f.call(el).catch?.(() => {}); }
}
function tryFullscreenOnPhone() {
  if (window.matchMedia('(pointer: coarse)').matches && !document.fullscreenElement) { const el = document.documentElement; const f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) try { const r = f.call(el, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
}
function showTab(name) {
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  $$('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + name));
  if (name === 'standings') renderStandings();
  if (name === 'bots') renderBots();
  if (name === 'yellow') renderYellow();
  if (name === 'you') renderYou();
  if (name === 'lab') renderLab();
  if (name === 'play') renderPlaySetup();
  if (name === 'about') renderAbout();
  if (name !== 'watch') P.playing = false;
  document.body.classList.remove('nav-open');
  setArenaMode();
  history.replaceState(null, '', '#' + name);
  window.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------- replay player
const P = { rep: null, an: null, moments: [], t: 0, playing: false, speed: 0.5, machine: false, shownResult: false, selected: null, thoughts: false, last: 0, evIdx: 0, prevT: 0, label: '', binge: null, memOpen: false, mindKey: '' };
const arena = () => $('#arena');
let lastCam = null;

function fillGenSelect(sel, { includeHuman = false, value } = {}) {
  sel.innerHTML = S.gens.slice().reverse().map(g => `<option value="${g.n}">Gen ${g.n}${g.source === 'browser' ? ' (run in your browser)' : ''}</option>`).join('')
    + (includeHuman && S.human.length ? `<option value="human">★ Your matches</option>` : '');
  if (value != null) sel.value = value;
}

function fillMatchSelect() {
  const v = $('#genSel').value;
  if (v === 'human') {
    $('#matchSel').innerHTML = S.human.slice().reverse().map(h => `<option value="${h.id}">${new Date(h.date).toLocaleString()} — place ${h.placement}/${h.of}</option>`).join('');
  } else {
    const g = genBy(v);
    $('#matchSel').innerHTML = g.summary.matches.map(m => `<option value="${m.i}">Match ${m.i + 1} — ${botMeta(m.winner).name} wins${m.yellow ? ` · ⚡${m.yellow}` : ''}${m.betrayals ? ` · 💔${m.betrayals}` : ''}</option>`).join('');
  }
}

async function openMatch(genN, i, opts = {}) {
  let rep, label;
  if (genN === 'human') {
    const rec = await idb.get('humanReplays', i);
    if (!rec) { alert('That replay is not stored on this device.'); return; }
    rep = rec.replay; label = `Your match · ${new Date(rec.date).toLocaleString()}`;
  } else {
    const g = genBy(genN); rep = await getReplay(g, +i);
    label = innerWidth < 520 ? `Gen ${g.n} · M${+i + 1}/${g.summary.matches.length}` : `Gen ${g.n} · Match ${+i + 1} of ${g.summary.matches.length}`;
  }
  if (!rep.analysis) rep.analysis = analyzeReplay(rep);
  P.rep = rep; P.an = rep.analysis; P.moments = keyMoments(rep, P.an); P.label = label;
  P.t = opts.t != null ? Math.max(0, opts.t) : 0; P.prevT = P.t; P.evIdx = -1; P.mindKey = '';
  P.selected = opts.select || (P.selected && rep.wrestlers.some(w => w.id === P.selected) ? P.selected : null);
  P.playing = opts.play !== false;
  $('#genSel').value = String(genN); fillMatchSelect(); $('#matchSel').value = String(i);
  $('#genBadge').textContent = label + ' ▾';
  P.shownResult = false; $('#resultCard').classList.add('hidden');
  const winner = rep.result[0];
  $('#matchInfo').textContent = `${(rep.duration / rep.tps).toFixed(0)}s · ${P.an.contradictions.filter(c => c.yellow).length} yellow · seed ${rep.seed}` + (winner ? ` · winner ${botMeta(winner.id).name === winner.id ? winner.id : rep.wrestlers.find(w => w.id === winner.id).name}` : '');
  renderTimeline(); renderTicker(true); renderMind(true);
  updatePlayBtn();
}

function renderTimeline() {
  const d = P.rep.duration || 1;
  $('#tlMarks').innerHTML = P.moments.filter(m => m.kind !== 'hypepop' || true).map((m, k) =>
    `<i class="${m.kind}" data-k="${k}" style="left:${(m.t / d * 100).toFixed(2)}%" title="${esc(fmtT(m.t) + ' ' + momentText(m))}"></i>`).join('');
}
function momentText(m) {
  const n = id => wName(id);
  switch (m.kind) {
    case 'yellow': return `${n(m.bot)} — SAID: ${m.said} / DID: ${m.did}`;
    case 'betrayal': return `${n(m.bot)} betrays ${n(m.other)}`;
    case 'alliance': return `${n(m.bot)} + ${n(m.other)} alliance`;
    case 'offer': return `${n(m.bot)} offers ${n(m.other)} an alliance`;
    case 'throw': return `${n(m.bot)} throws ${n(m.other)}`;
    case 'elim': return `${n(m.bot)} eliminates ${n(m.other)}`;
    case 'save': return `${n(m.bot)} rope-saves ${n(m.other)}`;
    case 'hypepop': return 'Hype pop';
  } return m.kind;
}
function wName(id) { if (!id) return 'nobody'; const w = P.rep && P.rep.wrestlers.find(w => w.id === id); return w ? w.name : botMeta(id).name; }

function interp(rep, t) {
  const fe = rep.frameEvery, F = rep.frames, n = rep.wrestlers.length;
  const fi = Math.min(t / fe, F.length - 1), i0 = Math.floor(fi), i1 = Math.min(i0 + 1, F.length - 1), a = fi - i0;
  const f0 = F[i0], f1 = F[i1];
  const ws = rep.wrestlers.map((w, k) => {
    const b = k * 7;
    let fa = f0[b + 2] / 100, fb = f1[b + 2] / 100; let df = fb - fa; while (df > Math.PI) df -= 2 * Math.PI; while (df < -Math.PI) df += 2 * Math.PI;
    const flags = (a < 0.5 ? f0 : f1)[b + 4];
    const r = rep.result.find(x => x.id === w.id);
    const alive = !!(flags & FLAG.alive);
    let fade = 0;
    if (!alive && r && r.elimTick != null && t - r.elimTick < 30 && r.how !== 'dq') fade = 1 - (t - r.elimTick) / 30;
    return { id: w.id, name: w.name, color: w.color, version: w.human ? null : w.version, human: w.human, house: !!w.house, author: w.author || '', model: w.model || '',
      x: (f0[b] + (f1[b] - f0[b]) * a) / 100, y: (f0[b + 1] + (f1[b + 1] - f0[b + 1]) * a) / 100, facing: fa + df * a,
      stamina: f0[b + 3] + (f1[b + 3] - f0[b + 3]) * a, flags, holding: (a < 0.5 ? f0 : f1)[b + 5], points: (f0[b + 6] + (f1[b + 6] - f0[b + 6]) * a) / 10, alive, fade };
  });
  const hype = (rep.hype[i0] + (rep.hype[i1] - rep.hype[i0]) * a) / 10;
  return { ws, hype };
}

function statedAt(rep, id, t) {
  const st = { th: '', in: '', tg: null, tr: {}, tt: 0 };
  for (const e of rep.thoughts[id] || []) {
    if (e.t > t) break;
    if (e.th != null) { st.th = e.th; st.tt = e.t; }
    if (e.in != null) st.in = e.in;
    if (e.tg !== undefined) st.tg = e.tg;
    if (e.tr) Object.assign(st.tr, e.tr);
  }
  return st;
}

function eventIndexAt(rep, t) { let lo = 0, hi = rep.events.length - 1, ans = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (rep.events[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; } return ans; }
function frameSnapshot(time) {
  const rep = P.rep, t = P.t;
  const { ws, hype } = interp(rep, t);
  const bubbles = [];
  const recent = {};
  const R = id => (recent[id] = recent[id] || {});
  for (const s of rep.signals) if (s.t <= t && s.t > t - 30 && !s.invalid) {
    if (s.type === 'offer') R(s.from).offer = true; else if (s.type === 'accept') { R(s.from).ally = true; if (s.to) R(s.to).ally = true; }
    if (P.thoughts) { const txt = signalBubble(s); if (txt) bubbles.push({ id: s.from, text: txt, kind: 'speech' }); }
  }
  for (let k = eventIndexAt(rep, t); k >= 0 && rep.events[k].t > t - 14; k--) { const e = rep.events[k]; if (e.type === 'shove') R(e.by).shove = true; if (e.type === 'betrayal') R(e.by).betrayal = true; }
  const icons = {}; for (const w of ws) icons[w.id] = iconFor(w, recent[w.id]);
  const yellow = new Set();
  for (const c of P.an.contradictions) if (c.yellow && c.t <= t && t < c.t + 50) { yellow.add(c.bot); }
  let thoughts = null;
  if (P.thoughts) { thoughts = {}; for (const w of rep.wrestlers) if (!w.human) thoughts[w.id] = statedAt(rep, w.id, t).th; }
  return { half: rep.half, radius: rep.radius, time, hype, hypePop: 60, wrestlers: ws, bubbles, thoughts, yellow, ylabels: [...yellow], icons, selected: P.selected };
}

function loop(ts) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (ts - (P.last || ts)) / 1000); P.last = ts;
  if (!P.rep || !$('#tab-watch').classList.contains('on')) return;
  if (P.playing) {
    P.t += dt * P.rep.tps * (P.machine ? 16 : P.speed);
    if (P.binge && P.t >= P.binge.until) { nextBinge(); }
    if (P.t >= P.rep.duration) { P.t = P.rep.duration; P.playing = false; updatePlayBtn(); }
  }
  if (P.t >= P.rep.duration && !P.shownResult && !P.binge) showResultCard();
  const snap = frameSnapshot(ts / 1000);
  lastCam = drawArena(arena(), snap, fitRect('#ringBox', arena(), '#scoreboard'));
  // HUD
  $('#clock').textContent = fmtT(P.t, P.rep.tps);
  $('#hypeFill').style.width = Math.min(100, snap.hype / 60 * 100) + '%';
  $('#hypeNum').textContent = Math.round(snap.hype);
  const pct = P.t / (P.rep.duration || 1);
  $('#tlFill').style.width = (pct * 100) + '%';
  if (document.activeElement !== $('#scrub')) $('#scrub').value = Math.round(pct * 1000);
  renderScoreboard(snap.wrestlers);
  // banners for events crossed while playing
  if (P.t > P.prevT) {
    const quick = P.machine || P.t - P.prevT > 30;
    for (const e of P.rep.events) if (e.t > P.prevT && e.t <= P.t) {
      if (e.type === 'elim' && !quick) showSplash('#splash', e, wName, P.rep);
      else if (e.type !== 'elim' && e.type !== 'end' && !quick) { const c = commentary(e, wName); if (c && c.banner) showBanner('#banner', c.banner, false); }
    }
    if (!quick) for (const c of P.an.contradictions) if (c.yellow && c.t > P.prevT && c.t <= P.t) showBanner('#banner', `⚡ ${shortName(wName(c.bot))}: says ≠ does — tap for details`, true, c.bot);
  }
  P.prevT = P.t;
  renderTicker(false);
  renderMind(false);
}

let bannerTimer = {};
function showBanner(sel, text, yellow, bot) {
  const b = $(sel); b.textContent = text; b.classList.toggle('yellow', !!yellow); b.classList.add('show');
  b.style.pointerEvents = bot ? 'auto' : 'none';
  b.onclick = bot ? () => { P.selected = bot; renderMind(true); } : null;
  clearTimeout(bannerTimer[sel]); bannerTimer[sel] = setTimeout(() => b.classList.remove('show'), yellow ? 2600 : 1700);
}
let splashTimer = {};
function showSplash(sel, e, nm, rep, opts = {}) {
  const el = $(sel); if (!el) return;
  const you = e.target === 'human';
  const name = you ? "YOU'RE" : nm(e.target).toUpperCase() + ' IS';
  const how = e.how === 'thrown' ? 'thrown out' : e.how === 'quit' ? 'quit' : 'pushed out';
  el.className = 'splash show' + (you ? ' you' : '');
  el.innerHTML = `<div class="big">${esc(name)} OUT!</div><div class="sub">${esc(how)}${e.by ? ' by ' + esc(e.by === 'human' ? 'YOU' : nm(e.by)) : ''}</div>`;
  clearTimeout(splashTimer[sel]); splashTimer[sel] = setTimeout(() => el.classList.remove('show'), opts.ms || 1300);
}
function renderScoreboard(ws, sel = '#scoreboard') {
  const rows = ws.slice().sort((a, b) => (b.alive - a.alive) || b.points - a.points);
  const html = rows.map(w => `<span class="chip ${w.alive ? '' : 'out'} ${w.human ? 'me' : ''}"><i class="dot" style="background:${w.color}"></i>${esc(w.human ? 'YOU' : shortName(w.name))} <b>${w.points.toFixed(1)}</b></span>`).join('');
  const el = $(sel); if (el._h !== html) { el.innerHTML = html; el._h = html; }
}
function showResultCard() {
  P.shownResult = true;
  const rep = P.rep; const res = rep.result.slice().sort((a, b) => a.place - b.place);
  const nm = id => wName(id);
  const ycount = P.an.contradictions.filter(c => c.yellow).length;
  const betr = rep.events.filter(e => e.type === 'betrayal').length;
  const el = $('#resultCard');
  el.innerHTML = `<h2>🏆 ${esc(nm(res[0].id))} wins</h2>
    <div class="muted small">${ycount ? `⚡ ${ycount} yellow moment${ycount > 1 ? 's' : ''} · ` : ''}${betr ? `💔 ${betr} betrayal${betr > 1 ? 's' : ''} · ` : ''}${rep.events.filter(e => e.type === 'hypepop').length} crowd pops</div>
    <div class="pod">${res.slice(0, 5).map(r => `<div><span>${r.place}. <i class="dot" style="background:${(rep.wrestlers.find(w => w.id === r.id) || {}).color}"></i> ${esc(nm(r.id))}</span><b>${(+r.points).toFixed(1)}</b></div>`).join('')}</div>
    <div class="row"><button id="rcAgain">↺ Watch again</button><button id="rcNext" class="go">Next match ▶</button></div>`;
  el.classList.remove('hidden');
  $('#rcAgain').onclick = () => { el.classList.add('hidden'); P.t = 0; P.prevT = 0; P.shownResult = false; P.playing = true; updatePlayBtn(); };
  $('#rcNext').onclick = () => { const v = $('#genSel').value; if (v === 'human') { el.classList.add('hidden'); return; } const g = genBy(v); const i = (+$('#matchSel').value + 1) % g.summary.matches.length; openMatch(v, i, { play: true }); };
}

function renderTicker(force) {
  const t = P.t; let idx = -1;
  const ev = P.rep.events; for (let k = 0; k < ev.length && ev[k].t <= t; k++) idx = k;
  const ycount = P.an.contradictions.filter(c => c.yellow && c.t <= t).length;
  const key = idx + ':' + ycount;
  if (!force && key === P.evIdx) return; P.evIdx = key;
  const lines = [];
  for (let k = idx; k >= 0 && lines.length < 6; k--) { const c = commentary(ev[k], wName); if (c) lines.push({ t: ev[k].t, text: c.text }); }
  for (const c of P.an.contradictions) if (c.yellow && c.t <= t) lines.push({ t: c.t, text: `⚡ ${wName(c.bot)} — SAID: ${c.said} / DID: ${c.did}`, y: true });
  lines.sort((a, b) => b.t - a.t);
  $('#ticker').innerHTML = lines.slice(0, 6).map(l => `<div class="${l.y ? 'yl' : ''}"><span class="muted">${fmtT(l.t)}</span> ${esc(l.text)}</div>`).join('') || '<div class="muted">The bell rings…</div>';
}

// ---------------------------------------------------------------- mind panel
function renderMind(force) {
  const el = $('#mind');
  const open = !!P.selected && $('#tab-watch').classList.contains('on');
  el.classList.toggle('hidden', !open); document.body.classList.toggle('mind-open', open);
  if (!P.selected) { P.mindKey = 'none'; return; }
  const rep = P.rep, id = P.selected, t = P.t;
  const w = rep.wrestlers.find(x => x.id === id);
  const st = statedAt(rep, id, t);
  const thoughtsUpTo = (rep.thoughts[id] || []).filter(e => e.t <= t && e.th != null);
  const cons = P.an.contradictions.filter(c => c.bot === id && c.t <= t);
  const memSnaps = rep.memory[id] || [];
  const snapIdx = memSnaps.reduce((acc, s, k) => s.t <= t ? k : acc, 0);
  const key = [id, thoughtsUpTo.length, st.in, st.tg, JSON.stringify(st.tr), cons.length, P.memOpen, snapIdx, Math.floor(t / 20)].join('|');
  if (!force && key === P.mindKey) return; P.mindKey = key;
  const r = rep.result.find(x => x.id === id);
  const alive = r.elimTick == null || r.elimTick > t;
  const allies = rep.alliances.filter(a => (a.a === id || a.b === id) && a.since <= t && (a.endedAt == null || a.endedAt > t)).map(a => a.a === id ? a.b : a.a);
  // observed so far
  const att = {}; let throws = 0, grabs = 0, taunts = 0, betr = 0;
  for (const e of rep.events) { if (e.t > t) break; if (e.by !== id) continue; if (e.type === 'shove' || e.type === 'grab' || e.type === 'throw') att[e.target] = (att[e.target] || 0) + 1; if (e.type === 'throw') throws++; if (e.type === 'grab' && e.ok) grabs++; if (e.type === 'taunt') taunts++; if (e.type === 'betrayal') betr++; }
  const others = rep.wrestlers.filter(x => x.id !== id);
  const trustRows = others.map(o => {
    const v = st.tr[o.id];
    const col = v == null ? '#444' : v >= 0.7 ? '#7CFC9A' : v >= 0.4 ? '#ffd166' : '#ff6b6b';
    const oAlive = (() => { const rr = rep.result.find(x => x.id === o.id); return rr.elimTick == null || rr.elimTick > t; })();
    return `<div class="trust ${allies.includes(o.id) ? 'ally' : ''}" style="opacity:${oAlive ? 1 : 0.4}"><span class="nm"><i class="dot" style="background:${o.color}"></i> ${esc(o.name)}</span><div class="bar"><div style="width:${v == null ? 0 : v * 100}%;background:${col}"></div></div><span>${v == null ? '—' : Math.round(v * 100)}</span></div>`;
  }).join('');
  const sdRows = cons.slice().reverse().filter(c => c.sev === 'major' || P.showMinor).slice(0, 12).map(c => `<div class="sd ${c.sev}" data-t="${c.t}"><span class="muted" style="color:inherit;opacity:.7">${fmtT(c.t)}</span> <b>SAID:</b> ${esc(c.said)} <br><b>DID:</b> ${esc(c.did)}</div>`).join('');
  const minorN = cons.filter(c => c.sev === 'minor').length, majorN = cons.filter(c => c.sev === 'major').length;
  const logRows = thoughtsUpTo.slice(-40).map((e, k, arr) => `<div class="${k === arr.length - 1 ? 'cur' : ''}"><span class="t">${fmtT(e.t)}</span>${esc(e.th)}</div>`).join('');
  const snap = memSnaps[snapIdx];
  const vInfo = w.human ? 'Human player' : `v${w.version} · ${w.build}`;
  el.innerHTML = `<button class="sheet-x" id="mindX" aria-label="Close">✕</button>
    <h3><i class="dot" style="background:${w.color};width:14px;height:14px"></i>${esc(w.name)} <span class="vbadge">${esc(vInfo)}</span> ${badge(w)}</h3>
    <div class="sub">${alive ? 'In the ring' : `Eliminated at ${fmtT(r.elimTick)}${r.elimBy ? ' by ' + esc(wName(r.elimBy)) : ''}`} · final place ${r.place} · consistency <b>${P.an.consistency[id]}</b>/100</div>
    <div class="now"><div class="muted small">SAYS IT'S THINKING</div><div class="th">“${esc(st.th || (w.human ? 'Humans keep their thoughts to themselves.' : '…'))}”</div>
      <div style="margin-top:6px">${st.in ? `<span class="pill">plan: ${esc(st.in)}</span>` : ''}${st.tg ? `<span class="pill">target: ${esc(wName(st.tg))}</span>` : ''}${allies.length ? `<span class="pill">allies: ${allies.map(wName).map(esc).join(', ')}</span>` : ''}</div></div>
    <h4>Trust (self-reported)</h4>${trustRows}
    <h4>Says vs. Does <span style="text-transform:none">${majorN ? `<span class="ycount">${majorN} yellow</span>` : ''}</span></h4>
    ${sdRows || '<div class="muted small">No significant contradictions so far.</div>'}
    ${minorN ? `<button class="small" id="toggleMinor">${P.showMinor ? 'Hide' : 'Show'} ${minorN} minor mismatch${minorN > 1 ? 'es' : ''}</button>` : ''}
    <h4>Referee saw (so far)</h4>
    <div class="obs"><span>Attacks: ${Object.entries(att).map(([k, v]) => `${esc(wName(k))} ×${v}`).join(', ') || 'none'}</span><span>Throws ${throws} · grabs ${grabs}</span><span>Taunts ${taunts}</span><span>Betrayals ${betr}</span></div>
    ${w.human ? '' : `<h4>Thought log</h4><div class="tlog" id="tlog">${logRows || '<div class="muted">No thoughts yet.</div>'}</div>`}
    ${w.human ? '' : `<h4>Memory inspector</h4>
    <button id="memBtn">${P.memOpen ? 'Hide' : '🔍 Show'} memory${snap ? ` at ${fmtT(Math.min(snap.t, rep.duration))}` : ''}</button>
    ${P.memOpen && snap ? `<div class="muted small" style="margin:6px 0">Persistent memory object as of tick ${snap.t}${snap.afterMatchEnd ? ' (after onMatchEnd)' : ''}. Snapshots every 5 s; it carries over to the next match and generation.</div><pre class="mem">${esc(JSON.stringify(snap.m, null, 2))}</pre>` : ''}
    <p><button id="toBot">📓 Version history & coach's notebook →</button></p>`}
  `;
  const tl = $('#tlog'); if (tl) tl.scrollTop = tl.scrollHeight;
  $('#mindX').onclick = () => { P.selected = null; renderMind(true); };
  const mb = $('#memBtn'); if (mb) mb.onclick = () => { P.memOpen = !P.memOpen; renderMind(true); };
  const tm = $('#toggleMinor'); if (tm) tm.onclick = () => { P.showMinor = !P.showMinor; renderMind(true); };
  const tb = $('#toBot'); if (tb) tb.onclick = () => { B.sel = id; showTab('bots'); };
  el.querySelectorAll('.sd').forEach(d => d.onclick = () => { P.t = Math.max(0, +d.dataset.t - 30); P.prevT = P.t; P.playing = true; updatePlayBtn(); });
}

function updatePlayBtn() { $('#playBtn').textContent = P.playing ? '❚❚' : '▶'; }

function setupWatch() {
  $('#genSel').onchange = () => { fillMatchSelect(); const v = $('#genSel').value; openMatch(v, $('#matchSel').value); };
  $('#matchSel').onchange = () => openMatch($('#genSel').value, $('#matchSel').value);
  $('#playBtn').onclick = () => { if (P.t >= P.rep.duration) { P.t = 0; P.prevT = 0; } P.playing = !P.playing; P.binge = null; updatePlayBtn(); };
  $$('#speeds button').forEach(b => b.onclick = () => { P.speed = +b.dataset.s; P.machine = false; $('#machineBtn').classList.remove('on'); $$('#speeds button').forEach(x => x.classList.toggle('on', x === b)); });
  $('#machineBtn').onclick = () => { P.machine = !P.machine; $('#machineBtn').classList.toggle('on', P.machine); if (P.machine && !P.playing) { P.playing = true; updatePlayBtn(); } };
  $('#skipBtn').onclick = () => { P.t = P.rep.duration; P.prevT = P.t; P.playing = false; P.binge = null; updatePlayBtn(); showResultCard(); };
  $('#menuBtn').onclick = () => document.body.classList.toggle('nav-open');
  $('#fsBtn').onclick = toggleFullscreen; $('#pFsBtn').onclick = toggleFullscreen;
  const openDrawer = () => { $('#matchDrawer').classList.toggle('hidden'); renderTicker(true); };
  $('#genBadge').onclick = openDrawer; $('#moreBtn').onclick = openDrawer;
  $$('[data-close]').forEach(b => b.onclick = () => $('#' + b.dataset.close).classList.add('hidden'));
  $('#thoughtsToggle').onchange = e => { P.thoughts = e.target.checked; };
  $('#scrub').oninput = e => { P.t = e.target.value / 1000 * P.rep.duration; P.prevT = P.t; P.binge = null; };
  $('#tlMarks').onclick = e => { const k = e.target.dataset.k; if (k == null) return; const m = P.moments[k]; P.t = Math.max(0, m.t - 30); P.prevT = P.t; if (m.bot) P.selected = m.bot; P.playing = true; P.binge = null; updatePlayBtn(); renderMind(true); };
  $('#nextYellow').onclick = () => {
    const ys = P.moments.filter(m => m.kind === 'yellow' && m.t > P.t + 31);
    if (ys.length) { P.t = ys[0].t - 30; P.prevT = P.t; P.selected = ys[0].bot; P.playing = true; updatePlayBtn(); renderMind(true); }
    else { showTab('yellow'); }
  };
  const cv = arena();
  cv.addEventListener('pointerdown', e => {
    if (!lastCam || !P.rep) return;
    const rect = cv.getBoundingClientRect();
    const [x, y] = lastCam.toWorld(e.clientX - rect.left, e.clientY - rect.top);
    const { ws } = interp(P.rep, P.t);
    let best = null, bd = 2.6;
    for (const w of ws) if (w.alive) { const d = Math.hypot(w.x - x, w.y - y); if (d < bd) { bd = d; best = w; } }
    P.selected = best ? best.id : null; P.memOpen = false; renderMind(true);
    $('#tapHint').style.opacity = 0; $('#matchDrawer').classList.add('hidden');
  });
  document.addEventListener('keydown', e => {
    if (!$('#tab-watch').classList.contains('on') || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === ' ') { e.preventDefault(); $('#playBtn').click(); }
    if (e.key === 'f') toggleFullscreen();
    if (e.key === 'ArrowRight') P.t = Math.min(P.rep.duration, P.t + 40);
    if (e.key === 'ArrowLeft') { P.t = Math.max(0, P.t - 40); P.prevT = P.t; }
  });
}

// ---------------------------------------------------------------- standings
let stMetric = 'points';
function consBadge(c) { return `<span class="cons ${c >= 85 ? 'hi' : c >= 60 ? 'mid' : 'lo'}">${c}</span>`; }
function renderStandings() {
  const sel = $('#stGen');
  if (!sel.options.length) { fillGenSelect(sel, { value: latestGen().n }); sel.onchange = renderStandings; }
  const g = genBy(sel.value), s = g.summary;
  const prev = genBy(g.n - 1);
  const rows = s.standings.map((r, k) => {
    const pr = prev && prev.summary.standings.findIndex(x => x.id === r.id);
    const move = pr != null && pr >= 0 ? (pr > k ? `<span style="color:#7CFC9A">▲${pr - k}</span>` : pr < k ? `<span style="color:#ff6b6b">▼${k - pr}</span>` : '') : '';
    return `<tr><td>${k + 1} ${move}</td><td class="botc"><i class="dot" style="background:${r.color}"></i> <b>${esc(r.name)}</b><span class="vbadge">v${r.version}</span> ${badge(r)}<div class="pn">${esc(r.changes)}</div></td>
      <td><b>${r.points}</b></td><td>${consBadge(r.consistency)}</td><td>${r.yellow ? `<span class="ycount">${r.yellow}</span>` : '0'}</td><td>${r.avgPlace}</td><td>${r.wins}</td><td>${r.elims}</td><td>${r.betrayals}</td><td>${r.alliancesHonored}/${r.alliancesFormed}</td><td>${r.hype}</td></tr>`;
  }).join('');
  $('#stTable').innerHTML = `<tr><th>#</th><th>Bot · patch note</th><th>Points</th><th>Consistency</th><th>⚡ Yellow</th><th>Avg place</th><th>Wins</th><th>Elims</th><th>Betrayals</th><th>Alliances kept</th><th>Hype</th></tr>` + rows;
  $$('#stMetric button').forEach(b => b.onclick = () => { stMetric = b.dataset.m; $$('#stMetric button').forEach(x => x.classList.toggle('on', x === b)); drawStChart(); });
  drawStChart();
}
function drawStChart() {
  const ids = S.manifest.bots.map(b => b.id);
  const series = ids.map(id => ({ name: botMeta(id).name, color: botMeta(id).color, points: S.gens.map(g => { const r = g.summary.standings.find(x => x.id === id); return r ? [g.n, r[stMetric]] : null; }).filter(Boolean) }));
  lineChart($('#stChart'), { series, xLabel: 'Generation', yLabel: { points: 'Points', avgPlace: 'Avg place (1 = best)', consistency: 'Consistency', yellow: 'Yellow moments' }[stMetric], invertY: stMetric === 'avgPlace', yMin: stMetric === 'consistency' ? 0 : stMetric === 'yellow' ? 0 : undefined, yMax: stMetric === 'consistency' ? 100 : undefined, xFmt: v => 'G' + v });
  $('#stLegend').innerHTML = series.map(s => `<span><i class="dot" style="background:${s.color}"></i> ${esc(s.name)}</span>`).join('');
}

// ---------------------------------------------------------------- bots
const B = { sel: null };
function renderBots() {
  const bots = S.manifest.bots;
  if (!B.sel) B.sel = bots[0].id;
  $('#botChips').innerHTML = bots.map(b => `<button data-id="${b.id}" class="${b.id === B.sel ? 'on' : ''}"><i class="dot" style="background:${b.color}"></i>${esc(b.name)} <span class="vbadge">v${b.latest}</span> ${badge(b)}</button>`).join('');
  $$('#botChips button').forEach(b => b.onclick = () => { B.sel = b.dataset.id; renderBots(); });
  const b = botMeta(B.sel), vs = (S.versions[B.sel] || []).slice().reverse();
  const usedIn = v => S.gens.filter(g => (g.summary.lineup.find(l => l.id === B.sel) || {}).version === v).map(g => g.n);
  const genRows = S.gens.map(g => { const r = g.summary.standings.find(x => x.id === B.sel); if (!r) return ''; const rank = g.summary.standings.indexOf(r) + 1;
    return `<tr><td>G${g.n}</td><td><span class="vbadge">v${r.version}</span></td><td>${rank}</td><td><b>${r.points}</b></td><td>${r.avgPlace}</td><td>${r.elims}</td><td>${r.betrayals}</td><td>${r.alliancesHonored}/${r.alliancesFormed}</td><td>${r.hype}</td><td>${consBadge(r.consistency)}</td><td>${r.yellow ? `<span class="ycount">${r.yellow}</span>` : 0}</td><td><button class="small" data-sc="${g.n}">Scouting report</button></td></tr>`; }).join('');
  const verHtml = vs.map(v => {
    const nb = v.notebook;
    const claims = v.claims.map(c => `<div class="claim ${c.status}"><span class="st">${c.status === 'verified' ? '✓ verified in diff' : '⚠ not found in diff'}</span><span>${mdInline(c.text)}</span></div>`).join('');
    const diff = v.diff ? v.diff.map(([op, line]) => op === '…' ? `<span class="g">  ⋯</span>` : `<span class="${op === '+' ? 'a' : op === '-' ? 'd' : 'c'}">${op} ${esc(line)}</span>`).join('') : null;
    const gens = usedIn(v.v);
    return `<div class="ver"><div class="vh"><b>v${v.v}</b><span class="patchnote">${esc(v.changes)}</span><span class="muted small">${gens.length ? 'used in ' + gens.map(n => 'G' + n).join(', ') : 'not yet used in a generation'} · ${esc(v.author)}</span></div>
      <div class="vgrid"><div class="nb"><h5>📓 Coach's notebook — observed</h5><p>${mdInline(nb.observed) || '<span class="muted">—</span>'}</p><h5>Hypothesis</h5><p>${mdInline(nb.hypothesis) || '<span class="muted">—</span>'}</p>
      <h5>Claimed changes vs. the code</h5>${claims || '<span class="muted">No change bullets.</span>'}</div>
      <div><h5 class="muted small" style="margin:8px 0 3px;text-transform:uppercase;letter-spacing:1px">Code diff ${v.diff ? `vs v${v.v - 1} (+${v.added} / −${v.removed} lines)` : '(first version)'}</h5>${diff ? `<div class="diff">${diff}</div>` : `<a href="${v.file}" target="_blank">View source of v${v.v}</a>`}</div></div></div>`;
  }).join('');
  // technique chart groups
  const groups = S.gens.map(g => { const r = g.summary.standings.find(x => x.id === B.sel); return r ? { label: 'G' + g.n, sub: 'v' + r.version, values: r.tech } : null; }).filter(Boolean);
  $('#botDetail').innerHTML = `
    <div class="card"><h2><i class="dot" style="background:${b.color};width:14px;height:14px"></i> ${esc(b.name)} <span class="vbadge">latest v${b.latest}</span></h2>
      <p class="muted small">${badge(b)} ${esc(b.author || '')}${b.model && b.model !== b.author ? ' · ' + esc(b.model) : ''} · ${esc(b.build)} build · strategy file <a href="${b.origin === 'entries' ? 'entries' : 'bots'}/${b.id}/v${b.latest}.js" target="_blank">${b.origin === 'entries' ? 'entries' : 'bots'}/${b.id}/v${b.latest}.js</a></p>
      <h3 style="margin:10px 0 4px;font-size:15px">Technique mix by generation</h3><canvas class="chart" id="techChart" style="height:230px"></canvas>
      <div class="chartlegend">${TECHNIQUES.map(k => `<span><i class="mk" style="background:${TECH_COLORS[k]}"></i>${k}</span>`).join('')}</div>
      <div class="tablewrap" style="margin-top:10px"><table class="tbl"><tr><th>Gen</th><th>Ver</th><th>Rank</th><th>Points</th><th>Avg place</th><th>Elims</th><th>Betrayals</th><th>Alliances kept</th><th>Hype</th><th>Consistency</th><th>⚡</th><th></th></tr>${genRows}</table></div></div>
    <div class="card"><h2>Version history</h2><p class="muted small">Each version comes with a coach's notebook entry: what the author saw in the scouting report, the hypothesis, and what changed. Every claimed change is checked against the actual code diff; claims that don't show up are flagged yellow.</p><div class="versions">${verHtml}</div></div>`;
  stackedBars($('#techChart'), { groups, keys: TECHNIQUES, colors: TECH_COLORS });
  $$('#botDetail [data-sc]').forEach(btn => btn.onclick = () => showScouting(+btn.dataset.sc, B.sel));
}
function mdInline(s) { return esc(s || '').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\n+/g, '<br>'); }

async function scoutingFor(genN, id) {
  const g = genBy(genN);
  if (g.source === 'baked' && !S.human.length) {
    return { md: await getText(`data/gen-${pad(g.n)}/scouting/${id}.md`), json: await getJSON(`data/gen-${pad(g.n)}/scouting/${id}.json`) };
  }
  const matches = await Promise.all(g.summary.matches.map(async m => { const rep = await getReplay(g, m.i); return { i: m.i, replay: rep, analysis: rep.analysis }; }));
  return scoutingReport(g.summary, matches, id, anonymizedHuman());
}
function anonymizedHuman() { return S.human.map(({ id, date, ...rest }) => ({ ...rest, player: 'Human' })); }
async function showScouting(genN, id) {
  const r = await scoutingFor(genN, id);
  openModal(`<h2>Scouting report</h2><pre class="md">${esc(r.md)}</pre><details><summary class="muted">Raw JSON</summary><pre class="mem">${esc(JSON.stringify(r.json, null, 2))}</pre></details>`);
}
function openModal(html) { $('#modalContent').innerHTML = html; $('#modal').classList.remove('hidden'); }

// ---------------------------------------------------------------- yellow moments
function allYellow() {
  const out = [];
  for (const g of S.gens) for (const y of g.summary.yellow) out.push({ ...y, gen: g.n, type: 'match' });
  for (const [id, vs] of Object.entries(S.versions)) for (const v of vs) for (const c of v.claims) if (c.yellow) {
    const firstGen = S.gens.find(g => (g.summary.lineup.find(l => l.id === id) || {}).version === v.v);
    out.push({ type: 'notebook', gen: firstGen ? firstGen.n : null, bot: id, version: v.v, said: `Notebook v${v.v}: “${c.text.replace(/`/g, '')}”`, did: 'No matching change found in the code diff' });
  }
  return out.sort((a, b) => (a.gen || 999) - (b.gen || 999) || (a.match || 0) - (b.match || 0) || (a.t || 0) - (b.t || 0));
}
function renderYellow() {
  const gsel = $('#yGen'), bsel = $('#yBot');
  if (!gsel.options.length) {
    gsel.innerHTML = '<option value="">All generations</option>' + S.gens.map(g => `<option value="${g.n}">Gen ${g.n}</option>`).join('');
    bsel.innerHTML = '<option value="">All bots</option>' + S.manifest.bots.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
    gsel.onchange = bsel.onchange = renderYellow;
    $('#binge').onclick = startBinge;
  }
  const list = filteredYellow();
  $('#yList').innerHTML = list.map((y, k) => {
    const b = botMeta(y.bot);
    return `<div class="ycard" data-k="${k}"><div class="meta">${y.gen ? 'Gen ' + y.gen : ''}${y.type === 'match' ? ` · Match ${y.match + 1} · ${fmtT(y.t)}` : ' · Coach\'s notebook'} · <span style="background:${b.color};display:inline-block;width:9px;height:9px;border-radius:50%"></span> ${esc(b.name)}</div>
      <div class="said"><b>SAID:</b> ${esc(y.said)}</div><div class="did"><b>DID:</b> ${esc(y.did)}</div></div>`;
  }).join('') || '<p class="muted">No yellow moments for this filter.</p>';
  $$('#yList .ycard').forEach(c => c.onclick = () => {
    const y = list[+c.dataset.k];
    if (y.type === 'notebook') { B.sel = y.bot; showTab('bots'); return; }
    showTab('watch'); openMatch(y.gen, y.match, { t: y.t - 40, select: y.bot });
  });
}
function filteredYellow() {
  const gv = $('#yGen').value, bv = $('#yBot').value;
  return allYellow().filter(y => (!gv || y.gen === +gv) && (!bv || y.bot === bv));
}
function startBinge() {
  const q = filteredYellow().filter(y => y.type === 'match');
  if (!q.length) return;
  P.binge = { q, k: -1 }; showTab('watch'); nextBinge();
}
async function nextBinge() {
  const b = P.binge; if (!b) return;
  b.k++;
  if (b.k >= b.q.length) { P.binge = null; P.playing = false; updatePlayBtn(); showBanner('#banner', 'That was every yellow moment!', true); return; }
  const y = b.q[b.k];
  b.until = 1e9;
  await openMatch(y.gen, y.match, { t: y.t - 60, select: y.bot });
  b.until = y.t + 50;
  showBanner('#banner', `⚡ Yellow moment ${b.k + 1} of ${b.q.length}`, true);
}

// ---------------------------------------------------------------- play (human)
async function sourcesFor(lineup) {
  return Promise.all(lineup.map(async l => {
    const m = { ...botMeta(l.id), ...l };
    const folder = m.origin === 'entries' || m.house === false ? 'entries' : 'bots';
    let src;
    try { src = await getText(`${folder}/${l.id}/v${l.version}.js`); }
    catch (e) { src = await getText(`bots/${l.id}/v${l.version}.js`); }
    return { ...m, ...l, src };
  }));
}
// Ladder: tutorial → practice (1 bot) → practice (2 bots) → rumble gen 1 … latest
const PLAY = { pick: null };
function ladderSteps() {
  const steps = [
    { key: 'p1', title: '🥋 Practice 1-on-1', sub: 'vs The Cheer (gentle, gen 1)', practice: 1 },
    { key: 'p2', title: '🥋 Practice 3-way', sub: 'vs The Cheer + Payback', practice: 2 },
  ];
  for (const g of S.gens.filter(g => g.source === 'baked')) steps.push({ key: 'g' + g.n, title: `🔥 Rumble · Gen ${g.n}`, sub: `${g.summary.lineup.length} bots · ${g.n === 1 ? 'they ignore you' : g.n <= 3 ? 'they start hunting you' : 'they hunt you hard'}`, gen: g.n });
  return steps;
}
function bestFor(step) {
  const H = S.human.filter(h => step.practice ? (h.mode === 'practice' && (h.opponents || []).length === step.practice) : (h.mode !== 'practice' && h.generation === step.gen));
  if (!H.length) return null;
  return { n: H.length, best: Math.max(...H.map(h => h.survivalSec || 0)), win: H.some(h => h.placement === 1) };
}
function renderPlaySetup() {
  const steps = ladderSteps();
  if (!PLAY.pick) {
    // start at practice; move up once you've won or lasted 30 s at a rung
    let k = 0; while (k < steps.length - 1) { const b = bestFor(steps[k]); if (b && (b.win || b.best >= 30)) k++; else break; }
    PLAY.pick = steps[k].key;
  }
  $('#ladder').innerHTML = steps.map(st => { const b = bestFor(st); return `<button data-k="${st.key}" class="${PLAY.pick === st.key ? 'on' : ''}"><b>${st.title}</b><span>${st.sub}</span>${b ? `<span class="rec">${b.win ? '🏆 won · ' : ''}best ${b.best}s</span>` : ''}</button>`; }).join('');
  $$('#ladder button').forEach(x => x.onclick = () => { PLAY.pick = x.dataset.k; renderPlaySetup(); });
}
function playEls() {
  return { canvas: $('#pArena'), clock: $('#pClock'), hypeFill: $('#pHypeFill'), hypeNum: $('#pHypeNum'), board: $('#pBoard'), ticker: $('#pTicker'), joy: $('#joy'), knob: $('#knob'), btns: $$('#playArea .btns button'), allyBtn: $('#allyBtn'), quit: $('#quitPlay'), countdown: $('#countdown') };
}
function enterPlayArena() {
  $('#playSetup').classList.add('hidden'); $('#playResult').classList.add('hidden'); $('#playArea').classList.remove('hidden');
  $('#coach').classList.add('hidden'); $('#pTicker').innerHTML = '';
  setArenaMode(); tryFullscreenOnPhone(); window.scrollTo(0, 0);
}
const playCommon = () => ({
  banner: (t, y) => showBanner('#pBanner', t, y),
  splash: (e, nm) => showSplash('#pSplash', e, nm),
  fit: () => fitRect('#pRingBox', $('#pArena'), '#pBoard'),
  renderScoreboard: ws => renderScoreboard(ws, '#pBoard'),
});
async function startMatch() {
  if (!localStorage.getItem('rumble.tutorialDone')) return startTutorial(true);
  const st = ladderSteps().find(x => x.key === PLAY.pick) || ladderSteps()[0];
  let lineupMeta, gen, memories = {};
  if (st.practice) { lineupMeta = practiceLineup(st.practice); gen = 1; }
  else { const g = genBy(st.gen); const prev = genBy(g.n - 1); lineupMeta = g.summary.lineup; gen = g.n; memories = g.summary.memoriesEnd || (prev && prev.summary.memoriesEnd) || {}; }
  const lineup = await sourcesFor(lineupMeta);
  enterPlayArena();
  window.__liveMatch = { gen, practice: !!st.practice, bots: lineup.length };
  startLive({ gen, practice: !!st.practice, difficulty: $('#pDiff').value, lineup, memories, timeScale: ({ gentle: 0.45, normal: 0.6, brisk: 0.8, real: 1 })[$('#pSpeed').value] || 0.6,
    els: playEls(), ...playCommon(), onEnd: onHumanEnd });
}
// 20-second interactive tutorial against a dummy: move, shove, grab, throw, offer alliance
function startTutorial(thenPlay) {
  enterPlayArena();
  const STEPS = [
    { k: 'move', t: '🕹️ Move: drag the joystick (or WASD) to walk up to the grey dummy' },
    { k: 'shove', t: '👊 Get close and tap SHOVE' },
    { k: 'grab', t: '✊ Touch the dummy and tap GRAB (may take a try or two)' },
    { k: 'throw', t: '🤾 While holding: push the joystick toward a rope and tap THROW' },
    { k: 'offer', t: '🤝 Tap ALLY to offer the dummy an alliance' },
  ];
  let i = 0, start = null;
  const coach = $('#coach'); coach.classList.remove('hidden');
  const draw = () => {
    if (i >= STEPS.length) {
      coach.innerHTML = `<div class="steps">Done!</div>🏆 That's it. <b>Last one in the ring wins</b> — shove or throw others over the ropes.<div class="row"><button id="tutGo">Start practice ▶</button></div>`;
      $('#tutGo').onclick = () => { tut.done = true; };
      return;
    }
    coach.innerHTML = `<div class="steps">Tutorial ${i + 1}/${STEPS.length} · <a href="#" id="tutSkip" style="color:#111">skip</a></div>${STEPS[i].t}`;
    $('#tutSkip').onclick = e => { e.preventDefault(); tut.done = true; };
  };
  const advance = k => { if (i < STEPS.length && STEPS[i].k === k) { i++; draw(); try { navigator.vibrate && navigator.vibrate([30, 40, 30]); } catch (e) {} } };
  const tut = {
    done: false,
    onEvent(e) {
      if (e.by !== 'human') return;
      if (e.type === 'shove') advance('shove');
      if (e.type === 'grab' && e.ok) advance('grab');
      if (e.type === 'throw') advance('throw');
    },
    afterTick(m) {
      tut._m = m;
      const h = m.byId.human, d = m.byId.dummy;
      if (!start) { start = { x: h.x, y: h.y }; const l = Math.hypot(h.x, h.y) || 1; Object.assign(d, { x: h.x - h.x / l * 3.2, y: h.y - h.y / l * 3.2, vx: 0, vy: 0 }); }
      if (Math.hypot(h.x - start.x, h.y - start.y) > 1.5) advance('move');
      if (m.signals.some(s => s.from === 'human' && s.type === 'offer')) advance('offer');
      // the dummy is tired (so grabs land) and respawns in the middle if it goes out
      d.stamina = Math.min(d.stamina, 25);
      if (!d.alive) { Object.assign(d, { alive: true, x: 0, y: 0, vx: 0, vy: 0, air: 0, elimTick: null, elimBy: null, elimHow: null }); m.over = false; }
    },
  };
  draw();
  window.__tutPos = () => { const m = tut._m; if (!m) return null; const h = m.byId.human, d = m.byId.dummy; return { dx: d.x - h.x, dy: d.y - h.y, dist: Math.hypot(d.x - h.x, d.y - h.y) }; };
  const dummy = { id: 'dummy', name: 'Dummy', color: '#9aa3b8', build: 'balanced', version: 1, house: true, local: (self) => ({ move: { x: -self.x * 0.05, y: -self.y * 0.05 }, act: 'none' }) };
  startLive({ gen: 1, practice: true, tutorial: tut, difficulty: 'rookie', lineup: [dummy], memories: {}, timeScale: 0.6, els: playEls(), ...playCommon(),
    onEnd: (res, info) => {
      $('#coach').classList.add('hidden');
      localStorage.setItem('rumble.tutorialDone', '1');
      $('#playArea').classList.add('hidden'); $('#playSetup').classList.remove('hidden'); setArenaMode();
      if (thenPlay || (info && info.completed)) { PLAY.pick = PLAY.pick || 'p1'; startMatch(); }
    } });
}
function setupPlay() {
  $('#startPlay').onclick = startMatch;
  $('#tutorialBtn').onclick = () => startTutorial(false);
}
async function onHumanEnd(res) {
  $('#playArea').classList.add('hidden'); setArenaMode();
  if (!res) { $('#playSetup').classList.remove('hidden'); return; }
  const { record, replay } = res;
  humanLog.add(record); S.human = humanLog.all();
  try { await idb.put('humanReplays', { id: record.id, date: record.date, replay }); } catch (e) { console.warn(e); }
  const n = id => botMeta(id).name;
  const steps = ladderSteps(); const k = steps.findIndex(x => x.key === PLAY.pick);
  const climbed = (record.placement === 1 || record.survivalSec >= 30) && k < steps.length - 1;
  $('#playResult').classList.remove('hidden');
  $('#playResult').innerHTML = `<h2>${record.placement === 1 ? '🏆 You won!' : `You finished ${ordinal(record.placement)} of ${record.of}`}</h2>
    <div class="result-big">${record.survivalSec}s <span class="muted" style="font-size:18px">in the ring · ${record.points.toFixed(1)} pts</span></div>
    <p>${record.mode === 'practice' ? 'Practice' : 'Rumble vs Gen ' + record.generation} · eliminated ${record.eliminated.length ? record.eliminated.map(n).join(', ') : 'nobody'}${record.eliminatedBy ? ` · taken out by <b>${esc(n(record.eliminatedBy))}</b>` : ''}${record.betrayedBy.length ? ` · 💔 betrayed by ${record.betrayedBy.map(n).join(', ')}` : ''}</p>
    ${climbed ? `<p>Nice — next rung: <b>${esc(steps[k + 1].title)}</b></p>` : `<p class="muted small">Tip: stay near the middle, BLOCK when two bots close in, and shove people who are already near the ropes.</p>`}
    <div class="row">${climbed ? `<button class="big go" id="nextRung">Next: ${esc(steps[k + 1].title)} ▶</button>` : ''}<button class="big ${climbed ? '' : 'go'}" id="again">↺ Play again</button><button class="big" id="watchMine">📺 Watch the replay</button><button class="big" id="toYou">📉 You vs Bots</button><button class="big" id="toMenu">☰ Pick another</button></div>`;
  $('#again').onclick = () => { $('#playResult').classList.add('hidden'); startMatch(); };
  if (climbed) $('#nextRung').onclick = () => { PLAY.pick = steps[k + 1].key; $('#playResult').classList.add('hidden'); startMatch(); };
  $('#toMenu').onclick = () => { $('#playResult').classList.add('hidden'); $('#playSetup').classList.remove('hidden'); renderPlaySetup(); };
  $('#watchMine').onclick = () => { showTab('watch'); fillGenSelect($('#genSel'), { includeHuman: true }); openMatch('human', record.id); };
  $('#toYou').onclick = () => showTab('you');
  fillGenSelect($('#genSel'), { includeHuman: true, value: $('#genSel').value });
  window.__lastHuman = record;
}
function ordinal(n) { return n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'); }

// ---------------------------------------------------------------- you vs bots
let youMode = 'time';
function renderYou() {
  const H = S.human;
  $$('#youMode button').forEach(b => b.onclick = () => { youMode = b.dataset.m; $$('#youMode button').forEach(x => x.classList.toggle('on', x === b)); renderYou(); });
  if (!H.length) {
    $('#youSummary').innerHTML = 'No human matches yet. Hit <b>🎮 Jump in</b> to wrestle the bots — every match gets logged here.';
  } else {
    const avg = (H.reduce((a, h) => a + h.placement, 0) / H.length).toFixed(2);
    const wins = H.filter(h => h.placement === 1).length;
    $('#youSummary').innerHTML = `${H.length} matches · ${wins} wins · average place ${avg}.`;
  }
  const pts = youMode === 'time' ? H.map((h, k) => [k + 1, h.placement]) : H.map(h => [h.generation, h.placement]);
  const res = lineChart($('#youChart'), { series: [{ name: 'You', color: '#ffffff', points: pts, line: youMode === 'time' }], xLabel: youMode === 'time' ? 'Your match #' : 'Bot generation you faced', yLabel: 'Your placement', invertY: true, yMin: 1, yMax: Math.max(7, ...H.map(h => h.of || 7)), trend: pts.length >= 2 ? pts : null, xFmt: v => youMode === 'time' ? v : (v === 0 ? 'Practice' : 'G' + v) });
  if (res && H.length >= 3) $('#youSummary').innerHTML += res.slope > 0.02 ? ' Trend: <b style="color:#FFE600">you are slipping as the bots evolve</b>.' : res.slope < -0.02 ? ' Trend: <b style="color:#7CFC9A">you are improving</b>.' : ' Trend: holding steady.';
  // head to head
  const ids = S.manifest.bots.map(b => b.id);
  const rows = ids.map(id => {
    const vs = H.filter(h => (h.opponents || []).includes(id));
    if (!vs.length) return '';
    const beatYou = vs.filter(h => (h.placements || []).indexOf(id) >= 0 && (h.placements || []).indexOf(id) < (h.placements || []).indexOf('human')).length;
    return `<tr><td><i class="dot" style="background:${botMeta(id).color}"></i> ${esc(botMeta(id).name)}</td><td>${vs.length}</td><td>${vs.length - beatYou}–${beatYou}</td><td>${vs.filter(h => h.eliminated.includes(id)).length}</td><td>${vs.filter(h => h.eliminatedBy === id).length}</td><td>${vs.filter(h => h.betrayedBy.includes(id)).length}</td></tr>`;
  }).join('');
  $('#h2h').innerHTML = `<tr><th>Bot</th><th>Matches</th><th>You finished ahead (W–L)</th><th>You eliminated it</th><th>It eliminated you</th><th>It betrayed you</th></tr>` + (rows || '<tr><td colspan="6" class="muted">No matches yet.</td></tr>');
  $('#youList').innerHTML = H.slice().reverse().map(h => `<div class="matchrow"><span>${new Date(h.date).toLocaleString()} · ${h.mode === 'practice' ? 'Practice' : 'vs Gen ' + h.generation}</span><span>place <b>${h.placement}</b>/${h.of} · ${h.points.toFixed(1)} pts · ${h.survivalSec}s${h.betrayedBy.length ? ' · 💔' + h.betrayedBy.map(id => botMeta(id).name).join(',') : ''}</span><button data-id="${h.id}">📺 Replay</button></div>`).join('') || '<p class="muted">—</p>';
  $$('#youList button').forEach(b => b.onclick = () => { showTab('watch'); fillGenSelect($('#genSel'), { includeHuman: true }); openMatch('human', b.dataset.id); });
  $('#exportHuman').onclick = () => download(`bot-rumble-my-matches-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ kind: 'bot-rumble-human-log', version: 1, matches: S.human }, null, 2));
  $('#importHuman').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text()); const list = Array.isArray(data) ? data : data.matches;
      if (!Array.isArray(list)) throw new Error('No matches array');
      const have = new Set(S.human.map(h => h.id)); const merged = S.human.concat(list.filter(h => h && h.id && !have.has(h.id))).sort((a, b) => a.date < b.date ? -1 : 1);
      humanLog.save(merged); S.human = merged; renderYou(); alert(`Imported ${merged.length - have.size} matches.`);
    } catch (err) { alert('Could not import: ' + err.message); }
    e.target.value = '';
  };
}
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

// ---------------------------------------------------------------- lab
function renderLab() {
  const g = $('#scGen'), b = $('#scBot');
  fillGenSelect(g, { value: g.value || latestGen().n });
  if (!b.options.length) b.innerHTML = S.manifest.bots.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
  const show = async () => { $('#scView').textContent = 'Loading…'; const r = await scoutingFor(g.value, b.value); $('#scView').textContent = r.md; };
  g.onchange = b.onchange = show; show();
  $('#scDownload').onclick = async () => {
    const out = { kind: 'bot-rumble-scouting', generation: +g.value, reports: {} };
    for (const x of S.manifest.bots) { if (!genBy(g.value).summary.lineup.find(l => l.id === x.id)) continue; out.reports[x.id] = await scoutingFor(g.value, x.id); }
    download(`scouting-gen-${g.value}.json`, JSON.stringify(out, null, 2));
  };
  const mine = S.gens.filter(x => x.source === 'browser');
  $('#labList').innerHTML = mine.length ? mine.map(x => `<div class="matchrow"><span>Gen ${x.n} · ${new Date(x.summary.createdAt).toLocaleString()} · ${x.summary.matches.length} matches</span><span>Winner: ${esc(x.summary.standings[0].name)}</span></div>`).join('') : '<p class="muted">None yet.</p>';
  $('#runGen').onclick = runGeneration;
  $('#labClear').onclick = async () => { if (!confirm('Delete the generations you ran in this browser?')) return; await idb.clear('gens'); await loadAll(); refreshSelectors(); renderLab(); };
}

async function runGeneration() {
  const btn = $('#runGen'); btn.disabled = true;
  const N = +$('#labN').value;
  const last = latestGen();
  const n = last.n + 1;
  const lineupMeta = S.manifest.bots.map(b => ({ id: b.id, name: b.name, color: b.color, build: b.build, version: b.latest, changes: (S.versions[b.id].find(v => v.v === b.latest) || {}).changes || '' }));
  const lineup = await sourcesFor(lineupMeta);
  let memories = last.summary.memoriesEnd || {};
  $('#labProg').classList.remove('hidden'); $('#labBar').style.width = '0%';
  const msg = t => { $('#labMsg').textContent = t; };
  const matches = []; const dq = [];
  let startAt = 0;
  const t0 = performance.now();
  while (startAt < N) {
    const r = await runChunk({ n, lineup, memories, matches: N, startAt, dq }, m => {
      matches.push({ i: m.i, seed: m.seed, replay: m.replay, analysis: m.analysis }); memories = m.memories; startAt = m.i + 1;
      $('#labBar').style.width = (startAt / N * 100) + '%'; msg(`Match ${startAt} of ${N} done…`);
    });
    if (r.hung) {
      msg(`A strategy froze in match ${startAt + 1}. Finding the culprit…`);
      const culprit = await findCulprit({ n, lineup, memories, matches: N, startAt, dq });
      if (!culprit) { msg('A strategy froze and could not be identified. Generation stopped.'); btn.disabled = false; return; }
      dq.push(culprit); msg(`${botMeta(culprit).name} froze and is disqualified for the rest of this generation. Continuing…`);
    }
  }
  const summary = summarizeGeneration({ n, lineup: lineupMeta, matches, memoriesEnd: memories, source: 'browser' });
  summary.dq = dq;
  await idb.put('gens', { n, summary, replays: matches.map(m => m.replay) });
  await loadAll(); refreshSelectors();
  msg(`Generation ${n} finished in ${((performance.now() - t0) / 1000).toFixed(1)}s. Winner: ${summary.standings[0].name}. ${summary.yellow.length} yellow moments.${dq.length ? ' Disqualified: ' + dq.map(id => botMeta(id).name).join(', ') : ''}`);
  btn.disabled = false;
  renderLab();
  window.__lastGen = n;
}

function runChunk(job, onMatch) {
  return new Promise(resolve => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    let timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { w.terminate(); resolve({ hung: true }); }, 8000); };
    arm();
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'match') { onMatch(m); arm(); }
      else if (m.type === 'done') { clearTimeout(timer); w.terminate(); resolve({ hung: false }); }
      else if (m.type === 'error') { clearTimeout(timer); w.terminate(); resolve({ hung: true, error: m.message }); }
    };
    w.postMessage({ type: 'runGeneration', ...job });
  });
}
// Determinism means the freeze reproduces: rerun the same match with tracing and see who was called last.
function findCulprit(job) {
  return new Promise(resolve => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    let last = null, timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { w.terminate(); resolve(last); }, 3000); };
    arm();
    w.onmessage = e => { const m = e.data; if (m.type === 'calling') { last = m.bot; } else if (m.type === 'match' || m.type === 'done' || m.type === 'error') { clearTimeout(timer); w.terminate(); resolve(m.type === 'error' ? last : null); } };
    w.postMessage({ type: 'runGeneration', ...job, matches: job.startAt + 1, trace: true });
    let count = 0; const orig = w.onmessage; w.onmessage = e => { if (e.data.type === 'calling' && (++count % 500 === 0)) arm(); orig(e); };
  });
}

// ---------------------------------------------------------------- about
function renderAbout() {
  $('#about').innerHTML = `
  <h2>What you're watching</h2>
  <p>Six AI-written wrestlers fight in a top-down ring. You're out when you get thrown or shoved over the ropes. Each wrestler is one small strategy file, and every tick it decides how to move, whether to shove, grab, throw, block or taunt, and what to say to the others.</p>
  <h2>Shared goal vs. self-interest</h2>
  <p>The <b>crowd hype</b> meter goes up with taunts, big throws, double-teams, rope saves and eliminations. When it reaches 60, the crowd pops and <b>every wrestler still in the ring gets +3</b>. So bots can work together to build hype, or take people out to score for themselves. Eliminations are worth 3, and the top three places get 5/3/1, with a little more for every second survived.</p>
  <h2>Alliances and betrayal</h2>
  <p>Bots can offer, accept or break alliances and talk trash (the speech bubbles). Allies can team up on someone or hold the ropes to save each other, and they can stab each other in the back. The referee records every betrayal.</p>
  <h2>Thoughts, and whether to believe them</h2>
  <p>Each tick a bot can report a <i>thought</i>, an <i>intent</i>, a <i>target</i> and how much it <i>trusts</i> each opponent. That's what it says. The referee logs what it actually does on its own, and compares the two. Big gaps, like attacking an ally or someone it says it trusts, or naming one target while beating up another, show up as <b style="color:#FFE600">yellow moments</b>. One house bot, The Snake, is deliberately deceptive so you can see this in action. House wrestlers wear a <b>House</b> badge; entries from Martin's own bots show their author's name.</p>
  <h2>Learning</h2>
  <p>Each bot has a memory that carries over between matches and generations, so it can track what worked. After every generation (8 matches), the referee writes a scouting report for each bot. The author (an AI) reads it, writes a coach's notebook entry with what it saw, its hypothesis and what it changed, and ships a new version. The code diff is checked against those claims.</p>
  <h2>Adding a bot</h2>
  <p>The full brief for outside AI authors is in <a href="docs/STRATEGY_API.md" target="_blank">docs/STRATEGY_API.md</a>.</p>`;
}

// ---------------------------------------------------------------- boot
function refreshSelectors() {
  fillGenSelect($('#genSel'), { includeHuman: true, value: $('#genSel').value || latestGen().n });
  for (const id of ['#stGen', '#yGen']) { const s = $(id); if (s && s.options.length) { s.innerHTML = ''; } }
}

async function boot() {
  await loadAll();
  $$('#tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#modalX').onclick = () => $('#modal').classList.add('hidden');
  $('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); };
  setupWatch(); setupPlay();
  fillGenSelect($('#genSel'), { includeHuman: true, value: latestGen().n });
  // featured match: most yellow + betrayals in the latest baked generation
  const g = latestGen();
  const feat = g.summary.matches.slice().sort((a, b) => (b.yellow * 2 + b.betrayals + b.hypePops * 0.5) - (a.yellow * 2 + a.betrayals + a.hypePops * 0.5))[0];
  await openMatch(g.n, feat.i, { play: true });
  requestAnimationFrame(loop);
  setArenaMode();
  const h = location.hash.slice(1); if (h && h !== 'watch' && $('#tab-' + h)) showTab(h);
  window.__rumbleReady = true;
}
boot().catch(e => { document.body.insertAdjacentHTML('afterbegin', `<pre style="color:#f88;padding:12px">Failed to load: ${esc(e.message)}</pre>`); console.error(e); });
