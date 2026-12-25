# Levels

Owner request: instead of only comparing how little force was needed, give the game levels and something competitive
(see `DECISIONS.md`, "Levels and campaign"). Free play is level 0 and unchanged. There are 12 levels in 4 chapters of 3.
No server, no accounts, no leaderboard: competition is stars, par scores, a campaign and a challenge link per level.

Code: `src/game/levels.ts` (the data and the API documented at its top), `src/game/progress.ts` (stars, unlocks, storage),
`src/game/round.ts` (rules enforcement), `src/game/record.ts` and `src/game/challenge.ts` (the level travels in records and links),
`src/sim/sim.ts` (`Scenario`). Validation: `scripts/balance-levels.ts` with `scripts/levels-lib.ts`.

## What a level is

`Level` = id, chapter, title, brief (one deadpan line), seed, command `[vx, vy, wz]`, friction multiplier, allowed items,
`maxActions` (1..3), `seconds`, `par {two, three}` and an unlock rule. The seed is fixed, so every player gets the same
robot and a score on level 7 is comparable. A level only turns knobs of the same honest physics; nothing is scripted.

* **Command:** forward m/s, sideways m/s, turning rad/s, given to the walking policy. Trained range vx -0.5..1.0,
  vy -0.5..0.5, wz -1..1. Standing still is the command `[0, 0, 0]` (the policy then also stops its gait clock).
* **Friction:** multiplier on the sliding friction of the feet (0.6 in the model). The feet's geoms have a higher priority
  than the floor, so they decide the contact; the sim scales them (and the floor) in `reset`. Measured with no
  intervention for 23 s (robot stays up): multiplier 0.5 at 0.6 m/s 6/6 seeds; 0.4 at 0.3 m/s 20/20; 0.3 at 0.9 m/s 20/20 and
  standing 20/20 (0.6 m/s 6/6); 0.25 at 0.3 m/s 18/20; 0.2 and 0.15 at 0.6 m/s 0/20 (the policy slips and falls by itself).
  The lowest friction used by a level is 0.5 (levels 4 and 11, both 20/20 alone on 20 seeds).
* **Items and actions:** `Round.schedule` refuses an item the level does not allow and any action beyond `maxActions` or
  after `seconds`. The robot wins if it is still up 3 s after the last action (or after `seconds`), as in free play.
* **Time:** the interventions must be made within `seconds`; levels 11 and 12 use 10 s instead of 20 s.

## Stars, par, unlocks

* 1 star: the robot fell within the rules (at least one action, at most `maxActions`).
* 2 stars: impulse at or below `par.two`. 3 stars: at or below `par.three`. Compared on the 0.1 N·s grid the screen shows.
* A push costs its real impulse (force x time), an item a fixed price (14 to 24 N·s, see `BALANCE.md`), so the cheapest
  possible win is about 14 N·s and a 3-star par is nearly always "win with one cheap item". Par values are set from the
  look-ahead bot: `par.three` about the bot's median (never below what the items can cost), `par.two` about twice that.
* A level opens when the previous one has at least one star. The first level of chapter 2, 3, 4 also needs 4, 10, 17 total
  stars (9, 18, 27 are available before them). 36 stars is the maximum.

## The levels

(Par = 3 stars / 2 stars, in N·s. Friction 1 is the normal floor.)

| # | Chapter | Title | Command | Friction | Items | Actions | Time | Par | Brief |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Calibration | First contact | 0.6, 0, 0 | 1 | all nine | 3 | 20 s | 16 / 32 | Subject walks at a normal pace. Any method is permitted. |
| 2 | Calibration | Direct contact | 0.6, 0, 0 | 1 | push | 3 | 20 s | 30 / 60 | Only pushes are available. Aim before applying force. |
| 3 | Calibration | Weather event | 0.6, 0, 0 | 1 | wind | 3 | 20 s | 20 / 40 | Only wind is available. The subject weighs 35 kg. |
| 4 | Surfaces | Polished floor | 0.6, 0, 0 | 0.5 | all nine | 3 | 20 s | 14 / 28 | The floor has been polished. The subject has not been informed. |
| 5 | Surfaces | Brisk pace | 0.9, 0, 0 | 1 | all nine | 3 | 20 s | 16 / 32 | Subject walks at 0.9 m/s. Timing is now relevant. |
| 6 | Surfaces | Hands off | 0.6, 0, 0 | 1 | all but push | 3 | 20 s | 18 / 36 | Direct contact is not permitted. Use the equipment. |
| 7 | Procedure | Lateral movement | 0, 0.4, 0 | 1 | all nine | 2 | 20 s | 16 / 32 | Subject moves sideways. Two interventions are authorised. |
| 8 | Procedure | Circular course | 0.3, 0, 0.6 | 1 | ball, cake, fish, pan | 3 | 20 s | 16 / 32 | Subject walks in a circle. Thrown objects only. |
| 9 | Procedure | Stationary subject | 0, 0, 0 | 1 | all nine | 2 | 20 s | 20 / 40 | Subject is not walking. This is not easier. |
| 10 | Review | Single attempt | 0.6, 0, 0 | 1 | all nine | 1 | 20 s | 14 / 20 | One intervention. Nothing is retried. |
| 11 | Review | Wet floor | 0.8, 0, 0 | 0.5 | all but push | 2 | 10 s | 16 / 32 | Slippery floor, brisk pace, ten seconds, two interventions. |
| 12 | Review | Final assessment | 0.6, 0, 0 | 1 | wind, banana, ice, ball, cake, fish | 1 | 10 s | 16 / 20 | One intervention, ten seconds. No contact, no vacuum, no pan. |

