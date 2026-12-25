# Launch kit

**NOTHING HAS BEEN POSTED, PUBLISHED, PUSHED OR UPLOADED.** This file only holds texts and a checklist that are ready for the
owner to use. Posting on X and on Hacker News is always done by the owner, by hand. The repository, the live game and its URL
do not exist yet (`publicUrl` in `src/config.ts` is empty). Every `<URL>` below is a placeholder for the live game link
and is filled in only after the owner has said yes to publishing (Phase 9 in `PROMPT.md`).

Facts used here, checked in the repository on the day this was written:

| Fact | Where it was checked |
|---|---|
| 12 levels in 4 chapters, up to 36 stars, plus free play | `LEVELS.md`, `src/game/levels.ts` |
| 9 interventions (push, wind, banana, ice, vacuum, ball, cake, fish, pan), keys 1 to 9 | `README.md`, `BALANCE.md` |
| 3 interventions and 20 seconds per round (10 s in two levels) | `src/config.ts` (`round`), `LEVELS.md` |
| Fall = pelvis tilted more than 70 degrees | `src/config.ts` (`sim.fallTiltDeg`) |
| Walking policy: 98 inputs, 29 outputs, 50 Hz, ONNX Runtime Web | `THIRD_PARTY_NOTICES.md`, `src/config.ts` |
| 50 recorded rounds replay to identical hashes in Chromium, Firefox, WebKit | `DECISIONS.md` (Phase 4) |
| Challenge link under 150 characters | `tests/challenge.test.ts` |
| First load about 7.5 MB transferred on a host with no compression of its own (7.54 MB measured) | `DECISIONS.md` ("First-load size") |
| A push of 9.6 N·s toppled the robot in one recorded trailer round; a 55.3 N·s push did not | `trailer/rounds/README.md` |
| Trailer 24.7 s; teaser 5 s | `ffprobe` of `trailer/out/*.mp4` |

If the config, the levels or the balance change, re-check these before posting.

Hard rules for every text: no hashtags, no hype words, no invented numbers, no emoji, no mention of any other company. The
only company named is Unitree, in the required disclaimer and the attribution.

---

## 1. Launch post for X (three alternatives)

Attach `trailer/out/trailer-16x9.mp4` (or the 9:16 file) to the post. Put `<URL>` last. X counts any link as 23 characters;
the character counts below already use that.

### Alternative A: the game, plainly

```
Break the Robot: a humanoid walks on a trained neural network, in real physics, in your browser. You get 3 interventions and 20 seconds to knock it over with as little force as you can. <URL>
```

### Alternative B: with the second sentence about what is coming

```
Break the Robot is a free browser game about knocking over a walking robot. A small taste. Something much bigger is coming. 12 levels, 9 ways to ruin its day: <URL>
```

### Alternative C: how it works

```
The robot walks on a neural network that runs in your browser tab, on real MuJoCo physics. Push it, blow wind at it, drop a banana peel, throw a fish. Lowest impulse wins. Challenge links carry only a seed and your inputs. <URL>
```

(Counts are checked in section 6.)

## 2. Short thread idea (reply chain under the launch post)

Post the launch post first, attach the video, then reply to yourself with these. No new video is needed; the GIF
(`docs/media/demo.gif`) can go in the first reply.

1. `Under the hood: real MuJoCo, compiled to WebAssembly, runs the physics in your tab. Nothing is simulated on a server, because there is no server.`
2. `The walking is a trained policy (98 inputs, 29 outputs, 50 Hz) running with ONNX Runtime Web. The robot is modelled on the Unitree G1. Unofficial project, not affiliated with or endorsed by Unitree.`
3. `Replays are deterministic: the same seed and the same inputs give the same final state. 50 recorded rounds replay identically in Chromium, Firefox and WebKit. So a challenge link only needs the seed and your inputs.`
4. `12 levels in 4 chapters: a polished floor, a brisk walk, a robot that stands still, one single attempt. Stars come from par scores. No accounts, no analytics. <URL>`

