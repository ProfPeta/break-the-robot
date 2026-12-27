/** One place for the title, public URL, profile links, colors and balancing numbers. */
export const config = {
  title: 'Break the Robot',
  tagline: 'Make it fall with as little force as possible.',
  /** The public game URL (GitHub Pages). While empty, no URL is shown anywhere. */
  publicUrl: 'https://profpeta.github.io/break-the-robot/',
  author: 'Petr Mrázek',
  /** Author's public profiles, shown in the About panel. An empty url is not shown. */
  links: [
    { name: 'Instagram', handle: '@mrazekpetr_', url: 'https://www.instagram.com/mrazekpetr_/' },
    { name: 'X', handle: '@PetaProf', url: 'https://x.com/PetaProf' },
    { name: 'LinkedIn', handle: 'petr-mrazek', url: 'https://www.linkedin.com/in/petr-mrazek' },
  ],
  version: '0.3.0',
  /** Challenge links of this version still work: they are played on physics 1 (see src/sim/sim.ts). */
  legacyVersion: '0.2.0',
  /** The one line at the bottom of the result, in About and at the end of the README. */
  hint: 'Something is coming.',
  /** Every color of the game. The CSS custom properties and the page metadata are made from these at build time (scripts/site-meta.mjs). */
  colors: {
    /** Text on ember, the frames around the light. */
    black: '#0B0E10',
    /** Behind everything: the page and the far end of the room. Lighter than black, so the scene reads in daylight. */
    room: '#262C31',
    /** Buttons and tiles on the room. */
    surface: '#363E44',
    /** The floor where the robot walks. */
    floor: '#4A4D4F',
    /** Dark metal. */
    graphite: '#1B1F22',
    /** Calm areas, brushed metal. */
    steel: '#AEB4BA',
    /** Text. */
    white: '#F0F3F3',
    /** Captions, on the room only. */
    muted: '#99A2A7',
    /** Pressure scale, weakest first. Only for force or a measured value; no stop is skipped. `ember` alone may stand on its own. */
    indigo: '#1A0785',
    violet: '#7A0FB8',
    crimson: '#E3123F',
    ember: '#FF5A24',
    whiteHeat: '#FFE9D6',
  },
  /** The impulse, in N·s, that fills the pressure scale: the hardest single push (800 N for 0.12 s, see BALANCE.md). One mapping for everything. */
  fullScale: 96,
  sim: {
    physicsDt: 0.005,
    decimation: 4,
    policyHz: 50,
    /** Forward walking command (m/s, m/s, rad/s). */
    command: [0.6, 0, 0] as const,
    /** Pelvis tilt that counts as a fall, in degrees. */
    fallTiltDeg: 70,
    /** Small seeded noise on the initial joint angles, in radians. */
    resetJointNoise: 0.02,
  },
  round: {
    /** Interventions per round, all to be used within `seconds`. */
    interventions: 3,
    seconds: 20,
    /** After the last intervention the robot must stay up this long to win. */
    settleSeconds: 3,
    /** Extra time allowed while the robot is still wobbling (uprightness below `settleUpright`). */
    settleExtraSeconds: 3,
    settleUpright: 0.9,
    /** How long the simulation keeps running after a fall (for the replay and the result screen). */
    afterFallSeconds: 3,
  },
  push: {
    /** Force at full drag, in newtons. */
    maxForce: 800,
    /** A push lasts this many control steps (50 Hz): 6 = 0.12 s. */
    ticks: 6,
    /** Drag length on screen that gives full force, as a fraction of the shorter screen side. */
    fullDragFraction: 0.28,
    /** Shorter drags are cancelled, in CSS pixels. */
    minDragPx: 14,
  },
  /**
   * Items. `cost` is the fixed score each one adds, in N·s (a push costs its real impulse).
   * The numbers are tuned in Phase 3 and documented in BALANCE.md.
   */
  items: {
    wind: { cost: 20, peakForce: 110, ticks: 50 },
    banana: { cost: 24 },
    ice: { cost: 20 },
    vacuum: { cost: 14, speed: 3.5, ticks: 400 },
    ball: { cost: 16, speed: 11 },
    cake: { cost: 18, speed: 8 },
    fish: { cost: 16, speed: 9 },
    pan: { cost: 14, speed: 10 },
    bowl: { cost: 20, speed: 6 },
    crate: { cost: 18 },
    bar: { cost: 22 },
    jack: { cost: 26 },
    swing: { cost: 40 },
  },
} as const;
