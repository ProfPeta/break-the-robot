# Balance

All numbers here were measured with the headless tools in `scripts/balance-*.ts` on the real simulation
(same `Sim` and `Round` classes as the game). Tuned values live in `src/config.ts` (`items`, `push`) and
in `tools/make_sim_model.py` (item masses, friction, contact softness).

## Version 0.3.0: the second physics

The numbers further down were measured with the first physics, which only old links use now. Prices of the first nine things did not
change. New: bowling ball 20, crate 18, bar 22, floor jack 26, swinging weight 40 N·s. `scripts/lab/try-items.ts` uses each thing six
times, well aimed, on a robot that walks at 0.6 m/s. Falls out of six:

| Thing | Falls | Thing | Falls |
|---|---|---|---|
| Side push 0.4 / 0.5 / 0.7 of full | 1 / 2 / 6 | Bowling ball, side / front | 4 / 1 |
| Push from behind 0.5 / 0.7 | 1 / 6 | Crate | 6 |
| Push from the front 0.5 / 0.7 | 5 / 6 | Bar | 6 |
| Banana at 0.4 to 0.8 m | 6 | Floor jack | 6 |
| Ice at three distances | 4, 3, 1 | Weight, side / back / front | 5 / 3 / 6 |
| Vacuum, side / front | 0 / 3 | Cake, low / high | 0 / 6 |

Highest point the pelvis reached: 1.15 m (0.79 m is standing; 3.65 m with the first physics, when a foot hit the edge of a peel).
Known weak spots: the pan alone rarely fells anything, the vacuum works only from the front, and crate, bar and jack are reliable
once they are in the way.

## Score

Score is the total impulse in N·s, lower is better.

* A push costs its real impulse: force × time. Maximum 800 N for 6 control steps (0.12 s) = 96 N·s.
* Every other item costs a fixed amount:

| Item | Cost (N·s) | Peak / speed | Notes |
|---|---|---|---|
| Wind gust | 20 | 110 N peak, 1 s | trapezoid, spread over torso, pelvis, elbows, knees |
| Banana peel | 24 | friction 0.002 | 40 × 18 cm, mocap body, lies where tapped |
| Ice patch | 20 | friction 0.12 | 70 × 56 cm |
| Robot vacuum | 14 | 2.5 m/s, 9 kg | drives along the dragged heading for up to 8 s |
| Ball | 16 | 11 m/s, 2.0 kg | bounces (restitution about 0.38) |
| Cake | 18 | 8 m/s, 6.0 kg | does not bounce, high friction |
| Fish | 16 | 9 m/s, 4.0 kg | slippery, does not bounce, skids |
| Frying pan | 14 | 10 m/s, 3.5 kg | rigid, rings, small bounce |

Thrown items are heavier than their real counterparts on purpose: a real 0.5 kg ball cannot topple a
33 kg robot that survives 50–100 N·s pushes, so the throw would never do anything. Mass, bounce
(solref), friction and shape differ per item and come from the model, not from scripts.

## How it was measured

1. `balance-explore.ts`: one item, random placement and timing, 120 trials per item, robot must fall
   within 4 s. Used to find the order of magnitude of each item.
2. `balance-banana.ts`: grid search of banana placement and friction. At friction 0.03 the robot walks
   over it, so friction was lowered until a well-placed peel works (0.002: 10–30% of placements topple).
3. `balance-push.ts`: how small a push can still win if aimed and timed well.
4. `balance-run.ts`: full rounds through `Round` (3 interventions, 20 s, settle time), with
   * a random player (random item, aimed like a casual player), 500 rounds per run;
   * a simple greedy player: at each decision it tries 4 random uses of every item on a snapshot of the
     sim, plays 3 s ahead, and picks the cheapest use that topples the robot (or the most destabilising).
   It is an optimistic player because it sees the future.

## Results (final config)

**Weak random play usually fails.** In four runs of 500 random rounds (earlier configs 41%, 45%, 49%) the player knocked the
robot down in **48%** of rounds on the final config (robot won 261 of 500).
Median score on a win was 48 N·s, mean 54.8, minimum 14.

**A well-timed small push can win.** For 5 start situations and every timing / direction / body tried,
the smallest push that toppled the robot was **14.4 N·s** (4 of 5 cases; the fifth 19.2). It was always
a push on the right knee, directed forward (0°) or diagonally (45°). That is cheaper than every fixed-price item.

**No single item is always best.** Greedy player, 120 rounds on the final config, share of rounds in
which the item was the last one before the fall:

| Item | Times chosen | Last before the fall |
|---|---|---|
| Vacuum | 59 | 43 (36%) |
| Wind | 29 | 17 (14%) |
| Cake | 21 | 16 (13%) |
| Ball | 15 | 11 (9%) |
| Fish | 15 | 13 (11%) |
| Pan | 11 | 9 (8%) |
| Ice | 10 | 6 (5%) |
| Push | 4 | 4 (3%) |
| Banana | 2 | 1 (1%) |

The greedy player knocks the robot down in 120 of 120 rounds with a median of 20 N·s (min 14, max 65.5).
Random players favour banana and push as the last item (42 and 81 of 500 wins), the foresight player the
vacuum and wind. Every item wins in some situations, none wins in all.

## Known weaknesses (honest list)

* The vacuum is the most used winner for the foresight player (36%). It is cheap (14) and works well
  when aimed at a foot from the side. Raising its price would push the share onto the fish, as happened
  when it cost 10 (29%) and the fish cost 12 (36%): the greedy player always picks the cheapest winner,
  so the most-picked item is always the cheapest effective one. Tuning stopped when no item exceeded
  about a third of the wins.
* The banana is rare for the greedy player and common for the random one: it is easy to hit by
  accident, hard to place for exactly the moment the foot lands.
* Random "aiming" in the bots is not a human. Real play needs to be checked by hand in Phase 5.
* Costs and model parameters change the hash of every recorded round; fixtures must be regenerated
  after any change (`npm run fixtures`, `scripts/make-replay-fixture.ts`).

## Levels

The 12 levels, their rules, par scores and the validation of each (stays up alone, bot wins >= 95%, par reachable, random
play) are in `LEVELS.md`; the tool is `scripts/balance-levels.ts` (the look-ahead player of the tools above, made aware of
heading, walking command and the level's item set and action limit, `scripts/levels-lib.ts`). Item prices are the ones in
the table at the top of this file; the cheapest item is 14 N·s, so a 3-star par cannot be below 14 and one-action levels have
bot medians on that floor.