## 3. Show HN

Post only if the owner wants it; it needs the live URL (or the repository link) and about an hour of the owner's attention
for questions afterwards.

**Title** (limit 80 characters):

```
Show HN: Break the Robot, a browser game on real physics and a walking policy
```

**URL field:** `<URL>` (the game; put the repository link in the first comment).

**First comment** (paste it as the first comment right after submitting):

```
I made this as a small personal project. A simulated humanoid walks forward and you have 3 interventions and 20 seconds to knock it over with as little impulse (N·s) as you can: a push, wind, a banana peel, an ice patch, a robot vacuum, or a thrown ball, cake, fish or frying pan. There are 12 levels in 4 chapters with par scores and stars, plus a free-play mode.

How it works:
- Physics is MuJoCo compiled to WebAssembly, running in the tab at a fixed timestep.
- The walking is a trained policy (98 inputs, 29 outputs, 50 Hz) run with ONNX Runtime Web (single thread). The observation and joint control around it were written from the policy's source and are checked against the reference implementation by a test.
- Everything is deterministic: same seed and inputs give the same final state hash. I check 50 recorded rounds across Chromium, Firefox and WebKit. A challenge link therefore contains only the level, the seed and the inputs (under 150 characters, in the URL fragment), and the replay, the slow-motion fall and the exported video are exact.
- No server, no accounts, no analytics. Progress and sound settings are in local storage. The two WebAssembly files are shipped gzipped and inflated in the browser; first load measured about 7.5 MB on a host without compression.
- Rendering is three.js. Sound effects are synthesized from the physics contacts, and the music is generated from note data, with no audio files.

Attribution and status: this is an unofficial project, not affiliated with or endorsed by Unitree. The robot is modelled on the Unitree G1, and the walking policy (unchanged) and the model description it is based on come from the manufacturer's public repository, under the licenses listed there; MuJoCo (Apache-2.0), ONNX Runtime Web (MIT) and three.js (MIT) are used under theirs. Everything is listed in THIRD_PARTY_NOTICES.md. The code is Apache-2.0. It is a simulation for entertainment and says nothing about the safety of a real robot.

Limitations: it is one robot with one policy, and the thrown items are much heavier than real ones on purpose, otherwise they could not move it. Level pars were tuned with bots, not with many human players. Video export is only verified in Chromium-based browsers. The music notes were entered by hand from public-domain scores and have not been proof-read against a printed edition, so there may be wrong notes. I have not yet tried it on a real phone.

Source: <REPO URL>. Feedback on the controls and the level difficulty is welcome.
```

(`<REPO URL>` is the repository link; fill it in at publishing time together with `<URL>`.)

## 4. Posting checklist for the owner

Files are in `trailer/out/` (git-ignored; rebuild with `npm run trailer` if missing). Images are in `docs/media/`.

**Before posting**

1. The live URL opens in a normal browser tab and the loading screen finishes. Play one round.
2. The challenge link works on a real phone: finish a round on the desktop, press "Challenge a friend", send the link to the phone,
   open it, and check that the replay shows the same fall and that you can try to beat the score.
3. The sound toggle works: sound on and off, the music switch (classical and laboratory), and sound starts after the first tap or key press.
4. The repository is public, `README.md` shows the GIF, and the "Play" line holds the live link.
5. In the repository settings, Social preview: upload `docs/media/social-preview.png` (1200 by 630). GitHub does not take it from
   a file in the repository; it can only be uploaded by hand by the owner.
6. Open the game link in a post preview tool or paste it into a draft post, to see that the title and description card appears.
   Once `publicUrl` is set, the build adds the `og:image` tags and copies `social-preview.png` next to `index.html`.
7. Reread the post text. No hashtags, no claims that are not in the table above.

**Upload order and which video goes where**

