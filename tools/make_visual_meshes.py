"""Build the decimated visual meshes of the robot for the browser (Phase 5, "Look").

Input (git-ignored `reference/scene-flat/`, the mjlab scene of the walking task):
  * `mjlab scene.xml` : which mesh sits on which body, with which local pose and material
  * `robot/*.STL`     : the original visual meshes (19 MB, from MuJoCo Menagerie's `unitree_g1`,
                        BSD-3-Clause, see THIRD_PARTY_NOTICES.md)

Output (shipped):
  * `public/model/g1_visual.bin`  : all geometry, little endian, every array 4-byte aligned
  * `public/model/g1_visual.json` : manifest, bodies are addressed by the sim's body NAME

Pipeline, per STL mesh:
  1. weld vertices, drop degenerate triangles
  2. quadric edge-collapse decimation (fast-simplification) to a per-mesh triangle budget; the
     budgets are proportional to (original triangles)^0.6, clamped, and scaled so the whole robot
     lands near TARGET_TRIANGLES
  3. smooth vertex normals: angle-weighted, but only across faces within CREASE_DEG of each other,
     so panel edges stay sharp (vertices are split along creases)
  4. optional accent overlay: the part of a mesh between planes (a yellow band round the chest) is
     clipped out with clean edges and shipped as a second part flagged "overlay"; the viewer draws it
     over the grey shell with a depth offset, so the boundary is crisp whatever the triangulation
  5. quantize: positions int16 over the part's bounding box, normals int8, indices uint16

Binary layout of one part (offsets are in the manifest, all in bytes from the file start):
  positions  int16 x 3 per vertex   (value q -> min + (q + 32768) / 65535 * size, per axis)
  normals    int8  x 3 per vertex   (value / 127), padded to a multiple of 4 bytes
  indices    uint16 x 3 per triangle, padded to a multiple of 4 bytes

Left out on purpose: `logo_link.STL`, the manufacturer's logo plate on the chest. The game shows no
logo or brand marking.

Run:  cd tools && .venv/bin/python make_visual_meshes.py
"""
from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from pathlib import Path

import fast_simplification
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parent.parent
SCENE = ROOT / "reference/scene-flat/mjlab scene.xml"
MESH_DIR = ROOT / "reference/scene-flat"
OUT_BIN = ROOT / "public/model/g1_visual.bin"
OUT_JSON = ROOT / "public/model/g1_visual.json"

TARGET_TRIANGLES = 38_000
MIN_TRIANGLES = 120
MAX_TRIANGLES = 5_500
CREASE_DEG = 38.0
OVERLAY_LIFT = 0.0006  # metres
SKIP_MESHES = {"robot/logo_link"}  # brand marking: not shipped

# Palette for a white laboratory: light grey shell, dark grey joints, one yellow accent.
GREY = "#cfcfcf"
DARK = "#2e2e2e"
ACCENT = "#FFD100"
MATERIAL_COLOR = {"robot/silver": GREY, "robot/black": DARK}


# mesh name -> clip planes (normal, offset) keeping n.p >= offset; the clipped piece becomes the yellow overlay.
# Torso: a band round the chest, 0.11 m <= z <= 0.18 m in the torso frame (visible from every side).
ACCENT_CLIP = {
    "robot/torso_link": [((0.0, 0.0, 1.0), 0.11), ((0.0, 0.0, -1.0), -0.18)],
}


