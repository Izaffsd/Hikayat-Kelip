"""Hutan Larangan kit (Chapter 3, the forbidden forest) — docs/ASSETS.md §6.

Pieces are made for movement first (GDD Ch3: "root running, Bunian shortcuts"): a giant forest tree (tualang) whose
buttress roots are ridges you can run up from the forest floor to the trunk, shelf fungus (kulat) that grows on trunks
as steps, a long branch that bridges two trees, a fallen giant over a stream, plus an understory tree, ferns, mossy
boulders, glowing fungi, hanging vines, stepping stones, the Bunian arch (an original design: two roots that twist up
and knot overhead, strung with glowing threads; the portal itself is drawn at runtime), Tok Belang's den (a rock
hollow under a root mass) and the Pelita Rimba (the third great light: a lantern grown from living roots, green-glass
panes; dark until it is relit). Built at the origin (Z up, metres) with self-AO in vertex colours, collider empties and traversal tags as glTF
extras; one GLB with one node per piece, plus preview renders. Nothing here is a shrine or a sacred object (CULTURE).

Usage: blender --background --factory-startup --python tools/blender/kits/hutan.py -- --out <dir> [--previews <dir>]
"""

from __future__ import annotations

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Euler, Vector  # noqa: E402

from lib import hk, kit, textures  # noqa: E402
from lib.kit import MATERIALS, Piece  # noqa: E402


def build_materials() -> None:
    """The kit's shared materials (one tiling texture each)."""
    M = MATERIALS
    M["bark_tualang"] = hk.textured_material(
        "hutan_bark_tualang",
        hk.image_from_array("hutan_bark_tualang", textures.bark(seed=701, base="#8a8478", moss="#4f6a3a")),
    )
    M["bark_dark"] = hk.textured_material(
        "hutan_bark_dark", hk.image_from_array("hutan_bark_dark", textures.bark(seed=702, base="#4a3e33", moss="#3f5a32"))
    )
    M["moss_stone"] = hk.textured_material(
        "hutan_moss_stone",
        hk.image_from_array("hutan_moss_stone", textures.bark(seed=703, base="#6a6a62", moss="#4a6e34")),
    )
    M["kulat"] = hk.textured_material(
        "hutan_kulat", hk.image_from_array("hutan_kulat", textures.wood_planks(seed=704, planks=1, base="#b08a5a", aged=0.6))
    )
    M["root_weave"] = hk.textured_material(
        "hutan_root_weave", hk.image_from_array("hutan_root_weave", textures.bark(seed=705, base="#5a4636", moss="#3a5a30"))
    )
    leaves = hk.textured_material(
        "hutan_leaves",
        hk.image_from_array(
            "hutan_leaves",
            textures.leaf_cluster(
                seed=706, count=420, leaf=(0.03, 0.06), disc=0.46, greens=("#2f5a30", "#3e6e38", "#24482a", "#4e7a3a")
            ),
            alpha=True,
        ),
        alpha_clip=True,
    )
    fern = hk.textured_material(
        "hutan_fern",
        hk.image_from_array("hutan_fern", textures.palm_frond(seed=707, base="#1e4424", tip="#3a5e2e"), alpha=True),
        alpha_clip=True,
    )
    for mat in (leaves, fern):
        mat.use_backface_culling = False
    M["leaves"] = leaves
    M["fern"] = fern
    M["vine"] = hk.textured_material(
        "hutan_vine", hk.image_from_array("hutan_vine", textures.bark(seed=708, base="#4a5a32", moss="#5a7a3a"))
    )
    M["stone"] = hk.textured_material(
        "hutan_stone", hk.image_from_array("hutan_stone", textures.bark(seed=709, base="#7a786e", moss="#5a7040"))
    )
    # Bioluminescent fungi and the Bunian threads glow cyan-teal (GDD palette: emerald, teal, bioluminescent cyan).
    M["glow"] = hk.emissive_material("hutan_glow", (0.35, 0.95, 0.9), 3.0)
    M["thread"] = hk.emissive_material("hutan_thread", (0.45, 1.0, 0.85), 4.0)
    M["glass_rimba"] = hk.emissive_material("hutan_pelita_rimba_glass", (0.4, 0.9, 0.55), 2.5)
    M["flame"] = hk.emissive_material("hutan_flame", (1.0, 0.62, 0.25), 6.0)
    kit.UV_SCALE.update({"bark_tualang": 2.0, "bark_dark": 1.4, "moss_stone": 2.2, "kulat": 0.8, "root_weave": 1.2,
                         "vine": 0.6, "stone": 1.6})
    kit.GRAIN.update({"bark_tualang": "v", "bark_dark": "v", "root_weave": "v", "vine": "v"})
    kit.NO_AO.update({"leaves", "fern", "glow", "thread", "glass_rimba", "flame"})


