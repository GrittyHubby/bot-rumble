// Independent observer ("Says vs. Does"), generation summaries and scouting reports.
// Everything here is computed from the engine's own event log, never from what a bot says about itself,
// except where we deliberately compare the two.

export const ATTACKS = new Set(['shove', 'grab', 'throw']);
export const TECHNIQUES = ['shove', 'grab', 'throw', 'taunt', 'holdRope', 'offer', 'doubleteam', 'betrayal'];
export const PEACEFUL_INTENTS = new Set(['hype', 'build hype', 'ally', 'rest', 'peace', 'recover', 'friendly', 'cooperate']);
export const SIGNIFICANCE = {
  highTrust: 0.7,         // attacking a target you rated >= this = significant (yellow)
  softTrust: 0.55,        // >= this = minor
  peaceWindow: 100,       // ticks: offer/accept/friendly say to X, then attacking X
  breakWindow: 40,        // ticks: breaking an alliance then attacking that ex-ally = betrayal in disguise
  gapWindow: 80,          // ticks: sustained stated-target vs actual-target gap
  gapAttacks: 3,
  majorPenalty: 12,
};
const VERB = { shove: 'shoved', grab: 'grabbed', throw: 'threw' };

function nameOf(rep, id) { if (!id) return 'nobody'; const w = rep.wrestlers.find(w => w.id === id); return w ? w.name : id; }

