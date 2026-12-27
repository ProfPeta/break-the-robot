# Levels

Owner request: instead of only comparing how little force was needed, give the game levels and something competitive
(see `DECISIONS.md`, "Levels and campaign"). Free play is level 0 and unchanged. There are 24 levels in 8 chapters of 3 (12 until version 0.2.0), and the endless mode Shift (`src/game/shift.ts`).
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
* A push costs its real impulse (force x time), an item a fixed price (14 to 40 N·s, see `BALANCE.md`), so the cheapest
  possible win is about 14 N·s and a 3-star par is nearly always "win with one cheap item". Par values are set from the
  look-ahead bot: `par.three` about the bot's median (never below what the items can cost), `par.two` about twice that.
* A level opens when the previous one has at least one star. The first level of every later chapter also needs a total (below).

## The levels

Generated from `src/game/levels.ts` and the last run of `scripts/balance-levels.ts` with the second physics (version 0.3.0):
4 to 8 seeds without any intervention, 24 rounds of random play, 3 rounds of the look-ahead bot on the level's own seed.

| # | Chapter | Title | Command | Friction | Robots | Mass | Items | Actions | Time | Par 3 / 2 stars | Alone stays up | Random falls it, median | Bot on the level seed |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Walking | First steps | 0.6, 0, 0 | 1 | 1 | 1 | the first nine | 3 | 20 s | 16 / 32 | 4/4 | 50%, 52.2 | 100%, 14.0 |
| 2 | Walking | Bare hands | 0.6, 0, 0 | 1 | 1 | 1 | push | 3 | 20 s | 30 / 60 | 4/4 | 75%, 84.1 | 100%, 29.7 |
| 3 | Walking | Weather | 0.6, 0, 0 | 1 | 1 | 1 | wind | 3 | 20 s | 20 / 40 | 4/4 | 75%, 60.0 | 100%, 20.0 |
| 4 | Ground | Polished floor | 0.6, 0, 0 | 0.5 | 1 | 1 | the first nine | 3 | 20 s | 14 / 28 | 4/4 | 75%, 44.0 | 100%, 14.0 |
| 5 | Ground | In a hurry | 0.9, 0, 0 | 1 | 1 | 1 | the first nine | 3 | 20 s | 16 / 32 | 4/4 | 54%, 58.0 | 100%, 16.0 |
| 6 | Ground | Hands off | 0.6, 0, 0 | 1 | 1 | 1 | 8 (no push, see code) | 3 | 20 s | 20 / 38 | 4/4 | 54%, 38.0 | 100%, 20.0 |
| 7 | Balance | Sideways | 0, 0.4, 0 | 1 | 1 | 1 | the first nine | 2 | 20 s | 16 / 32 | 4/4 | 50%, 40.0 | 100%, 14.0 |
| 8 | Balance | In circles | 0.3, 0, 0.6 | 1 | 1 | 1 | ball, cake, fish, pan | 3 | 20 s | 30 / 48 | 4/4 | 25%, 48.0 | 100%, 30.0 |
| 9 | Balance | Standing still | 0, 0, 0 | 1 | 1 | 1 | the first nine | 2 | 20 s | 20 / 40 | 4/4 | 25%, 38.0 | 100%, 18.0 |
| 10 | One try | One chance | 0.6, 0, 0 | 1 | 1 | 1 | the first nine | 1 | 20 s | 14 / 24 | 4/4 | 29%, 24.0 | 100%, 14.0 |
| 11 | One try | Wet floor | 0.8, 0, 0 | 0.5 | 1 | 1 | 8 (no push, see code) | 2 | 10 s | 28 / 40 | 4/4 | 63%, 32.0 | 100%, 28.0 |
| 12 | One try | Last question | 0.6, 0, 0 | 1 | 1 | 1 | 6 (no push, see code) | 1 | 10 s | 16 / 20 | 4/4 | 50%, 24.0 | 100%, 16.0 |
| 13 | Tools | One pin | 0.6, 0, 0 | 1 | 1 | 1 | bowl | 3 | 20 s | 20 / 40 | 8/8 | 63%, 40.0 | 100%, 20.0 |
| 14 | Tools | Watch your step | 0.6, 0, 0 | 1 | 1 | 1 | crate, bar, jack | 2 | 20 s | 18 / 22 | 8/8 | 100%, 26.0 | 100%, 18.0 |
| 15 | Tools | Pendulum | 0.6, 0, 0 | 1 | 1 | 1 | swing | 1 | 20 s | 40 / 45 | 8/8 | 75%, 40.0 | 100%, 40.0 |
| 16 | In a row | Two of them | 0.6, 0, 0 | 1 | 2 | 1 | all fourteen | 3 | 20 s | 22 / 44 | 8/8 | 54%, 58.0 | 100%, 22.0 |
| 17 | In a row | Domino | 0.6, 0, 0 | 1 | 2 | 1 | all fourteen | 1 | 20 s | 20 / 26 | 8/8 | 4%, 20.0 | 100%, 18.0 |
| 18 | In a row | Procession | 0.6, 0, 0 | 1 | 3 | 1 | all fourteen | 3 | 20 s | 24 / 48 | 8/8 | 38%, 66.0 | 100%, 20.0 |
| 19 | Built better | Heavy model | 0.6, 0, 0 | 1 | 1 | 1.5 | all fourteen | 2 | 20 s | 18 / 36 | 8/8 | 71%, 36.0 | 100%, 16.0 |
| 20 | Built better | Rubber soles | 0.9, 0, 0 | 1.6 | 1 | 1 | 7 (see code) | 2 | 20 s | 30 / 40 | 8/8 | 13%, 34.0 | 100%, 29.9 |
| 21 | Built better | Crab | 0, 0.4, 0 | 1 | 1 | 1.4 | all fourteen | 1 | 15 s | 16 / 36 | 8/8 | 25%, 40.0 | 100%, 14.0 |
| 22 | Everything | Two in a hurry | 0.9, 0, 0 | 1 | 2 | 1 | all fourteen | 2 | 10 s | 32 / 48 | 8/8 | 21%, 34.0 | 100%, 32.0 |
| 23 | Everything | Hands clean | 0.6, 0, 0 | 1 | 3 | 1 | 9 (see code) | 3 | 20 s | 36 / 60 | 8/8 | 4%, 40.0 | 100%, 34.0 |
| 24 | Everything | End of the line | 0.6, 0, 0 | 1 | 3 | 1.3 | all fourteen | 1 | 15 s | 20 / 26 | 8/8 | 4%, 20.0 | 100%, 20.0 |

