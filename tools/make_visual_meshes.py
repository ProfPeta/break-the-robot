"""Build the decimated, material-separated visual meshes of the robot for the browser (Phase 5, "Look").

Input (git-ignored `reference/scene-flat/`, the mjlab scene of the walking task):
  * `mjlab scene.xml` : which mesh sits on which body, with which local pose
  * `robot/*.STL`     : the original visual meshes (19 MB, from MuJoCo Menagerie's `unitree_g1`,
                        BSD-3-Clause, see THIRD_PARTY_NOTICES.md)
  * `public/model/g1_sim.xml` : the sim model, used only for the standing pose (forward kinematics of
                        the `init_state` keyframe) so ambient occlusion sees the neighbouring parts

Output (shipped):
  * `public/model/g1_visual.bin`  : all geometry, little endian, every array 4-byte aligned
  * `public/model/g1_visual.json` : manifest, bodies are addressed by the sim's body NAME

Pipeline, per STL mesh:
  1. weld vertices, drop degenerate triangles, split into connected components (an STL is several
     shells: outer panel, inner frame, sole, pins ...). Components are sorted by area, largest first.
  2. every component gets a material (`MESH_RULES`: shell / graphite / metal / rubber) and a budget
     of triangles (global target, weights ~ triangles^0.55 x importance)
  3. quadric edge-collapse decimation (fast-simplification) of each component on its own
  4. smooth vertex normals: angle-weighted, only across faces within CREASE_DEG of each other
     (vertices are split along creases), then refined with the normals of the ORIGINAL surface
     (same smoothing group only), so curved panels keep their original shading at a fraction of the triangles
  5. optional cuts (a plane clip with exact edges): the yellow accent band round the chest becomes a
     second part flagged "overlay"; the head is cut into dome and collar
  6. ambient occlusion baked per vertex: cosine-weighted rays (Embree) from every vertex of the ORIGINAL
     meshes, with all parts of the robot in its standing pose as occluders, a short distance falloff,
     a little smoothing along mesh edges; transferred to the decimated vertices by nearest neighbours
  7. quantize: positions int16 over the part's bounding box, normals int8, AO uint8, indices uint16

Binary layout of one part (offsets are in the manifest, all in bytes from the file start):
  positions  int16 x 3 per vertex   (value q -> min + (q + 32768) / 65535 * size, per axis)
  normals    int8  x 3 per vertex   (value / 127), padded to a multiple of 4 bytes
  ao         uint8 per vertex       (value / 255, 1 = open, 0 = fully occluded), padded to a multiple of 4 bytes
  indices    uint16 x 3 per triangle, padded to a multiple of 4 bytes

Left out on purpose: `logo_link.STL`, the manufacturer's logo plate on the chest. The game shows no
logo or brand marking.

Run:  cd tools && .venv/bin/python make_visual_meshes.py
"""
from __future__ import annotations

import json
import os
import xml.etree.ElementTree as ET
from pathlib import Path

import fast_simplification
import mujoco
import numpy as np
import trimesh
from embreex import rtcore_scene
from embreex.mesh_construction import TriangleMesh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
SCENE = ROOT / "reference/scene-flat/mjlab scene.xml"
MESH_DIR = ROOT / "reference/scene-flat"
SIM_XML = ROOT / "public/model/g1_sim.xml"
OUT_BIN = ROOT / "public/model/g1_visual.bin"
OUT_JSON = ROOT / "public/model/g1_visual.json"

TARGET_TRIANGLES = 66_000
MIN_TRIANGLES = 24
SMOOTH_ITERATIONS = {"torso_link": 18, "pelvis_contour_link": 10, "head_link": 6}  # per mesh, Taubin pairs
MAX_TRIANGLES = 10_000  # per component
CREASE_DEG = 40.0
OVERLAY_LIFT = 0.0006  # metres
SKIP_MESHES = {"robot/logo_link"}  # brand marking: not shipped
AO_RAYS = 56
AO_DISTANCE = 0.11  # metres: occluders farther away than this do not count
AO_SEED = 7
REFINE = float(os.environ.get('REFINE', '0.85'))  # weight of the original surface's normals

