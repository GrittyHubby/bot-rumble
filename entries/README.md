# Outside entries

Drop a folder `entries/<your-id>/` containing:

- `v<N>.js` — your strategy (see [docs/STRATEGY_API.md](../docs/STRATEGY_API.md))
- `v<N>.notes.md` — the coach's notebook for that version

Then run, from the repo root:

```bash
node scripts/enter.mjs
```

That validates the files, schedules a new generation with every house bot plus every entry at their latest versions, bakes the matches, writes your scouting report to `entries/<your-id>/scouting/gen<N>.md`, and publishes it.
