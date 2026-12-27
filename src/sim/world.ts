/**
 * Builds the world of physics 2 from the robot model of physics 1 (public/model/g1_sim.xml): up to three robots, the items,
 * and the heavier tools of the hall. Text in, text out: no DOM, no files, the same result in a browser and in Node.
 *
 * What is different from physics 1, and why:
 *  - a peel and an ice patch are no longer thin solid blades. A foot sank into those, and the solver threw a 33 kg robot
 *    3.6 m into the air. They are areas that take the grip away from the foot standing on them (see `Sim`);
 *  - only the sensors the policy needs are left;
 *  - spare robots and unused items are parked far away, where they touch nothing and cost next to nothing.
 */

/** Name prefixes of the robots, in order. The first one is the robot of physics 1. */
export const ROBOT_PREFIX = ['robot/', 'r1/', 'r2/'] as const;
export const MAX_ROBOTS = ROBOT_PREFIX.length;

/** Which robot a body belongs to, or -1. */
export const robotOf = (body: string): number => ROBOT_PREFIX.findIndex((p) => body.startsWith(p));

/** Where the spare robots wait, metres. */
export const ROBOT_PARK = [0, 60, 66] as const;

const between = (s: string, a: string, b: string): string => {
  const i = s.indexOf(a);
  const j = s.indexOf(b, i);
  if (i < 0 || j < 0) throw new Error(`world: "${a}" not found in the model`);
  return s.slice(i + a.length, j);
};

