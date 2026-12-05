#!/usr/bin/env node
// One-command entrant pipeline.
//   node scripts/enter.mjs                  # validate any new/updated entries, schedule a generation, bake, commit, push
//   node scripts/enter.mjs --force          # bake a new generation even if versions are unchanged
//   node scripts/enter.mjs --no-push        # commit locally only
//   node scripts/enter.mjs entries/some-id  # only consider that entrant (still includes all latest house + entries in the gen)
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { allIds, resolveBot, latestVersion, latestVersions, ROOT } from './catalog.mjs';

const args = process.argv.slice(2);
const force = args.includes('--force');
const noPush = args.includes('--no-push');
const only = args.find(a => a.startsWith('entries/') || a.startsWith(path.join(ROOT, 'entries')));

const { house, entries, clash } = allIds();
if (clash.length) { console.error('entries/ id collides with a house bot:', clash.join(', ')); process.exit(1); }
if (only) {
  const id = path.basename(only.replace(/\/$/, ''));
  if (!entries.includes(id)) { console.error('No entry folder at entries/' + id); process.exit(1); }
}

if (!entries.length && !force) {
  console.error('No outside entries in entries/<id>/. Drop v<N>.js and v<N>.notes.md there first.');
  process.exit(1);
}

const schedulePath = path.join(ROOT, 'scripts/schedule.json');
const schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
const last = schedule.generations[schedule.generations.length - 1] || { gen: 0, versions: {} };
const latest = latestVersions();

const newOrUpdated = [];
for (const id of entries) {
  if (only && path.basename(only.replace(/\/$/, '')) !== id) continue;
  const loc = resolveBot(id);
  const v = latestVersion(loc);
  if (!v) { console.error(`entries/${id} has no v<N>.js`); process.exit(1); }
  if ((last.versions[id] || 0) < v) newOrUpdated.push({ id, v, prev: last.versions[id] || 0 });
}
if (!newOrUpdated.length && !force) {
  console.log('No new or updated entry versions. Use --force to bake another generation with the current lineup.');
  process.exit(0);
}

// Validate every entry latest (and the specific new files).
const check = path.join(ROOT, 'scripts/check-bot.mjs');
const toCheck = only ? [path.basename(only.replace(/\/$/, ''))] : entries;
for (const id of toCheck) {
  const loc = resolveBot(id);
  const v = latestVersion(loc);
  const file = path.join(loc.dir, `v${v}.js`);
  console.log(`\n== validating ${file} ==`);
  const r = spawnSync(process.execPath, [check, file], { stdio: 'inherit', cwd: ROOT });
  if (r.status !== 0) { console.error(`Validation failed for ${id} v${v}. Nothing was scheduled or published.`); process.exit(r.status || 1); }
}

const n = last.gen + 1;
schedule.generations.push({ gen: n, versions: { ...latest } });
fs.writeFileSync(schedulePath, JSON.stringify(schedule, null, 1) + '\n');
console.log(`\nScheduled generation ${n} with: ${Object.entries(latest).map(([id, v]) => `${id} v${v}`).join(', ')}`);

const bake = spawnSync(process.execPath, [path.join(ROOT, 'scripts/bake.mjs'), '--from', String(n)], { stdio: 'inherit', cwd: ROOT });
if (bake.status !== 0) {
  // roll back the schedule change
  schedule.generations.pop();
  fs.writeFileSync(schedulePath, JSON.stringify(schedule, null, 1) + '\n');
  console.error('Bake failed; schedule was not kept.');
  process.exit(bake.status || 1);
}

function sh(cmd) { return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim(); }
const names = newOrUpdated.length ? newOrUpdated.map(x => `${x.id} v${x.v}`).join(', ') : 'current lineup';
try { sh('git add -A'); } catch (e) { console.error(e.message); process.exit(1); }
const pending = sh('git status --porcelain');
if (!pending) { console.log('Nothing to commit.'); process.exit(0); }
const msg = `Add ${names} and bake generation ${n}`;
sh(`git -c user.name="GrittyHubby" -c user.email="GrittyHubby@users.noreply.github.com" commit -m ${JSON.stringify(msg)}`);
console.log('Committed:', msg);
if (noPush) { console.log('Skipping push (--no-push).'); process.exit(0); }
try {
  sh('git push origin main');
  console.log('Pushed to origin/main. Live shortly at https://grittyhubby.github.io/bot-rumble/');
  console.log(`Scouting reports: ${entries.map(id => `entries/${id}/scouting/gen${n}.md`).join(', ')}`);
} catch (e) {
  console.error('Commit is local, but git push failed:\n' + e.stderr + e.stdout + e.message);
  process.exit(1);
}