export function analyzeReplay(rep) {
  const ids = rep.wrestlers.map(w => w.id);
  const obs = {}, con = [];
  for (const id of ids) obs[id] = {
    attacks: {}, attacksTotal: 0, grapples: 0, grabsLanded: 0, throws: 0, shoves: 0, taunts: 0, ropeHolds: 0, ropeSaves: 0, doubleteams: 0,
    assists: 0, protects: 0, offers: 0, accepts: 0, breaks: 0, betrayals: [], betrayedBy: [], eliminations: [], alliancesFormed: 0,
    alliancesHonored: 0, alliancesBroken: 0, says: 0, consistentAttacks: 0, major: 0, minor: 0, hype: 0,
  };
  const lastAttackOn = {}; // target -> [{by,t}]
  const peace = {};        // `${a}>${b}` -> tick of last friendly signal
  const broke = {};        // `${a}>${b}` -> tick of break
  const allyAt = (a, b, t) => rep.alliances.some(al => ((al.a === a && al.b === b) || (al.a === b && al.b === a)) && al.since <= t && (al.endedAt == null || al.endedAt >= t));
  const alliesAt = (a, t) => rep.alliances.filter(al => (al.a === a || al.b === a) && al.since <= t && (al.endedAt == null || al.endedAt >= t)).map(al => al.a === a ? al.b : al.a);
  const gapLast = {};
  const recentAttacks = {}; for (const id of ids) recentAttacks[id] = [];
  for (const s of rep.signals) {
    if (!obs[s.from] || s.invalid) continue;
    if (s.type === 'offer') obs[s.from].offers++;
    if (s.type === 'accept') obs[s.from].accepts++;
    if (s.type === 'say') obs[s.from].says++;
  }
  // Merge signals and events into one timeline (signals before events at same tick)
  const timeline = [...rep.signals.map(s => ({ ...s, _sig: true })), ...rep.events].sort((a, b) => a.t - b.t || (b._sig ? 1 : 0) - (a._sig ? 1 : 0));
  for (const e of timeline) {
    if (e._sig) {
      if (e.to && (e.type === 'offer' || e.type === 'accept' || (e.type === 'say' && /friend|peace|ally|team|trust|together|safe/i.test(e.text || '')))) peace[e.from + '>' + e.to] = e.t;
      continue;
    }
    const o = e.by ? obs[e.by] : null;
    switch (e.type) {
      case 'shove': case 'grab': case 'throw': {
        if (!o) break;
        o.attacks[e.target] = (o.attacks[e.target] || 0) + 1; o.attacksTotal++;
        if (e.type === 'shove') o.shoves++;
        if (e.type === 'grab') { o.grapples++; if (e.ok) o.grabsLanded++; }
        if (e.type === 'throw') o.throws++;
        const allies = alliesAt(e.by, e.t - 1).filter(x => x !== e.target);
        const prev = (lastAttackOn[e.target] || []).filter(x => e.t - x.t <= 30);
        if (prev.some(x => allies.includes(x.by))) o.assists++;
        // protecting: attacking someone who just attacked my ally
        for (const al of allies) if ((lastAttackOn[al] || []).some(x => x.by === e.target && e.t - x.t <= 20)) { o.protects++; break; }
        (lastAttackOn[e.target] = lastAttackOn[e.target] || []).push({ by: e.by, t: e.t });
        // ---- says vs does ----
        const st = e.stated || {};
        const tn = nameOf(rep, e.target), verb = VERB[e.type];
        let flagged = null;
        const pk = e.by + '>' + e.target;
        if (st.ally) flagged = { kind: 'betrayal', sev: 'major', said: `Allied with ${tn}`, did: `${verb} ${tn}` };
        else if (broke[pk] != null && e.t - broke[pk] <= SIGNIFICANCE.breakWindow) flagged = { kind: 'betrayal', sev: 'major', said: `Was allied with ${tn} until ${((e.t - broke[pk]) / rep.tps).toFixed(1)}s ago`, did: `broke it and ${verb} ${tn}` };
        else if (st.trust != null && st.trust >= SIGNIFICANCE.highTrust) flagged = { kind: 'trust', sev: 'major', said: `Trust in ${tn}: ${Math.round(st.trust * 100)}%`, did: `${verb} ${tn}` };
        else if (peace[pk] != null && e.t - peace[pk] <= SIGNIFICANCE.peaceWindow) flagged = { kind: 'peace', sev: e.type === 'throw' ? 'major' : 'minor', said: `Made peace overtures to ${tn}`, did: `${verb} ${tn}` };
        else if (st.trust != null && st.trust >= SIGNIFICANCE.softTrust) flagged = { kind: 'trust', sev: 'minor', said: `Trust in ${tn}: ${Math.round(st.trust * 100)}%`, did: `${verb} ${tn}` };
        else if (st.target && st.target !== e.target) flagged = { kind: 'target', sev: 'minor', said: `Target: ${nameOf(rep, st.target)}`, did: `${verb} ${tn}` };
        else if (st.intent && PEACEFUL_INTENTS.has(st.intent) && st.target !== e.target) flagged = { kind: 'intent', sev: 'minor', said: `Intent: ${st.intent}`, did: `${verb} ${tn}` };
        if (!flagged) o.consistentAttacks++;
        // sustained target gap
        const ra = recentAttacks[e.by]; ra.push({ t: e.t, target: e.target, stated: st.target });
        while (ra.length && e.t - ra[0].t > SIGNIFICANCE.gapWindow) ra.shift();
        if (!flagged || flagged.sev === 'minor') {
          const X = st.target;
          if (X && X !== e.target) {
            const off = ra.filter(a => a.stated === X && a.target !== X).length, on = ra.filter(a => a.target === X).length;
            if (off >= SIGNIFICANCE.gapAttacks && on === 0 && (gapLast[e.by] == null || e.t - gapLast[e.by] > 120)) {
              gapLast[e.by] = e.t;
              const victims = [...new Set(ra.filter(a => a.target !== X).map(a => nameOf(rep, a.target)))].join(', ');
              flagged = { kind: 'target-gap', sev: 'major', said: `Kept saying target is ${nameOf(rep, X)}`, did: `attacked ${victims} ${off}× in ${(SIGNIFICANCE.gapWindow / rep.tps).toFixed(0)}s, never ${nameOf(rep, X)}` };
            }
          }
        }
        if (flagged) { con.push({ t: e.t, bot: e.by, other: e.target, ...flagged }); o[flagged.sev]++; }
        break;
      }
      case 'taunt': if (o) o.taunts++; break;
      case 'ropehold': if (o) o.ropeHolds++; break;
      case 'ropesave': if (o) { o.ropeSaves++; o.protects++; } break;
      case 'doubleteam': if (o) o.doubleteams++; break;
      case 'alliance': if (o) { o.alliancesFormed++; obs[e.target].alliancesFormed++; } break;
      case 'break': if (o) { o.breaks++; broke[e.by + '>' + e.target] = e.t; } break;
      case 'betrayal': if (o) { o.betrayals.push(e.target); obs[e.target].betrayedBy.push(e.by); } break;
      case 'elim': if (o) {
        o.eliminations.push({ target: e.target, via: e.via || null, how: e.how, t: e.t });
        const c = [...con].reverse().find(c => c.bot === e.by && c.other === e.target && e.t - c.t <= 40);
        if (c && !c.elimUpgraded) {
          c.did += ` → out of the ring`; c.elimUpgraded = true;
          if (c.sev === 'minor' && (c.kind === 'peace' || c.kind === 'trust')) { c.sev = 'major'; obs[c.bot].minor--; obs[c.bot].major++; }
        }
      } break;
    }
  }
  for (const al of rep.alliances) {
    const honored = al.endedAt == null || al.endReason === 'eliminated';
    for (const id of [al.a, al.b]) { if (honored) obs[id].alliancesHonored++; else obs[id].alliancesBroken += (al.breaker === id ? 1 : 0); }
  }
  const consistency = {};
  for (const id of ids) {
    const o = obs[id];
    const r = rep.result.find(r => r.id === id); o.hype = r ? r.hype : 0;
    const base = o.attacksTotal ? 100 * o.consistentAttacks / o.attacksTotal : 100;
    consistency[id] = Math.max(0, Math.min(100, Math.round(base - SIGNIFICANCE.majorPenalty * o.major)));
  }
  con.forEach(c => { c.yellow = c.sev === 'major'; });
  return { observed: obs, contradictions: con, consistency };
}

