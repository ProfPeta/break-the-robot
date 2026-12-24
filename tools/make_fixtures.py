"""Writes tests/fixtures/ref_trace.json from the native MuJoCo + onnxruntime reference.

* "trace": 500 control steps from the exact keyframe (no noise): obs, action, pelvis qpos.
* "states": every 25th step's full state before the step, plus the obs and action computed from it.
"""
import json
from pathlib import Path
import numpy as np
import ref_rollout as r

sim = r.Sim()
sim.reset(0, 0.0)
sim.command = np.array([0.6, 0.0, 0.0])
trace, states = [], []
for i in range(500):
    pre = {
        "tick": int(sim.step_count), "qpos": sim.data.qpos.tolist(), "qvel": sim.data.qvel.tolist(),
        "last_action": sim.last_action.tolist(),
    }
    obs, action = sim.control_step()
    trace.append({"obs": obs.tolist(), "action": action.tolist(), "qpos": sim.data.qpos[:7].tolist()})
    if i % 25 == 0:
        states.append({**pre, "obs": obs.tolist(), "action": action.tolist()})
out = Path(__file__).resolve().parent.parent / "tests/fixtures/ref_trace.json"
out.write_text(json.dumps({"command": [0.6, 0, 0], "trace": trace, "states": states}, separators=(",", ":")))
print(out, out.stat().st_size // 1024, "KiB", len(trace), "steps", len(states), "states")