| Order | Where | File | Notes |
|---|---|---|---|
| 1 | X, launch post (and any post that links to the game or the repository) | `trailer-16x9.mp4` (1920x1080, 60 fps, 24.7 s) | First choice for the main post |
| 2 | X reply, under the launch post | `docs/media/demo.gif` | Optional |
| 3 | Stories, shorts, reels, vertical feeds | `trailer-9x16.mp4` (1080x1920, 60 fps, 24.7 s) | Safe areas were checked by `npm run trailer:check` |
| 4 | The first loop or a quick repost, autoplay in a feed | `teaser-5s.mp4` (1080x1080, 5 s) | One fall and the title |
| 5 | Hacker News | no video | Link to the game; the first comment carries the explanation |

Pin the reply that holds the game link (if the launch post carries the link in its text, pin the post itself).

**Alt text** (paste into each media's description field)

- `trailer-16x9.mp4` and `trailer-9x16.mp4`: "A white laboratory with a grey humanoid robot that has a yellow belt. It walks, survives a hard push, then falls one trial after another: wind, a banana peel, an ice patch, a robot vacuum, a ball, a cake, a fish and a frying pan. Captions look like a test report. In the last trial a tiny push topples it in slow motion, with the score in newton-seconds. The final card reads BREAK THE ROBOT, Play free in your browser, A small taste. Something much bigger is coming."
- `teaser-5s.mp4`: "A humanoid robot walks in a white laboratory, is hit by a thrown fish and falls. A title card follows: BREAK THE ROBOT, Play free in your browser, A small taste. Something much bigger is coming."
- `docs/media/demo.gif`: "Looping clip: a humanoid robot walks in a white laboratory, survives a push, then falls on a banana peel and on an ice patch. Test-report captions name each trial."
- `docs/media/social-preview.png`: "A robot sprawled on a white floor next to an ice patch, under a yellow band that reads BREAK THE ROBOT and the line Play free in your browser."

**After posting**

- Reply to questions with facts from `README.md` and `DECISIONS.md` only. Do not promise features.
- If someone reports a problem, check it in a fresh private window first.
- Nothing needs to be changed in the repository for a post. A new link only needs `publicUrl` in `src/config.ts`.

## 5. For Phase 9 (after the owner's explicit yes)

Lines that must be filled in with the live game URL and the repository URL:

- `README.md`: the line `**Play:** link follows once the game is published.` directly below the `<!-- LIVE URL -->` marker. Replace it with the link and keep or remove the marker.
- `LAUNCH.md`: every `<URL>` (section 1, thread post 4, section 3 URL field and the end of the first comment) and `<REPO URL>` in the first comment.
- `src/config.ts`: `publicUrl` (the build then adds `og:image`, `og:url` and `twitter:image`, and copies the social preview).
- The trailer's last card shows the URL when `publicUrl` is set, so rebuild it afterwards (`npm run trailer`), then re-cut `docs/media/demo.gif` if the clip changes (`scripts/make-demo-gif.sh`).
- Repository settings: upload the social preview image by hand (see checklist 5).

## 6. Character check

Run this to count the posts the way X does (a link counts as 23 characters). Every post must print 280 or less.

```sh
node -e '
const fs = require("fs");
const t = fs.readFileSync("LAUNCH.md", "utf8");
const sec = t.split("## 1. Launch post for X")[1].split("## 2.")[0];
const blocks = [...sec.matchAll(/```\n([\s\S]*?)\n```/g)].map((m) => m[1]);
blocks.forEach((b, i) => console.log("post", i + 1, b.replaceAll("<URL>", "x".repeat(23)).length));
const thread = t.split("## 2.")[1].split("## 3.")[0];
[...thread.matchAll(/^\d\. `(.*)`$/gm)].forEach((m, i) => console.log("thread", i + 1, m[1].replaceAll("<URL>", "x".repeat(23)).length));
const title = t.match(/```\n(Show HN: .*)\n```/)[1];
console.log("title", title.length);
'
```
