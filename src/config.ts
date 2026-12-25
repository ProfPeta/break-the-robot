/** One place for the title, public URL, colors and balancing numbers. */
export const config = {
  title: 'Break the Robot',
  tagline: 'Knock it over with as little force as you can.',
  /** The public game URL (GitHub Pages). While empty, no URL is shown anywhere. */
  publicUrl: 'https://profpeta.github.io/break-the-robot/',
  author: 'Petr Mrázek',
  /** Author's public profiles, shown in the About panel. An empty url is not shown. */
  links: [
    { name: 'Instagram', handle: '@mrazekpetr_', url: 'https://www.instagram.com/mrazekpetr_/' },
    { name: 'X', handle: '@PetaProf', url: 'https://x.com/PetaProf' },
    { name: 'LinkedIn', handle: 'petr-mrazek', url: 'https://www.linkedin.com/in/petr-mrazek' },
  ],
  version: '0.2.0',
  colors: {
    accent: '#FFD100',
    black: '#0A0A0A',
    ink: '#1A1A1A',
    grey: '#8A8A8A',
    lightGrey: '#E6E6E6',
    white: '#FFFFFF',
  },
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
    vacuum: { cost: 14, speed: 2.5, ticks: 400 },
    ball: { cost: 16, speed: 11 },
    cake: { cost: 18, speed: 8 },
    fish: { cost: 16, speed: 9 },
    pan: { cost: 14, speed: 10 },
  },
} as const;
