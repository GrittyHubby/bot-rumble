// Line diff (LCS) + heuristic check of notebook "changes" claims against the diff.
export function lineDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n'), n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['-', A[i]]); i++; }
    else { ops.push(['+', B[j]]); j++; }
  }
  while (i < n) ops.push(['-', A[i++]]);
  while (j < m) ops.push(['+', B[j++]]);
  return ops;
}

// Compact unified-style hunks with 2 lines of context
export function hunks(ops, ctx = 2) {
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, k) => { if (o[0] !== ' ') for (let d = -ctx; d <= ctx; d++) if (ops[k + d]) keep[k + d] = true; });
  const out = []; let gap = false;
  ops.forEach((o, k) => { if (keep[k]) { out.push(o); gap = false; } else if (!gap) { out.push(['…', '']); gap = true; } });
  return out;
}

const STOP = new Set('the a an and or but to of in on at for with from by is are was were be been it its this that these those i me my we our you your they them their now more less than then when while if into out over under also just only very much many some any each every which who what how why not no yes can will would should could have has had do does did so as up down off again new old added add removed remove changed change changes version strategy bot match matches use used using make makes made instead start stop stopped started keep keeps kept'.split(' '));
function words(s) { return (s.toLowerCase().match(/[a-z_][a-z0-9_]{3,}|\d+(\.\d+)?/g) || []).filter(w => !STOP.has(w)); }

export function parseNotebook(md) {
  const sec = {}; let cur = 'intro';
  for (const line of md.split('\n')) {
    const h = line.match(/^#{2,3}\s+(.*)/);
    if (h) { cur = h[1].trim().toLowerCase(); sec[cur] = []; continue; }
    (sec[cur] = sec[cur] || []).push(line);
  }
  const find = k => { const key = Object.keys(sec).find(x => x.includes(k)); return key ? sec[key].join('\n').trim() : ''; };
  const changes = find('change');
  const claims = changes.split('\n').filter(l => /^\s*[-*]\s+/.test(l)).map(l => l.replace(/^\s*[-*]\s+/, '').trim());
  return { observed: find('observ'), hypothesis: find('hypothes'), changes, claims };
}

// A claim is "verified" if every `backticked` token appears in changed lines, or (without backticks)
// at least 2 of its significant words (or half, if fewer) appear in changed lines.
// Only code counts as evidence: comments and string literals are stripped, so a bot can't "verify"
// a behavior change just by changing what it says.
export function codeOnly(line) {
  return line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/\/\*.*?\*\//g, '')
    .replace(/`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, m => /^.[A-Za-z_][\w.-]{0,30}.$/.test(m) ? m : '""');   // keep 'shove'-style tokens, drop prose
}
export function checkClaims(claims, ops) {
  const changed = ops.filter(o => o[0] === '+' || o[0] === '-').map(o => codeOnly(o[1])).join('\n');
  const lc = changed.toLowerCase();
  const changedWords = new Set(words(changed).concat((changed.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).map(w => w.toLowerCase())));
  return claims.map(text => {
    const ticks = [...text.matchAll(/`([^`]+)`/g)].map(m => m[1]);
    let ok, evidence = [];
    if (ticks.length) {
      const found = ticks.filter(t => lc.includes(t.toLowerCase()));
      ok = found.length === ticks.length; evidence = found;
      if (!ok) evidence = ticks.filter(t => !lc.includes(t.toLowerCase())).map(t => '✗ ' + t);
    } else {
      const ws = [...new Set(words(text))];
      const hit = ws.filter(w => changedWords.has(w) || lc.includes(w));
      ok = hit.length >= Math.min(2, Math.max(1, Math.ceil(ws.length / 2))); evidence = hit;
    }
    return { text, status: ok ? 'verified' : 'not-found', evidence, yellow: !ok };
  });
}