# Per mesh: (importance, [material of the components in order of area, largest first; the last entry repeats]).
# Materials are named here and given their look (colour, roughness, metalness) in src/render/robotVisual.ts.
MESH_RULES: dict[str, tuple[float, list[str]]] = {
    "pelvis": (1.0, ["graphite"]),
    "pelvis_contour_link": (1.3, ["shell"]),
    "hip_pitch_link": (1.0, ["graphite", "metal"]),
    "hip_roll_link": (1.0, ["shell", "graphite"]),
    "hip_yaw_link": (1.0, ["shell", "graphite"]),
    "knee_link": (2.0, ["shell", "shell", "graphite", "graphite", "metal"]),
    "ankle_pitch_link": (0.9, ["graphite"]),
    "ankle_roll_link": (1.2, ["shell", "rubber", "graphite", "metal"]),
    "waist_yaw_link": (0.4, ["graphite"]),
    "waist_roll_link": (0.5, ["graphite"]),
    "torso_link": (3.0, ["shell", "shell", "graphite", "graphite", "graphite", "metal"]),
    "head_link": (1.5, ["shell", "rubber"]),
    "shoulder_pitch_link": (1.0, ["graphite"]),
    "shoulder_roll_link": (1.0, ["shell"]),
    "shoulder_yaw_link": (1.0, ["shell", "graphite"]),
    "elbow_link": (1.1, ["shell"]),
    "wrist_roll_link": (0.9, ["graphite"]),
    "wrist_pitch_link": (0.9, ["shell"]),
    "wrist_yaw_link": (0.9, ["graphite"]),
    "rubber_hand": (1.7, ["rubber"]),
}

# Components from this rank on sit inside the shells (motors, bearings, hidden from every angle): they are not shipped.
# (waist_yaw_link: the gear ring and fins between torso and pelvis stay, at a tenth of the budget.)
HIDDEN_FROM = {"torso_link": 5}
LOW_BUDGET_FROM = {"waist_yaw_link": 1}

# (short mesh name, component rank) -> clip planes (normal, offset) keeping n.p >= offset, in the mesh's own frame;
# the clipped piece becomes the yellow overlay.
# Torso shell: a band round the chest, 0.11 m <= z <= 0.18 m in the torso frame (visible from every side).
ACCENT_CLIP: dict[tuple[str, int], list[tuple[tuple[float, float, float], float]]] = {
    ("torso_link", 0): [((0.0, 0.0, 1.0), 0.11), ((0.0, 0.0, -1.0), -0.18)],
    ("torso_link", 1): [((0.0, 0.0, 1.0), 0.11), ((0.0, 0.0, -1.0), -0.18)],
}

# The helmet's face opening is empty in the STL: a dark ellipsoid fills it (centre, radii in the head mesh frame, x forward).
VISOR_CENTRE = (0.014, 0.0, 0.425)
VISOR_RADII = (0.024, 0.037, 0.046)

# The head helmet is cut at this height of its own bounding box (fraction): below is the collar (graphite).
HEAD_COLLAR_FRACTION = 0.36
# ... and the face frame: between the collar and this z (head mesh frame, metres) it is graphite, a bezel round the visor.
BEZEL_TOP = 0.448


def short(mesh: str) -> str:
    """`robot/left_hip_pitch_link` -> `hip_pitch_link`; `robot/torso_link` -> `torso_link`."""
    n = mesh.split("/")[-1]
    for pre in ("left_", "right_"):
        if n.startswith(pre):
            n = n[len(pre):]
    return n.replace("_rev_1_0", "")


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
    if not out_p:
        return np.zeros((0, 3)), np.zeros((0, 3)), np.zeros((0, 3), dtype=np.int64)
    return np.array(out_p), np.array(out_n), np.array(out_f, dtype=np.int64)


# ---------------------------------------------------------------------------------------------------- scene

def load_scene() -> tuple[dict[str, str], list[dict]]:
    """Mesh name -> STL file, and the visual geoms in document order (body name, mesh, pos, quat)."""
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
                })
            elif child.tag == "body":
                walk(child, child.get("name"))

    walk(root.find("worldbody"), "world")
    return files, geoms


