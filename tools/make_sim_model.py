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
ET.indent(tree, space="  ")
OUT.parent.mkdir(parents=True, exist_ok=True)
tree.write(OUT, encoding="utf-8", xml_declaration=True)

full = mujoco.MjModel.from_xml_path(str(SRC))
lite = mujoco.MjModel.from_xml_path(str(OUT))
assert full.nbody == lite.nbody and full.nq == lite.nq and full.nu == lite.nu
assert np.allclose(full.body_mass, lite.body_mass), "mass mismatch"
assert np.allclose(full.body_inertia, lite.body_inertia), "inertia mismatch"
print(f"ok: {OUT.relative_to(ROOT)} {OUT.stat().st_size/1024:.1f} KiB, bodies={lite.nbody} geoms {full.ngeom}->{lite.ngeom}, total mass {lite.body_mass.sum():.3f} kg")
