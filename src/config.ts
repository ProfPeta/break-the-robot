/** One place for the title, public URL, colors and balancing numbers. */
export const config = {
  title: 'Break the Robot',
  tagline: 'Knock it over with as little force as you can.',
  /** Set after publishing (Phase 9). While empty, no URL is shown anywhere. */
  publicUrl: '',
  author: 'Petr Mrázek',
  version: '0.1.0',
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
    interventions: 3,
    seconds: 20,
  },
  /** Balancing numbers are filled in during Phase 3 and documented in BALANCE.md. */
  balance: {} as Record<string, number>,
} as const;