def lerp(a, b, t):
    return a + (b - a) * t


def rock(p: Piece, material: str, center, size, seed: int, rough: float = 0.18):
    """A boulder: an icosphere scaled to its size (full extents) and pushed in and out by smooth random bumps."""
    rng = random.Random(seed)
    result = bmesh.ops.create_icosphere(p.bm, subdivisions=2, radius=0.5)
    verts = result["verts"]
    bumps = [(Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))).normalized(), rng.uniform(-1, 1))
             for _ in range(6)]
    c = Vector(center)
    for v in verts:
        d = v.co.normalized()
        push = sum(max(0.0, d.dot(axis)) ** 3 * amount for axis, amount in bumps)
        r = 0.5 * (1 + rough * push)
        flat = 0.75 if d.z < -0.2 else 1.0  # sits flatter on the ground
        v.co = Vector((d.x * r * size[0], d.y * r * size[1], d.z * r * size[2] * flat)) + c
    mi = p.mi(material)
    for face in {f for v in verts for f in v.link_faces}:
        face.material_index = mi


def ridge(p: Piece, material: str, points, widths, depth_below: float = 0.4, base_z: float | None = None):
    """A fin along a polyline: a flat top `widths[i]` wide at each point, sides running down to `base_z` (the ground,
    flared wider at the foot) or `depth_below` under the top. Faces: top, both sides, end caps."""
    bm = p.bm
    mi = p.mi(material)
    sections = []
    for i, c in enumerate(points):
        c = Vector(c)
        a = Vector(points[min(i + 1, len(points) - 1)]) - Vector(points[max(i - 1, 0)])
        a.z = 0
        a.normalize()
        side = Vector((-a.y, a.x, 0))
        w = widths[i] / 2
        bottom = (base_z if base_z is not None else c.z - depth_below)
        flare = 1.0 + (0.6 if base_z is not None else 0.1)
        sections.append(
            [
                bm.verts.new(tuple(c - side * w)),
                bm.verts.new(tuple(c + side * w)),
                bm.verts.new(tuple(Vector((c.x, c.y, bottom)) + side * w * flare)),
                bm.verts.new(tuple(Vector((c.x, c.y, bottom)) - side * w * flare)),
            ]
        )
    for s0, s1 in zip(sections, sections[1:]):
        for a, b in ((0, 1), (1, 2), (3, 0)):  # top, right side, left side
            face = bm.faces.new((s0[a], s1[a], s1[b], s0[b]))
            face.material_index = mi
    for s, flip in ((sections[0], True), (sections[-1], False)):
        face = bm.faces.new(list(reversed(s)) if flip else s)
        face.material_index = mi


def slab_collider(p: Piece, a, b, width: float, thickness: float = 0.35):
    """A box whose top runs from point a to point b (a ridge or branch top you can walk on)."""
    a = Vector(a)
    b = Vector(b)
    mid = (a + b) / 2
    d = b - a
    length = d.length
    yaw = math.atan2(d.y, d.x)
    pitch = math.atan2(d.z, math.hypot(d.x, d.y))
    # Box local x runs along the slab; rotate by -pitch about y, then yaw about z (Euler XYZ applies x, y, z in turn).
    centre = mid - Vector((-math.sin(pitch) * math.cos(yaw), -math.sin(pitch) * math.sin(yaw), math.cos(pitch))) * (
        thickness / 2
    )
    p.collider(tuple(centre), (length / 2, width / 2, thickness / 2), (0.0, -pitch, yaw))


