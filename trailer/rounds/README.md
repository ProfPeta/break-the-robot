# Trailer rounds

Every fall, score and number in the trailer comes from these real `RoundRecord` files. Each one replays
bit-exactly through the real `Sim` (the page checks the final hash and refuses to render on a mismatch).
All are free play (level 0, seeds are the round seeds). Candidates were found by simulating hundreds of
rounds per item with the balance bots and a lookahead (`scripts/trailer-search*.ts`), ranking the falls,
and choosing from contact sheets by eye (`scripts/trailer-sheet.mjs`).

| file | seed | input | real score | down at tick | used for |
| --- | --- | --- | --- | --- | --- |
| `banana-open.json` | 58505 | banana placed at tick 149 | 24.0 N·s | 240 | cold open (0-2 s), thumbnail |
| `push-survive.json` | 62437 | push, torso, tick 359 | 55.3 N·s | stays up | walking shot (2-4.5 s) and "SUBJECT REMAINS UPRIGHT" |
| `wind.json` | 72799 | wind at tick 185 | 20.0 N·s | 261 | TRIAL 2 |
| `banana.json` | 19123 | banana placed at tick 313 | 24.0 N·s | 329 | TRIAL 3 |
| `ice.json` | 27834 | ice placed at tick 262 | 20.0 N·s | 402 | TRIAL 4 |
| `vacuum.json` | 24243 | vacuum at tick 122 | 14.0 N·s | 257 | TRIAL 5 |
| `ball.json` | 84682 | ball thrown at tick 360 | 16.0 N·s | 406 | TRIAL 6 |
| `cake.json` | 82136 | cake thrown at tick 182 | 18.0 N·s | 251 | TRIAL 7 |
| `fish.json` | 88539 | fish thrown at tick 240 | 16.0 N·s | 276 | TRIAL 8, teaser |
| `pan.json` | 84483 | pan thrown at tick 167 | 14.0 N·s | 203 | TRIAL 9, the closing clang |
| `push-tiny.json` | 18368 | push, left ankle, 0 deg (80 N for 6 ticks), tick 296 | 9.6 N·s | 364 | TRIAL 10, the slow-motion fall and the score block |

`push-tiny` comes from `scripts/trailer-search-knee.ts`: for random seeds and start ticks it scans timing offsets
(0-28 ticks), directions (0, 45, -45, 135, 180 deg) and bodies (both knees, both ankles, pelvis) at strengths from 0.1
up, and keeps the cheapest push that topples the robot. Pushes at the ankle, along the walking direction, topple it
for 9.6 N·s (strength 0.1, the lowest tried), 12.0 N·s with a sideways angle. This one was picked by eye from
the contact sheet: it trips the robot, which tumbles through a full inverted roll before it lies flat, readable in slow motion.
It costs less than every item (14-24 N·s).
