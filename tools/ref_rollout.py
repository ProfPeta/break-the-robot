"""Reference rollout of the G1 walking policy in native MuJoCo + onnxruntime.

Everything here is written from the upstream source (unitree_rl_mjlab, mjlab), not guessed:
  obs (98) = base_ang_vel(3) | projected_gravity(3) | command(3) | phase(2)
             | joint_pos - default(29) | joint_vel(29) | last_action(29)
  ctrl     = default + action_scale * action   (position servos in the MJCF)
  physics  = 0.005 s timestep, decimation 4 -> 50 Hz policy, implicitfast
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import mujoco
import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
SCENE = ROOT / "public/model/g1_sim.xml"
POLICY = ROOT / "public/model/policy.onnx"
UPSTREAM_POLICY = (
    ROOT / "reference/mjswan_playground/.cache/unitree_rl_mjlab/deploy/robots/g1/config/policy/velocity/v0/exported/policy.onnx"
)

JOINTS = [
    "left_hip_pitch", "left_hip_roll", "left_hip_yaw", "left_knee", "left_ankle_pitch", "left_ankle_roll",
    "right_hip_pitch", "right_hip_roll", "right_hip_yaw", "right_knee", "right_ankle_pitch", "right_ankle_roll",
    "waist_yaw", "waist_roll", "waist_pitch",
    "left_shoulder_pitch", "left_shoulder_roll", "left_shoulder_yaw", "left_elbow", "left_wrist_roll", "left_wrist_pitch", "left_wrist_yaw",
    "right_shoulder_pitch", "right_shoulder_roll", "right_shoulder_yaw", "right_elbow", "right_wrist_roll", "right_wrist_pitch", "right_wrist_yaw",
]
JOINTS = [f"robot/{j}_joint" for j in JOINTS]
DEFAULT = np.array([
    -0.1, 0, 0, 0.3, -0.2, 0, -0.1, 0, 0, 0.3, -0.2, 0, 0, 0, 0,
    0.35, 0.18, 0, 0.87, 0, 0, 0, 0.35, -0.18, 0, 0.87, 0, 0, 0,
], dtype=np.float64)
DECIMATION = 4
STEPS_PER_PERIOD = 30  # 0.6 s gait clock at 50 Hz


class Sim:
    def __init__(self, policy_path: Path = POLICY):
        self.model = mujoco.MjModel.from_xml_path(str(SCENE))
        self.data = mujoco.MjData(self.model)
        m = self.model
        self.qadr = np.array([m.jnt_qposadr[m.joint(j).id] for j in JOINTS])
        self.vadr = np.array([m.jnt_dofadr[m.joint(j).id] for j in JOINTS])
        # actuator index per joint, looked up by joint name (order differs from the policy's)
        act_for_joint = {int(m.actuator_trnid[i, 0]): i for i in range(m.nu)}
        self.act = np.array([act_for_joint[m.joint(j).id] for j in JOINTS])
        # 0.25 * effort_limit / stiffness, exactly as upstream derives it from the actuators
        self.action_scale = np.array([0.25 * m.actuator_forcerange[a, 1] / m.actuator_gainprm[a, 0] for a in self.act])
        self.pelvis = m.body("robot/pelvis").id
        self.gyro = m.sensor("robot/imu_ang_vel")
        self.sess = ort.InferenceSession(str(policy_path), providers=["CPUExecutionProvider"])
        self.reset()

    def reset(self, seed: int = 0, joint_noise: float = 0.0):
        m, d = self.model, self.data
        mujoco.mj_resetDataKeyframe(m, d, 0)
        if joint_noise:
            rng = np.random.default_rng(seed)
            d.qpos[self.qadr] += rng.uniform(-joint_noise, joint_noise, 29)
        d.ctrl[self.act] = DEFAULT
        mujoco.mj_forward(m, d)
        self.last_action = np.zeros(29)
        self.step_count = 0
        self.command = np.array([0.0, 0.0, 0.0])

    def projected_gravity(self) -> np.ndarray:
        r = self.data.xmat[self.pelvis].reshape(3, 3)
        return r.T @ np.array([0.0, 0.0, -1.0])

    def observe(self) -> np.ndarray:
        d = self.data
        ang_vel = d.sensordata[self.gyro.adr[0] : self.gyro.adr[0] + 3]
        standing = np.linalg.norm(self.command) < 0.1
        a = self.step_count * 2.0 * math.pi / STEPS_PER_PERIOD
        phase = np.zeros(2) if standing else np.array([math.sin(a), math.cos(a)])
        return np.concatenate([
            ang_vel, self.projected_gravity(), self.command, phase,
            d.qpos[self.qadr] - DEFAULT, d.qvel[self.vadr], self.last_action,
        ]).astype(np.float32)

    def policy(self, obs: np.ndarray) -> np.ndarray:
        return self.sess.run(None, {"obs": obs[None, :]})[0][0].astype(np.float64)

    def control_step(self):
        obs = self.observe()
        action = self.policy(obs)
        self.data.ctrl[self.act] = DEFAULT + self.action_scale * action
        for _ in range(DECIMATION):
            mujoco.mj_step(self.model, self.data)
        mujoco.mj_forward(self.model, self.data)  # as mjlab: fresh sensors/poses for the next obs
        self.last_action = action
        self.step_count = (self.step_count + 1) % STEPS_PER_PERIOD
        return obs, action

    def tilt_deg(self) -> float:
        return math.degrees(math.acos(max(-1.0, min(1.0, -self.projected_gravity()[2]))))


def rollout(seed: int, vx: float, seconds: float, joint_noise: float, trace: bool = False):
    sim = Sim()
    sim.reset(seed, joint_noise)
    sim.command = np.array([vx, 0.0, 0.0])
    rows = []
    max_tilt = 0.0
    fell_at = None
    for i in range(int(seconds * 50)):
        obs, action = sim.control_step()
        t = sim.tilt_deg()
        max_tilt = max(max_tilt, t)
        if trace:
            rows.append({"obs": obs.tolist(), "action": action.tolist(), "qpos": sim.data.qpos[:7].tolist()})
        if t > 70.0 and fell_at is None:
            fell_at = (i + 1) / 50
            break
    return {
        "seed": seed, "vx": vx, "fell_at": fell_at, "max_tilt": max_tilt,
        "x": float(sim.data.qpos[0]), "z": float(sim.data.qpos[2]),
    }, rows


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=5)
    ap.add_argument("--vx", type=float, default=0.6)
    ap.add_argument("--seconds", type=float, default=60.0)
    ap.add_argument("--noise", type=float, default=0.02)
    ap.add_argument("--trace", type=str, default="")
    a = ap.parse_args()
    ok = 0
    for s in range(a.seeds):
        res, rows = rollout(s, a.vx, a.seconds, a.noise, trace=bool(a.trace) and s == 0)
        ok += res["fell_at"] is None
        print(json.dumps(res))
        if a.trace and s == 0:
            Path(a.trace).write_text(json.dumps(rows))
    print(f"survived {ok}/{a.seeds}", file=sys.stderr)