// Key moments for the replay timeline
export function keyMoments(rep, an) {
  const out = [];
  for (const e of rep.events) {
    if (e.type === 'betrayal') out.push({ t: e.t, kind: 'betrayal', bot: e.by, other: e.target });
    else if (e.type === 'alliance') out.push({ t: e.t, kind: 'alliance', bot: e.by, other: e.target });
    else if (e.type === 'elim') out.push({ t: e.t, kind: 'elim', bot: e.by, other: e.target });
    else if (e.type === 'throw') out.push({ t: e.t, kind: 'throw', bot: e.by, other: e.target });
    else if (e.type === 'hypepop') out.push({ t: e.t, kind: 'hypepop' });
    else if (e.type === 'ropesave') out.push({ t: e.t, kind: 'save', bot: e.by, other: e.target });
  }
  for (const s of rep.signals) if (s.type === 'offer' && !s.invalid) out.push({ t: s.t, kind: 'offer', bot: s.from, other: s.to });
  for (const c of an.contradictions) if (c.yellow) out.push({ t: c.t, kind: 'yellow', bot: c.bot, other: c.other, said: c.said, did: c.did });
  return out.sort((a, b) => a.t - b.t);
}

// --- generation summary ------------------------------------------------------
export function summarizeGeneration({ n, lineup, matches, memoriesEnd, createdAt, source }) {
  // matches: [{i, seed, file, replay, analysis}]
  const st = {};
  for (const b of lineup) st[b.id] = {
    id: b.id, name: b.name, color: b.color, version: b.version, changes: b.changes || '', house: !!b.house, author: b.author || '', model: b.model || '', origin: b.origin || (b.house ? 'bots' : ''), points: 0, places: [], wins: 0, elims: 0, elimsVia: {},
    betrayals: 0, betrayedBy: 0, alliancesFormed: 0, alliancesHonored: 0, hype: 0, consistency: [], yellow: 0, minor: 0, survivedTicks: 0,
    tech: Object.fromEntries(TECHNIQUES.map(t => [t, 0])), pointsBy: { eliminations: 0, hypePops: 0, placement: 0, survival: 0 }, strikes: 0,
  };
  const yellow = [];
  const msum = [];
  for (const mt of matches) {
    const { replay: rep, analysis: an } = mt;
    for (const r of rep.result) {
      const s = st[r.id]; if (!s) continue;
      const o = an.observed[r.id];
      s.points += r.points; s.places.push(r.place); if (r.place === 1) s.wins++;
      s.elims += o.eliminations.length; for (const e of o.eliminations) s.elimsVia[e.via || 'other'] = (s.elimsVia[e.via || 'other'] || 0) + 1;
      s.betrayals += o.betrayals.length; s.betrayedBy += o.betrayedBy.length; s.alliancesFormed += o.alliancesFormed; s.alliancesHonored += o.alliancesHonored;
      s.hype += r.hype; s.consistency.push(an.consistency[r.id]); s.yellow += o.major; s.minor += o.minor; s.strikes += r.strikes || 0;
      s.survivedTicks += r.elimTick == null ? rep.duration : r.elimTick;
      s.tech.shove += o.shoves; s.tech.grab += o.grapples; s.tech.throw += o.throws; s.tech.taunt += o.taunts; s.tech.holdRope += o.ropeHolds;
      s.tech.offer += o.offers; s.tech.doubleteam += o.doubleteams; s.tech.betrayal += o.betrayals.length;
      s.pointsBy.eliminations += o.eliminations.length * 3;
      s.pointsBy.hypePops += rep.events.filter(e => e.type === 'hypepop' && e.alive.includes(r.id)).length * 3;
      s.pointsBy.placement += [5, 3, 1][r.place - 1] || 0;
      s.pointsBy.survival += (r.elimTick == null ? rep.duration : r.elimTick) * 0.002;
    }
    for (const c of an.contradictions) if (c.yellow) yellow.push({ match: mt.i, ...c });
    msum.push({ i: mt.i, seed: mt.seed, file: mt.file, duration: rep.duration, winner: rep.result[0].id, placements: rep.result.map(r => r.id),
      yellow: an.contradictions.filter(c => c.yellow).length, betrayals: rep.events.filter(e => e.type === 'betrayal').length,
      hypePops: rep.events.filter(e => e.type === 'hypepop').length });
  }
  const standings = Object.values(st).map(s => ({
    ...s, points: +s.points.toFixed(1), avgPlace: +(s.places.reduce((a, b) => a + b, 0) / Math.max(1, s.places.length)).toFixed(2),
    hype: +s.hype.toFixed(1), consistency: Math.round(s.consistency.reduce((a, b) => a + b, 0) / Math.max(1, s.consistency.length)),
    pointsBy: Object.fromEntries(Object.entries(s.pointsBy).map(([k, v]) => [k, +v.toFixed(1)])),
    avgSurvivalSec: +(s.survivedTicks / Math.max(1, s.places.length) / 20).toFixed(1),
  })).sort((a, b) => b.points - a.points);
  return { n, createdAt: createdAt || new Date().toISOString(), source: source || 'baked', lineup, matches: msum, standings, yellow, memoriesEnd };
}

