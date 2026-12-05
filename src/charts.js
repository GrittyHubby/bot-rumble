// Tiny canvas charts (no dependencies).
function setup(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  return { ctx, W, H };
}
const AX = '#8a90a8', GRID = 'rgba(255,255,255,0.07)';

export function lineChart(canvas, { series, xLabel = '', yLabel = '', invertY = false, xTicks, yMin, yMax, trend = null, dots = true, xFmt = v => v }) {
  const { ctx, W, H } = setup(canvas);
  const pad = { l: 40, r: 12, t: 12, b: 30 };
  const pts = series.flatMap(s => s.points);
  if (!pts.length) { ctx.fillStyle = AX; ctx.font = '13px system-ui'; ctx.fillText('No data yet', 12, 24); return; }
  let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
  let y0 = yMin != null ? yMin : Math.min(...pts.map(p => p[1])), y1 = yMax != null ? yMax : Math.max(...pts.map(p => p[1]));
  if (x0 === x1) { x0 -= 0.5; x1 += 0.5; } if (y0 === y1) { y0 -= 1; y1 += 1; }
  const X = x => pad.l + (x - x0) / (x1 - x0) * (W - pad.l - pad.r);
  const Y = y => { const f = (y - y0) / (y1 - y0); return invertY ? pad.t + f * (H - pad.t - pad.b) : H - pad.b - f * (H - pad.t - pad.b); };
  ctx.font = '11px system-ui'; ctx.fillStyle = AX; ctx.strokeStyle = GRID; ctx.lineWidth = 1;
  for (let k = 0; k <= 4; k++) { const v = y0 + (y1 - y0) * k / 4; const y = Y(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke(); ctx.textAlign = 'right'; ctx.fillText((Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(1)), pad.l - 5, y + 4); }
  const xt = xTicks || [...new Set(pts.map(p => p[0]))].sort((a, b) => a - b);
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.ceil(xt.length / 10));
  xt.forEach((v, i) => { if (i % step === 0) ctx.fillText(xFmt(v), X(v), H - pad.b + 15); });
  ctx.fillText(xLabel, (W + pad.l) / 2, H - 2);
  ctx.save(); ctx.translate(11, H / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(yLabel, 0, 0); ctx.restore();
  for (const s of series) {
    ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 2.5; ctx.lineJoin = 'round';
    if (s.line !== false) { ctx.beginPath(); s.points.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); ctx.stroke(); }
    if (dots) for (const p of s.points) { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), s.dot || 3.5, 0, 6.283); ctx.fill(); }
  }
  if (trend && trend.length >= 2) {
    const n = trend.length, mx = trend.reduce((a, p) => a + p[0], 0) / n, my = trend.reduce((a, p) => a + p[1], 0) / n;
    const sxx = trend.reduce((a, p) => a + (p[0] - mx) ** 2, 0) || 1, sxy = trend.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
    const b = sxy / sxx, a = my - b * mx;
    ctx.strokeStyle = '#FFE600'; ctx.setLineDash([6, 5]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X(x0), Y(a + b * x0)); ctx.lineTo(X(x1), Y(a + b * x1)); ctx.stroke(); ctx.setLineDash([]);
    return { slope: b };
  }
}

export function stackedBars(canvas, { groups, keys, colors, normalize = true, yLabel = '' }) {
  const { ctx, W, H } = setup(canvas);
  const pad = { l: 36, r: 8, t: 8, b: 34 };
  if (!groups.length) return;
  const totals = groups.map(g => keys.reduce((a, k) => a + (g.values[k] || 0), 0));
  const max = normalize ? 1 : Math.max(1, ...totals);
  const bw = Math.min(46, (W - pad.l - pad.r) / groups.length * 0.7);
  ctx.font = '11px system-ui'; ctx.fillStyle = AX; ctx.textAlign = 'right';
  for (let k = 0; k <= 4; k++) { const y = H - pad.b - k / 4 * (H - pad.t - pad.b); ctx.strokeStyle = GRID; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke(); ctx.fillText(normalize ? `${k * 25}%` : Math.round(max * k / 4), pad.l - 4, y + 4); }
  groups.forEach((g, i) => {
    const cx = pad.l + (i + 0.5) * (W - pad.l - pad.r) / groups.length;
    let y = H - pad.b;
    for (const k of keys) {
      const v = (g.values[k] || 0) / (normalize ? (totals[i] || 1) : 1);
      const hh = v / max * (H - pad.t - pad.b);
      ctx.fillStyle = colors[k]; ctx.fillRect(cx - bw / 2, y - hh, bw, hh); y -= hh;
    }
    ctx.fillStyle = '#cfd3e3'; ctx.textAlign = 'center'; ctx.fillText(g.label, cx, H - pad.b + 14);
    if (g.sub) { ctx.fillStyle = AX; ctx.fillText(g.sub, cx, H - pad.b + 27); }
  });
}
