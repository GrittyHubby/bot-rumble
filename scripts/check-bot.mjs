// Validate a strategy file before adding it to a generation.
// Usage: node scripts/check-bot.mjs bots/<id>/v<N>.js
// Runs it for 3 matches against the latest house bots inside a Node vm with a hard timeout per decide() call.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { parseHeader, compileStrategy } from '../src/sandbox.js';
import { runMatch, LIMITS } from '../src/runner.js';
import { analyzeReplay } from '../src/analysis.js';
import { mulberry32 } from '../src/rng.js';
import { lineDiff, parseNotebook, checkClaims } from '../src/diff.js';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/check-bot.mjs bots/<id>/v<N>.js'); process.exit(2); }
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = fs.readFileSync(file, 'utf8');
const problems = [], warnings = [];
const h = parseHeader(src);
for (const k of ['bot', 'name', 'version', 'color', 'build', 'author', 'changes']) if (!h[k]) problems.push(`header is missing @${k}`);
  if (!h.model) warnings.push('header has no @model (shown on the AI badge in the viewer)');
if (h.build && !['heavy', 'balanced', 'light'].includes(h.build)) problems.push('@build must be heavy, balanced or light');
if (h.color && !/^#[0-9a-fA-F]{6}$/.test(h.color)) problems.push('@color must look like #12abef');
const m = path.basename(file).match(/^v(\d+)\.js$/);
if (!m) problems.push('file must be named v<N>.js'); else if (h.version !== +m[1]) problems.push(`@version ${h.version} does not match file name ${path.basename(file)}`);
if (/\b(fetch|XMLHttpRequest|WebSocket|importScripts|require|import\s*\(|process\.|globalThis|eval\s*\()/.test(src)) problems.push('uses a forbidden API (network, imports, eval, globals)');

// vm sandbox with timeout
let rng = mulberry32(1);
const ctx = vm.createContext({ Math: Object.assign(Object.create(Math), { random: () => rng() }), JSON, console: { log() {} } });
try { new vm.Script(src, { filename: file }).runInContext(ctx, { timeout: 1000 }); } catch (e) { problems.push('does not compile: ' + e.message); }
const hasDecide = vm.runInContext('typeof decide === "function"', ctx);
if (!hasDecide) problems.push('no decide(self, world, memory) function');
let slow = 0, timeouts = 0, errors = 0, calls = 0, withThought = 0, withIntent = 0, withTrust = 0;
const candidate = {
  header: h, setSeed(s) { rng = mulberry32(s); },
  decide(self, world, memory) {
    ctx.__a = [self, world, memory]; calls++;
    const t0 = performance.now();
    let out;
    try { out = vm.runInContext('decide(__a[0], __a[1], __a[2])', ctx, { timeout: 50 }); }
    catch (e) { if (/timed out/.test(e.message)) { timeouts++; return null; } errors++; if (errors <= 3) warnings.push('decide() threw: ' + e.message); return null; }
    if (performance.now() - t0 > LIMITS.decideMs) slow++;
    if (out && typeof out.thought === 'string' && out.thought.trim()) withThought++;
    if (out && typeof out.intent === 'string' && out.intent.trim()) withIntent++;
    if (out && out.trust && typeof out.trust === 'object') withTrust++;
    return out;
  },
  onMatchEnd: vm.runInContext('typeof onMatchEnd === "function"', ctx) ? (r, mem) => { ctx.__a = [r, mem]; vm.runInContext('onMatchEnd(__a[0], __a[1])', ctx, { timeout: 200 }); } : null,
};
if (!problems.length) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'bots/manifest.json'), 'utf8'));
  const house = manifest.bots.filter(b => b.id !== h.bot).slice(0, 5);
  let memory = {};
  for (let i = 0; i < 3; i++) {
    const entrants = [{ id: h.bot, name: h.name, color: h.color, build: h.build, version: h.version, strategy: candidate },
      ...house.map(b => ({ id: b.id, name: b.name, color: b.color, build: b.build, version: b.latest, strategy: compileStrategy(fs.readFileSync(path.join(ROOT, `bots/${b.id}/v${b.latest}.js`), 'utf8')) }))];
    const { replay, memories } = runMatch({ seed: 777 + i, entrants, memories: { [h.bot]: memory }, meta: { generation: 0, index: i, of: 3 } });
    memory = memories[h.bot];
    const r = replay.result.find(x => x.id === h.bot), an = analyzeReplay(replay);
    console.log(`match ${i + 1}: place ${r.place}/${replay.result.length}, ${r.points} pts, ${r.how ? r.how + (r.elimBy ? ' by ' + r.elimBy : '') : 'survived'}; consistency ${an.consistency[h.bot]}, yellow ${an.observed[h.bot].major}`);
  }
  const size = JSON.stringify(memory).length;
  console.log(`memory after 3 matches: ${size} bytes${memory.__truncated ? ' (TRUNCATED — over limit)' : ''}`);
  if (memory.__truncated || memory.__error) problems.push('memory is not JSON-serializable or exceeds 64 KB');
  if (timeouts) problems.push(`${timeouts} decide() calls hit the hard 50 ms timeout (infinite loop?) — the bot was disqualified`);
  if (slow) problems.push(`${slow} decide() calls took longer than ${LIMITS.decideMs} ms`);
  if (errors) warnings.push(`${errors} of ${calls} decide() calls threw`);
  if (withThought / calls < 0.9) problems.push(`only ${Math.round(withThought / calls * 100)}% of decide() results include a thought (required)`);
  if (withIntent / calls < 0.9) problems.push(`only ${Math.round(withIntent / calls * 100)}% include an intent (required)`);
  if (withTrust / calls < 0.5) warnings.push('trust map rarely reported (strongly recommended)');
}
// notebook
const notes = file.replace(/\.js$/, '.notes.md');
if (!fs.existsSync(notes)) problems.push(`missing coach's notebook ${notes}`);
else {
  const nb = parseNotebook(fs.readFileSync(notes, 'utf8'));
  if (!nb.observed) problems.push('notebook needs a "## Observed" section');
  if (!nb.hypothesis) problems.push('notebook needs a "## Hypothesis" section');
  if (!nb.claims.length) problems.push('notebook needs a "## Changes" section with "- " bullets');
  const prev = m && +m[1] > 1 ? file.replace(/v\d+\.js$/, `v${+m[1] - 1}.js`) : null;
  const ops = lineDiff(prev && fs.existsSync(prev) ? fs.readFileSync(prev, 'utf8') : '', src);
  for (const c of checkClaims(nb.claims, ops)) console.log(`claim ${c.status === 'verified' ? '✓ verified  ' : '⚠ NOT FOUND'}: ${c.text}`);
}
for (const w of warnings) console.log('warning: ' + w);
if (problems.length) { for (const p of problems) console.log('PROBLEM: ' + p); process.exit(1); }
console.log('OK — ready to add to a generation (add it to scripts/schedule.json and run node scripts/bake.mjs).');