def body_neighbours() -> dict[str, set[str]]:
    """Body name -> itself, its parent and its children (the bodies that can shade it in any pose)."""
    model = mujoco.MjModel.from_xml_path(str(SIM_XML))
    out: dict[str, set[str]] = {}
    for b in range(model.nbody):
        name = model.body(b).name
        out.setdefault(name, set()).add(name)
        parent = model.body(model.body_parentid[b]).name
        out[name].add(parent)
        out.setdefault(parent, set()).add(name)
    return out


def standing_pose() -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Body name -> (world position, world rotation matrix) in the `init_state` keyframe."""
    model = mujoco.MjModel.from_xml_path(str(SIM_XML))
    data = mujoco.MjData(model)
    mujoco.mj_resetDataKeyframe(model, data, 0)
    mujoco.mj_forward(model, data)
    out = {}
    for b in range(model.nbody):
        out[model.body(b).name] = (data.xpos[b].copy(), data.xmat[b].reshape(3, 3).copy())
    return out


def quat_matrix(q: list[float]) -> np.ndarray:
    w, x, y, z = q
    n = np.sqrt(w * w + x * x + y * y + z * z)
    w, x, y, z = w / n, x / n, y / n, z / n
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def load_mesh(path: Path) -> trimesh.Trimesh:
    m = trimesh.load(path, force="mesh", process=False)
    m.merge_vertices()
    m.update_faces(m.nondegenerate_faces())
    m.remove_unreferenced_vertices()
    return m


def split_components(m: trimesh.Trimesh) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Connected components, largest area first. Each is (vertices, faces, smooth vertex normals of the original,
    indices of its vertices in the whole mesh)."""
    f = np.asarray(m.faces)
    v = np.asarray(m.vertices, dtype=np.float64)
    n = len(v)
    g = coo_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(n, n))
    _, lab = connected_components(g, directed=False)
    flab = lab[f[:, 0]]
    area = np.bincount(flab, weights=np.asarray(m.area_faces), minlength=lab.max() + 1)
    vn = np.asarray(m.vertex_normals)
    comps = []
    for c in np.argsort(-area):
        sel = f[flab == c]
        if len(sel) == 0:
            continue
        used, inv = np.unique(sel.ravel(), return_inverse=True)
        comps.append((v[used], inv.reshape(-1, 3), vn[used], used))
    return comps


