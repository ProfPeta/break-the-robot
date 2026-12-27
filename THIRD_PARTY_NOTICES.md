# Third-party notices

Break the Robot is a personal project by Petr Mrázek, released under the Apache License 2.0 (see `LICENSE`
and `NOTICE`). It ships the third-party components listed below. Each entry gives the name, version, license,
copyright holder, source, and what it is used for. Everything was checked at the source named in the
"Verified at" column on 2026-12-24.

**Unofficial project. Not affiliated with or endorsed by Unitree.** The robot in the simulation is modelled
on the Unitree G1; "Unitree" is the name of its manufacturer, used here only to say where the model comes
from. It is not part of this game's name, logo or branding.

## Summary

| Component | Version | License | Copyright holder | Ships in the site? |
|---|---|---|---|---|
| MuJoCo (WebAssembly build, npm `@ttktjmt/mujoco`, imported as `mujoco`) | 3.11.1 | Apache-2.0 | DeepMind Technologies Limited | yes (`assets/mujoco-*.wasm` and its JavaScript glue, inside `assets/index-*.js`) |
| ONNX Runtime Web (`onnxruntime-web`) | 1.31.1 | MIT | Microsoft Corporation | no (since 0.3.1 only in the tests, which compare our own evaluation of the policy with it) |
| `expf` of musl libc (in `src/sim/policyKernel.ts`) | algorithm and constants | MIT | Arm Limited | yes (inside `assets/index-*.js`) |
| three.js (`three`) | 0.188.0 | MIT | three.js authors | yes (tree-shaken into `assets/index-*.js`) |
| Walking policy `policy.onnx` | upstream commit `1425b15` | Apache-2.0 (repository license) | see below | yes (`model/policy.onnx`) |
| Unitree G1 robot model (`g1_sim.xml`, `g1_visual.*`) | upstream commit `1425b15`; meshes identical to MuJoCo Menagerie `unitree_g1` | BSD-3-Clause (meshes, MuJoCo Menagerie); Apache-2.0 (mjlab model description) | HangZhou YuShu TECHNOLOGY CO.,LTD. ("Unitree Robotics") | yes (`model/g1_sim.xml`, `model/g1_visual.json`, `model/g1_visual.bin`) |
| Music scores and synthesizer | n/a | Our own code (Apache-2.0); compositions are public domain | Petr Mrázek (code); composers (works) | yes (as code, no audio file) |
| Sound effects | n/a | Our own synthesizer code (Apache-2.0) | Petr Mrázek | yes (as code, no audio file) |
| Hanken Grotesk (Latin subset, 400 and 500) | 5.3.1 (via `@fontsource/hanken-grotesk`) | SIL OFL 1.1 | The Hanken Grotesk Project Authors | yes (`fonts/hanken-grotesk-latin-*.woff2`, `fonts/OFL.txt`) |
| Surface textures (concrete, metal) | n/a | Our own (Apache-2.0), made from noise by `tools/make_textures.py` | Petr Mrázek | yes (`textures/*.webp`) |
| Build and test tools (Vite, TypeScript, Vitest, Playwright, ffmpeg-static, ...) | see `package.json` | various, mostly MIT | various | no (not part of the output) |

Not shipped, and not used: the LAFAN1 dance clip and the dance scene (see "Explicit exclusions" below).

## MuJoCo (WebAssembly)

- **Package:** `@ttktjmt/mujoco` 3.11.1 from npm, installed under the name `mujoco` (`"mujoco": "npm:@ttktjmt/mujoco@^3.11.1"`).
  It is a WebAssembly build of MuJoCo with JavaScript bindings.
- **License:** Apache-2.0. Verified at: `node_modules/mujoco/package.json` (`"license": "Apache-2.0"`, author
  "Google DeepMind"); the npm registry entry for `@ttktjmt/mujoco@3.11.1` (license Apache-2.0);
  `LICENSE` of `https://github.com/ttktjmt/mujoco` and of `https://github.com/google-deepmind/mujoco` (both
  the Apache License 2.0).