/** The same part of the model for another robot: every name is changed, the default classes are shared. */
const rename = (xml: string, prefix: string): string =>
  xml.replace(/\b(name|joint|site|body|body1|body2)="robot\//g, `$1="${prefix}`);

const free = (kind: string, k: number, x: number, geoms: string) =>
  `<body name="item_${kind}_${k}" pos="${x} 0 50" gravcomp="1"><freejoint name="item_${kind}_${k}_free"/>${geoms}</body>`;
const placed = (kind: string, k: number, x: number, geoms: string) =>
  `<body name="item_${kind}_${k}" pos="${x} 0 50" mocap="true">${geoms}</body>`;

const G = 'priority="2" condim="3" contype="1" conaffinity="1"';
const NONE = 'contype="0" conaffinity="0"';

/** Radius, metres, and mass, kg, of the ball on the cable; the length of the cable. */
export const SWING = { radius: 0.17, mass: 22, length: 3.2 } as const;

const SHAPES: { kind: string; count: number; free: boolean; geoms: string }[] = [
  { kind: 'ball', count: 2, free: true, geoms: `<geom ${G} type="sphere" size="0.12" mass="2" friction="0.6 0.005 0.0001" solref="0.04 0.12"/>` },
  { kind: 'cake', count: 2, free: true, geoms: `<geom ${G} type="box" size="0.16 0.16 0.07" mass="6" friction="1.2 0.02 0.001" solref="0.03 3" solimp="0.8 0.95 0.005"/>` },
  {
    kind: 'fish', count: 2, free: true,
    geoms: `<geom ${G} type="capsule" fromto="-0.25 0 0 0.25 0 0" size="0.06" mass="3.8" friction="0.05 0.002 0.0001" solref="0.02 1.2"/><geom ${G} type="box" pos="-0.31 0 0" size="0.05 0.08 0.008" mass="0.2" friction="0.05 0.002 0.0001" solref="0.02 1.2"/>`,
  },
  {
    kind: 'pan', count: 2, free: true,
    geoms: `<geom ${G} type="cylinder" size="0.15 0.015" mass="2.8" friction="0.9 0.01 0.001" solref="0.02 0.45"/><geom ${G} type="capsule" fromto="0.15 0 0 0.45 0 0" size="0.015" mass="0.7" friction="0.9 0.01 0.001" solref="0.02 0.45"/>`,
  },
  { kind: 'vacuum', count: 2, free: true, geoms: `<geom ${G} type="cylinder" pos="0 0 0.045" size="0.18 0.045" mass="9.0" friction="0.35 0.01 0.001" solref="0.02 1.0"/>` },
  // a bowling ball: rolls at the feet
  { kind: 'bowl', count: 2, free: true, geoms: `<geom ${G} type="sphere" size="0.108" mass="7" friction="0.5 0.003 0.0005" solref="0.02 0.7"/>` },
  // a wooden crate: dropped in the way
  { kind: 'crate', count: 3, free: true, geoms: `<geom ${G} type="box" size="0.2 0.2 0.13" mass="24" friction="1 0.01 0.001" solref="0.02 1"/>` },
  // a steel ball on a cable
  { kind: 'swing', count: 1, free: true, geoms: `<geom ${G} type="sphere" size="${SWING.radius}" mass="${SWING.mass}" friction="0.4 0.005 0.0001" solref="0.02 0.6"/>` },
  { kind: 'banana', count: 3, free: false, geoms: `<geom ${NONE} type="ellipsoid" pos="0 0 0.008" size="0.2 0.09 0.008"/>` },
  { kind: 'ice', count: 3, free: false, geoms: `<geom ${NONE} type="box" pos="0 0 0.002" size="0.35 0.28 0.002"/>` },
  // a steel bar at shin height between two feet
  { kind: 'bar', count: 2, free: false, geoms: `<geom ${G} type="capsule" fromto="0 -0.6 0.11 0 0.6 0.11" size="0.02" friction="0.5 0.005 0.0001" solref="0.02 1"/>` },
  // a plate in the floor with a piston under it
  { kind: 'jack', count: 2, free: false, geoms: `<geom ${NONE} type="box" pos="0 0 0.006" size="0.2 0.2 0.006"/>` },
];

export const POOL: Readonly<Record<string, number>> = Object.fromEntries(SHAPES.map((s) => [s.kind, s.count]));

export function buildWorld(base: string): string {
  const cut = base.indexOf('<body name="item_ball_0"');
  const from = base.indexOf('<body name="robot/pelvis"');
  if (cut < 0 || from < 0) throw new Error('world: unexpected model');
  const robot = base.slice(from, cut).replace(/<camera[^>]*>/g, '').replace(/<light[^>]*>/g, '');
  const excludes = between(base, '<contact>', '</contact>');
  const actuators = between(base, '<actuator>', '</actuator>');
  const gyro = '<gyro site="robot/imu_in_pelvis" name="robot/imu_ang_vel"/>';
  const all = (part: string) => ROBOT_PREFIX.map((p) => rename(part, p)).join('\n');
  const robots = ROBOT_PREFIX.map((p, i) =>
    i === 0 ? robot : rename(robot, p).replace(/pos="0 0 0\.79"/, `pos="${ROBOT_PARK[i]} 0 50"`).replace(/<body /g, '<body gravcomp="1" '),
  ).join('\n');
  let x = 100;
  const at: Record<string, number> = {};
  const items = SHAPES.flatMap((s) => Array.from({ length: s.count }, (_, k) => (s.free ? free : placed)(s.kind, k, (at[`${s.kind}_${k}`] = x += 3), s.geoms))).join('\n');
  return `${base.slice(0, base.indexOf('<size'))}
  ${base.slice(base.indexOf('<statistic'), from)}
  ${robots}
  ${items}
  <body name="swing_top" pos="${at['swing_0']} 0 ${50 + SWING.length}" mocap="true"/>
  </worldbody>
  <contact>${all(excludes)}</contact>
  <equality><connect name="swing_cable" body1="item_swing_0" body2="swing_top" anchor="0 0 ${SWING.length}" active="false" solref="0.01 1"/></equality>
  <actuator>${all(actuators)}</actuator>
  <sensor>${all(gyro)}</sensor>
</mujoco>`;
}