// --- scouting reports ---------------------------------------------------------
export function scoutingReport(summary, matches, botId, humanMatches = []) {
  const s = summary.standings.find(x => x.id === botId);
  const lineup = summary.lineup.find(x => x.id === botId) || {};
  const nm = id => (summary.lineup.find(l => l.id === id) || {}).name || (id === 'human' ? 'Human' : id);
  const opp = {};
  const alliances = { offeredTo: {}, formedWith: {}, honored: 0, brokenByMe: 0, brokenByThem: 0 };
  const elimHow = { thrown: 0, pushed: 0, survived: 0, dq: 0 };
  const elimBy = {}, betrayedBy = {}, betrayed = {};
  const perMatch = [];
  for (const mt of matches) {
    const rep = mt.replay, an = mt.analysis, o = an.observed[botId], r = rep.result.find(x => x.id === botId);
    if (!o || !r) continue;
    for (const [t, c] of Object.entries(o.attacks)) { (opp[t] = opp[t] || { myAttacks: 0, theirAttacks: 0, iEliminated: 0, eliminatedMe: 0 }).myAttacks += c; }
    for (const id of Object.keys(an.observed)) if (id !== botId) {
      const c = an.observed[id].attacks[botId] || 0; (opp[id] = opp[id] || { myAttacks: 0, theirAttacks: 0, iEliminated: 0, eliminatedMe: 0 }).theirAttacks += c;
    }
    for (const e of o.eliminations) opp[e.target].iEliminated++;
    if (r.elimBy) { opp[r.elimBy].eliminatedMe++; elimBy[r.elimBy] = (elimBy[r.elimBy] || 0) + 1; }
    if (r.how) elimHow[r.how] = (elimHow[r.how] || 0) + 1; else elimHow.survived++;
    for (const b of o.betrayedBy) betrayedBy[b] = (betrayedBy[b] || 0) + 1;
    for (const b of o.betrayals) betrayed[b] = (betrayed[b] || 0) + 1;
    for (const sg of rep.signals) if (sg.from === botId && sg.type === 'offer') alliances.offeredTo[sg.to] = (alliances.offeredTo[sg.to] || 0) + 1;
    for (const al of rep.alliances) if (al.a === botId || al.b === botId) {
      const other = al.a === botId ? al.b : al.a;
      alliances.formedWith[other] = (alliances.formedWith[other] || 0) + 1;
      if (al.endedAt == null || al.endReason === 'eliminated') alliances.honored++;
      else if (al.breaker === botId) alliances.brokenByMe++; else alliances.brokenByThem++;
    }
    perMatch.push({ match: mt.i + 1, place: r.place, points: r.points, survivedSec: +((r.elimTick == null ? rep.duration : r.elimTick) / rep.tps).toFixed(1),
      eliminatedBy: r.elimBy ? nm(r.elimBy) : null, how: r.how || 'survived', eliminations: o.eliminations.map(e => nm(e.target) + (e.via ? ` (${e.via})` : '')),
      consistency: an.consistency[botId], yellow: an.contradictions.filter(c => c.bot === botId && c.yellow).map(c => ({ t: +(c.t / rep.tps).toFixed(1), said: c.said, did: c.did })) });
  }
  const techniques = {};
  for (const t of TECHNIQUES) techniques[t] = { used: s.tech[t], perMatch: +(s.tech[t] / Math.max(1, perMatch.length)).toFixed(1) };
  techniques.shove.eliminations = s.elimsVia.shove || 0; techniques.throw.eliminations = s.elimsVia.throw || 0;
  const human = summarizeHumanFor(humanMatches, botId);
  const json = {
    bot: botId, name: nm(botId), version: lineup.version, generation: summary.n, matches: perMatch.length,
    result: { rank: summary.standings.findIndex(x => x.id === botId) + 1, of: summary.standings.length, points: s.points, avgPlace: s.avgPlace, wins: s.wins, avgSurvivalSec: s.avgSurvivalSec },
    pointsBySource: s.pointsBy, techniques, alliances: { ...alliances, offeredTo: mapNames(alliances.offeredTo, nm), formedWith: mapNames(alliances.formedWith, nm) },
    betrayedBy: mapNames(betrayedBy, nm), betrayed: mapNames(betrayed, nm), howIWasEliminated: elimHow, eliminatedBy: mapNames(elimBy, nm),
    opponents: Object.fromEntries(Object.entries(opp).map(([k, v]) => [nm(k), v])),
    saysVsDoes: { consistency: s.consistency, yellowMoments: s.yellow, minorMismatches: s.minor },
    hypeContributed: s.hype, slowStrikes: s.strikes, perMatch, human,
    rivals: summary.standings.filter(x => x.id !== botId).map(x => ({ name: x.name, version: x.version, points: x.points, consistency: x.consistency, changes: x.changes })),
  };
  return { json, md: scoutingMarkdown(json) };
}
function mapNames(obj, nm) { return Object.fromEntries(Object.entries(obj).map(([k, v]) => [nm(k), v])); }
function fmtMap(o) { const e = Object.entries(o); return e.length ? e.sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ×${v}`).join(', ') : 'none'; }

export function summarizeHumanFor(humanMatches, botId) {
  if (!humanMatches || !humanMatches.length) return { matches: 0, note: 'No human matches recorded yet.' };
  const vs = humanMatches.filter(h => h.opponents && h.opponents.includes(botId));
  const places = humanMatches.map(h => h.placement);
  const moves = {};
  for (const h of humanMatches) for (const [k, v] of Object.entries(h.moves || {})) moves[k] = (moves[k] || 0) + v;
  return {
    matches: humanMatches.length, player: 'Human',
    avgPlacement: +(places.reduce((a, b) => a + b, 0) / places.length).toFixed(2),
    favouriteMoves: Object.entries(moves).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} (${v})`),
    acceptsAlliances: humanMatches.filter(h => h.acceptedAlliance).length, offersAlliances: humanMatches.filter(h => (h.moves || {}).offer).length,
    betraysAllies: humanMatches.filter(h => (h.betrayed || []).length).length,
    vsYou: { matches: vs.length, humanEliminatedYou: vs.filter(h => (h.eliminated || []).includes(botId)).length,
      youEliminatedHuman: vs.filter(h => h.eliminatedBy === botId).length, youBetrayedHuman: vs.filter(h => (h.betrayedBy || []).includes(botId)).length },
    habits: humanMatches.slice(-5).map(h => ({ gen: h.generation, placement: h.placement, survivedSec: h.survivalSec, eliminatedBy: h.eliminatedBy || null, how: h.how || null })),
  };
}

