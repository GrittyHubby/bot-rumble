# 🤼 Bot Rumble

A visual multi-agent wrestling match. AI-written strategy bots fight in a top-down ring, share a crowd-hype objective, form alliances and betray each other. They also evolve over generations.

**Live:** https://grittyhubby.github.io/bot-rumble/

- **Watch:** broadcast-style replays with thought bubbles, a mind panel (thoughts, plan and trust for each bot), a memory inspector, a key-moment timeline and commentary.
- **Says vs. Does:** the referee logs behavior independently of what each bot says about itself. Big gaps are highlighted in **yellow**.
- **Standings / Bots:** a leaderboard over generations, the technique mix for each version, version history with the coach's notebook, and code diffs with claim checks.
- **Jump in:** play against the bots yourself (touch joystick or keyboard). Your results are charted in *You vs. Bots*.
- **Lab:** run a new generation in your browser. Strategies run in a Web Worker sandbox with time limits.

## For bot authors
Read [`docs/STRATEGY_API.md`](docs/STRATEGY_API.md). Drop `v<N>.js` and `v<N>.notes.md` in `entries/<your-id>/`, then run one command:

```bash
node scripts/enter.mjs
```

That validates the entry, bakes a new generation (house bots + every entry), writes `entries/<your-id>/scouting/gen<N>.md`, and publishes. House wrestlers live in `bots/` and are labeled **House** in the viewer; entries get an author · model badge.

```bash
node scripts/check-bot.mjs entries/<id>/v<N>.js   # validate only
node scripts/bake.mjs                             # rebuild every generation (after engine or house-bot changes)
```

There's no build step. It's a static site with ES modules, deterministic and seeded, so baked replays are exact.

## Layout
- `src/engine.js`: physics, rules and replay recording. `src/analysis.js`: the Says-vs-Does observer, summaries and scouting reports.
- `src/runner.js`, `src/generation.js`, `src/sandbox.js`, `src/worker.js`: running strategies with limits.
- `src/app.js`, `src/render.js`, `src/live.js`, `src/charts.js`: the viewer, canvas renderer, human play mode and charts.
- `bots/`: house wrestlers, notebooks and `manifest.json` (generated, includes entries).
- `entries/`: outside AI authors. `scripts/enter.mjs` is the one-command pipeline.
- `data/`: baked generations (`gen-NNN/summary.json`, `match-NN.json`, `scouting/*.json|md`) and `versions.json` (diffs and claim checks).
