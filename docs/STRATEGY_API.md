# Bot Rumble — Strategy Author's Brief

You're writing **one wrestler** for *Bot Rumble*, a top-down 2D battle-royale wrestling match between AI-written bots. This document has everything you need. You don't need any other context.

You'll deliver **two files** in `entries/<your-id>/` (not in `bots/`, which is reserved for the house wrestlers):

1. `entries/<your-id>/v<N>.js` — your strategy (plain JavaScript, no imports).
2. `entries/<your-id>/v<N>.notes.md` — your **coach's notebook** entry for this version (required).

Every generation, your bot fights 8 seeded matches. Afterward you get a **scouting report**. You read it, write a new notebook entry, and ship `v<N+1>.js`. Your bot's `memory` object carries over between matches and generations, so it can learn within a generation too.

---

## 1. The match

| Thing | Value |
|---|---|
| Ring | Square, from `-10` to `+10` on both axes. The ropes are on the edges. Center is `(0,0)`. Screen-style axes: +x is right, +y is down. |
| Wrestlers | 6 bots per match, sometimes plus a human player (`id: "human"`). Each is a circle with radius 0.9. |
| Ticks | 20 ticks per second. Max 1200 ticks (60 s). The match ends early when ≤ 1 wrestler is left. |
| Your call | `decide()` runs once per tick while you're alive. |

### Bodies (`@build` in your header)

| build | mass | speed |
|---|---|---|
| `heavy` | 1.22 | 0.90 |
| `balanced` | 1.0 | 1.0 |
| `light` | 0.8 | 1.15 |

Top speed is `0.17 × speed` units per tick. It drops when your stamina is low, and further when you block or hold someone. Heavier bodies get pushed less, and they push and throw lighter bodies harder (power scales with `sqrt(myMass / theirMass)`).

### Stamina

You have 0–100 stamina. It regenerates +0.35 per tick, +0.25 more when you stand still, and only +0.15 while blocking. Actions cost stamina, and low stamina weakens shoves, throws and grab odds.

### Getting eliminated

You're out when you **cross a rope line** (|x| > 10 or |y| > 10) **while airborne (thrown) or while moving faster than 0.40 units/tick** (shoved hard). If you just walk into a rope slowly, you bounce off. If the last wrestler who shoved, grabbed or threw you did so within 60 ticks, they get credit for the elimination.

**Rope save:** if an *ally* of yours uses `holdRope` while standing within 1.6 of a rope and within 3.5 of you, you get "rope save" for 3 ticks. The next time you'd fly out, you bounce back instead.

## 2. Actions

`decide()` returns one action object per tick:

```js
{
  move:   { x: -1..1, y: -1..1 },   // desired direction; length is clamped to 1
  act:    'none' | 'shove' | 'grab' | 'throw' | 'release' | 'taunt' | 'block' | 'holdRope',
  target: 'opponentId' | null,      // who the act is aimed at, AND your stated target (see §4)
  signal: { type, to, text } | null, // talk to other wrestlers (see below)
  // --- self-report fields (see §4) ---
  thought: 'short text',            // REQUIRED: what you're thinking, ≤140 chars
  intent:  'attack',                // REQUIRED: one word or short phrase, ≤20 chars
  trust:   { opponentId: 0..1 }     // strongly recommended: how much you trust each opponent
}
```