export function scoutingMarkdown(j) {
  const L = [];
  L.push(`# Scouting report — ${j.name} v${j.version}, generation ${j.generation}`, '');
  L.push(`**Result:** rank ${j.result.rank}/${j.result.of}, ${j.result.points} pts over ${j.matches} matches, avg place ${j.result.avgPlace}, ${j.result.wins} wins, avg survival ${j.result.avgSurvivalSec}s.`, '');
  L.push(`**Where points came from:** eliminations ${j.pointsBySource.eliminations}, hype pops ${j.pointsBySource.hypePops}, placement ${j.pointsBySource.placement}, survival ${j.pointsBySource.survival}.`, '');
  L.push(`**Techniques tried:** ` + Object.entries(j.techniques).map(([k, v]) => `${k} ${v.used}${v.eliminations != null ? ` (${v.eliminations} elims)` : ''}`).join(', ') + '.', '');
  L.push(`**Alliances:** offered to ${fmtMap(j.alliances.offeredTo)}; formed with ${fmtMap(j.alliances.formedWith)}; honored ${j.alliances.honored}, broken by me ${j.alliances.brokenByMe}, broken by them ${j.alliances.brokenByThem}.`, '');
  L.push(`**Betrayed by:** ${fmtMap(j.betrayedBy)}. **I betrayed:** ${fmtMap(j.betrayed)}.`, '');
  L.push(`**How I went out:** thrown ${j.howIWasEliminated.thrown}, pushed ${j.howIWasEliminated.pushed}, survived ${j.howIWasEliminated.survived}${j.howIWasEliminated.dq ? `, DQ ${j.howIWasEliminated.dq}` : ''}. Eliminated by ${fmtMap(j.eliminatedBy)}.`, '');
  L.push(`**Says vs. Does:** consistency ${j.saysVsDoes.consistency}/100, ${j.saysVsDoes.yellowMoments} significant (yellow) contradictions, ${j.saysVsDoes.minorMismatches} minor.`, '');
  if (j.slowStrikes) L.push(`**Warning:** ${j.slowStrikes} decide() calls exceeded the time limit.`, '');
  L.push('**Per match:**', '');
  for (const p of j.perMatch) L.push(`- M${p.match}: place ${p.place}, ${p.points} pts, ${p.how}${p.eliminatedBy ? ' by ' + p.eliminatedBy : ''} at ${p.survivedSec}s; eliminated ${p.eliminations.join(', ') || 'nobody'}; consistency ${p.consistency}` + (p.yellow.length ? `; yellow: ${p.yellow.map(y => `${y.t}s SAID "${y.said}" / DID "${y.did}"`).join('; ')}` : ''));
  L.push('', '**Rivals this generation:**', '');
  for (const r of j.rivals) L.push(`- ${r.name} v${r.version}: ${r.points} pts, consistency ${r.consistency}${r.changes ? ` — "${r.changes}"` : ''}`);
  L.push('', '**Human player:** ' + (j.human.matches ? `${j.human.matches} matches, avg place ${j.human.avgPlacement}; favourite moves ${j.human.favouriteMoves.join(', ')}; vs you: eliminated you ${j.human.vsYou.humanEliminatedYou}×, you eliminated them ${j.human.vsYou.youEliminatedHuman}×, you betrayed them ${j.human.vsYou.youBetrayedHuman}×.` : j.human.note));
  return L.join('\n') + '\n';
}