- **Copyright holder:** DeepMind Technologies Limited. Source headers in the MuJoCo repository read
  "Copyright 2021 DeepMind Technologies Limited" (for example `include/mujoco/mujoco.h`).
- **Source:** https://github.com/google-deepmind/mujoco (engine), https://github.com/ttktjmt/mujoco (`wasm/`, the build used).
- **Note:** the npm tarball does not contain a license file of its own; the license text is the Apache-2.0
  text in `LICENSE` of this repository, which is the same text.
- **Third-party code inside MuJoCo.** The engine is built with libraries that its build files
  (`cmake/MujocoDependencies.cmake` in the MuJoCo repository) list as: tinyxml2 (zlib license),
  tinyobjloader (MIT), MarchingCubeCpp (MIT), libccd (BSD-3-Clause), qhull (Qhull license, BSD-style),
  miniz (MIT), Eigen (MPL-2.0). Their license texts are in those projects' repositories and in the MuJoCo
  source tree. We did not unpack the `.wasm` file to confirm which of them are linked in.

## expf from musl libc

The exponential function in the policy kernel (`scripts/policy-kernel.mjs`) follows `src/math/expf.c` of musl libc, which comes from
Arm's optimized routines: Copyright (c) 2017-2018, Arm Limited, SPDX-License-Identifier: MIT. The MIT text is the one below.

## ONNX Runtime Web

Not shipped with the game since version 0.3.1. It is a development dependency.

- **Package:** `onnxruntime-web` 1.31.1, entry `onnxruntime-web/wasm` (CPU WebAssembly build, one thread, no WebGPU).
- **License:** MIT. Verified at: `node_modules/onnxruntime-web/package.json` (`"license": "MIT"`) and the
  `LICENSE` of `https://github.com/microsoft/onnxruntime` ("MIT License, Copyright (c) Microsoft Corporation").