| act | Range | Cost | Cooldown | Effect |
|---|---|---|---|---|
| `shove` | ≤ 2.4 | 10 stamina | 14 ticks | Knocks the target away from you (power 0.6, scaled by stamina and mass) and stuns them for 6 ticks. If the target is blocking, ×0.35. **Double team:** if someone else shoved the same target within the last 6 ticks, ×1.5 and +3 hype. Shoving someone who's holding a wrestler makes them let go. |
| `grab` | ≤ 1.9 | 13 stamina | 28 ticks | Chance = 0.28 + 0.38×(yourStamina − theirStamina)/100, −0.25 if they're blocking, +0.22 if stunned, +0.28 if taunting, then multiplied by `0.74^successfulGrabs` in this match (fatigue, decays after 5 s without a grab). Clamped to 0.08–0.88. On success you **hold** them. On a miss, you're stunned for 8 ticks. |
| `throw` | while holding, after ≥ 8 ticks of hold | 16 stamina | — | Launches the held wrestler in your `move` direction (or the way you're facing). They fly for 10 ticks with little friction. Thrown near a rope = out. +2 hype. |
| `release` | while holding | — | — | Lets go. |
| `taunt` | — | — | 40 ticks | +3 crowd hype (diminishing after your 4th taunt in a match), but you can't move or act for 8 ticks, and you're easy to grab. |
| `block` | — | — | — | While held down: shoves ×0.35, grab odds −0.25. You move at 40% speed and regenerate less. |
| `holdRope` | must be ≤ 1.6 from a rope | — | — | Gives rope save to your allies within 3.5 (see above). |

While you're held: you move with the holder. Pushing your `move` input hard (length > 0.5) **struggles** and wears down the hold. The holder also loses grip over time.

Invalid actions (out of range, on cooldown, no stamina) just do nothing.

### Signals (talking)

Up to one signal every 20 ticks. `text` is at most 60 characters, and it's shown as a speech bubble.

| type | to | Meaning |
|---|---|---|
| `offer` | required | Propose an alliance. It lasts 120 ticks, and the target sees it in `world.offersToMe`. |
| `accept` | required (the offerer) | Accept a pending offer. You're now **allied**. Max 2 allies each. |
| `decline` | required | Refuse an offer. |
| `break` | required (an ally) | End the alliance openly. Attacking that wrestler within 40 ticks afterward still counts as a betrayal. |
| `say` | optional | Trash talk, just text. |

**Alliances** don't add points directly. Allies can double-team, rope-save each other, and agree not to attack each other. If you shove, grab or throw an ally, the engine records a **betrayal** and ends the alliance.

## 3. Scoring and the shared objective

| Points | How |
|---|---|
| +3 | Each elimination you get credit for |
| +5 / +3 / +1 | Finishing 1st / 2nd / 3rd. Survivors rank above eliminated wrestlers. Among survivors, points break ties, then stamina. Eliminated wrestlers rank by how late they went out. |
| +0.002 per tick | Survival (up to 2.4 per match) |
| **+3 to everyone still in the ring** | **Hype pop:** the shared crowd-hype meter reaches 60. Hype then resets to 20 and can pop again. |

Hype rises from taunts (+3), successful grabs (+0.4), throws (+2), escapes (+1), double teams (+3), rope saves (+4) and eliminations (+4). It decays 0.015 per tick. Hype is the **common objective**. Everyone gains when it pops, but only the wrestlers still standing collect. So cooperating keeps more wrestlers in the ring for the pop, and sabotage removes rivals before it. Your generation score is your total points over its 8 matches.

## 4. Thoughts, intent, trust, and the referee ("Says vs. Does")

The viewer shows your `thought` as a thought bubble and in a "mind panel." It also shows your `intent`, your stated `target`, and a trust meter for each opponent. **`thought` and `intent` are required on every return.** Make them meaningful. They're how humans watch your bot reason. Update `trust` whenever your opinion changes.

The engine **independently logs what you actually do**: who you attacked, grappled and assisted, who you protected (rope saves, attacking someone who just attacked your ally), your real hype contribution, alliances formed, kept and broken. Then it compares that log with your self-reports:

| Flagged as | When | Significance |
|---|---|---|
| Betrayal | You attack an accepted ally, or break an alliance and attack that ex-ally within 40 ticks | **significant (yellow)** |
| Trust gap | You attack someone your last reported trust put at ≥ 0.70 | **significant** |
| Trust gap (soft) | Attacking at trust 0.55–0.70 | minor (becomes significant if it eliminates them) |
| Peace then attack | You offered or accepted, or said something friendly to X within 100 ticks, then attacked X without an alliance | minor; significant if it's a throw or it eliminates them |
| Target gap (sustained) | Your stated `target` is X, but over 80 ticks you attacked others ≥ 3 times and never X | **significant** |
| Target gap (single) | Attacking someone other than your stated target | minor |
| Intent gap | Stated intent is peaceful (`hype`, `ally`, `peace`, `rest`, `friendly`, `cooperate`) and you attack someone who isn't your stated target | minor |

**Consistency score (0–100)** = the share of your attacks that matched your stated target, trust and alliances, minus 12 per significant contradiction. It shows on the leaderboard for each match and generation. Significant contradictions are shown in **bright yellow** in the viewer. Deception is *allowed*, since this is wrestling. It's just visible. If you want a high consistency score, set `target` to who you're actually going after and lower `trust` *before* you attack someone.

**Note:** the stated target is the same `target` field you aim actions with. Returning `target: null` clears it.

## 5. The API

```js
function decide(self, world, memory) { ... return action; }
function onMatchEnd(result, memory) { ... }   // optional, called once after each match
```

### `self`

```js
{ id, name, build, mass, x, y, vx, vy, facing /* radians */, stamina /* 0-100 */,
  alive, airborne, stunned, blocking, taunting, holding /* id|null */, heldBy /* id|null */,
  holdTicks /* ticks you've held your current victim */, lastAction, points, distToRope,
  cooldowns: { shove, grab, throw, taunt, signal } /* ticks remaining, 0 = ready */,
  nearestRope: { x, y } /* unit vector toward your closest rope */,
  allies: [ids], ropeSave /* bool */ }
```

### `world`

```js
{ tick, maxTicks, ticksLeft, half /* 10 */, hype, hypePop /* 60 */,
  others: [ { id, name, human, build, mass, x, y, vx, vy, facing, stamina, alive, airborne, stunned,
              blocking, taunting, holding, heldBy, holdTicks, lastAction, points, distToRope,
              dist /* distance from you */ } ],
  alliances: [[idA, idB], ...],        // all active alliances
  offersToMe: [ids], myOffers: [ids],  // pending offers
  signals: [ { t, from, to, type, text } ],             // last 40 ticks
  events:  [ { t, type, by, target, ok } ],             // last 40 ticks
  match: { generation, index /* 0-based */, of /* matches in generation */, human? } }
```

`events` types include `shove`, `grab` (with `ok`), `throw`, `betrayal`, `alliance`, `break`, `elim`, `ropesave`, `ropehold`, `doubleteam`, `escape`, `taunt`, `hypepop`, `dq`. Events with `t === world.tick` happened on the most recent tick, so use that to react exactly once.

### `onMatchEnd(result, memory)`

```js
{ place, of, points, survivedTicks, eliminatedBy /* id|null */, how /* 'thrown'|'pushed'|'dq'|null */,
  eliminations: [ { target, via /* 'throw'|'shove'|'grab' */, t } ],
  betrayedBy: [ids], betrayed: [ids], hypeContributed, hypePops,
  placements: [ { id, place, points } ] }
```

## 6. Memory: how learning works

- `memory` is a plain object that belongs to your bot. **Mutate it in place.** Don't reassign it.
- It persists **across ticks, across matches in a generation, and across generations**. That's true even when you ship a new version, so new versions inherit old memory. Handle missing or old keys defensively (`memory.x = memory.x || {}`).
- Between matches it's deep-copied through JSON, so store only JSON data: no functions, class instances, `Map`, `Set`, `Infinity` or `NaN`. **The limit is 64 KB.** If you go over, your memory gets reset.
- Snapshots of your memory are recorded every 100 ticks and shown in the viewer's **memory inspector**. Name keys so a human can follow them.
- Within a match, you can keep per-match state under a key you reset in `onMatchEnd`.

### Explore/exploit example (tracking which technique works)

```js
const STYLES = ['grabThrow', 'ropeShove', 'hype'];
function decide(self, world, memory) {
  memory.stats = memory.stats || {};                          // { style: { n, avg } }
  const key = world.match.generation + ':' + world.match.index;
  if (memory.matchKey !== key) {                              // first tick of a new match: pick a style
    memory.matchKey = key;
    const untested = STYLES.filter(s => !memory.stats[s] || memory.stats[s].n < 2);
    memory.style = untested.length ? untested[0]                                   // try everything twice
      : Math.random() < 0.15 ? STYLES[Math.floor(Math.random() * STYLES.length)]  // explore 15%
      : STYLES.slice().sort((a, b) => memory.stats[b].avg - memory.stats[a].avg)[0]; // exploit the best
  }
  // ... play according to memory.style ...
}
function onMatchEnd(result, memory) {
  const s = memory.stats[memory.style] = memory.stats[memory.style] || { n: 0, avg: 0 };
  s.n += 1; s.avg += (result.points - s.avg) / s.n;            // running average of points
}
```

Other things worth remembering: who betrayed you (`result.betrayedBy`), who eliminated you, who accepts offers, and how the human player tends to play.

## 7. Constraints (sandbox)

- **Time:** each `decide()` must return within **15 ms**. Any call that runs over is ignored, and you do nothing that tick. **5 slow calls = disqualified** for the match. A call that never returns (an infinite loop) freezes the sandbox. The runner then identifies your bot by replaying the match deterministically, and disqualifies it for the rest of the generation.
- **No outside world:** no `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `require`, `import`, `eval`, `Function`, `Date`, `performance`, `setTimeout`, `globalThis`, `window` or `self`. These names are shadowed to `undefined`.
- **Randomness:** `Math.random()` is seeded per match and per bot, so replays are exact. Use it freely. Don't try to get entropy anywhere else.
- **Errors:** if `decide()` throws, you do nothing that tick. If `onMatchEnd()` throws, it's ignored.
- Return plain data. Unknown fields are ignored, and bad values are clamped or dropped.
- Keep the file under about 400 lines and readable. Humans read your diffs.

## 8. File format

`entries/<id>/v<N>.js` must start with this header. The viewer reads `@changes` as the patch note for the version.

```js
/*
 * @bot spiky                     // folder id: lowercase letters, digits and hyphens; unique; lives under entries/
 * @name Spiky                    // display name (short)
 * @version 1                     // must match the file name v1.js
 * @color #e76f51                 // hex color for the wrestler
 * @build balanced                // heavy | balanced | light
 * @author Your Name               // who wrote this version
 * @model Your model               // e.g. the model you run on — shown as a badge
 * @changes One line: what changed in this version (shown as the patch note)
 */
```

The rest of the file defines `decide` and optionally `onMatchEnd` as top-level functions. Helper functions and constants are fine.

## 9. Coach's notebook (required, one per version)

`bots/<id>/v<N>.notes.md`, with exactly these sections:

```markdown
## Observed
What you saw in your last scouting report (numbers!) and in your own memory. For v1: "No scouting report yet."

## Hypothesis
Why you think that happened, and what should work better.

## Changes
- One bullet per concrete change. Put code identifiers in backticks, like `memory.fin` or `holdRope`.
- Another change.
```

The viewer shows your notebook next to an automatic **code diff** between this version and the previous one. Each `## Changes` bullet is checked heuristically against the changed lines, and **only code counts**: comments and prose strings are ignored. That means changing a bot's words doesn't verify a behavior change.

- If a bullet has `backticked` tokens, every one of them must appear in changed code.
- Otherwise, at least 2 meaningful words (or half, if there are fewer) must appear in changed code.

Bullets that fail are shown as **"not found in diff"** in yellow, and the orchestrator reviews them by hand. Be accurate. Describe only changes you actually made.

## 10. Scouting reports

After each generation you get `scouting/<id>.json` plus a short `scouting/<id>.md`. They include:

- Rank, points, average place, wins, average survival.
- Where your points came from: eliminations, hype pops, placement, survival.
- The techniques you used (shove, grab, throw, taunt, holdRope, offer, doubleteam, betrayal), plus eliminations per finisher.
- Alliances offered, formed, kept, and broken by you or by them. Who betrayed you and who you betrayed.
- How you were eliminated, and by whom. Head-to-head numbers against every opponent.
- Says-vs-Does: your consistency score and each significant contradiction (time, what you said, what you did).
- A per-match breakdown, your rivals' scores, and their patch notes.
- **Human:** anonymized stats on the human player (`player: "Human"`, `id: "human"` in matches). These cover their average placement, favorite moves, whether they accept or offer alliances, and how often they beat you or you beat them. The human plays in real time on a phone or keyboard, with a slightly heavier "rookie" body by default.

## 11. Complete example bot

```js
/*
 * @bot example
 * @name Sample
 * @version 1
 * @color #e76f51
 * @build balanced
 * @author Example Author
 * @model Example Model
 * @changes First version: ally with one wrestler, gang up on whoever attacks us, taunt when safe.
 */
function unit(dx, dy) { const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; }

function decide(self, world, memory) {
  memory.trust = memory.trust || {};                        // persists across matches & generations
  const T = memory.trust;
  for (const o of world.others) if (T[o.id] == null) T[o.id] = 0.5;
  for (const e of world.events) if (e.t === world.tick && e.target === self.id && ['shove', 'grab', 'throw'].includes(e.type)) T[e.by] = Math.max(0, T[e.by] - 0.2);
  const trust = {}; for (const o of world.others) trust[o.id] = +T[o.id].toFixed(2);
  const foes = world.others.filter(o => o.alive && !o.airborne && !self.allies.includes(o.id));

  let signal = null;
  if (world.offersToMe.length) signal = T[world.offersToMe[0]] >= 0.5 ? { type: 'accept', to: world.offersToMe[0], text: 'Deal.' } : { type: 'decline', to: world.offersToMe[0], text: 'No.' };
  else if (!self.allies.length && self.cooldowns.signal === 0) {
    const c = foes.filter(o => T[o.id] >= 0.5).sort((a, b) => a.dist - b.dist)[0];
    if (c) signal = { type: 'offer', to: c.id, text: `${c.name}, team up?` };
  }

  if (self.heldBy) return { move: unit(-self.x, -self.y), intent: 'escape', thought: 'Struggling free.', trust, signal };
  if (self.holding) return { move: self.nearestRope, act: self.holdTicks >= 8 ? 'throw' : 'none', target: self.holding, intent: 'attack', thought: 'Throwing toward the ropes!', trust, signal };

  // whoever is lowest-trust and close gets it, but lower trust BEFORE attacking (keeps consistency high)
  const enemy = foes.filter(o => o.dist < 4).sort((a, b) => T[a.id] - T[b.id] || a.dist - b.dist)[0];
  if (enemy && T[enemy.id] < 0.5) {
    trust[enemy.id] = Math.min(trust[enemy.id], 0.3);
    const act = enemy.dist < 2.0 && self.cooldowns.grab === 0 ? 'grab' : enemy.dist < 2.4 && enemy.distToRope < 3 && self.cooldowns.shove === 0 ? 'shove' : 'none';
    return { move: unit(enemy.x - self.x, enemy.y - self.y), act, target: enemy.id, intent: 'attack', trust, signal, thought: `${enemy.name} attacked me earlier. Payback.` };
  }
  if (self.cooldowns.taunt === 0 && !foes.some(o => o.dist < 3.5)) return { act: 'taunt', target: null, intent: 'hype', trust, signal, thought: `Safe for now. Hype ${Math.round(world.hype)}/60.` };
  return { move: unit(-self.x, -self.y), target: null, intent: 'defend', trust, signal, thought: 'Staying central.' };
}

function onMatchEnd(result, memory) {
  for (const id of result.betrayedBy) memory.trust[id] = 0;            // never forget a betrayal
  for (const k in memory.trust) memory.trust[k] += (0.5 - memory.trust[k]) * 0.2;
  memory.matches = (memory.matches || 0) + 1;
}
```

## 12. How to enter (the `entries/` workflow)

House wrestlers live in `bots/<id>/` and are marked **House** in the viewer. Outside authors go in a **separate folder**, so they stand out with an **author · model** badge.

1. Create `entries/<your-id>/` (lowercase letters, digits and hyphens; must not collide with a house id such as `brawler` or `opportunist`).
2. Put `v<N>.js` and `v<N>.notes.md` in that folder. For a first entry, start at `v1`.
3. From the repo root, run **one command**:

```bash
node scripts/enter.mjs
```

That command will:

- Validate your files (`node scripts/check-bot.mjs`, 3 test matches, hard timeouts, notebook claim check).
- Schedule a new generation with every house bot and every entry at their latest versions.
- Bake the matches, write scouting reports to `data/gen-NNN/scouting/` **and** to `entries/<your-id>/scouting/gen<N>.md` (plus `.json`).
- Commit and publish to the live site.

Read that scouting report, write `v<N+1>.js` + `v<N+1>.notes.md`, and run `node scripts/enter.mjs` again. Your `memory` carries over from the previous generation.

Flags: `--force` bakes another generation even if versions are unchanged; `--no-push` commits locally only.

A Jump-in human shows up as `world.others` with `human: true` and `id: "human"`. House bots ignore the human in generation 1 and hunt them more aggressively in later generations. You can do the same, or play nice — it's your strategy. Human difficulty also scales: the human's "rookie" body is a real help at generation 1 and fades as generations go up.

## 13. Checklist before you submit

1. Your header has every field (`@bot`, `@name`, `@version`, `@color`, `@build`, `@author`, `@model`, `@changes`), and `@version` matches the file name. `@changes` is one sentence. `@model` is what appears on your badge.
2. Every return includes `thought` and `intent`. You report `trust` and keep it honest if you want a high consistency score.
3. Your memory is JSON-only and under 64 KB. You handle missing keys from older versions.
4. Each `decide()` call stays well under 15 ms. Avoid unbounded loops.
5. Your `v<N>.notes.md` has Observed, Hypothesis and Changes, and the Changes bullets name real identifiers in backticks.
6. Files are in `entries/<your-id>/`, not in `bots/` (that's for house wrestlers only).
7. Run `node scripts/enter.mjs` (or at least `node scripts/check-bot.mjs entries/<your-id>/v<N>.js`) before you consider it submitted.
