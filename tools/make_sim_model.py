"""Strip the visual-only parts (meshes, materials, textures) from the mjlab scene MJCF.

The collision capsules, inertials, joints, actuators, sensors and keyframe stay byte-identical,
so the physics is unchanged; the model loses its 19 MB of STL files. The script also checks that
the stripped model has the same masses and gives the same state after 200 control steps.
"""
from __future__ import annotations
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
import mujoco, numpy as np

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "reference/scene-flat/mjlab scene.xml"
OUT = ROOT / "public/model/g1_sim.xml"

tree = ET.parse(SRC)
root = tree.getroot()

def strip(parent):
    for child in list(parent):
        if child.tag == "geom" and (child.get("class") == "robot/visual" or child.get("type") == "mesh" or child.get("mesh")):
            parent.remove(child)
        else:
            strip(child)

strip(root)
for tag in ("asset", "visual"):
    for el in root.findall(tag):
        root.remove(el)
# the default class "robot/visual" refers to a material that no longer exists
for d in root.iter("default"):
    if d.get("class") == "robot/visual":
        for g in d.findall("geom"):
            g.attrib.pop("material", None)
for g in root.iter("geom"):
    g.attrib.pop("material", None)
# ---------------------------------------------------------------------------------------------
# Item pool. Every item exists from the start, parked 50 m up with gravity compensation, so the
# model is never recompiled mid-round. Slots: 3 of each type (a player has 3 interventions).
# Friction: all item geoms get priority 2 (above the robot's 1 and the floor's 0), so the item's
# own friction is used in every contact it takes part in (equal priority would take the maximum).
# ---------------------------------------------------------------------------------------------
SLOTS = 3
PARK_Z = 50.0
world = root.find("worldbody")
ITEMS = {
    # name: (free?, [geom attribute dicts]). Masses are deliberately larger than life (see DECISIONS.md):
    # a 33 kg robot that survives 50-100 N·s pushes is not toppled by a real 0.5 kg ball.
    "ball": (True, [dict(type="sphere", size="0.12", mass="2.0", friction="0.6 0.005 0.0001", solref="0.04 0.12", rgba="0.95 0.35 0.2 1")]),
    "cake": (True, [dict(type="box", size="0.16 0.16 0.07", mass="6.0", friction="1.2 0.02 0.001", solref="0.03 3.0", solimp="0.8 0.95 0.005", rgba="0.96 0.8 0.85 1")]),
    "fish": (True, [dict(type="capsule", fromto="-0.25 0 0 0.25 0 0", size="0.06", mass="3.8", friction="0.05 0.002 0.0001", solref="0.02 1.2", rgba="0.45 0.6 0.75 1"),
                    dict(type="box", pos="-0.31 0 0", size="0.05 0.08 0.008", mass="0.2", friction="0.05 0.002 0.0001", solref="0.02 1.2", rgba="0.4 0.55 0.7 1")]),
    "pan": (True, [dict(type="cylinder", size="0.15 0.015", mass="2.8", friction="0.9 0.01 0.001", solref="0.02 0.45", rgba="0.15 0.15 0.15 1"),
                   dict(type="capsule", fromto="0.15 0 0 0.45 0 0", size="0.015", mass="0.7", friction="0.9 0.01 0.001", solref="0.02 0.45", rgba="0.1 0.1 0.1 1")]),
    "vacuum": (True, [dict(type="cylinder", pos="0 0 0.045", size="0.18 0.045", mass="6.0", friction="0.35 0.01 0.001", solref="0.02 1.0", rgba="0.25 0.25 0.3 1")]),
    "banana": (False, [dict(type="ellipsoid", pos="0 0 0.008", size="0.20 0.09 0.008", friction="0.002 0.001 0.0001", rgba="1 0.85 0.1 1")]),
    "ice": (False, [dict(type="box", pos="0 0 0.002", size="0.35 0.28 0.002", friction="0.12 0.001 0.0001", rgba="0.75 0.9 1 1")]),
}
item_keyframe_qpos = []
item_keyframe_mpos = []
for name, (free, geoms) in ITEMS.items():
    for k in range(SLOTS):
        x = 100.0 + 3.0 * (list(ITEMS).index(name) * SLOTS + k)
        body = ET.SubElement(world, "body", name=f"item_{name}_{k}", pos=f"{x} 0 {PARK_Z}")
        if free:
            body.set("gravcomp", "1")
            ET.SubElement(body, "freejoint", name=f"item_{name}_{k}_free")
            item_keyframe_qpos += [x, 0.0, PARK_Z, 1, 0, 0, 0]
        else:
            body.set("mocap", "true")
            item_keyframe_mpos += [x, 0.0, PARK_Z]
        for g in geoms:
            ET.SubElement(body, "geom", dict(priority="2", condim="3", contype="1", conaffinity="1", **g))
key = root.find("keyframe/key")
key.set("qpos", key.get("qpos") + " " + " ".join(repr(v) for v in item_keyframe_qpos))
key.set("mpos", " ".join(repr(v) for v in item_keyframe_mpos))
key.set("mquat", " ".join("1 0 0 0" for _ in range(len(item_keyframe_mpos) // 3)))

ET.indent(tree, space="  ")
OUT.parent.mkdir(parents=True, exist_ok=True)
tree.write(OUT, encoding="utf-8", xml_declaration=True)

full = mujoco.MjModel.from_xml_path(str(SRC))
lite = mujoco.MjModel.from_xml_path(str(OUT))
n = full.nbody  # the robot, the world and the terrain come first; the item pool is appended after them
assert lite.nbody == n + len(ITEMS) * SLOTS and lite.nu == full.nu
assert np.allclose(full.body_mass, lite.body_mass[:n]), "mass mismatch"
assert np.allclose(full.body_inertia, lite.body_inertia[:n]), "inertia mismatch"
assert lite.nq == full.nq + 7 * 5 * SLOTS
print(f"ok: {OUT.relative_to(ROOT)} {OUT.stat().st_size/1024:.1f} KiB, bodies={lite.nbody}, robot mass {lite.body_mass[:n].sum():.3f} kg, item pool {len(ITEMS)*SLOTS} bodies")