def leaf_crown(leaves: Piece, rng, centre, radius, height, clumps, size):
    """Leaf-cluster cards in a domed crown."""
    uv = leaves.bm.loops.layers.uv.get("UVMap") or leaves.bm.loops.layers.uv.new("UVMap")
    mat = leaves.mi("leaves")
    for _ in range(clumps):
        a = rng.uniform(0, math.tau)
        r = radius * math.sqrt(rng.random())
        c = Vector(centre) + Vector((math.cos(a) * r, math.sin(a) * r, rng.uniform(-0.3, 1.0) * height * (1 - r / radius * 0.6)))
        out = c - Vector(centre)
        out.z = abs(out.z) + height * 0.4
        for _ in range(2):
            jitter = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(0, 1)))
            kit.card(leaves, uv, mat, c, size * rng.uniform(0.8, 1.2), out.normalized() * 0.8 + jitter * 0.5,
                     rng.uniform(0, math.pi))


def finish_with_leaves(trunk: Piece, leaves: Piece, coll, seed: int, **extras):
    obj = trunk.finish(coll, jitter=0.02, seed=seed, **extras)
    leaves_obj = hk.object_from_bmesh(f"{trunk.name}__leaves", leaves.bm, coll)
    leaves_obj.data.materials.append(MATERIALS["leaves"])
    leaves_obj.parent = obj
    leaves_obj["hk_foliage"] = True
    return obj


# ------------------------------------------------------------------------------------------------------- trees


TUALANG = {"height": 30.0, "base": 1.7, "top": 0.85, "roots": 5, "root_length": (7.0, 8.5), "root_top": (4.6, 5.4)}