def ellipsoid(centre: tuple[float, float, float], radii: tuple[float, float, float], nu: int = 32, nv: int = 20) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Outward-facing UV ellipsoid: positions, normals, faces."""
    th = np.linspace(0, np.pi, nv + 1)
    ph = np.linspace(0, 2 * np.pi, nu, endpoint=False)
    T, P = np.meshgrid(th, ph, indexing="ij")
    unit = np.stack([np.sin(T) * np.cos(P), np.sin(T) * np.sin(P), np.cos(T)], axis=-1).reshape(-1, 3)
    pos = unit * np.array(radii) + np.array(centre)
    nrm = unit / np.array(radii)
    nrm /= np.linalg.norm(nrm, axis=1)[:, None]
    faces = []
    for i in range(nv):
        for j in range(nu):
            a, b = i * nu + j, i * nu + (j + 1) % nu
            c, d = (i + 1) * nu + j, (i + 1) * nu + (j + 1) % nu
            faces += [(a, c, b), (b, c, d)]
    return pos, nrm, np.array(faces)


def split_cavity(comp: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """A hollow shell with thickness (the helmet) has an outside and an inside. Returns [outside, inside] as components."""
    v, f, n, idx = comp
    fn, _ = face_normals_areas(v, f)
    centre = v[f].mean(axis=1)
    # the normal of an outside face points away from the middle of the dome, an inside face's towards it
    z = v[:, 2]
    dome = v[z > z.min() + 0.45 * (z.max() - z.min())]
    middle = dome.mean(axis=0)
    inside = np.einsum("ij,ij->i", fn, centre - middle) < 0
    out = []
    for sel in (~inside, inside):
        sub = f[sel]
        used, inv = np.unique(sub.ravel(), return_inverse=True)
        out.append((v[used], inv.reshape(-1, 3), n[used], idx[used]))
    return out


# ---------------------------------------------------------------------------------------------------- geometry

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
        if not corners:
            continue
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


def taubin_smooth(v: np.ndarray, f: np.ndarray, iterations: int) -> np.ndarray:
    """Shrink-free smoothing of the lumps in a coarse STL panel (lambda/mu steps). Vertices on the border of an open
    surface stay where they are, and neighbours across a crease (normals more than 40 degrees apart) are ignored,
    so edges and silhouettes are kept."""
    if iterations <= 0:
        return v
    fn, _ = face_normals_areas(v, f)
    vn = np.zeros_like(v)
    for k in range(3):
        np.add.at(vn, f[:, k], fn)
    vn /= np.maximum(np.linalg.norm(vn, axis=1), 1e-12)[:, None]
    e = np.r_[f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]
    # border vertices: edges used by one face only
    key = np.sort(e, axis=1)
    _, inv, cnt = np.unique(key[:, 0] * len(v) + key[:, 1], return_inverse=True, return_counts=True)
    border_edges = key[cnt[inv] == 1]
    pinned = np.zeros(len(v), dtype=bool)
    pinned[border_edges.ravel()] = True
    e = np.r_[e, e[:, ::-1]]
    ok = np.einsum("ij,ij->i", vn[e[:, 0]], vn[e[:, 1]]) >= np.cos(np.radians(40.0))
    e = e[ok]
    deg = np.bincount(e[:, 0], minlength=len(v)).astype(float)
    for it in range(iterations):
        for lam in (0.5, -0.53):
            acc = np.zeros_like(v)
            np.add.at(acc, e[:, 0], v[e[:, 1]])
            mean = np.where(deg[:, None] > 0, acc / np.maximum(deg, 1)[:, None], v)
            step = (mean - v) * lam
            step[pinned] = 0
            v = v + step
    return v


def smooth_vertex_normals(f: np.ndarray, n: np.ndarray, iterations: int = 6) -> np.ndarray:
    """Relax the original surface's vertex normals along mesh edges (the STLs are coarse and a little lumpy, which a glossy
    material shows). Neighbours more than 35 degrees away are not averaged in, so real edges stay."""
    e = np.r_[f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]
    e = np.r_[e, e[:, ::-1]]
    cos_edge = np.cos(np.radians(35.0))
    for _ in range(iterations):
        ok = np.einsum("ij,ij->i", n[e[:, 0]], n[e[:, 1]]) >= cos_edge
        acc = n.copy()
        np.add.at(acc, e[ok, 0], n[e[ok, 1]])
        n = acc / np.maximum(np.linalg.norm(acc, axis=1), 1e-12)[:, None]
    return n


def refine_normals(pos: np.ndarray, nrm: np.ndarray, ov: np.ndarray, on: np.ndarray) -> np.ndarray:
    """Blend the decimated normals with the original surface's: nearest original vertices whose normal is within
    25 degrees of the decimated one (same smoothing group) are averaged, so a hard edge is never smeared."""
    tree = cKDTree(ov)
    k = min(10, len(ov))
    dist, idx = tree.query(pos, k=k)
    cand = on[idx].reshape(len(pos), k, 3)
    ok = np.einsum("nkj,nj->nk", cand, nrm) >= np.cos(np.radians(25.0))
    w = ok / np.maximum(dist.reshape(len(pos), k), 1e-5)
    tot = w.sum(axis=1)
    mix = np.einsum("nk,nkj->nj", w, cand)
    has = tot > 0
    mix[has] /= tot[has, None]
    out = nrm.copy()
    out[has] = nrm[has] * (1 - REFINE) + mix[has] * REFINE
    return out / np.maximum(np.linalg.norm(out, axis=1), 1e-12)[:, None]


# ---------------------------------------------------------------------------------------------------- ambient occlusion

def hemisphere_dirs(n: int) -> np.ndarray:
    """Cosine-weighted directions around +z, kept at least ~8 degrees above the tangent plane (no self-hits on curved surfaces)."""
    i = np.arange(n) + 0.5
    u = i / n
    v = (i * 0.6180339887498949) % 1.0
    r = np.sqrt(u)
    z = np.sqrt(np.maximum(1 - r * r, 0.0))
    z = np.maximum(z, np.sin(np.radians(12.0)))
    xy = np.sqrt(np.maximum(1 - z * z, 0.0))
    ph = 2 * np.pi * v
    return np.stack([xy * np.cos(ph), xy * np.sin(ph), z], axis=1)


def bake_ao(world: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]], body_of: dict[str, str], near: dict[str, set[str]]) -> dict[str, np.ndarray]:
    """`world`: mesh name -> (world vertices, faces, world normals) of every mesh in the standing pose.
    A mesh is shaded by the meshes of its own body, its parent body and its child bodies only: an arm swinging past the
    torso must not leave a baked shadow on it. Returns mesh name -> per-vertex occlusion in [0, 1] (0 = open)."""
    rng = np.random.default_rng(AO_SEED)
    base = hemisphere_dirs(AO_RAYS)
    out: dict[str, np.ndarray] = {}
    scenes: dict[str, object] = {}
    for name, (wv, wf, wn) in world.items():
        body = body_of[name]
        if body not in scenes:
            sc = rtcore_scene.EmbreeScene()
            for other, (ov, of, _) in world.items():
                if body_of[other] in near[body]:
                    TriangleMesh(sc, ov.astype(np.float32), of.astype(np.int32))
            scenes[body] = sc
        scene = scenes[body]
        occ = np.zeros(len(wv))
        chunk = 12_000
        for s in range(0, len(wv), chunk):
            p = wv[s:s + chunk]
            n = wn[s:s + chunk]
            m = len(p)
            # tangent frame per vertex, randomly rotated about the normal (no banding)
            ref = np.where(np.abs(n[:, 2:3]) < 0.9, np.array([[0.0, 0.0, 1.0]]), np.array([[1.0, 0.0, 0.0]]))
            t1 = np.cross(n, ref)
            t1 /= np.maximum(np.linalg.norm(t1, axis=1), 1e-12)[:, None]
            t2 = np.cross(n, t1)
            a = rng.uniform(0, 2 * np.pi, size=m)
            c, sn = np.cos(a)[:, None], np.sin(a)[:, None]
            u1, u2 = t1 * c + t2 * sn, -t1 * sn + t2 * c
            d = base[None, :, 0:1] * u1[:, None, :] + base[None, :, 1:2] * u2[:, None, :] + base[None, :, 2:3] * n[:, None, :]
            o = np.repeat((p + n * 4e-4)[:, None, :], AO_RAYS, axis=1)
            res = scene.run(
                o.reshape(-1, 3).astype(np.float32),
                d.reshape(-1, 3).astype(np.float32),
                dists=np.float32(AO_DISTANCE),
                output=1,
            )
            hit = res["primID"] >= 0
            # hits closer than 3 mm are the surface itself or an overlapping shell, not a neighbour: ignored, then a ramp
            t = res["tfar"]
            near_w = np.where(hit, (1.0 - np.clip(t / AO_DISTANCE, 0, 1)) * np.clip((t - 0.003) / 0.007, 0, 1), 0.0)
            occ[s:s + chunk] = near_w.reshape(m, AO_RAYS).mean(axis=1)
        out[name] = occ
    return out


def smooth_over_edges(occ: np.ndarray, f: np.ndarray, iterations: int = 5) -> np.ndarray:
    n = len(occ)
    e = np.r_[f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]
    adj = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr()
    adj = adj + adj.T
    deg = np.asarray(adj.sum(axis=1)).ravel()
    for _ in range(iterations):
        occ = 0.5 * occ + 0.5 * (adj @ occ) / np.maximum(deg, 1)
    return occ


def openness(occ: np.ndarray) -> np.ndarray:
    """Occlusion (0 = open) -> openness shipped to the browser; a gentle curve so flat open surfaces stay at 1."""
    return np.clip(1.0 - 1.55 * occ, 0.0, 1.0) ** 1.15


# ---------------------------------------------------------------------------------------------------- output

def pad4(buf: bytearray) -> None:
    buf.extend(b"\0" * (-len(buf) % 4))


def main() -> None:
    files, geoms = load_scene()
    geoms = [g for g in geoms if g["mesh"] not in SKIP_MESHES]
    pose = standing_pose()

    # ---- load, split into components, assemble the standing robot for the AO
    meshes: dict[str, trimesh.Trimesh] = {}
    comps: dict[str, list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]] = {}
    world: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
    for g in geoms:
        name = g["mesh"]
        m = load_mesh(MESH_DIR / files[name])
        meshes[name] = m
        sn = short(name)
        if sn in SMOOTH_ITERATIONS:
            sv = taubin_smooth(np.asarray(m.vertices, dtype=np.float64), np.asarray(m.faces), SMOOTH_ITERATIONS[sn])
            m = trimesh.Trimesh(sv, np.asarray(m.faces), process=False)
            meshes[name] = m
        comps[name] = split_components(m)
        if sn == "head_link":
            comps[name] = split_cavity(comps[name][0])
        bp, bR = pose[g["body"]]
        R = bR @ quat_matrix(g["quat"])
        t = bp + bR @ np.array(g["pos"])
        v = np.asarray(m.vertices)
        world[name] = (v @ R.T + t, np.asarray(m.faces), np.asarray(m.vertex_normals) @ R.T)
    print("baking ambient occlusion ...", flush=True)
    occ_world = bake_ao(world, {g["mesh"]: g["body"] for g in geoms}, body_neighbours())
    ao_orig = {name: openness(smooth_over_edges(occ_world[name], np.asarray(m.faces))) for name, m in meshes.items()}

    # ---- budgets
    weight: dict[tuple[str, int], float] = {}
    for g in geoms:
        name = g["mesh"]
        imp = MESH_RULES[short(name)][0]
        for ci, comp in enumerate(comps[name]):
            if HIDDEN_FROM.get(short(name), 10**6) <= ci:
                continue
            low = LOW_BUDGET_FROM.get(short(name), 10**6) <= ci
            weight[(name, ci)] = float(len(comp[1])) ** 0.55 * imp * (0.1 if low else 1.0)

    def cap(k: tuple[str, int]) -> int:
        return min(len(comps[k[0]][k[1]][1]), MAX_TRIANGLES)

    budget: dict[tuple[str, int], int] = {}
    scale = TARGET_TRIANGLES / sum(weight.values())
    for _ in range(4):  # the clamps move the total: redistribute over the unclamped ones
        for key, w in weight.items():
            budget[key] = int(min(cap(key), max(MIN_TRIANGLES, w * scale)))
        free = [k for k in budget if MIN_TRIANGLES < budget[k] < cap(k)]
        fixed = sum(budget[k] for k in budget if k not in free)
        scale *= (TARGET_TRIANGLES - fixed) / max(1, sum(budget[k] for k in free))

    # ---- process every component into one or more parts
    blob = bytearray()
    bodies: dict[str, list[dict]] = {}
    report = []
    total_tri = total_vert = 0
    for g in geoms:
        name = g["mesh"]
        sname = short(name)
        mats = MESH_RULES[sname][1]
        for ci, (cv, cf, cn, cidx) in enumerate(comps[name]):
            if HIDDEN_FROM.get(sname, 10**6) <= ci:
                continue
            material = mats[min(ci, len(mats) - 1)]
            v, f = decimate(cv, cf, budget[(name, ci)])
            if len(f) == 0:
                continue
            pos, nrm, faces = smooth_split(v, f)
            nrm = refine_normals(pos, nrm, cv, smooth_vertex_normals(cf, cn))
            # (material, overlay, inner, positions, normals, faces)
            selections: list[tuple[str, bool, str | None, np.ndarray, np.ndarray, np.ndarray]] = []
            if sname == "head_link" and ci == 0:
                lo, hi = pos.min(axis=0)[2], pos.max(axis=0)[2]
                zc = lo + HEAD_COLLAR_FRACTION * (hi - lo)
                # collar (graphite) below zc; above it the face frame in front (graphite bezel round the visor); the rest is the white dome
                z_top = BEZEL_TOP
                parts_ = [
                    ("graphite", [((0.0, 0.0, -1.0), -zc)]),
                    ("rubber", [((0.0, 0.0, 1.0), zc), ((0.0, 0.0, -1.0), -z_top)]),
                    ("shell", [((0.0, 0.0, 1.0), z_top)]),
                ]
                for mat_, planes_ in parts_:
                    pp_, pn_, pf_ = clip_polygon_planes(pos, nrm, faces, planes_)
                    selections.append((mat_, False, None, pp_, pn_, pf_))
                vp, vn_, vf = ellipsoid(VISOR_CENTRE, VISOR_RADII)
                selections.append(("visor", False, "synthetic", vp, vn_, vf))
            else:
                selections.append((material, False, None, pos, nrm, faces))
            if (sname, ci) in ACCENT_CLIP:
                ap, an, af = clip_polygon_planes(pos, nrm, faces, ACCENT_CLIP[(sname, ci)])
                ap = ap + an * OVERLAY_LIFT  # lift off the shell so it never z-fights
                selections.append(("accent", True, None, ap, an, af))
            ao_tree = cKDTree(cv)
            ao_vals = ao_orig[name][cidx]
            for mat, overlay, inner, sp, sn, sf in selections:
                if len(sf) == 0:
                    continue
                used, inv = np.unique(sf.ravel(), return_inverse=True)
                pp, pn, pidx = sp[used], sn[used], inv.reshape(-1, 3)
                # openness from the nearest original vertices of this component that face the same way (the other
                # skin of a thick shell lies a few millimetres away and is often dark)
                kk = min(12, len(cv))
                dist, idx = ao_tree.query(pp, k=kk)
                dist = dist.reshape(len(pp), kk)
                idx = idx.reshape(len(pp), kk)
                same = np.einsum("nkj,nj->nk", cn[idx], pn) >= 0.7
                w = same / np.maximum(dist, 1e-4)
                none = w.sum(axis=1) == 0
                w[none] = 1.0 / np.maximum(dist[none], 1e-4)
                ao = (ao_vals[idx] * w).sum(axis=1) / w.sum(axis=1)
                if inner == "synthetic":
                    ao = np.full(len(pp), 0.9)
                lo, hi = pp.min(axis=0), pp.max(axis=0)
                size = np.maximum(hi - lo, 1e-9)
                q = np.round((pp - lo) / size * 65535 - 32768).astype(np.int16)
                n8 = np.round(np.clip(pn, -1, 1) * 127).astype(np.int8)
                a8 = np.round(np.clip(ao, 0, 1) * 255).astype(np.uint8)
                part = {
                    "mesh": name.split("/")[-1],
                    "mat": mat,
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
                part["aoOffset"] = len(blob)
                blob.extend(a8.tobytes())
                pad4(blob)
                part["indexOffset"] = len(blob)
                blob.extend(pidx.astype("<u2").tobytes())
                pad4(blob)
                bodies.setdefault(g["body"], []).append(part)
                total_tri += len(pidx)
                total_vert += len(pp)
            report.append((f"{name.split('/')[-1]}#{ci}:{material}", len(cf), len(f), len(faces), len(pos)))

    # one geometry index must fit uint16 once the parts of a body are merged per material
    for body, parts in bodies.items():
        per: dict[str, int] = {}
        for p in parts:
            key = p["mat"]
            per[key] = per.get(key, 0) + p["vertices"]
        assert max(per.values()) < 65536, (body, per)

    manifest = {
        "version": 2,
        "source": "MuJoCo Menagerie unitree_g1 meshes via the mjlab scene (BSD-3-Clause, Unitree), decimated",
        "triangles": total_tri,
        "vertices": total_vert,
        "bodies": bodies,
    }
    OUT_BIN.write_bytes(bytes(blob))
    OUT_JSON.write_text(json.dumps(manifest, separators=(",", ":")))

    print(f"{'component':44s} {'orig':>7s} {'decim':>6s} {'tris':>6s} {'verts':>6s}")
    for nm, a, b, c, d in report:
        print(f"{nm:44s} {a:7d} {b:6d} {c:6d} {d:6d}")
    print(f"\nparts: {sum(len(p) for p in bodies.values())} on {len(bodies)} bodies")
    print(f"total: {total_tri} triangles, {total_vert} vertices")
    print(f"g1_visual.bin  {OUT_BIN.stat().st_size / 1e6:.3f} MB")
    print(f"g1_visual.json {OUT_JSON.stat().st_size / 1e3:.1f} kB")
    print(f"shipped total  {(OUT_BIN.stat().st_size + OUT_JSON.stat().st_size) / 1e6:.3f} MB")


if __name__ == "__main__":
    main()