Chapter gates: Surfaces 4 stars, Procedure 10, Review 17.

## Validation (bots, real simulation)

`LEVELS=1,2 N_SEEDS=20 N_RANDOM=40 N_GREEDY=20 N_FIXED=5 npx vite-node scripts/balance-levels.ts` (env: `M` candidates per
item, `K` moments scouted on one-action levels). Three players, all through the real `Round` rules of the level:

* **Alone:** no intervention at all, 20 seeds, full level length plus the settle time: the robot must stay up (>= 95%).
* **Bot (look-ahead):** at each of its decisions it tries about 64 random uses of the allowed items on a snapshot of the sim,
  plays 3 s ahead and takes the cheapest that topples the robot (else the most destabilising). On a one-action level it
  scouts 4 random moments first and takes the best (moment, use) pair. 20 rounds on different seeds, plus 5 to 10 rounds on
  the level's own seed. It sees the future, so it is an optimistic player. Must win >= 95%.
* **Random:** a random allowed item at 1 to 3 random moments, random aim, 40 rounds. A weak player, not a human.

| Level | Alone stays up | Bot falls the robot | Bot score p25 / median / p75 (N·s) | Bot on the level's own seed | Bot stars 1/2/3 (of 20) | Random falls it (of 40) | Random stars 1/2/3 |
|---|---|---|---|---|---|---|---|
| 1 First contact | 20/20 | 20/20 | 14.0 / 16.0 / 18.0 | 5/5 fell, median 16.0, min 14.0 | 0/6/14 | 23 | 16/6/1 |
| 2 Direct contact | 20/20 | 20/20 | 26.8 / 30.0 / 34.8 | 5/5 fell, median 28.0, min 14.9 | 0/10/10 | 35 | 28/7/0 |
| 3 Weather event | 20/20 | 20/20 | 20.0 / 20.0 / 40.0 | 5/5 fell, median 20.0, min 20.0 | 0/5/15 | 24 | 7/7/10 |
| 4 Polished floor | 20/20 | 20/20 | 14.0 / 14.0 / 14.0 | 5/5 fell, median 14.0, min 14.0 | 0/3/17 | 32 | 19/13/0 |
| 5 Brisk pace | 20/20 | 20/20 | 14.0 / 16.0 / 28.0 | 10/10 fell, median 16.0, min 14.0 | 3/4/13 | 17 | 12/4/1 |
| 6 Hands off | 20/20 | 20/20 | 16.0 / 18.0 / 30.0 | 10/10 fell, median 17.0, min 14.0 | 1/7/12 | 16 | 7/7/2 |
| 7 Lateral movement | 20/20 | 20/20 | 16.0 / 16.0 / 20.0 | 5/5 fell, median 14.0, min 14.0 | 0/7/13 | 16 | 13/3/0 |
| 8 Circular course | 20/20 | 20/20 | 14.0 / 16.0 / 28.0 | 5/5 fell, median 16.0, min 14.0 | 2/6/12 | 12 | 6/2/4 |
| 9 Stationary subject | 20/20 | 20/20 | 16.0 / 16.0 / 20.0 | 5/5 fell, median 28.0, min 16.0 | 1/3/16 | 12 | 8/1/3 |
| 10 Single attempt | 20/20 | 20/20 | 14.0 / 14.0 / 14.0 | 5/5 fell, median 14.0, min 14.0 | 0/1/19 | 9 | 4/5/0 |
| 11 Wet floor | 20/20 | 20/20 | 14.0 / 14.0 / 28.0 | 5/5 fell, median 16.0, min 14.0 | 0/8/12 | 21 | 8/8/5 |
| 12 Final assessment | 20/20 | 20/20 | 16.0 / 16.0 / 16.0 | 5/5 fell, median 16.0, min 16.0 | 0/1/19 | 5 | 1/4/0 |

Reading the table:

* (a) Every level is unwalkable-safe: 20/20 seeds stay up with no intervention (also checked in `tests/levels-round.test.ts`
  on each level's own seed). (b) The bot wins 20/20 on every level and on every level's own seed. (c) The bot's best result is
  at or below `par.three` on every level, and `par.three` is its median or a little above (the item prices have a floor of
  14 N·s, so one-action levels cannot go lower). `par.two` is about twice `par.three`.
* The bot gets 3 stars in 50 to 95% of its rounds, the random player 3 stars in 0 to 25% and 1 or more stars in 13 to 88%. Random play
  usually gets a star in chapter 1 and on the polished floor (levels 1 to 4: 58 to 88% fall); from level 5 on it mostly does not
  (12 to 53%, and 5 of 40 on the final level). That is the difficulty curve; the bot is not a human (it sees 3 s
  ahead), so a good human sits between the two columns.
* Level 9 (standing still) is the hardest instance of its scenario: the bot's median on the level's own seed is 28 N·s against
  16 over other seeds, so its par (20 / 40) sits between the two.
* The bot's search budget matters: with about 36 trials per decision instead of 64 the medians were higher (level 9: 28 instead
  of 16, level 2: 56 instead of 30). Par values were set with 64.
* Not covered: real human play. Per-level playtests by hand would refine `par.two` and `par.three`.

## Changing a level

Edit `src/game/levels.ts`. If the seed, command, friction, items, actions or time change, regenerate the replay fixture
(`npx vite-node scripts/make-replay-fixture.ts`; its fingerprint covers `levelPhysics()`), re-run `scripts/balance-levels.ts`
for that level and update the `par` values and this file. Changing only texts or par values needs neither.
