// Bakes generations into /data from bots/*, entries/* and scripts/schedule.json.
// Usage: node scripts/bake.mjs            (rebuild everything)
//        node scripts/bake.mjs --from 5   (keep earlier gens, bake 5+; memories carried from last kept gen)
import fs from 'node:fs';
import path from 'node:path';
import { loadCatalog, writeManifest, lineupFor, DATA, ROOT, pad } from './catalog.mjs';
import { runGenerationIter, lineupMeta } from '../src/generation.js';
import { summarizeGeneration, scoutingReport } from '../src/analysis.js';

const schedulePath = path.join(ROOT, 'scripts/schedule.json');
const schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
const fromArg = process.argv.includes('--from') ? parseInt(process.argv[process.argv.indexOf('--from') + 1], 10) : 1;

const catalog = loadCatalog();
if (catalog.clash.length) {
  console.error('entries/ id collides with a house bot:', catalog.clash.join(', '));
  process.exit(1);
}
fs.mkdirSync(DATA, { recursive: true });
writeManifest(catalog);
fs.writeFileSync(path.join(DATA, 'versions.json'), JSON.stringify(catalog.versions));

let memories = {};
const kept = [];
if (fromArg > 1) {
  const prev = path.join(DATA, `gen-${pad(fromArg - 1)}`, 'summary.json');
  if (!fs.existsSync(prev)) { console.error(`Cannot resume: ${prev} missing`); process.exit(1); }
  const sum = JSON.parse(fs.readFileSync(prev, 'utf8'));
  memories = sum.memoriesEnd || {};
  const indexPrev = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
  kept.push(...indexPrev.generations.filter(g => g.n < fromArg));
}

const index = { generations: [...kept], matchesPerGen: schedule.matchesPerGen, bakedAt: new Date().toISOString() };
for (const g of schedule.generations) {
  if (g.gen < fromArg) continue;
  const n = g.gen;
  const lineup = lineupFor(g.versions);
  const dir = path.join(DATA, `gen-${pad(n)}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'scouting'), { recursive: true });
  const matches = [];
  const t0 = Date.now();
  for (const r of runGenerationIter({ n, lineup, memories, matches: schedule.matchesPerGen })) {
    const file = `gen-${pad(n)}/match-${pad(r.i + 1, 2)}.json`;
    fs.writeFileSync(path.join(DATA, file), JSON.stringify(r.replay));
    matches.push({ i: r.i, seed: r.seed, file, replay: r.replay, analysis: r.analysis });
    memories = r.memories;
  }
  const summary = summarizeGeneration({ n, lineup: lineupMeta(lineup), matches, memoriesEnd: memories, source: 'baked' });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary));
  for (const b of lineup) {
    const { json, md } = scoutingReport(summary, matches, b.id, []);
    fs.writeFileSync(path.join(dir, 'scouting', `${b.id}.json`), JSON.stringify(json, null, 2));
    fs.writeFileSync(path.join(dir, 'scouting', `${b.id}.md`), md);
    if (!b.house && b.origin === 'entries') {
      const dest = path.join(ROOT, 'entries', b.id, 'scouting');
      fs.mkdirSync(dest, { recursive: true });
      fs.writeFileSync(path.join(dest, `gen${n}.md`), md);
      fs.writeFileSync(path.join(dest, `gen${n}.json`), JSON.stringify(json, null, 2));
    }
  }
  index.generations.push({ n, summary: `gen-${pad(n)}/summary.json`, versions: g.versions });
  const top = summary.standings.map(s => `${s.name} v${s.version} ${s.points}p c${s.consistency} y${s.yellow}`).join(' | ');
  console.log(`gen ${n} (${Date.now() - t0} ms): ${top}`);
  for (const m of summary.matches) console.log(`   M${m.i + 1}: ${(m.duration / 20).toFixed(1)}s winner=${m.winner} betrayals=${m.betrayals} yellow=${m.yellow} pops=${m.hypePops}`);
}
fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2));