def clip_polygon_planes(
    pos: np.ndarray, nrm: np.ndarray, faces: np.ndarray, planes: list[tuple[tuple[float, float, float], float]]
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Sutherland-Hodgman clip of every triangle against the planes. Normals are interpolated. Returns pos, nrm, faces."""
    out_p: list[np.ndarray] = []
    out_n: list[np.ndarray] = []
    out_f: list[tuple[int, int, int]] = []
    for tri in faces:
        poly = [(pos[i], nrm[i]) for i in tri]
        for n, d in planes:
            n = np.asarray(n)
            nxt = []
            for k in range(len(poly)):
                (p0, n0), (p1, n1) = poly[k], poly[(k + 1) % len(poly)]
                d0, d1 = n @ p0 - d, n @ p1 - d
                if d0 >= 0:
                    nxt.append((p0, n0))
                if (d0 >= 0) != (d1 >= 0):
                    t = d0 / (d0 - d1)
                    nn = n0 + (n1 - n0) * t
                    nxt.append((p0 + (p1 - p0) * t, nn / max(np.linalg.norm(nn), 1e-12)))
            poly = nxt
            if len(poly) < 3:
                break
        if len(poly) < 3:
            continue
        base = len(out_p)
        for p_, n_ in poly:
            out_p.append(p_)
            out_n.append(n_)
        for k in range(1, len(poly) - 1):
            out_f.append((base, base + k, base + k + 1))
    return np.array(out_p), np.array(out_n), np.array(out_f, dtype=np.int64)


def load_scene() -> tuple[dict[str, str], list[dict]]:
    """Mesh name -> STL file, and the visual geoms in document order (body name, mesh, pos, quat, material)."""
    root = ET.parse(SCENE).getroot()
    files = {m.get("name"): m.get("file") for m in root.find("asset").findall("mesh")}
    geoms: list[dict] = []

    def walk(body: ET.Element, name: str) -> None:
        for child in body:
            if child.tag == "geom" and child.get("mesh"):
                geoms.append({
                    "body": name,
                    "mesh": child.get("mesh"),
                    "pos": [float(v) for v in child.get("pos", "0 0 0").split()],
                    "quat": [float(v) for v in child.get("quat", "1 0 0 0").split()],
                    "material": child.get("material"),
                })
            elif child.tag == "body":
                walk(child, child.get("name"))

    walk(root.find("worldbody"), "world")
    return files, geoms


def load_mesh(path: Path) -> tuple[np.ndarray, np.ndarray]:
    m = trimesh.load(path, force="mesh", process=False)
    m.merge_vertices()
    m.update_faces(m.nondegenerate_faces())
    m.remove_unreferenced_vertices()
    return np.asarray(m.vertices, dtype=np.float64), np.asarray(m.faces, dtype=np.int64)


def cluster(v: np.ndarray, f: np.ndarray, cells: int) -> tuple[np.ndarray, np.ndarray]:
    """Vertex clustering on a grid of `cells` cells along the bounding-box diagonal (loosens meshes the quadric pass cannot reduce)."""
    cell = np.linalg.norm(v.max(axis=0) - v.min(axis=0)) / cells
    _, inv = np.unique(np.round(v / cell), axis=0, return_inverse=True)
    inv = inv.ravel()
    cnt = np.bincount(inv)
    nv = np.stack([np.bincount(inv, weights=v[:, k]) for k in range(3)], axis=1) / cnt[:, None]
    nf = inv[f]
    keep = (nf[:, 0] != nf[:, 1]) & (nf[:, 1] != nf[:, 2]) & (nf[:, 0] != nf[:, 2])
    return nv, nf[keep]


def decimate(v: np.ndarray, f: np.ndarray, target: int) -> tuple[np.ndarray, np.ndarray]:
    if len(f) <= target:
        return v, f

    def qem(v_: np.ndarray, f_: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        pv, pf = fast_simplification.simplify(v_.astype(np.float32), f_.astype(np.int32), target_count=target, agg=7)
        m = trimesh.Trimesh(pv.astype(np.float64), pf, process=False)
        m.update_faces(m.nondegenerate_faces())
        m.remove_unreferenced_vertices()
        return np.asarray(m.vertices), np.asarray(m.faces)

    out = qem(v, f)
    if len(out[1]) > 1.1 * target:  # the quadric pass got stuck on topology: cluster first
        out = qem(*cluster(v, f, 150))
    return out


def face_normals_areas(v: np.ndarray, f: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    n = np.cross(b - a, c - a)
    ln = np.linalg.norm(n, axis=1)
    return n / np.maximum(ln, 1e-18)[:, None], ln * 0.5


def smooth_split(v: np.ndarray, f: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vertex normals that respect creases. Returns (positions, normals, faces) with vertices split along creases."""
    fn, _ = face_normals_areas(v, f)
    # interior angle of every face corner, used as weight
    ang = np.zeros(f.shape)
    for k in range(3):
        p, q, r = v[f[:, k]], v[f[:, (k + 1) % 3]], v[f[:, (k + 2) % 3]]
        e1, e2 = q - p, r - p
        cosang = np.einsum("ij,ij->i", e1, e2) / np.maximum(np.linalg.norm(e1, axis=1) * np.linalg.norm(e2, axis=1), 1e-18)
        ang[:, k] = np.arccos(np.clip(cosang, -1, 1))
    cos_crease = np.cos(np.radians(CREASE_DEG))
    incident: list[list[int]] = [[] for _ in range(len(v))]
    for fi, tri in enumerate(f):
        for k in range(3):
            incident[tri[k]].append(fi * 3 + k)
    out_pos: list[np.ndarray] = []
    out_nrm: list[np.ndarray] = []
    corner_vertex = np.zeros(len(f) * 3, dtype=np.int64)
    for vi, corners in enumerate(incident):
        corners = np.array(corners)
        faces = corners // 3
        w = ang[faces, corners % 3]
        n = fn[faces]
        same = (n @ n.T) >= cos_crease  # [i, j]: face j contributes to the normal at corner i
        summed = (same * w[None, :]) @ n
        summed /= np.maximum(np.linalg.norm(summed, axis=1), 1e-18)[:, None]
        # corners whose smoothed normals are nearly equal share one output vertex
        keys: dict[tuple, int] = {}
        for ci, c in enumerate(corners):
            key = tuple(np.round(summed[ci] * 40).astype(int))
            if key not in keys:
                keys[key] = len(out_pos)
                out_pos.append(v[vi])
                out_nrm.append(summed[ci])
            corner_vertex[c] = keys[key]
    return np.array(out_pos), np.array(out_nrm), corner_vertex.reshape(-1, 3)


def pad4(buf: bytearray) -> None:
    buf.extend(b"\0" * (-len(buf) % 4))


def main() -> None:
    files, geoms = load_scene()
    geoms = [g for g in geoms if g["mesh"] not in SKIP_MESHES]

    # ---- load, then pick budgets
    raw: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for g in geoms:
        if g["mesh"] not in raw:
            raw[g["mesh"]] = load_mesh(MESH_DIR / files[g["mesh"]])
    weights = {m: float(len(f)) ** 0.6 for m, (_, f) in raw.items()}
    scale = TARGET_TRIANGLES / sum(weights.values())
    budget = {m: int(min(MAX_TRIANGLES, max(MIN_TRIANGLES, w * scale, 0))) for m, w in weights.items()}
    # the clamps move the total: rescale the unclamped meshes once
    free = [m for m in budget if MIN_TRIANGLES < budget[m] < MAX_TRIANGLES]
    fixed = sum(budget[m] for m in budget if m not in free)
    k = (TARGET_TRIANGLES - fixed) / max(1, sum(budget[m] for m in free))
    for m in free:
        budget[m] = int(min(MAX_TRIANGLES, max(MIN_TRIANGLES, budget[m] * k)))

    # ---- process each mesh into one or two parts
    blob = bytearray()
    bodies: dict[str, list[dict]] = {}
    report = []
    total_tri = total_vert = 0
    for g in geoms:
        mesh = g["mesh"]
        v0, f0 = raw[mesh]
        v, f = decimate(v0, f0, budget[mesh])
        pos, nrm, faces = smooth_split(v, f)
        base_color = MATERIAL_COLOR[g["material"]]
        selections = [(base_color, False, pos, nrm, faces)]
        if mesh in ACCENT_CLIP:
            ap, an, af = clip_polygon_planes(pos, nrm, faces, ACCENT_CLIP[mesh])
            ap = ap + an * OVERLAY_LIFT  # lift off the shell so it never z-fights
            selections.append((ACCENT, True, ap, an, af))
        for color, overlay, sp, sn, sf in selections:
            if len(sf) == 0:
                continue
            used, inv = np.unique(sf.ravel(), return_inverse=True)
            pp, pn, pidx = sp[used], sn[used], inv.reshape(-1, 3)
            lo, hi = pp.min(axis=0), pp.max(axis=0)
            size = np.maximum(hi - lo, 1e-9)
            q = np.round((pp - lo) / size * 65535 - 32768).astype(np.int16)
            n8 = np.round(np.clip(pn, -1, 1) * 127).astype(np.int8)
            part = {
                "mesh": mesh.split("/")[-1],
                "color": color,
                "overlay": overlay,
                "pos": g["pos"],
                "quat": g["quat"],  # w x y z, as in MuJoCo
                "min": [round(float(x), 6) for x in lo],
                "size": [round(float(x), 6) for x in size],
                "vertices": int(len(pp)),
                "triangles": int(len(pidx)),
                "posOffset": len(blob),
            }
            blob.extend(q.astype("<i2").tobytes())
            pad4(blob)
            part["normalOffset"] = len(blob)
            blob.extend(n8.tobytes())
            pad4(blob)
            part["indexOffset"] = len(blob)
            blob.extend(pidx.astype("<u2").tobytes())
            pad4(blob)
            bodies.setdefault(g["body"], []).append(part)
            total_tri += len(pidx)
            total_vert += len(pp)
        report.append((mesh, len(f0), len(f), len(faces), len(pos)))

    manifest = {
        "version": 1,
        "source": "MuJoCo Menagerie unitree_g1 meshes via the mjlab scene (BSD-3-Clause, Unitree), decimated",
        "triangles": total_tri,
        "vertices": total_vert,
        "bodies": bodies,
    }
    OUT_BIN.write_bytes(bytes(blob))
    OUT_JSON.write_text(json.dumps(manifest, separators=(",", ":")))

    print(f"{'mesh':36s} {'orig':>7s} {'decim':>6s} {'tris':>6s} {'verts':>6s}")
    for name, a, b, c, d in report:
        print(f"{name:36s} {a:7d} {b:6d} {c:6d} {d:6d}")
    print(f"\nparts: {sum(len(p) for p in bodies.values())} on {len(bodies)} bodies")
    print(f"total: {total_tri} triangles, {total_vert} vertices")
    print(f"g1_visual.bin  {OUT_BIN.stat().st_size / 1e6:.3f} MB")
    print(f"g1_visual.json {OUT_JSON.stat().st_size / 1e3:.1f} kB")
    print(f"shipped total  {(OUT_BIN.stat().st_size + OUT_JSON.stat().st_size) / 1e6:.3f} MB")


if __name__ == "__main__":
    main()
