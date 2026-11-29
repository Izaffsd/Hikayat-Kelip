"""Kerbau — the water buffalo of Sawah Emas's herd (docs/ASSETS.md §3; GDD Pak Mail's herd, Kerbau Degil). Original
model, no downloads.

Built like Tok Belang (tokbelang.py): metaballs along a quadruped skeleton blend into one heavy body (a deep barrel,
a low-carried head on a thick neck, short strong legs), voxel-remeshed, smoothed and decimated to budget, skinned to
a skeleton with the tiger's bone names (so the game drives it the same way: `ai/Kerbau.js`). The swept-back crescent
horns are tapered tubes bound to the head. Markings — slate skin, pale "stockings" below the knees, the two pale
chevrons on the throat that Asian water buffalo carry, a paler muzzle, dark hooves — are painted per vertex from the
body's own coordinates and baked to a 512² texture. Faces −Y in Blender (= +Z in glTF/three.js). Ground at z = 0.
Shoulder height ≈ 1.45 m.

Usage: blender --background --factory-startup --python tools/blender/characters/kerbau.py -- --out <dir> [--previews <dir>]
"""

from __future__ import annotations

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

from lib import hk  # noqa: E402

# Joints: name -> (position, visible radius). x right, y back (tail side), z up.
J = {
    "hips": ((0.0, 0.85, 1.26), 0.34),
    "spine1": ((0.0, 0.42, 1.31), 0.40),
    "spine2": ((0.0, -0.02, 1.34), 0.43),
    "chest": ((0.0, -0.48, 1.32), 0.43),
    "neck": ((0.0, -0.9, 1.2), 0.28),
    "head": ((0.0, -1.16, 1.04), 0.19),
    "muzzle": ((0.0, -1.46, 0.86), 0.12),
    "tail1": ((0.0, 1.18, 1.26), 0.07),
    "tail2": ((0.0, 1.27, 1.02), 0.05),
    "tail3": ((0.0, 1.30, 0.80), 0.04),
    "tail4": ((0.0, 1.31, 0.60), 0.035),
    "tail5": ((0.0, 1.32, 0.46), 0.04),
    "tail6": ((0.0, 1.33, 0.34), 0.055),
}
for side, sx in (("l", -1), ("r", 1)):
    J.update(
        {
            f"shoulder_{side}": ((sx * 0.27, -0.52, 1.08), 0.23),
            f"elbow_{side}": ((sx * 0.28, -0.46, 0.64), 0.15),
            f"wrist_{side}": ((sx * 0.26, -0.52, 0.22), 0.085),
            f"paw_{side}": ((sx * 0.26, -0.58, 0.06), 0.095),
            f"hip_{side}": ((sx * 0.26, 0.84, 1.12), 0.26),
            f"knee_{side}": ((sx * 0.28, 0.62, 0.68), 0.15),
            f"hock_{side}": ((sx * 0.26, 0.94, 0.36), 0.085),
            f"hindpaw_{side}": ((sx * 0.26, 0.86, 0.06), 0.09),
        }
    )

LIMBS = [("hips", "spine1"), ("spine1", "spine2"), ("spine2", "chest"), ("chest", "neck"), ("neck", "head"), ("head", "muzzle")]
LIMBS += [(f"tail{i}", f"tail{i + 1}") for i in range(1, 6)] + [("hips", "tail1")]
for s in ("l", "r"):
    LIMBS += [
        ("chest", f"shoulder_{s}"),
        (f"shoulder_{s}", f"elbow_{s}"),
        (f"elbow_{s}", f"wrist_{s}"),
        (f"wrist_{s}", f"paw_{s}"),
        ("hips", f"hip_{s}"),
        (f"hip_{s}", f"knee_{s}"),
        (f"knee_{s}", f"hock_{s}"),
        (f"hock_{s}", f"hindpaw_{s}"),
    ]