def pokok_tualang(coll):
    """A giant forest tree: a smooth pale trunk 30 m tall, five buttress roots whose ridges climb from the forest floor
    to the trunk at about 5 m (walkable, about 1 m wide on top: the root run), two great limbs at 11–13 m and a high
    crown. `hk_roots` lists each root's foot and top (x, y, z) for the layouts."""
    rng = random.Random(711)
    t = TUALANG
    trunk = Piece("pokok_tualang")
    leaves = Piece("pokok_tualang__leaves")
    segs = 8
    for s in range(segs):
        z0, z1 = s * t["height"] / segs, (s + 1) * t["height"] / segs
        r0 = lerp(t["base"], t["top"], (z0 / t["height"]) ** 0.7)
        r1 = lerp(t["base"], t["top"], (z1 / t["height"]) ** 0.7)
        trunk.cyl("bark_tualang", (0, 0, z0 - (0.4 if s == 0 else 0)), (0, 0, z1), r0, segments=14, radius_end=r1)
    trunk.collider((0, 0, 8), (t["base"] * 0.86, t["base"] * 0.86, 8.2))
    roots = []
    for k in range(t["roots"]):
        a = k / t["roots"] * math.tau + rng.uniform(-0.18, 0.18)
        out = Vector((math.cos(a), math.sin(a), 0))
        length = rng.uniform(*t["root_length"])
        top = rng.uniform(*t["root_top"])
        n = 8
        points = []
        widths = []
        for i in range(n + 1):
            u = i / n
            # The ridge rises steadily from the foot to the trunk, a little convex (never steeper than ~40°).
            z = top * (1 - u) ** 1.12 + 0.05
            r = t["base"] * 0.7 + length * u
            points.append(tuple(out * r + Vector((0, 0, z))))
            widths.append(lerp(1.15, 0.7, u))
        ridge(trunk, "bark_tualang", points, widths, base_z=-0.3)
        foot = Vector(points[-1])
        head = Vector(points[0])
        roots.append((foot, head))
        # Walk on it: two slabs along the ridge; under them a wall so you cannot pass through the fin.
        mid = Vector(points[n // 2])
        slab_collider(trunk, head, mid, 0.9)
        slab_collider(trunk, mid, foot, 1.0)
        wall_h = mid.z * 0.9
        centre = (head + mid) / 2
        trunk.collider((centre.x, centre.y, wall_h / 2 - 0.2), ((head - mid).length / 2, 0.3, wall_h / 2),
                       (0.0, 0.0, a))
    # Two great limbs (walkable on top) and the crown above.
    limbs = []
    for k, (z, reach, turn) in enumerate(((11.0, 8.5, 0.4), (13.0, 7.5, 0.4 + math.pi * 0.95))):
        out = Vector((math.cos(turn), math.sin(turn), 0))
        start = out * 0.6 + Vector((0, 0, z))
        end = out * (t["base"] + reach) + Vector((0, 0, z + 1.2))
        trunk.cyl("bark_tualang", tuple(start), tuple(end), 0.6, segments=10, radius_end=0.38)
        slab_collider(trunk, start + out * 0.8 + Vector((0, 0, 0.55)), end + Vector((0, 0, 0.36)), 0.9)
        limbs.append((start, end))
        tip = end + out * 3 + Vector((0, 0, 3.5))
        trunk.cyl("bark_tualang", tuple(end), tuple(tip), 0.38, segments=8, radius_end=0.12)
        leaf_crown(leaves, rng, tip + Vector((0, 0, 1.0)), 4.0, 2.5, 10, 4.2)
    for k in range(6):
        a = k / 6 * math.tau + rng.uniform(-0.3, 0.3)
        out = Vector((math.cos(a), math.sin(a), 0))
        start = Vector((0, 0, t["height"] - 4 + rng.uniform(-1, 1.5)))
        end = start + out * rng.uniform(5, 7.5) + Vector((0, 0, rng.uniform(2.5, 4)))
        trunk.cyl("bark_tualang", tuple(start), tuple(end), 0.5, segments=8, radius_end=0.15)
    leaf_crown(leaves, rng, (0, 0, t["height"] + 2.5), 9.0, 4.0, 34, 5.5)
    roots_attr = ";".join(f"{f.x:.2f},{f.y:.2f},{f.z:.2f},{h.x:.2f},{h.y:.2f},{h.z:.2f}" for f, h in roots)
    limbs_attr = ";".join(f"{e.x:.2f},{e.y:.2f},{e.z + 0.36:.2f}" for _, e in limbs)
    return finish_with_leaves(trunk, leaves, coll, 711, hk_tags="tree,wood", hk_roots=roots_attr, hk_limbs=limbs_attr)


def pokok_hutan(coll):
    """An understory tree (12 m): a dark slender trunk, a few branches and a crown of leaf clumps."""
    rng = random.Random(721)
    trunk = Piece("pokok_hutan")
    leaves = Piece("pokok_hutan__leaves")
    trunk.cyl("bark_dark", (0, 0, -0.3), (0, 0, 9.0), 0.32, segments=8, radius_end=0.18)
    for k in range(4):
        a = k / 4 * math.tau + rng.uniform(-0.4, 0.4)
        start = Vector((0, 0, rng.uniform(5.5, 8.5)))
        end = start + Vector((math.cos(a), math.sin(a), 0)) * rng.uniform(2, 3) + Vector((0, 0, rng.uniform(1.2, 2.2)))
        trunk.cyl("bark_dark", tuple(start), tuple(end), 0.14, segments=6, radius_end=0.06)
        leaf_crown(leaves, rng, end, 1.6, 1.2, 4, 2.6)
    leaf_crown(leaves, rng, (0, 0, 10.0), 3.0, 2.0, 10, 3.2)
    trunk.collider((0, 0, 4.5), (0.3, 0.3, 4.6))
    return finish_with_leaves(trunk, leaves, coll, 721, hk_tags="tree,wood")


def kulat_rak(coll):
    """Shelf fungus (kulat) grown huge on a trunk: a half-disc 2.4 m across that stands out 1.2 m — a step you can land
    on (top at z = 0; its back sits against the bark at x = 0, it stands out along +x)."""
    p = Piece("kulat_rak")
    bm = p.bm
    mi = p.mi("kulat")
    n = 10
    top = []
    bottom = []
    for k in range(n + 1):
        a = -math.pi / 2 + k / n * math.pi
        r = 1.2 * (0.92 + 0.08 * math.sin(3 * a))
        top.append(bm.verts.new((math.cos(a) * r * 1.0, math.sin(a) * 1.2, 0.0)))
        bottom.append(bm.verts.new((math.cos(a) * r * 0.9, math.sin(a) * 1.05, -0.28)))
    back_top = bm.verts.new((-0.05, 0, 0.0))
    back_bottom = bm.verts.new((-0.05, 0, -0.28))
    for k in range(n):
        for face_verts in ((back_top, top[k], top[k + 1]), (back_bottom, bottom[k + 1], bottom[k]),
                           (top[k], bottom[k], bottom[k + 1], top[k + 1])):
            face = bm.faces.new(face_verts)
            face.material_index = mi
    p.collider((0.55, 0, -0.14), (0.6, 1.1, 0.14))
    return p.finish(coll, jitter=0.01, seed=731, hk_tags="wood")


def dahan_titi(coll):
    """A great branch fallen across from one tree to another: 10 m long along +x at z = 0 (its top), gently sagging,
    with stubs and moss; walkable on top. Layouts scale it along x to span a gap."""
    p = Piece("dahan_titi")
    n = 6
    points = []
    for i in range(n + 1):
        x = -5 + 10 * i / n
        sag = -0.35 * math.sin(math.pi * i / n)
        points.append((x, 0, sag - 0.45))
    for a, b in zip(points, points[1:]):
        p.cyl("bark_dark", a, b, 0.5, segments=9)
    rng = random.Random(741)
    for _ in range(4):
        x = rng.uniform(-4, 4)
        side = rng.choice((-1, 1))
        p.cyl("bark_dark", (x, side * 0.3, -0.4), (x + rng.uniform(-0.6, 0.6), side * 1.4, rng.uniform(0.2, 0.9)), 0.12,
              segments=6, radius_end=0.04)
    for a, b in zip(points[:-1:2], points[2::2]):
        slab_collider(p, Vector(a) + Vector((0, 0, 0.45)), Vector(b) + Vector((0, 0, 0.45)), 0.9)
    return p.finish(coll, jitter=0.015, seed=741, hk_tags="wood")


def kayu_tumbang(coll):
    """A fallen giant (14 m, 1.6 m thick) lying along +x, its root plate torn up at one end: a bridge over a stream
    and a ramp onto the roots. Top at z ≈ 1.5."""
    p = Piece("kayu_tumbang")
    p.cyl("bark_tualang", (-7, 0, 0.75), (7, 0, 0.7), 0.8, segments=12, radius_end=0.6)
    # The torn root plate at -x.
    rng = random.Random(751)
    for k in range(9):
        a = k / 9 * math.tau
        end = Vector((-7.6, math.cos(a) * rng.uniform(1.4, 2.2), 0.75 + math.sin(a) * rng.uniform(1.4, 2.2)))
        p.cyl("root_weave", (-7.1, 0, 0.75), tuple(end), 0.22, segments=6, radius_end=0.05)
    slab_collider(p, (-6.5, 0, 1.55), (6.5, 0, 1.3), 1.0, 1.4)
    return p.finish(coll, jitter=0.02, seed=751, hk_tags="wood")


# ------------------------------------------------------------------------------------------------- forest floor


def paku_pakis(coll):
    """A clump of tree ferns' cousins: a ring of arching fronds (alpha cards), knee to waist high. No collider."""
    rng = random.Random(761)
    p = Piece("paku_pakis")
    uv = p.bm.loops.layers.uv.new("UVMap")
    mat = p.mi("fern")
    bm = p.bm
    for k in range(9):
        a = k / 9 * math.tau + rng.uniform(-0.2, 0.2)
        out = Vector((math.cos(a), math.sin(a), 0))
        side = Vector((-out.y, out.x, 0))
        length = rng.uniform(1.0, 1.5)
        lift = rng.uniform(0.6, 1.0)
        # A frond as two quads bending outward: base, middle, tip.
        pts = [Vector((0, 0, 0.05)), out * length * 0.45 + Vector((0, 0, lift)), out * length + Vector((0, 0, lift * 0.6))]
        w = 0.32
        verts = [(bm.verts.new(tuple(q - side * w)), bm.verts.new(tuple(q + side * w))) for q in pts]
        for i, ((a0, b0), (a1, b1)) in enumerate(zip(verts, verts[1:])):
            face = bm.faces.new((a0, b0, b1, a1))
            face.material_index = mat
            v0, v1 = i / 2, (i + 1) / 2
            for loop, (u, v) in zip(face.loops, ((0, v0), (1, v0), (1, v1), (0, v1))):
                loop[uv].uv = (u, v)
    obj = hk.object_from_bmesh("paku_pakis", bm, coll)
    obj.data.materials.append(MATERIALS["fern"])
    obj["hk_foliage"] = True
    hk.set_extras(obj, hk_piece="paku_pakis", hk_tags="plant")
    obj["hk_materials"] = "fern"
    return obj


def batu_lumut(coll):
    """A mossy boulder about 2.5 m across and 1.6 m high (collider on its bulk)."""
    p = Piece("batu_lumut")
    rng = random.Random(771)
    rock(p, "moss_stone", (0, 0, 0.55), (2.5, 2.0, 1.7), 772)
    rock(p, "moss_stone", (0.9, 0.5, 0.3), (1.2, 1.0, 0.9), 773)
    p.collider((0, 0, 0.6), (1.1, 0.9, 0.7))
    return p.finish(coll, jitter=0.03, seed=771, hk_tags="rock")


def cendawan_cahaya(coll):
    """A cluster of small glowing fungi (bioluminescent cyan caps on pale stems): the forest's night light."""
    p = Piece("cendawan_cahaya")
    rng = random.Random(781)
    for _ in range(7):
        x, y = rng.uniform(-0.35, 0.35), rng.uniform(-0.35, 0.35)
        h = rng.uniform(0.08, 0.22)
        r = rng.uniform(0.05, 0.11)
        p.cyl("kulat", (x, y, 0), (x, y, h), r * 0.25, segments=5)
        p.cyl("glow", (x, y, h - 0.02), (x, y, h + r * 0.5), r, segments=7, radius_end=0.01)
    return p.finish(coll, seed=781, hk_tags="plant")


def akar_gantung(coll):
    """Hanging vines in a loose curtain, 6 m long from z = 0 down (decoration: the swingable ones are rope swings)."""
    p = Piece("akar_gantung")
    rng = random.Random(791)
    for _ in range(6):
        x = rng.uniform(-1.2, 1.2)
        y = rng.uniform(-0.3, 0.3)
        length = rng.uniform(3.5, 6.0)
        pts = [(x, y, 0), (x + rng.uniform(-0.2, 0.2), y + rng.uniform(-0.2, 0.2), -length * 0.5), (x, y, -length)]
        for a, b in zip(pts, pts[1:]):
            p.cyl("vine", a, b, 0.035, segments=5)
    return p.finish(coll, seed=791, hk_tags="plant")


def batu_titi(coll):
    """Three flat stepping stones across a stream, along +x (tops at z ≈ 0.25)."""
    p = Piece("batu_titi")
    rng = random.Random(801)
    for k in range(3):
        x = -1.6 + k * 1.6
        p.box("stone", (x, rng.uniform(-0.2, 0.2), 0.0), (0.95, 0.85, 0.5), Euler((0, 0, rng.uniform(0, math.pi))))
        p.collider((x, 0, 0.0), (0.45, 0.4, 0.25))
    return p.finish(coll, jitter=0.05, seed=801, hk_tags="rock")


# ----------------------------------------------------------------------------------------------- story pieces


def gerbang_bunian(coll):
    """The Bunian arch (an original design): two roots rise from the ground 3 m apart, twist round each other overhead
    and knot at 4.2 m, strung with glowing threads; the shimmering doorway between them is drawn at runtime. Walk
    through along ±y. `hk_portal` gives the doorway's centre and size (x, y, z, width, height)."""
    p = Piece("gerbang_bunian")
    rng = random.Random(811)
    for side in (-1, 1):
        for strand in range(3):
            phase = strand / 3 * math.tau
            pts = []
            for i in range(12):
                u = i / 11
                # Up the side, then over the top to meet the other root.
                ang = u * math.pi
                x = side * 1.5 * math.cos(ang * 0.5)
                z = 4.2 * math.sin(ang * 0.5) ** 0.8
                twist = phase + u * 4
                pts.append((x + math.cos(twist) * 0.16, math.sin(twist) * 0.16, z))
            for a, b in zip(pts, pts[1:]):
                p.cyl("root_weave", a, b, lerp(0.24, 0.13, pts.index(a) / 11), segments=7)
        rock(p, "moss_stone", (side * 1.5, 0, 0.12), (1.0, 1.0, 0.55), 812 + side, 0.15)
        p.collider((side * 1.55, 0, 1.6), (0.3, 0.3, 1.7))
    # Glowing threads hang from the knot and the arch like loose strands of light (never a ladder).
    for k in range(9):
        u = (k + 0.5) / 9
        ang = u * math.pi
        x = 1.5 * math.cos(ang) * 0.92
        z = 4.2 * math.sin(ang) ** 0.8 - 0.1
        length = rng.uniform(0.6, 1.6) * (1.0 if abs(x) < 1.0 else 0.6)
        sway = rng.uniform(-0.12, 0.12)
        p.cyl("thread", (x, sway, z), (x + sway, -sway, z - length), 0.012, segments=4)
        p.cyl("thread", (x + sway, -sway, z - length), (x + sway, -sway, z - length - 0.07), 0.03, segments=5)
    return p.finish(coll, jitter=0.01, seed=811, hk_tags="arch,wood", hk_portal="0,0,1.7,2.4,3.4",
                    hk_light="bunian", hk_light_offset="0,0,2.2")


def sarang_belang(coll):
    """Tok Belang's den: a rock hollow under a mass of roots, open toward −y (a cave 4 m wide and 2.6 m high inside),
    with a flat rock ledge above it to stand on (z ≈ 3.4)."""
    p = Piece("sarang_belang")
    rng = random.Random(821)
    for x, y, z, sx, sy, sz in ((-2.8, 0.5, 1.4, 1.8, 3.4, 2.8), (2.8, 0.5, 1.4, 1.8, 3.4, 2.8), (0, 1.8, 1.4, 4.2, 1.6, 2.8),
                                 (0, 0.4, 3.1, 7.0, 4.2, 0.7)):
        rock(p, "moss_stone", (x, y, z), (sx * 1.15, sy * 1.15, sz * 1.15), int(rng.random() * 1000), 0.12)
    for k in range(10):
        a = rng.uniform(0, math.pi)
        start = (rng.uniform(-3, 3), rng.uniform(-0.5, 2.0), 3.5)
        end = (start[0] + math.cos(a) * rng.uniform(1, 2.5), start[1] - rng.uniform(1.5, 2.5), rng.uniform(0.0, 1.5))
        p.cyl("root_weave", start, end, rng.uniform(0.1, 0.2), segments=6, radius_end=0.05)
    p.collider((-2.8, 0.5, 1.4), (0.9, 1.7, 1.4))
    p.collider((2.8, 0.5, 1.4), (0.9, 1.7, 1.4))
    p.collider((0, 1.8, 1.4), (2.1, 0.8, 1.4))
    p.collider((0, 0.4, 3.1), (3.5, 2.1, 0.35))
    return p.finish(coll, jitter=0.03, seed=821, hk_tags="rock")


def pelita_rimba(coll):
    """The Pelita Rimba (the third great light, the forest's own): a lantern grown from living roots — four roots rise
    from a mossy boulder and close into a cage around green-glass panes and the flame, under a cap of woven root and
    leaves. A lantern, not a shrine (CULTURE.md)."""
    p = Piece("pelita_rimba")
    rock(p, "moss_stone", (0, 0, 0.4), (1.9, 1.9, 0.95), 832, 0.12)
    p.collider((0, 0, 0.35), (0.9, 0.9, 0.35))
    for k in range(4):
        a = (k + 0.5) / 4 * math.tau
        pts = [(math.cos(a) * 0.75, math.sin(a) * 0.75, 0.6), (math.cos(a) * 0.55, math.sin(a) * 0.55, 1.4),
               (math.cos(a) * 0.6, math.sin(a) * 0.6, 2.0), (math.cos(a) * 0.2, math.sin(a) * 0.2, 2.6)]
        for s, (a0, a1) in enumerate(zip(pts, pts[1:])):
            p.cyl("root_weave", a0, a1, 0.1 - s * 0.02, segments=6)
    sides = 6
    bm = p.bm
    mi = p.mi("glass_rimba")
    ring0 = [bm.verts.new((math.cos(k / sides * math.tau) * 0.4, math.sin(k / sides * math.tau) * 0.4, 1.15))
             for k in range(sides)]
    ring1 = [bm.verts.new((math.cos(k / sides * math.tau) * 0.42, math.sin(k / sides * math.tau) * 0.42, 2.0))
             for k in range(sides)]
    for k in range(sides):
        face = bm.faces.new((ring0[k], ring0[(k + 1) % sides], ring1[(k + 1) % sides], ring1[k]))
        face.material_index = mi
    p.cyl("kulat", (0, 0, 0.7), (0, 0, 1.15), 0.3, segments=8, radius_end=0.18)
    p.cyl("flame", (0, 0, 1.2), (0, 0, 1.5), 0.07, segments=8, radius_end=0.004)
    p.cyl("root_weave", (0, 0, 2.55), (0, 0, 2.95), 0.65, segments=8, radius_end=0.05)
    p.collider((0, 0, 1.6), (0.55, 0.55, 0.9))
    # Unlit until the tiger relights it (3.4 adds its lamp).
    return p.finish(coll, jitter=0.004, seed=831, hk_prop="pelita_rimba", hk_pelita="rimba", hk_tags="prop,pelita")


BUILDERS = [
    pokok_tualang,
    pokok_hutan,
    kulat_rak,
    dahan_titi,
    kayu_tumbang,
    paku_pakis,
    batu_lumut,
    cendawan_cahaya,
    akar_gantung,
    batu_titi,
    gerbang_bunian,
    sarang_belang,
    pelita_rimba,
]


def vignette(pieces: dict) -> list:
    """A small glade from linked duplicates for preview renders (not exported)."""
    coll = hk.collection("vignette")
    placed = []

    def place(name, x, y, z=0.0, rz=0.0, scale=1.0):
        src = pieces[name]
        for obj in [src, *src.children]:
            if obj.type != "MESH":
                continue
            dup = obj.copy()
            dup.parent = None
            coll.objects.link(dup)
            dup.location = Vector((x, y, z))
            dup.rotation_euler = (0, 0, rz)
            dup.scale = (scale, scale, scale)
            dup.hide_render = False
            placed.append(dup)

    place("pokok_tualang", 0, 0)
    place("kulat_rak", 1.6, 0, 6.5, 0)
    place("kulat_rak", -0.6, 1.5, 8.0, 1.9)
    place("pokok_hutan", -12, 6)
    place("pokok_hutan", 10, 9, 0, 1.0)
    place("dahan_titi", 9, -3, 11.5, 0.2)
    place("gerbang_bunian", -6, -9, 0, 0.4)
    place("pelita_rimba", 6, -10)
    place("sarang_belang", -14, -6, 0, 0.6)
    place("kayu_tumbang", 4, 12, 0, 0.3)
    for k in range(8):
        place("paku_pakis", -8 + k * 2.3, -4 + (k % 3) * 2.4, 0, k)
    place("batu_lumut", 7, 3)
    place("cendawan_cahaya", 2.5, -3.5)
    place("akar_gantung", -3, 5, 9)
    place("batu_titi", 2, 16)
    return placed


def main() -> None:
    args = hk.cli_args()
    out_dir = args.get("out", os.path.join(hk.REPO_DIR, "build-cache", "raw"))
    preview_dir = args.get("previews")
    hk.reset_scene(seed=3031)
    build_materials()
    coll = hk.collection("hutan_kit")
    pieces = {}
    for builder in BUILDERS:
        obj = builder(coll)
        pieces[obj.name] = obj
    meshes = [o for o in coll.all_objects if o.type == "MESH"]
    kit.shade_vertex_colours(meshes)
    roots = [o for o in coll.objects if o.parent is None]
    hk.export_glb(os.path.join(out_dir, "hutan_kit.glb"), roots)
    if preview_dir:
        placed = vignette(pieces)
        for obj in coll.all_objects:
            obj.hide_render = True
        hk.render_preview(os.path.join(preview_dir, "hutan_vignette_a.png"), placed, azimuth_deg=35, elevation_deg=18)
        hk.render_preview(os.path.join(preview_dir, "hutan_vignette_b.png"), placed, azimuth_deg=210, elevation_deg=10)
    triangles = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
    print(f"HK_KIT hutan pieces={len(pieces)} meshes={len(meshes)} triangles={triangles}")
    for name, obj in pieces.items():
        tris = sum(len(p.vertices) - 2 for o in [obj, *obj.children] if o.type == "MESH" for p in o.data.polygons)
        print(f"HK_PIECE {name} triangles={tris}")


main()