- **Copyright holder:** Microsoft Corporation.
- **Source:** https://github.com/microsoft/onnxruntime
- **Third-party code inside the WebAssembly binary:** Microsoft's own list for this release is copied to
  `docs/licenses/onnxruntime-1.31.1-ThirdPartyNotices.txt` (from
  https://github.com/microsoft/onnxruntime/blob/v1.31.1/ThirdPartyNotices.txt). It is a collection of
  permissive notices (MIT, BSD, Apache-2.0, Boost, MPL-2.0 for Eigen, public domain). It mentions GPL only
  as a dual-license alternative of one component and as a definition in the Mozilla license text; nothing in
  it is a noncommercial license.
- The package's npm dependencies (`flatbuffers`, `guid-typescript`, `long`, `platform`, `protobufjs`) are
  installed but their code is not part of the files the build uses (the bundled entry has no reference to
  them), so they are not listed as shipped.

Text of the MIT license as published in the ONNX Runtime repository:

```text
MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## three.js

- **Package:** `three` 0.188.0 (the build tree-shakes it into `assets/index-*.js`; the minifier removes the license banner, so the text is reproduced here).
- **License:** MIT. Verified at: `node_modules/three/LICENSE` and `package.json` (`"license": "MIT"`).
- **Copyright holder:** three.js authors ("Copyright © 2010-2026 three.js authors").
- **Source:** https://github.com/mrdoob/three.js

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Walking policy (`public/model/policy.onnx`)

- **What it is:** the trained velocity-tracking walking policy for the G1 (input 98 values, output 29, 50 Hz), exported to ONNX.
- **Provenance:** copied unchanged from `deploy/robots/g1/config/policy/velocity/v0/exported/policy.onnx` of
  `https://github.com/unitreerobotics/unitree_rl_mjlab`, commit `1425b15f73bd4095f0df53709d7c389c3eb9e790`
  (13 April 2026). SHA-256 `2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28`, equal for our copy and the upstream file.
  We found it through the mjswan_playground project (task `unitreerl`), whose README documents the same file.
- **License:** Apache-2.0, the license of the `unitree_rl_mjlab` repository. Verified at: `LICENCE` at the root of that
  checkout at the pinned commit (Apache License 2.0; its appendix line reads "Copyright 2024 The Isaac Lab Project
  Developers"), `doc/license/mjlab-license` in the same repository (Apache License 2.0, "Copyright 2025, The mjlab
  Developers"), the repository's current `LICENSE` on GitHub (Apache License 2.0, "Copyright 2016-2026 YuShu
  TECHNOLOGY CO.,LTD. ("Unitree Robotics")"), and the README line "released under the Apache License 2.0".
- **Copyright holder:** HangZhou YuShu TECHNOLOGY CO.,LTD. ("Unitree Robotics"), as the repository's current license names it. The
  pinned commit's license file names a different holder in its appendix line (Isaac Lab Project Developers); the license
  is Apache-2.0 either way.
- **Caveat:** the repository gives no separate license for the weights file. We treat it as covered by the repository's
  Apache-2.0 license, which is the license on the repository that distributes it. The policy was trained by its authors; we did not train or change it.
- **Changes by us:** none to the file. The observation and action code around it is our own (`src/sim/sim.ts`), written from the
  source of the repository above and checked against it by a parity test.

## G1 robot model and meshes (`g1_sim.xml`, `g1_visual.json`, `g1_visual.bin`)

- **What it is:** the physical model of a 29-joint G1 (bodies, inertias, joints, servos, collision capsules, keyframe) and its visual meshes.
- **Provenance of the physics model:** `public/model/g1_sim.xml` is generated by `tools/make_sim_model.py` from the MJCF scene that the mjlab
  task `Unitree-G1-Flat` of `unitree_rl_mjlab` (commit `1425b15`, Apache-2.0, see above) builds. The script removes
  the visual meshes, materials and textures and adds our own pool of item bodies (ball, cake, fish, pan, vacuum,
  banana, ice). Collision geometry, masses and inertias of the robot are not changed.
- **Provenance of the meshes:** the 35 original STL files of that scene are byte-for-byte identical (SHA-256 compared one by one on 2026-12-24)
  to the files in `unitree_g1/assets/` of MuJoCo Menagerie (https://github.com/google-deepmind/mujoco_menagerie).
  `public/model/g1_visual.bin` is our decimated, quantized copy of them, produced by `tools/make_visual_meshes.py`
  (the manufacturer's logo plate, `logo_link.STL`, is left out on purpose).
- **License of the meshes and model:** BSD-3-Clause. Verified at: `unitree_g1/LICENSE` in MuJoCo Menagerie (fetched from
  `https://raw.githubusercontent.com/google-deepmind/mujoco_menagerie/main/unitree_g1/LICENSE`), which reads "Copyright (c) 2016-2023
  HangZhou YuShu TECHNOLOGY CO.,LTD. ("Unitree Robotics")"; the same statement is made by the mjswan_playground README for task `unitreerl`
  ("the G1 model is Unitree's, BSD-3-Clause"). The `unitree_rl_mjlab` checkout has no license file beside the G1 XML and STL files itself.
  The mjlab description of the model is Apache-2.0 as part of that repository (see the policy entry).
- **Copyright holder:** HangZhou YuShu TECHNOLOGY CO.,LTD. ("Unitree Robotics").
- **Changes by us:** simplification of the meshes (decimation, a second thinning with meshoptimizer (MIT, build tool only, `scripts/simplify-robot.mjs`), a coarse copy for shadow and reflection, quantization, smoothing of the surface and its normals), splitting of each mesh into its separate shells with a material per shell, baked ambient-occlusion values, one added synthetic ellipsoid (the dark visor in the helmet's empty face opening), removal of the logo plate, removal of visuals from the physics model, additions listed above.
  The names of the copyright holder and its contributors are not used to promote this project (BSD-3-Clause clause 3).

Text of the BSD-3-Clause license as published with the model:

```text
Copyright (c) 2016-2023 HangZhou YuShu TECHNOLOGY CO.,LTD. ("Unitree Robotics")
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the copyright holder nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## mjswan and mjswan_playground (reference only, not shipped)

`https://github.com/ttktjmt/mjswan` (Apache-2.0, "Copyright 2026 Tatsuki Tsujimoto" in its `NOTICE`) and
`https://github.com/ttktjmt/mjswan_playground` (Apache-2.0, "Copyright 2026 The mjswan Developers") were read to learn how the G1 walking policy is wired
(observation order, scales, joint order, rest pose, PD gains) and to locate the model and policy files. No code,
data, UI, texture, scene or build output of either project is copied into this repository or into the site. Our simulation
loop, observation builder, game and renderer are our own code. Which pinned upstream commits were read is recorded in `DECISIONS.md`.

## Music

No recording, MIDI file or sample is used or shipped. The notes of three public-domain works (Beethoven, "Ode to Joy" and
"Fur Elise"; Mozart, "Ah! vous dirai-je, Maman") were entered by hand as data (`src/audio/music-scores.ts`) and are rendered at
run time by our own synthesizer (`src/audio/music-synth.ts`). The accompaniments are our own. The compositions are
in the public domain (composers died in 1827 and 1791). The transcription was written from memory and has not been proof-read
against a printed score; the details are in `MUSIC.md`.

## Sound effects

All sound effects are synthesized at run time from contact data by our own code (`src/audio/sfx.ts`, `src/audio/contacts.ts`).
No recorded sample is used.

## Fonts

**Hanken Grotesk** (400 and 500, Latin subset, WOFF2, 14 kB each) is shipped in `public/fonts/` and loaded from the same origin with
`font-display: swap` (`index.html`). Copyright 2021 The Hanken Grotesk Project Authors (https://github.com/marcologous/hanken-grotesk).
Licensed under the SIL Open Font License, Version 1.1. The files are the Latin subsets from the npm package
`@fontsource/hanken-grotesk` (a development dependency, not part of the build output), unmodified. The licence text below is also
kept next to the fonts as `public/fonts/OFL.txt`, so it is part of the published site. No font is requested from another site.

```
Copyright 2021 The Hanken Grotesk Project Authors (https://github.com/marcologous/hanken-grotesk)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## Build and test tooling (not shipped)

Vite, TypeScript, Vitest, Playwright, ffmpeg-static, ffprobe-static, vite-node and the `@types/*` packages are used to build and test the site and to render
video. None of their code is in the output (a build of the repository was inspected on 2026-12-24: four JavaScript files, two WebAssembly files,
one stylesheet, `index.html`, the model XML, the visual mesh files and the policy). `ffmpeg-static` (package license GPL-3.0-or-later, 5.3.0) downloads an FFmpeg
binary on install; it is a developer tool, only used to encode the trailer video, and its binary is not redistributed with this
repository or the site. Exact licenses of every npm package are in `package-lock.json` and in each package's `package.json`.

## Explicit exclusions

- **The dance scene and its clip are not used.** The `Unitree-G1-Tracking-No-State-Estimation` scene of `unitree_rl_mjlab`
  and the clip `dance1_subject2` (LAFAN1 data from Ubisoft La Forge, retargeted to the G1) are licensed
  CC BY-NC-ND 4.0, which forbids commercial use and derivatives. Nothing from that scene is in this repository
  or the site: not the clip, not the dance policy, not data derived from them. Only the `Unitree-G1-Flat` walking scene is used.
- **No audio from streaming services or recording archives** is used (see Music).
- **No analytics, tracking, advertising or font service** is loaded.