# Extra masses: (centre, half-sizes x/y/z). Mirrored parts are listed for x > 0.
PARTS = [
    ((0.0, 0.12, 1.0), (0.44, 0.66, 0.36)),  # the barrel belly
    ((0.0, -0.46, 1.52), (0.22, 0.32, 0.12)),  # withers
    ((0.0, -0.62, 0.98), (0.26, 0.24, 0.24)),  # brisket
    ((0.0, -0.98, 0.98), (0.17, 0.2, 0.17)),  # dewlap and throat
    ((0.0, -1.18, 1.08), (0.17, 0.2, 0.15)),  # skull
    ((0.0, -1.42, 0.88), (0.12, 0.13, 0.1)),  # muzzle, long and broad
    ((0.0, -1.53, 0.85), (0.1, 0.04, 0.075)),  # nose
    ((0.0, -1.36, 0.79), (0.1, 0.12, 0.07)),  # lower jaw
    ((0.0, 0.92, 1.36), (0.24, 0.22, 0.1)),  # rump
]
SYMMETRIC = [
    ((0.21, -1.06, 1.06), (0.12, 0.035, 0.05)),  # ears, held out sideways
    ((0.24, 0.76, 0.98), (0.17, 0.3, 0.3)),  # haunch
    ((0.27, -0.46, 0.86), (0.13, 0.15, 0.22)),  # forearm muscle
]
for centre, size in SYMMETRIC:
    PARTS.append((centre, size))
    PARTS.append(((-centre[0], centre[1], centre[2]), size))
MB_SCALE = 1.45

# Horns: from the top of the skull, out sideways, sweeping back and curling in (the kerbau's crescent).
HORN = [(0.08, -1.16, 1.19), (0.25, -1.14, 1.25), (0.45, -1.06, 1.29), (0.62, -0.9, 1.28), (0.68, -0.7, 1.27), (0.62, -0.52, 1.31), (0.5, -0.44, 1.36)]
HORN_RADII = [0.09, 0.085, 0.075, 0.062, 0.046, 0.03, 0.012]

# Linear colours (the bake writes them into an sRGB texture): a dark slate hide, paler grey below the knees.
SKIN = (0.042, 0.043, 0.05)
SKIN_BACK = (0.03, 0.03, 0.034)
STOCKING = (0.2, 0.19, 0.17)
CHEVRON = (0.36, 0.34, 0.3)
MUZZLE = (0.09, 0.088, 0.085)
HOOF = (0.012, 0.012, 0.012)
HORN_DARK = (0.035, 0.03, 0.026)
HORN_TIP = (0.13, 0.115, 0.095)
EYE = (0.006, 0.006, 0.006)