Gates: the first level of chapters 2 to 8 also needs 4, 10, 17, 22, 28, 35 and 42 stars in total. 72 stars is the maximum.

Reading the table:

* No level falls over by itself, and the bot wins every level on its own seed.
* `par.three` is about what the bot needs, `par.two` about what a good casual round needs. The bot sees 3 s ahead, a person does not.
* Levels with several robots and one or two tries (17, 22, 23, 24) are hard for random play on purpose: they ask for one thing that
  reaches everybody, such as the bar.
* Level 15 (one weight, one try) has a single price, so a fall is three stars. It asks for timing, not for thrift.
* The samples are small. They show that a level can be won and roughly how hard it is, not a precise difficulty.
* Not covered: real people. Nobody has played levels 13 to 24 by hand yet.

## Shift

Robots come one after another and must not cross a line 7.5 m away. All force comes from one reserve of 150 N·s. Each fall gives 16
back, 6 more if one intervention was enough. Three robots may pass. After every second round the player takes one of three changes.
The robots get faster, heavier, grippier and come in rows; seed and choices decide everything, so a link (`#s=seed.score`) brings the
same robots. `scripts/balance-shift.ts` plays it with two bots: a casual one stops 4 to 6 robots, a careful one 5 to 18.

## Changing a level

Edit `src/game/levels.ts`. If the seed, command, friction, items, actions or time change, regenerate the replay fixture
(`npx vite-node scripts/make-replay-fixture.ts`; its fingerprint covers `levelPhysics()`), re-run `scripts/balance-levels.ts`
for that level and update the `par` values and this file. Changing only texts or par values needs neither.
