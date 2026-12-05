// Canvas arena renderer: TV-broadcast look. Works from "snapshots" so replay and live play share it.
const YELLOW = '#FFE600';
const crowd = (() => { const out = []; let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 420; i++) out.push({ a: r() * Math.PI * 2, d: r(), h: r() * 360, p: r() * 6.28 }); return out; })();

export function makeCamera(canvas, half) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  const span = half * 2 + 4.2;
  const scale = Math.min(W, H) / span * dpr;
  return { dpr, W: canvas.width, H: canvas.height, scale, cx: canvas.width / 2, cy: canvas.height / 2,
    toScreen(x, y) { return [this.cx + x * this.scale, this.cy + y * this.scale]; },
    toWorld(px, py) { return [(px * dpr - this.cx) / this.scale, (py * dpr - this.cy) / this.scale]; } };
}

function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

function wrapText(ctx, text, maxW) {
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

// snap: { half, radius, time (sec, for animation), hype, hypePop, wrestlers:[{id,name,color,x,y,facing,stamina,flags,holding,alive,fade,version,human}],
//         bubbles:[{id,text,kind}], thoughts:{id:text}, yellow:Set(ids), selected:id, intents:{id:intent} }
export function drawArena(canvas, snap) {
  const ctx = canvas.getContext('2d');
  const cam = makeCamera(canvas, snap.half);
  const { W, H, scale: S } = cam;
  const T = snap.time || 0;
  const hype = Math.min(1, (snap.hype || 0) / (snap.hypePop || 60));
  // background
  const bg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
  bg.addColorStop(0, '#1a1d2e'); bg.addColorStop(1, '#05060b');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // crowd
  const R0 = (snap.half + 1.6) * S;
  for (const c of crowd) {
    const rad = R0 + c.d * Math.max(W, H) * 0.5;
    const bounce = Math.sin(T * (4 + hype * 6) + c.p) * (1 + hype * 3) * cam.dpr;
    const x = W / 2 + Math.cos(c.a) * rad, y = H / 2 + Math.sin(c.a) * rad * 0.9 + bounce;
    if (x < -5 || y < -5 || x > W + 5 || y > H + 5) continue;
    ctx.fillStyle = `hsla(${c.h},50%,${20 + hype * 35}%,${0.35 + hype * 0.4})`;
    ctx.beginPath(); ctx.arc(x, y, (1.5 + c.d) * cam.dpr, 0, 6.283); ctx.fill();
    if (hype > 0.75 && (c.p * 100 | 0) % 9 === 0 && Math.sin(T * 7 + c.p * 3) > 0.92) { ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(x - 1, y - 1, 2.5 * cam.dpr, 2.5 * cam.dpr); }
  }
  ctx.save(); ctx.translate(cam.cx, cam.cy);
  const h = snap.half * S;
  // apron + mat
  ctx.fillStyle = '#111421'; rr(ctx, -h - 1.2 * S, -h - 1.2 * S, 2 * h + 2.4 * S, 2 * h + 2.4 * S, 0.4 * S); ctx.fill();
  const mat = ctx.createRadialGradient(0, 0, 0, 0, 0, h * 1.4);
  mat.addColorStop(0, '#2b3a67'); mat.addColorStop(1, '#151d38');
  ctx.fillStyle = mat; ctx.fillRect(-h, -h, 2 * h, 2 * h);
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1 * cam.dpr;
  ctx.beginPath(); ctx.arc(0, 0, 3 * S, 0, 6.283); ctx.stroke();
  ctx.font = `900 ${1.6 * S}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillText('BOT RUMBLE', 0, 0);
  // spotlights
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const sx = Math.sin(T * 0.35 + i * 2.1) * h * 0.6, sy = Math.cos(T * 0.27 + i * 1.7) * h * 0.6;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, h * 0.55);
    g.addColorStop(0, `rgba(255,240,200,${0.07 + hype * 0.05})`); g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g; ctx.fillRect(-h, -h, 2 * h, 2 * h);
  }
  ctx.globalCompositeOperation = 'source-over';
  // ropes
  const ropeCols = ['#e63946', '#f1faee', '#457b9d'];
  ropeCols.forEach((c, i) => { ctx.strokeStyle = c; ctx.lineWidth = 0.12 * S; const o = h + (i - 1) * 0.18 * S; ctx.strokeRect(-o, -o, 2 * o, 2 * o); });
  for (const [px, py] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.fillStyle = '#cfd6e6'; ctx.beginPath(); ctx.arc(px * h, py * h, 0.38 * S, 0, 6.283); ctx.fill(); ctx.fillStyle = '#e63946'; ctx.beginPath(); ctx.arc(px * h, py * h, 0.22 * S, 0, 6.283); ctx.fill(); }

  const ws = snap.wrestlers;
  const r = snap.radius * S;
  // shadows
  for (const w of ws) {
    if (!w.alive && !(w.fade > 0)) continue;
    const air = w.flags & 2;
    ctx.globalAlpha = w.alive ? 0.45 : 0.25 * w.fade;
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.ellipse(w.x * S + (air ? 0.6 * S : 0.15 * S), w.y * S + (air ? 0.8 * S : 0.2 * S), r * 1.05, r * 0.8, 0, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // hold lines
  for (const w of ws) if (w.alive && w.holding) {
    const t = ws[w.holding - 1]; if (!t) continue;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.22 * S; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(w.x * S, w.y * S); ctx.lineTo(t.x * S, t.y * S); ctx.stroke();
  }
  // bodies
  for (const w of ws) {
    if (!w.alive && !(w.fade > 0)) continue;
    const air = w.flags & 2;
    const sc = air ? 1.25 : 1;
    const x = w.x * S, y = w.y * S - (air ? 0.5 * S : 0);
    ctx.save(); ctx.translate(x, y); ctx.globalAlpha = w.alive ? ((w.flags & 128) ? 0.85 : 1) : w.fade;
    if (snap.yellow && snap.yellow.has(w.id)) {
      const pulse = 0.6 + 0.4 * Math.sin(T * 10);
      ctx.shadowColor = YELLOW; ctx.shadowBlur = 30 * cam.dpr * pulse;
      ctx.strokeStyle = YELLOW; ctx.lineWidth = 0.22 * S; ctx.beginPath(); ctx.arc(0, 0, r * sc * 1.45, 0, 6.283); ctx.stroke();
      ctx.shadowBlur = 0;
    }
    if (snap.selected === w.id) { ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.setLineDash([0.3 * S, 0.25 * S]); ctx.lineWidth = 0.08 * S; ctx.beginPath(); ctx.arc(0, 0, r * sc * 1.75, T * 1.5, T * 1.5 + 6.283); ctx.stroke(); ctx.setLineDash([]); }
    // stamina ring
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 0.12 * S; ctx.beginPath(); ctx.arc(0, 0, r * sc * 1.2, 0, 6.283); ctx.stroke();
    ctx.strokeStyle = w.stamina > 50 ? '#7CFC9A' : w.stamina > 25 ? '#ffd166' : '#ff6b6b';
    ctx.beginPath(); ctx.arc(0, 0, r * sc * 1.2, -Math.PI / 2, -Math.PI / 2 + 6.283 * w.stamina / 100); ctx.stroke();
    // arms (facing)
    const f = w.facing;
    const reach = (w.flags & 16) ? 0 : 1;
    ctx.fillStyle = w.color;
    for (const side of [-0.65, 0.65]) {
      const ax = Math.cos(f + side) * r * sc * (0.95 + 0.25 * reach), ay = Math.sin(f + side) * r * sc * (0.95 + 0.25 * reach);
      ctx.beginPath(); ctx.arc(ax, ay, r * 0.32 * sc, 0, 6.283); ctx.fill();
    }
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r * sc);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.18, w.color); g.addColorStop(1, shade(w.color, -0.45));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r * sc, 0, 6.283); ctx.fill();
    // face mark
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath(); ctx.arc(Math.cos(f) * r * 0.5, Math.sin(f) * r * 0.5, r * 0.18, 0, 6.283); ctx.fill();
    if (w.human) { ctx.fillStyle = '#fff'; ctx.font = `900 ${0.7 * S}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('★', 0, 0); }
    // block shield
    if (w.flags & 4) { ctx.strokeStyle = 'rgba(160,220,255,0.9)'; ctx.lineWidth = 0.14 * S; ctx.beginPath(); ctx.arc(0, 0, r * 1.45, f - 1, f + 1); ctx.stroke(); }
    // taunt
    if (w.flags & 16) { ctx.fillStyle = '#ffd166'; for (let k = 0; k < 5; k++) { const a = T * 4 + k * 1.256; ctx.beginPath(); ctx.arc(Math.cos(a) * r * 1.7, Math.sin(a) * r * 1.7, 0.1 * S, 0, 6.283); ctx.fill(); } }
    // stun
    if (w.flags & 8) { ctx.fillStyle = '#fff'; for (let k = 0; k < 3; k++) { const a = T * 6 + k * 2.09; ctx.fillRect(Math.cos(a) * r * 0.8 - 2, -r * 1.25 + Math.sin(a) * r * 0.25 - 2, 0.12 * S, 0.12 * S); } }
    // rope hold / rope save
    if (w.flags & 32) { ctx.strokeStyle = '#90e0ef'; ctx.lineWidth = 0.1 * S; ctx.beginPath(); ctx.arc(0, 0, r * 1.9, 0, 6.283); ctx.stroke(); }
    if (w.flags & 64) { ctx.strokeStyle = '#90e0ef'; ctx.setLineDash([0.2 * S, 0.2 * S]); ctx.lineWidth = 0.08 * S; ctx.beginPath(); ctx.arc(0, 0, r * 1.6, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
    ctx.restore();
  }
  // name tags
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const fs = Math.max(10 * cam.dpr, 0.62 * S);
  for (const w of ws) {
    if (!w.alive) continue;
    ctx.font = `700 ${fs}px system-ui, sans-serif`;
    const tag = w.human ? '' : (w.house ? ' · House' : (w.author ? ' · ' + w.author : ''));
    const label = w.name + (w.version ? ` v${w.version}` : '') + tag;
    const tw = ctx.measureText(label).width + fs * 0.8;
    const x = w.x * S, y = w.y * S + r * 1.9;
    ctx.fillStyle = 'rgba(0,0,0,0.65)'; rr(ctx, x - tw / 2, y - fs * 0.7, tw, fs * 1.4, fs * 0.7); ctx.fill();
    ctx.fillStyle = w.color; ctx.fillRect(x - tw / 2 + fs * 0.35, y - fs * 0.25, fs * 0.5, fs * 0.5);
    ctx.fillStyle = '#fff'; ctx.fillText(label, x + fs * 0.25, y + 1);
  }
  // bubbles: thoughts (cloud) and speech
  const bfs = Math.max(10 * cam.dpr, 0.55 * S);
  ctx.font = `600 ${bfs}px system-ui, sans-serif`;
  const placed = [];
  const drawBubble = (w, text, kind) => {
    const maxW = Math.min(W * 0.4, 9 * S);
    ctx.font = `${kind === 'thought' ? 'italic 500' : '700'} ${bfs}px system-ui, sans-serif`;
    const lines = wrapText(ctx, text, maxW);
    const bw = Math.max(...lines.map(l => ctx.measureText(l).width)) + bfs * 1.2, bh = lines.length * bfs * 1.25 + bfs * 0.7;
    let bx = w.x * S - bw / 2, by = w.y * S - r * 2.2 - bh;
    for (const p of placed) if (Math.abs(p.x - bx) < (p.w + bw) / 2 && Math.abs(p.y - by) < (p.h + bh) / 2) by = p.y - bh - 4;
    bx = Math.max(-W / 2 + 4, Math.min(W / 2 - bw - 4, bx)); by = Math.max(-H / 2 + 4, by);
    placed.push({ x: bx, y: by, w: bw, h: bh });
    const yellow = kind === 'yellow';
    ctx.fillStyle = kind === 'thought' ? 'rgba(20,24,40,0.85)' : yellow ? YELLOW : 'rgba(255,255,255,0.95)';
    ctx.strokeStyle = kind === 'thought' ? w.color : yellow ? '#000' : w.color; ctx.lineWidth = 2 * cam.dpr;
    rr(ctx, bx, by, bw, bh, kind === 'thought' ? bh / 2.2 : bfs * 0.5); ctx.fill(); ctx.stroke();
    if (kind === 'thought') { ctx.beginPath(); ctx.arc(w.x * S, w.y * S - r * 1.6, bfs * 0.22, 0, 6.283); ctx.fill(); ctx.stroke(); }
    else { ctx.beginPath(); ctx.moveTo(w.x * S - bfs * 0.4, by + bh); ctx.lineTo(w.x * S, by + bh + bfs * 0.6); ctx.lineTo(w.x * S + bfs * 0.4, by + bh); ctx.fill(); }
    ctx.fillStyle = kind === 'thought' ? '#e6e9f5' : '#111';
    lines.forEach((l, i) => ctx.fillText(l, bx + bw / 2, by + bfs * 0.95 + i * bfs * 1.25));
  };
  const wById = Object.fromEntries(ws.map(w => [w.id, w]));
  for (const b of (snap.bubbles || [])) { const w = wById[b.id]; if (w && w.alive) drawBubble(w, b.text, b.kind); }
  if (snap.thoughts) for (const [id, text] of Object.entries(snap.thoughts)) { const w = wById[id]; if (w && w.alive && text) drawBubble(w, text, 'thought'); }
  ctx.restore();
  return cam;
}

export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = amt < 0 ? 0 : 255, p = Math.abs(amt);
  r = Math.round((f - r) * p + r); g = Math.round((f - g) * p + g); b = Math.round((f - b) * p + b);
  return `rgb(${r},${g},${b})`;
}