def sculpt_body(coll) -> bpy.types.Object:
    mb = bpy.data.metaballs.new("kerbau_mb")
    mb.resolution = 0.035
    mb.render_resolution = 0.035
    mb.threshold = 0.6
    obj = bpy.data.objects.new("kerbau_mb", mb)
    coll.objects.link(obj)
    for a, b in LIMBS:
        pa, ra = Vector(J[a][0]), J[a][1]
        pb, rb = Vector(J[b][0]), J[b][1]
        direction = pb - pa
        el = mb.elements.new(type="CAPSULE")
        el.co = (pa + pb) / 2
        el.radius = (ra + rb) / 2 * MB_SCALE
        el.size_x = direction.length / 2
        el.rotation = Vector((1, 0, 0)).rotation_difference(direction.normalized())
        el.stiffness = 2.2
    for name, (pos, radius) in J.items():
        el = mb.elements.new(type="BALL")
        el.co = pos
        el.radius = radius * MB_SCALE
        el.stiffness = 2.0
    for centre, size in PARTS:
        el = mb.elements.new(type="ELLIPSOID")
        el.co = centre
        el.radius = 1.0
        el.size_x, el.size_y, el.size_z = (s * MB_SCALE for s in size)
        el.stiffness = 2.0
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    body = bpy.context.view_layer.objects.active
    body.name = "kerbau"
    body.data.name = "kerbau"
    remesh = body.modifiers.new("remesh", "REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = 0.03
    smooth = body.modifiers.new("smooth", "SMOOTH")
    smooth.factor = 0.6
    smooth.iterations = 4
    apply_modifiers(body)
    return body


def add_horns(coll) -> bpy.types.Object:
    bm = bmesh.new()
    for sx in (1, -1):
        points = [Vector((sx * x, y, z)) for x, y, z in HORN]
        hk.add_tube(bm, points, HORN_RADII, segments=8)
    horns = hk.object_from_bmesh("kerbau_horns", bm, coll)
    bm.free()
    return horns


def apply_modifiers(obj) -> None:
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def smoothstep(a: float, b: float, v: float) -> float:
    t = max(0.0, min(1.0, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def body_colour(p: Vector):
    """The kerbau's markings from a point on the body (x right, y back, z up)."""
    # Darker along the spine, slate on the flanks.
    c = mix(SKIN, SKIN_BACK, smoothstep(1.2, 1.55, p.z))
    # Pale stockings below the knees and hocks; dark hooves.
    c = mix(c, STOCKING, smoothstep(0.5, 0.36, p.z))
    c = mix(c, HOOF, smoothstep(0.13, 0.08, p.z))
    # Two chevrons across the throat: bands that rise toward the sides (an upside-down V seen from the front).
    if -1.12 < p.y < -0.76 and p.z > 0.7:
        for centre in (0.86, 1.02):
            band = abs(p.z - (centre + 0.55 * abs(p.x)))
            c = mix(c, CHEVRON, smoothstep(0.035, 0.015, band) * smoothstep(-1.12, -1.02, p.y))
    # A paler, greyer muzzle and dark eyes.
    c = mix(c, MUZZLE, smoothstep(-1.36, -1.5, p.y))
    for sx in (-1, 1):
        if (p - Vector((sx * 0.13, -1.3, 1.08))).length < 0.035:
            c = EYE
    return c


def paint(body, horns) -> None:
    """Vertex colours from body_colour (and along the horns, dark to a paler tip)."""
    for obj in (body, horns):
        attr = hk.ensure_color_attribute(obj, "Col")
        mesh = obj.data
        for loop in mesh.loops:
            p = obj.matrix_world @ mesh.vertices[loop.vertex_index].co
            if obj is horns:
                t = smoothstep(0.3, 0.6, abs(p.x)) * smoothstep(-1.0, -0.6, p.y)
                c = mix(HORN_DARK, HORN_TIP, t)
            else:
                c = body_colour(p)
            attr.data[loop.index].color = (*c, 1.0)


def bake_markings(body, size: int = 512) -> None:
    """Bakes the vertex colours into a texture (the pipeline's materials are textured), then drops the colours."""
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")
    mat = bpy.data.materials.new("kerbau_bake")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    for node in list(nodes):
        nodes.remove(node)
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    emit = nodes.new("ShaderNodeEmission")
    out = nodes.new("ShaderNodeOutputMaterial")
    links.new(attr.outputs["Color"], emit.inputs["Color"])
    links.new(emit.outputs["Emission"], out.inputs["Surface"])
    image = bpy.data.images.new("kerbau_skin", width=size, height=size, alpha=False)
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    nodes.active = tex
    body.data.materials.clear()
    body.data.materials.append(mat)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 2
    scene.render.bake.target = "IMAGE_TEXTURES"
    scene.render.bake.margin = 6
    bpy.ops.object.bake(type="EMIT")
    image.pack()
    body.data.materials.clear()
    body.data.materials.append(hk.textured_material("kerbau_skin", image, roughness=0.8))
    body.data.color_attributes.remove(body.data.color_attributes["Col"])


# Bones: name -> (head joint, tail joint, parent): the tiger's names (TokBelang and Kerbau share the layout).
BONES = {
    "hips": ("hips", "spine1", "root"),
    "spine1": ("spine1", "spine2", "hips"),
    "spine2": ("spine2", "chest", "spine1"),
    "chest": ("chest", "neck", "spine2"),
    "neck": ("neck", "head", "chest"),
    "head": ("head", "muzzle", "neck"),
    "tail1": ("tail1", "tail2", "hips"),
    "tail2": ("tail2", "tail3", "tail1"),
    "tail3": ("tail3", "tail4", "tail2"),
    "tail4": ("tail4", "tail5", "tail3"),
    "tail5": ("tail5", "tail6", "tail4"),
}
for s in ("l", "r"):
    BONES.update(
        {
            f"upperarm_{s}": (f"shoulder_{s}", f"elbow_{s}", "chest"),
            f"forearm_{s}": (f"elbow_{s}", f"wrist_{s}", f"upperarm_{s}"),
            f"paw_{s}": (f"wrist_{s}", f"paw_{s}", f"forearm_{s}"),
            f"thigh_{s}": (f"hip_{s}", f"knee_{s}", "hips"),
            f"shin_{s}": (f"knee_{s}", f"hock_{s}", f"thigh_{s}"),
            f"hindpaw_{s}": (f"hock_{s}", f"hindpaw_{s}", f"shin_{s}"),
        }
    )


def build_armature(coll) -> bpy.types.Object:
    data = bpy.data.armatures.new("kerbau_rig")
    rig = bpy.data.objects.new("kerbau_rig", data)
    coll.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    edit = data.edit_bones
    root = edit.new("root")
    root.head, root.tail = Vector((0, 0, 0)), Vector((0, -0.4, 0))
    for name, (head, tail, _parent) in BONES.items():
        bone = edit.new(name)
        bone.head = Vector(J[head][0])
        bone.tail = Vector(J[tail][0])
        bone.roll = 0.0
    for name, (_head, _tail, parent) in BONES.items():
        edit[name].parent = edit[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def bind_unweighted(body, rig) -> int:
    """Binds any vertex automatic weighting skipped to the nearest bone segment (weight 1)."""
    bones = [(b.name, rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones if b.name != "root"]
    fixed = 0
    for v in body.data.vertices:
        if any(g.weight > 1e-4 for g in v.groups):
            continue
        p = body.matrix_world @ v.co
        best, best_d = None, 1e9
        for name, a, b in bones:
            ab = b - a
            t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-8)))
            d = (a + ab * t - p).length
            if d < best_d:
                best, best_d = name, d
        group = body.vertex_groups.get(best) or body.vertex_groups.new(name=best)
        group.add([v.index], 1.0, "REPLACE")
        fixed += 1
    return fixed


def main() -> None:
    args = hk.cli_args()
    out_dir = os.path.abspath(args.get("out", os.path.join(hk.REPO_DIR, "build-cache", "raw")))
    preview_dir = args.get("previews")
    hk.reset_scene(seed=1931)
    coll = hk.collection("kerbau")
    body = sculpt_body(coll)
    dec = body.modifiers.new("budget", "DECIMATE")
    triangles = sum(len(p.vertices) - 2 for p in body.data.polygons)
    dec.ratio = min(1.0, 4200 / max(triangles, 1))
    apply_modifiers(body)
    horns = add_horns(coll)
    paint(body, horns)
    bake_markings(body)
    # The horns join the body (one mesh, one material): their colours bake into the same texture on their own UVs.
    bpy.context.view_layer.objects.active = horns
    bpy.ops.object.select_all(action="DESELECT")
    horns.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")
    horn_mat = bpy.data.materials.new("kerbau_horn")
    horn_mat.use_nodes = True
    bsdf = horn_mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*HORN_DARK, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.6
    horns.data.materials.append(horn_mat)
    horns.data.color_attributes.remove(horns.data.color_attributes["Col"])
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.shade_smooth()
    rig = build_armature(coll)
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    fixed = bind_unweighted(body, rig)
    # Horns ride on the head bone.
    horns.parent = rig
    group = horns.vertex_groups.new(name="head")
    group.add([v.index for v in horns.data.vertices], 1.0, "REPLACE")
    mod = horns.modifiers.new("rig", "ARMATURE")
    mod.object = rig
    bpy.context.view_layer.objects.active = horns
    bpy.ops.object.shade_smooth()
    lod = hk.add_lod(body, 0.4)
    lod.parent = rig
    mod = lod.modifiers.new("rig", "ARMATURE")
    mod.object = rig
    for obj in (body, horns, lod):
        hk.set_extras(obj, hk_character="kerbau")
    rig["hk_rig"] = "quadruped"
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    horn_tris = sum(len(p.vertices) - 2 for p in horns.data.polygons)
    dims = tuple(round(d, 2) for d in body.dimensions)
    print(f"HK_KERBAU triangles={tris} horns={horn_tris} bones={len(rig.data.bones)} rebound={fixed} dims={dims}")
    hk.export_glb(os.path.join(out_dir, "kerbau.glb"), [rig])
    if preview_dir:
        lod.hide_render = True
        base = os.path.abspath(preview_dir)
        hk.render_preview(os.path.join(base, "kerbau_side.png"), [body, horns], azimuth_deg=90, elevation_deg=6)
        hk.render_preview(os.path.join(base, "kerbau_front.png"), [body, horns], azimuth_deg=-35, elevation_deg=14)
        hk.render_preview(os.path.join(base, "kerbau_face.png"), [body, horns], size=(640, 640), azimuth_deg=0, elevation_deg=4)


main()
