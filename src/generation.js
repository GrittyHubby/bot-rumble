// Runs a whole generation (N seeded matches) — shared by Node baker and the browser worker.
import { compileStrategy } from './sandbox.js';
import { runMatch } from './runner.js';
import { matchSeed } from './rng.js';
import { analyzeReplay, summarizeGeneration } from './analysis.js';

export const MATCHES_PER_GEN = 8;

// lineup: [{id,name,color,build,version,changes,src}]
export function* runGenerationIter({ n, lineup, memories, matches = MATCHES_PER_GEN, startAt = 0, dq = [], onCalling, salt }) {
  const mem = JSON.parse(JSON.stringify(memories || {}));
  for (let i = startAt; i < matches; i++) {
    const entrants = lineup.map(b => ({ id: b.id, name: b.name, color: b.color, build: b.build, version: b.version, house: !!b.house, author: b.author || '', model: b.model || '', strategy: compileStrategy(b.src) }));
    const seed = matchSeed(n, i, salt);
    const { replay, memories: out } = runMatch({ seed, entrants, memories: mem, meta: { generation: n, index: i, of: matches }, dq, onCalling });
    Object.assign(mem, out);
    const analysis = analyzeReplay(replay);
    replay.analysis = analysis;
    yield { i, seed, replay, analysis, memories: JSON.parse(JSON.stringify(mem)) };
  }
}

export function lineupMeta(lineup) { return lineup.map(({ src, ...rest }) => rest); }
export { summarizeGeneration };
