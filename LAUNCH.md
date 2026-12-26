# Launch texts

Nothing here has been posted. Posting on X and on Hacker News is done by the owner, by hand.

Rules for every text: first person as Petr Mrázek, short sentences, numbers only from the table, no hashtags, no exclamation marks,
no emoji. The only company named is Unitree, in the disclaimer and the attribution.

| Fact | Where it was checked |
|---|---|
| 12 levels in 4 chapters, up to 36 stars, plus free play | `LEVELS.md`, `src/game/levels.ts` |
| 9 interventions, 3 per round, 20 seconds (levels change that) | `src/config.ts`, `LEVELS.md` |
| Fall = pelvis tilted more than 70 degrees | `src/config.ts` (`sim.fallTiltDeg`) |
| Walking policy: 98 inputs, 29 outputs, 50 Hz | `THIRD_PARTY_NOTICES.md`, `src/config.ts` |
| 50 recorded rounds replay to identical hashes | `e2e/replay.spec.ts`, `tests/fixtures/replay_rounds.json` |
| Challenge link under 150 characters | `tests/challenge.test.ts` |

## 1. Post for X (three alternatives)

Attach `docs/media/demo.gif` or a video saved from the game. Do not use the trailer: it shows an earlier look.

### Alternative A

```
I made a game about force and balance. A robot walks. You make it fall with as little force as you can. The light shows where the force landed. Runs in your browser: https://profpeta.github.io/break-the-robot/
```

### Alternative B

```
A robot that walks is surprisingly hard to push over. A banana works better. I built the physics so you can check: https://profpeta.github.io/break-the-robot/ Something is coming.
```

### Alternative C

```
The robot walks on a neural network, on real physics, in a browser tab. Push it, blow at it, polish its floor, throw a steel fish. The lowest score wins. https://profpeta.github.io/break-the-robot/
```

## 2. Replies under the post

1. `The color is not decoration. It appears on the robot where the force lands, spreads with its size and fades with it. A good player topples it almost in grey.`
2. `The physics is MuJoCo compiled to WebAssembly. The walking is a trained policy, 98 inputs, 29 outputs, 50 times a second. Nothing runs on a server. There is no server.`
3. `The same seed and the same inputs always end in the same fall. So a challenge link carries only those, and your friend sees exactly your round.`
4. `It is a simulation and says nothing about the safety of any real robot. The robot is modelled on the Unitree G1. Unofficial project. Not affiliated with or endorsed by Unitree.`

## 3. Show HN

**Title** (limit 80 characters):

```
Show HN: Break the Robot, a browser game about force and balance
```

**URL:** `https://profpeta.github.io/break-the-robot/`

**First comment:**

```
I'm Petr. I made this as a personal project. A simulated humanoid walks through a hall and you have 3 interventions and 20 seconds to make it fall with as little impulse (N·s) as you can: a push, wind, a banana, ice, a robot vacuum, or a thrown ball, cake, fish or pan. There are 12 levels and a free play mode.

How it works:
- The physics is MuJoCo compiled to WebAssembly, at a fixed timestep in the tab.
- The walking is a trained policy (98 inputs, 29 outputs, 50 Hz) run with ONNX Runtime Web. A test checks the observation and the joint control around it against the reference implementation.
- It is deterministic. The same seed and inputs give the same final state hash; 50 recorded rounds check that. A challenge link therefore holds only the level, the seed and the inputs, in the URL fragment.
- Color on the robot is force. The light sits at the real contact point and its reach is the impulse on one fixed scale, the same one as in the score.
- Rendering is three.js. The concrete and the metal are textures made from noise. The sounds are synthesized from the contacts.
- No server, no accounts, no analytics.

What I know is weak: it is one robot with one policy. The thrown things are much heavier than real ones, on purpose; otherwise nothing happens. Star limits were tuned with bots, not with many people. Video export is checked in Chromium-based browsers only.

It is a simulation and says nothing about the safety of any real robot. Unofficial project. Not affiliated with or endorsed by Unitree. The robot is modelled on the Unitree G1; the walking policy and the model description come from the manufacturer's public repository under the licenses listed in THIRD_PARTY_NOTICES.md. My code is Apache-2.0.

Source: https://github.com/ProfPeta/break-the-robot. I'd like to hear where the controls or the levels feel wrong.
```

## 4. Before posting

1. Open the live link in a private window. Play one round on a computer and one on a phone.
2. Finish a round, press "Challenge a friend", open the link on another device and check that it plays your fall.
3. Check that sound starts after the first tap, and that music and mute under "Levels" work.
4. In the repository settings, Social preview: upload `docs/media/social-preview.png` by hand.
5. Paste the link into a draft post and look at the card.

**Alt text**

- `docs/media/demo.gif`: "A steel robot walks through a concrete hall. A push lights up its leg in orange and violet and it falls. Then it slips on ice. Then a gust of wind takes it down."
- `docs/media/social-preview.png`: "A robot caught in the middle of a fall in a concrete hall, lit in orange, red and violet where a push hit it, next to the words Break the Robot."

## 5. Note for the owner: when people ask

The game carries one quiet line. Short, true answers are enough:

- "What is coming?" → "Not yet."
- "When?" → "I'm not saying yet."
- "Is it a product, a company, a sequel?" → "I'm not commenting on that yet." Do not say no to something that is true, and do not hint.
- "Is this about whether robots are dangerous?" → "No. It's a simulation. It says nothing about any real robot. I'm for safe robots, not against robots."
- Anything you do not know: "I don't know."

## 6. Character check

X counts a link as 23 characters. Every post and reply must print 280 or less, the title 80 or less.

```sh
node -e '
const t = require("fs").readFileSync("LAUNCH.md", "utf8");
const len = (s) => s.replace(/https:\/\/profpeta\S+/g, "x".repeat(23)).length;
const part = (a, b) => t.split(a)[1].split(b)[0];
[...part("## 1.", "## 2.").matchAll(/```\n([\s\S]*?)\n```/g)].forEach((m, i) => console.log("post", i + 1, len(m[1])));
[...part("## 2.", "## 3.").matchAll(/^\d\. `(.*)`$/gm)].forEach((m, i) => console.log("reply", i + 1, len(m[1])));
console.log("title", t.match(/```\n(Show HN: .*)\n```/)[1].length);
'
```
