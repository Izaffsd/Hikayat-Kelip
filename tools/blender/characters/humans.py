"""Human characters (docs/ASSETS.md §2) built on the Quaternius Universal Base Characters (CC0) and the universal
rig, so every clip in the anim_* packs plays on them unchanged.

Per character: load the base body, add hair, conform the rest pose to the animation rig (lib/human), reshape the
body without moving joints, dress it in original clothing from the garment builders below (shells lifted from the
body keep its skinning; wrapped garments are fitted tubes weighted by height so layers never cut through each
other), remove the body hidden under the clothes, bake one painterly atlas, fit the triangle budget, add a LOD and
export one GLB per character. Height comes from the root scale, so the clips' hip motion scales with the character.

Cursed variants (cursed brawler, cursed Adi) reuse these meshes with the runtime ink overlay (TECHNICAL §7), so no
separate mesh is built for them.

Usage: blender --background --factory-startup --python tools/blender/characters/humans.py -- --out <dir>
       --raw <raw library> [--previews <dir>] [--only bayu,adi] [--anim build-cache/raw/anim_core.glb]
"""

from __future__ import annotations

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

from lib import hk, human, textures  # noqa: E402

# Body builds. Factors scale each vertex's distance from its bones (joints never move).
TEEN = {"upperarm": 0.8, "lowerarm": 0.86, "clavicle": 0.82, "spine_03": 0.84, "spine_02": 0.86, "spine_01": 0.9,
        "neck_01": 0.86, "thigh": 0.88, "calf": 0.9, "pelvis": 0.94}
LEAN = {"upperarm": 0.86, "lowerarm": 0.9, "clavicle": 0.88, "spine_03": 0.9, "spine_02": 0.9, "spine_01": 0.93,
        "neck_01": 0.9, "thigh": 0.92, "calf": 0.94}
EVERYDAY = {"upperarm": 0.84, "lowerarm": 0.9, "clavicle": 0.86, "spine_03": 0.92, "spine_02": 0.96, "spine_01": 1.02,
            "neck_01": 0.92, "thigh": 0.95, "calf": 0.95, "pelvis": 1.0}
SOFT_FEMALE = {"upperarm": 0.88, "lowerarm": 0.92, "spine_02": 1.02, "spine_01": 1.04, "thigh": 1.0, "pelvis": 1.02}
ELDER = {"upperarm": 0.8, "lowerarm": 0.86, "clavicle": 0.84, "spine_03": 0.88, "spine_02": 1.0, "spine_01": 1.04,
         "neck_01": 0.88, "thigh": 0.86, "calf": 0.86}
# A farmer's build: broad from field work, a soft middle.
HEAVY = {"upperarm": 0.96, "lowerarm": 0.96, "clavicle": 0.92, "spine_03": 1.0, "spine_02": 1.08, "spine_01": 1.12,
         "neck_01": 0.98, "thigh": 1.0, "calf": 0.98, "pelvis": 1.06}
# Embun: tall and slender, long neck and arms (elegant, a little too still).
SLENDER = {"upperarm": 0.82, "lowerarm": 0.86, "clavicle": 0.86, "spine_03": 0.9, "spine_02": 0.9, "spine_01": 0.92,
           "neck_01": 0.84, "thigh": 0.9, "calf": 0.88, "pelvis": 0.96}

SAWO_MATANG = (0.86, 0.7, 0.56)
SAWO_GELAP = (0.74, 0.58, 0.46)
KUNING_LANGSAT = (0.95, 0.82, 0.68)
BLACK_HAIR = (0.16, 0.13, 0.11)
GREY_HAIR = (0.62, 0.6, 0.58)
# Embun's complexion: a cool, pale langsat (the shimmer at runtime does the rest; never a ghost-white face).
PUCAT_LANGSAT = (0.9, 0.83, 0.76)


def plain(seed, colour):
    return textures.plaid(seed=seed, base=colour, threads=160)


CHARACTERS = {
    "bayu": {
        "sex": "male", "height": 1.70, "radial": TEEN, "head_scale": 1.07, "teen": True, "skin": SAWO_MATANG,
        "hair": ["Hair_SimpleParted"], "hair_colour": BLACK_HAIR, "budget": 13500, "lod": 5000,
        "garments": [
            ("legs", {"name": "seluar", "to": "ankle", "cloth": "seluar"}),
            ("top", {"name": "baju", "sleeve": ("lowerarm", 0.35), "collar": True, "cloth": "baju"}),
            ("wrap", {"name": "sampin", "top": -0.05, "bottom": ("knee", 0.04), "clearance": 0.03, "cloth": "sampin"}),
            ("hem", {"name": "baju_hem", "top": 0.08, "bottom": -0.16, "clearance": (0.03, 0.07), "cloth": "baju"}),
        ],
        "cloth": {
            "baju": plain(201, "#2f5c69"),
            "sampin": textures.plaid(seed=202, base="#6a1d2b", threads=128, stripes=[
                (0.0, 0.2, "#3b0e18"), (0.22, 0.035, "#d8b04f"), (0.5, 0.2, "#3b0e18"), (0.72, 0.035, "#d8b04f"),
                (0.86, 0.012, "#efe0b8")]),
            "seluar": plain(203, "#2a2a33"),
        },
    },
    "wan_young": {
        # Tok Wan forty years ago (prologue, final duel): lean fighter, storm-dark clothes, destar headcloth.
        "sex": "male", "height": 1.74, "radial": LEAN, "head_scale": 1.02, "teen": False, "skin": SAWO_GELAP,
        "hair": ["Hair_Buzzed"], "hair_colour": BLACK_HAIR, "budget": 13500, "lod": 5000,
        "garments": [
            ("legs", {"name": "seluar", "to": "ankle", "cloth": "seluar"}),
            ("top", {"name": "baju", "sleeve": ("lowerarm", 0.5), "collar": True, "cloth": "baju"}),
            ("wrap", {"name": "sampin", "top": -0.05, "bottom": ("knee", 0.08), "clearance": 0.03, "cloth": "sampin"}),
            ("hem", {"name": "baju_hem", "top": 0.08, "bottom": -0.16, "clearance": (0.03, 0.07), "cloth": "baju"}),
            ("destar", {"name": "destar", "cloth": "destar"}),
        ],
        "cloth": {
            "baju": plain(211, "#1f2b33"),
            "sampin": textures.plaid(seed=212, base="#2b3a2f", threads=128, stripes=[
                (0.0, 0.18, "#16201a"), (0.3, 0.03, "#8a7a4a"), (0.6, 0.18, "#16201a"), (0.85, 0.03, "#8a7a4a")]),
            "seluar": plain(213, "#1c1c22"),
            "destar": textures.batik(seed=214, ground="#3a1f17", dye="#b08a4a", accent="#1c1410"),
        },
    },
    "adi": {
        # Bayu's rival: T-shirt over shorts with a kain tied at the hips, cap backwards, cocky.
        "sex": "male", "height": 1.72, "radial": TEEN, "head_scale": 1.06, "teen": True, "skin": SAWO_MATANG,
        "hair": ["Hair_Buzzed"], "hair_colour": BLACK_HAIR, "budget": 10000, "lod": 4000,
        "garments": [
            ("legs", {"name": "shorts", "to": "above_knee", "cloth": "shorts"}),
            ("top", {"name": "tshirt", "sleeve": ("upperarm", 0.55), "collar": False, "bottom": -0.06, "cloth": "tshirt"}),
            ("wrap", {"name": "kain_ikat", "top": -0.02, "bottom": -0.3, "clearance": 0.05, "flare": 0.1,
                      "cloth": "kain"}),
            ("cap", {"name": "cap", "cloth": "cap", "backwards": True}),
        ],
        "cloth": {
            "tshirt": plain(221, "#b0362f"),
            "shorts": plain(222, "#8a7a5a"),
            "kain": textures.plaid(seed=223, base="#2f5a3a", threads=128, stripes=[
                (0.0, 0.15, "#1d3a25"), (0.3, 0.05, "#d9d0b0"), (0.55, 0.15, "#1d3a25"), (0.8, 0.02, "#d9d0b0")]),
            "cap": plain(224, "#22303a"),
        },
    },
    "maksom": {
        # Bayu's mother: baju kurung, kain batik (original pattern), everyday tudung (attire, never a cosmetic item).
        "sex": "female", "height": 1.58, "radial": SOFT_FEMALE, "head_scale": 1.0, "teen": False,
        "skin": KUNING_LANGSAT, "hair": [], "hair_colour": BLACK_HAIR, "budget": 10000, "lod": 4000,
        "garments": [
            ("wrap", {"name": "kain", "top": -0.05, "bottom": ("ankle", 0.04), "clearance": 0.03, "flare": 0.0, "taper": 0.02,
                      "calf_follow": 0.55, "cloth": "kain"}),
            ("top", {"name": "baju_kurung", "sleeve": ("lowerarm", 0.92), "collar": False, "ease": 0.032, "smooth": 6, "cloth": "baju"}),
            ("hem", {"name": "kurung_hem", "top": 0.08, "bottom": ("knee", 0.1), "clearance": (0.04, 0.07), "flare": 0.0, "taper": 0.0,
                     "cloth": "baju"}),
            ("tudung", {"name": "tudung", "cloth": "tudung"}),
        ],
        "cloth": {
            "baju": plain(231, "#7a8f5c"),
            "kain": textures.batik(seed=232, ground="#5a2a1a", dye="#e0c080", accent="#24343c"),
            "tudung": plain(233, "#d9cdb4"),
        },
    },
    "pakmail": {
        # Sawah Emas's buffalo farmer and keeper of the kite festival (Chapter 2): faded work shirt with rolled
        # sleeves, trousers rolled to mid-calf for the paddies, a kain tied at the hips, a woven terendak.
        "sex": "male", "height": 1.67, "radial": HEAVY, "head_scale": 1.0, "teen": False, "skin": SAWO_GELAP,
        "hair": ["Hair_Buzzed", "Hair_Beard"], "hair_colour": (0.34, 0.31, 0.28), "budget": 10000, "lod": 4000,
        "garments": [
            ("legs", {"name": "seluar", "to": "calf", "cloth": "seluar"}),
            ("top", {"name": "baju", "sleeve": ("lowerarm", 0.3), "collar": True, "bottom": -0.09, "cloth": "baju"}),
            ("wrap", {"name": "kain_ikat", "top": -0.03, "bottom": -0.27, "clearance": 0.04, "flare": 0.04,
                      "cloth": "kain"}),
            ("terendak", {"name": "terendak", "cloth": "terendak"}),
        ],
        "cloth": {
            "baju": plain(291, "#46606e"),
            "seluar": plain(292, "#3b342b"),
            "kain": textures.plaid(seed=293, base="#6a4a2a", threads=128, stripes=[
                (0.0, 0.16, "#3e2a18"), (0.28, 0.03, "#d9c48a"), (0.56, 0.16, "#3e2a18"), (0.84, 0.03, "#8aa05a")]),
            "terendak": textures.weave(seed=294, strips=24, base="#cfae6a"),
        },
    },
    "villager_hunter": {
        # A paddy hunter out at night (Chapter 2's Cursed hunters, under Kelam's ink at runtime): lean, a singlet,
        # trousers rolled for the water, a short kain at the hips and a dark terendak, a different shape from the
        # brawler at a glance.
        "sex": "male", "height": 1.7, "radial": LEAN, "head_scale": 1.0, "teen": False, "skin": SAWO_GELAP,
        "hair": ["Hair_Buzzed"], "hair_colour": BLACK_HAIR, "budget": 5000, "lod": 2000,
        "garments": [
            ("legs", {"name": "seluar", "to": "calf", "cloth": "seluar"}),
            ("top", {"name": "singlet", "sleeve": None, "collar": False, "bottom": -0.09, "cloth": "singlet"}),
            ("wrap", {"name": "kain_ikat", "top": -0.03, "bottom": -0.24, "clearance": 0.04, "flare": 0.04,
                      "cloth": "kain"}),
            ("terendak", {"name": "terendak", "cloth": "terendak"}),
        ],
        "cloth": {
            "singlet": plain(296, "#6f7350"),
            "seluar": plain(297, "#2e2c28"),
            "kain": textures.plaid(seed=298, base="#5a2a24", threads=128, stripes=[
                (0.0, 0.14, "#34160f"), (0.3, 0.03, "#c9b07a"), (0.6, 0.14, "#34160f")]),
            "terendak": textures.weave(seed=299, strips=24, base="#a8874e"),
        },
    },
    "villager_man": {
        "sex": "male", "height": 1.68, "radial": EVERYDAY, "head_scale": 1.0, "teen": False, "skin": SAWO_GELAP,
        "hair": ["Hair_SimpleParted"], "hair_colour": (0.2, 0.16, 0.13), "budget": 5000, "lod": 2000,
        "garments": [
            ("top", {"name": "kemeja", "sleeve": ("upperarm", 0.75), "collar": True, "bottom": -0.06, "cloth": "shirt"}),
            ("wrap", {"name": "kain_pelikat", "top": -0.02, "bottom": ("ankle", 0.05), "clearance": 0.03, "flare": 0.0, "taper": 0.02,
                      "calf_follow": 0.5, "cloth": "pelikat"}),
        ],
        "cloth": {
            "shirt": plain(241, "#c9c3a8"),
            "pelikat": textures.plaid(seed=242, base="#29415f", threads=128, stripes=[
                (0.0, 0.12, "#17263a"), (0.2, 0.03, "#e6e1d0"), (0.5, 0.12, "#17263a"), (0.7, 0.03, "#7a9a6a")]),
        },
    },
    "villager_elder": {
        "sex": "male", "height": 1.63, "radial": ELDER, "head_scale": 1.0, "teen": False, "skin": SAWO_GELAP,
        "hair": ["Hair_Buzzed", "Hair_Beard"], "hair_colour": GREY_HAIR, "budget": 5000, "lod": 2000,
        "garments": [
            ("top", {"name": "singlet", "sleeve": None, "collar": False, "bottom": -0.06, "cloth": "singlet"}),
            ("wrap", {"name": "kain_pelikat", "top": -0.02, "bottom": ("ankle", 0.05), "clearance": 0.03, "flare": 0.0, "taper": 0.02,
                      "calf_follow": 0.5, "cloth": "pelikat"}),
        ],
        "cloth": {
            "singlet": plain(251, "#e8e4d8"),
            "pelikat": textures.plaid(seed=252, base="#3a5a4a", threads=128, stripes=[
                (0.0, 0.1, "#223a2e"), (0.25, 0.04, "#c9b07a"), (0.6, 0.1, "#223a2e")]),
        },
    },
    "villager_woman": {
        "sex": "female", "height": 1.56, "radial": SOFT_FEMALE, "head_scale": 1.0, "teen": False, "skin": SAWO_MATANG,
        "hair": [], "hair_colour": BLACK_HAIR, "budget": 5000, "lod": 2000,
        "garments": [
            ("wrap", {"name": "kain", "top": -0.05, "bottom": ("ankle", 0.04), "clearance": 0.03, "flare": 0.0, "taper": 0.02,
                      "calf_follow": 0.55, "cloth": "kain"}),
            ("top", {"name": "baju_kurung", "sleeve": ("lowerarm", 0.92), "collar": False, "ease": 0.032, "smooth": 6, "cloth": "baju"}),
            ("hem", {"name": "kurung_hem", "top": 0.08, "bottom": ("knee", 0.1), "clearance": (0.04, 0.07), "flare": 0.0, "taper": 0.0,
                     "cloth": "baju"}),
            ("tudung", {"name": "tudung", "cloth": "tudung"}),
        ],
        "cloth": {
            "baju": plain(261, "#a8566a"),
            "kain": textures.batik(seed=262, ground="#2a3f5a", dye="#d8c9a0", accent="#6a2a2a"),
            "tudung": plain(263, "#3c4f6a"),
        },
    },
    "villager_woman_b": {
        "sex": "female", "height": 1.6, "radial": SOFT_FEMALE, "head_scale": 1.0, "teen": False, "skin": SAWO_GELAP,
        "hair": [], "hair_colour": BLACK_HAIR, "budget": 5000, "lod": 2000,
        "garments": [
            ("wrap", {"name": "kain", "top": -0.05, "bottom": ("ankle", 0.04), "clearance": 0.03, "flare": 0.0, "taper": 0.02,
                      "calf_follow": 0.55, "cloth": "kain"}),
            ("top", {"name": "baju", "sleeve": ("lowerarm", 0.92), "collar": False, "ease": 0.032, "smooth": 6, "cloth": "baju"}),
            ("hem", {"name": "baju_hem", "top": 0.08, "bottom": -0.2, "clearance": (0.04, 0.07), "flare": 0.0, "cloth": "baju"}),
            ("tudung", {"name": "tudung", "cloth": "tudung"}),
        ],
        "cloth": {
            "baju": plain(271, "#d9a441"),
            "kain": textures.batik(seed=272, ground="#3a2a4a", dye="#e8c9a0", accent="#1f5f63"),
            "tudung": plain(273, "#f0ead8"),
        },
    },
    "embun": {
        # Keeper of the Orang Bunian (Chapter 3): an old-court silhouette, tall and still. A long baju to the knee
        # over a flowing ankle-length kain, an over-robe of layered leaves, a selendang of mist across the shoulders,
        # hair drawn up into a low sanggul held by a gold cucuk sanggul. Forest colours, never a white robe or loose
        # hair (she is a forest keeper and judge, not a ghost; docs/CULTURE.md). Her pale shimmer and the slight
        # float are runtime (NpcActor's spirit look).
        "sex": "female", "height": 1.78, "radial": SLENDER, "head_scale": 0.97, "teen": False, "skin": PUCAT_LANGSAT,
        "hair": ["Hair_Long"], "hair_colour": (0.12, 0.11, 0.1), "eye_tint": (0.86, 0.95, 0.82), "budget": 12000,
        "lod": 4500,
        "garments": [
            ("wrap", {"name": "kain", "top": -0.05, "bottom": ("ankle", -0.03), "clearance": 0.03, "flare": 0.07,
                      "taper": 0.02, "calf_follow": 0.55, "cloth": "kain"}),
            ("top", {"name": "baju", "sleeve": ("lowerarm", 0.96), "collar": False, "ease": 0.03, "smooth": 6,
                     "cloth": "baju"}),
            ("hem", {"name": "robe", "top": 0.06, "bottom": ("knee", 0.06), "clearance": (0.04, 0.07), "flare": 0.05,
                     "taper": 0.0, "cloth": "leaves"}),
            ("selendang", {"name": "selendang", "cloth": "mist"}),
            ("sanggul", {"name": "sanggul", "cloth": "sanggul"}),
            ("cucuk", {"name": "cucuk_sanggul", "cloth": "gold"}),
        ],
        "cloth": {
            "baju": plain(301, "#5f7a6a"),
            "kain": textures.batik(seed=302, ground="#1d332a", dye="#7f8a5e", accent="#3f5a4c", sprigs=6),
            "leaves": textures.leaf_scales(seed=303),
            "mist": textures.mist(seed=304, base="#b4c6bc", shadow="#7a948a", glint="#e6efe0"),
            "sanggul": textures.plaid(seed=305, base="#221e1b", threads=220, stripes=[(0.0, 0.08, "#3a332d"),
                                                                                    (0.5, 0.05, "#2a2420")]),
            "gold": plain(306, "#c9a24a"),
        },
    },
    "villager_child": {
        # Background child: the teen base scaled down (ASSETS §2), T-shirt and shorts.
        "sex": "male", "height": 1.3, "radial": {**TEEN, "upperarm": 0.76, "thigh": 0.84}, "head_scale": 1.14,
        "teen": True, "skin": SAWO_MATANG, "hair": ["Hair_Buzzed"], "hair_colour": BLACK_HAIR, "budget": 5000,
        "lod": 2000,
        "garments": [
            ("legs", {"name": "shorts", "to": "above_knee", "cloth": "shorts"}),
            ("top", {"name": "tshirt", "sleeve": ("upperarm", 0.55), "collar": False, "bottom": -0.06, "cloth": "tshirt"}),
        ],
        "cloth": {"tshirt": plain(281, "#2f6f8f"), "shorts": plain(282, "#4a4a52")},
    },
}

# ------------------------------------------------------------------------------------------------- landmarks


def landmarks(rig, body) -> dict:
    """World-space joint positions and head measurements used to place cuts and garments."""
    seg = human.bone_segments(rig)
    lm = {"segments": seg, "pelvis": seg["pelvis"][0], "neck": seg["neck_01"][0], "knee": seg["calf_l"][0],
          "ankle": seg["foot_l"][0]}
    weights = human.weights_of(body)
    head = [body.matrix_world @ v.co for v, w in zip(body.data.vertices, weights) if dominant(w) == "Head"]
    lm["head_top"] = max(p.z for p in head)
    lm["chin"] = min(p.z for p in head)
    lm["head_centre"] = Vector((sum(p.x for p in head) / len(head), sum(p.y for p in head) / len(head),
                                (lm["head_top"] + lm["chin"]) / 2))
    lm["front_y"] = min(p.y for p in head)  # the face looks toward −Y
    lm["brow"] = lm["chin"] + (lm["head_top"] - lm["chin"]) * 0.62
    return lm


def dominant(weights) -> str:
    return max(weights, key=weights.get) if weights else ""


def along(seg, bone, co) -> float:
    a, b = seg[bone]
    ab = b - a
    return (co - a).dot(ab) / max(ab.length_squared, 1e-9)


def level(lm, value) -> float:
    """A height: hip-relative metres, or (landmark, offset)."""
    if isinstance(value, tuple):
        return lm[value[0]].z + value[1] if value[0] in ("knee", "ankle") else lm[value[0]] + value[1]
    return lm["pelvis"].z + value


# ------------------------------------------------------------------------------------------------- garments
# Each builder returns (objects, hidden) where hidden(i, weights, co) says which body faces it covers.


def g_top(body, rig, coll, lm, p):
    seg, neck, hip_z = lm["segments"], lm["neck"], lm["pelvis"].z
    sleeve = p.get("sleeve")
    bottom = hip_z + p.get("bottom", -0.03)
    arm = ("clavicle_", "upperarm_", "lowerarm_") if sleeve else ()
    neck_cut = neck.z + 0.02 if p.get("collar", True) else neck.z - (0.03 if sleeve else 0.07)
    torso = ("spine_", "pelvis", "neck_01") + arm

    def keep(_i, w, co):
        return dominant(w).startswith(torso) and co.z > bottom - 0.05

    cuts = [((0, 0, neck_cut), (0, 0, 1)), ((0, 0, bottom), (0, 0, -1))]
    if sleeve:
        bone, frac = sleeve
        for side in ("l", "r"):
            a, b = seg[f"{bone}_{side}"]
            cuts.append((tuple(a + (b - a) * frac), tuple((b - a).normalized())))
    objects = [human.shell(body, p["name"], keep, offset=p.get("ease", 0.022), cuts=cuts, smooth=p.get("smooth", 2),
                           coll=coll)]
    if p.get("collar"):
        objects.append(human.tube(body, rig, p["name"] + "_collar", neck.z + 0.045, neck.z - 0.005, rings=2,
                                  segments=20, clearance=0.014, flare=0.0, coll=coll, centre_bone="neck_01",
                                  max_radius=0.11, fixed_weights={"neck_01": 0.7, "spine_03": 0.3}))

    def hidden(_i, w, co):
        name = dominant(w)
        if name.startswith("spine_") or name == "pelvis" or (sleeve and name.startswith("clavicle_")):
            return bottom + 0.06 < co.z < neck_cut - 0.04
        if sleeve and name.startswith("upperarm_"):
            return sleeve[0] == "lowerarm" or along(seg, name, co) < sleeve[1] - 0.15
        if sleeve and sleeve[0] == "lowerarm" and name.startswith("lowerarm_"):
            return along(seg, name, co) < sleeve[1] - 0.12
        return False

    return objects, hidden


def g_legs(body, rig, coll, lm, p):
    hip_z = lm["pelvis"].z
    low = {"ankle": lm["ankle"].z + 0.06, "calf": lm["knee"].z - 0.17}.get(p["to"], lm["knee"].z + 0.08)

    def keep(_i, w, co):
        name = dominant(w)
        return name.startswith(("thigh_", "calf_", "foot_")) or (name == "pelvis" and co.z < hip_z + 0.02)

    obj = human.shell(body, p["name"], keep, offset=0.018, smooth=2, coll=coll,
                      cuts=[((0, 0, low), (0, 0, -1)), ((0, 0, hip_z + 0.02), (0, 0, 1))])

    def hidden(_i, w, co):
        name = dominant(w)
        if name == "pelvis":
            return co.z < hip_z - 0.02
        if name.startswith(("thigh_", "calf_")):
            return co.z > low + 0.1
        return False

    return [obj], hidden


def g_wrap(body, rig, coll, lm, p):
    top, bottom = level(lm, p["top"]), level(lm, p["bottom"])
    obj = human.tube(body, rig, p["name"], top, bottom, rings=max(4, int((top - bottom) / 0.07)),
                     clearance=p.get("clearance", 0.03), flare=p.get("flare", 0.07), taper=p.get("taper", 0.0),
                     leg_follow=0.7, calf_follow=p.get("calf_follow", 0.0), coll=coll)

    def hidden(_i, w, co):
        name = dominant(w)
        if name == "pelvis":
            return bottom + 0.05 < co.z < top
        if name.startswith(("thigh_", "calf_")):
            return bottom + 0.14 < co.z < top
        return False

    return [obj], hidden


def g_hem(body, rig, coll, lm, p):
    top, bottom = level(lm, p["top"]), level(lm, p["bottom"])
    obj = human.tube(body, rig, p["name"], top, bottom, rings=max(4, int((top - bottom) / 0.06)),
                     clearance=p.get("clearance", 0.058), flare=p.get("flare", 0.06), taper=p.get("taper", 0.0),
                     leg_follow=0.7, coll=coll)
    return [obj], lambda _i, _w, _co: False


def _head_shell(body, coll, name, keep, offset, smooth=3):
    obj = human.shell(body, name, keep, offset=offset, smooth=smooth, coll=coll)
    group = obj.vertex_groups.get("Head") or obj.vertex_groups.new(name="Head")
    obj.vertex_groups.active = group
    return obj


def g_tudung(body, rig, coll, lm, p):
    """Everyday tudung: covers hair, ears and neck, drapes over the shoulders and chest; the face stays open."""
    centre, front = lm["head_centre"], lm["front_y"]
    chin, brow = lm["chin"], lm["brow"]

    def face(co):
        return co.y < centre.y - 0.035 and chin + 0.01 < co.z < brow + 0.035 and abs(co.x - centre.x) < 0.068

    def keep(_i, w, co):
        return dominant(w) in ("Head", "neck_01") and not face(co)

    head = _head_shell(body, coll, p["name"], keep, offset=0.016)
    # The drape measures the body within 0.2 m of the neck only (the T-pose arms are at shoulder height).
    drape = human.tube(body, rig, p["name"] + "_drape", lm["neck"].z + 0.03, lm["neck"].z - 0.16, rings=4,
                       segments=28, clearance=0.025, flare=0.1, coll=coll, centre_bone="neck_01", max_radius=0.2,
                       fixed_weights={"neck_01": 0.35, "spine_03": 0.65})

    def hidden(_i, w, co):
        return dominant(w) in ("Head", "neck_01") and not face(co) and co.z > chin - 0.06

    return [head, drape], hidden


def g_cap(body, rig, coll, lm, p):
    """A cap: crown shell above the brow and a stiff brim (worn backwards: the brim points behind)."""
    brow = lm["brow"]
    crown = _head_shell(body, coll, p["name"], lambda _i, w, co: dominant(w) == "Head" and co.z > brow + 0.015,
                        offset=0.014, smooth=4)
    bm = bmesh.new()
    deform = bm.verts.layers.deform.verify()
    centre = lm["head_centre"]
    direction = 1.0 if p.get("backwards") else -1.0
    ring = []
    for k in range(9):
        a = math.pi * k / 8
        ring.append(Vector((centre.x + math.cos(a) * 0.085, centre.y + direction * (0.06 + math.sin(a) * 0.07),
                            brow + 0.03)))
    base = [Vector((centre.x + math.cos(math.pi * k / 8) * 0.085, centre.y + direction * 0.06, brow + 0.035)) for k in range(9)]
    verts_a = [bm.verts.new(v) for v in base]
    verts_b = [bm.verts.new(v) for v in ring]
    for k in range(8):
        bm.faces.new((verts_a[k], verts_a[k + 1], verts_b[k + 1], verts_b[k]))
    for v in bm.verts:
        v[deform][0] = 1.0
    mesh = bpy.data.meshes.new(p["name"] + "_brim")
    bm.to_mesh(mesh)
    bm.free()
    brim = bpy.data.objects.new(p["name"] + "_brim", mesh)
    coll.objects.link(brim)
    brim.vertex_groups.new(name="Head")
    human.box_uv(brim, "pattern", 0.3)

    def hidden(_i, w, co):
        return dominant(w) == "Head" and co.z > brow + 0.04

    return [crown, brim], hidden


def g_destar(body, rig, coll, lm, p):
    """Destar: a wrapped headcloth, a band around the forehead with a folded crown."""
    brow = lm["brow"]
    band = human.tube(body, rig, p["name"], brow + 0.075, brow + 0.005, rings=3, segments=24, clearance=0.02,
                      flare=0.0, coll=coll, centre_bone="Head", fixed_weights={"Head": 1.0})
    crown = _head_shell(body, coll, p["name"] + "_crown", lambda _i, w, co: dominant(w) == "Head" and co.z > brow + 0.06,
                        offset=0.024, smooth=4)

    def hidden(_i, w, co):
        return dominant(w) == "Head" and co.z > brow + 0.07

    return [band, crown], hidden


def g_terendak(body, rig, coll, lm, p):
    """Terendak: a woven conical sun hat. A shallow cone (0.5 m across, slightly domed) over a headband that sits on
    the brow; rigid on the head bone. Pattern UVs run around and up the cone so the weave follows it."""
    centre, brow = lm["head_centre"], lm["brow"]
    rim_z = brow + 0.03
    radius, rise, thickness, segments = 0.25, 0.19, 0.012, 32

    def cone_z(r):
        t = 1.0 - r / radius
        return rim_z + rise * (t + 0.18 * t * (1.0 - t))  # a little domed

    bm = bmesh.new()
    deform = bm.verts.layers.deform.verify()
    uv_layer = bm.loops.layers.uv.new("pattern")
    outer_r = [radius * (1.0 - k / 6) for k in range(6)] + [0.0]
    inner_r = [radius, 0.19, 0.14]  # underside, rim inward to the band
    band_r, band_oval = 0.088, 1.17  # the head is longer front to back
    centre_xy = Vector((centre.x, centre.y + 0.005, 0.0))

    def ring(r, z, rx=1.0, ry=1.0):
        return [bm.verts.new((centre_xy.x + math.cos(a) * r * rx, centre_xy.y + math.sin(a) * r * ry, z))
                for a in (k / segments * math.tau for k in range(segments))]

    def strip(lower, upper, v0, v1, outward=True):
        for k in range(segments):
            a, b = lower[k], lower[(k + 1) % segments]
            c, d = upper[(k + 1) % segments], upper[k]
            quad = (a, b, c, d) if outward else (d, c, b, a)
            face = bm.faces.new(quad)
            u0, u1 = k / segments * 6.0, (k + 1) / segments * 6.0
            uvs = {a: (u0, v0), b: (u1, v0), c: (u1, v1), d: (u0, v1)}
            for loop in face.loops:
                loop[uv_layer].uv = uvs[loop.vert]

    # Top surface, rim to apex (the apex ring has zero radius: a small cap of triangles via a degenerate ring).
    rings = [ring(r, cone_z(r)) for r in outer_r]
    for k in range(len(rings) - 1):
        strip(rings[k], rings[k + 1], k * 0.12, (k + 1) * 0.12)
    # Rim edge and underside, from the rim in to the headband, which runs down from there onto the brow.
    under = [ring(r, cone_z(r) - thickness) for r in inner_r]
    under.append(ring(band_r, cone_z(0.1) - thickness, ry=band_oval))
    strip(under[0], rings[0], -0.02, 0.0)
    for k in range(len(under) - 1):
        strip(under[k], under[k + 1], k * 0.12, (k + 1) * 0.12, outward=False)
    band_low = ring(band_r, brow + 0.025, ry=band_oval)
    strip(band_low, under[-1], 0.0, 0.12)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    for v in bm.verts:
        v[deform][0] = 1.0
    mesh = bpy.data.meshes.new(p["name"])
    bm.to_mesh(mesh)
    bm.free()
    hat = bpy.data.objects.new(p["name"], mesh)
    coll.objects.link(hat)
    hat.vertex_groups.new(name="Head")

    def hidden(_i, w, co):
        return dominant(w) == "Head" and co.z > brow + 0.05

    return [hat], hidden


def g_selendang(body, rig, coll, lm, p):
    """Selendang: a fine shawl laid round the shoulders, lying on the collarbones, upper back and chest, the head
    left bare. Kept within the shoulders (the T-pose arms are at shoulder height and must move freely under it)."""
    drape = human.tube(body, rig, p["name"], lm["neck"].z + 0.02, lm["neck"].z - 0.12, rings=4, segments=32,
                       clearance=0.026, flare=0.06, coll=coll, centre_bone="neck_01", max_radius=0.16,
                       fixed_weights={"neck_01": 0.35, "spine_03": 0.65})
    return [drape], lambda _i, _w, _co: False


def _head_back(body, lm):
    """The back of the head (largest Y among the head's skin; the face looks toward −Y)."""
    weights = human.weights_of(body)
    return max((body.matrix_world @ v.co).y for v, w in zip(body.data.vertices, weights) if dominant(w) == "Head")


def g_sanggul(body, rig, coll, lm, p):
    """Sanggul: the hair drawn up off the neck (the long hairstyle trimmed above the nape) and coiled into a low bun
    at the back of the head: a rounded knot with a twisted ring around it. Rigid on the head bone."""
    centre, chin = lm["head_centre"], lm["chin"]
    cut = chin + 0.035
    for hair in [o for o in coll.objects if o.type == "MESH" and o.name.startswith("Hair_")]:
        bm = bmesh.new()
        bm.from_mesh(hair.data)
        world = hair.matrix_world
        doomed = [v for v in bm.verts if (world @ v.co).z < cut]
        bmesh.ops.delete(bm, geom=doomed, context="VERTS")
        bm.to_mesh(hair.data)
        bm.free()
    back = _head_back(body, lm)
    knot = Vector((centre.x, back + 0.018, chin + 0.075))
    bm = bmesh.new()
    deform = bm.verts.layers.deform.verify()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * 0.066, v.co.y * 0.05, v.co.z * 0.053)) + knot
    # The coil: a twisted ring lying round the knot, its section swelling and thinning as it winds.
    ring_segments, tube_segments = 24, 6
    rings = []
    for k in range(ring_segments):
        a = k / ring_segments * math.tau
        swell = 0.014 + 0.004 * math.sin(a * 3)
        axis_centre = knot + Vector((math.cos(a) * 0.061, 0.008, math.sin(a) * 0.047))
        out = Vector((math.cos(a), 0.0, math.sin(a)))
        rings.append([bm.verts.new(axis_centre + out * math.cos(b) * swell + Vector((0, 1, 0)) * math.sin(b) * swell)
                      for b in (j / tube_segments * math.tau for j in range(tube_segments))])
    for k in range(ring_segments):
        r0, r1 = rings[k], rings[(k + 1) % ring_segments]
        for j in range(tube_segments):
            bm.faces.new((r0[j], r1[j], r1[(j + 1) % tube_segments], r0[(j + 1) % tube_segments]))
    for v in bm.verts:
        v[deform][0] = 1.0
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(p["name"])
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(p["name"], mesh)
    coll.objects.link(obj)
    obj.vertex_groups.new(name="Head")
    human.box_uv(obj, "pattern", 0.12)
    return [obj], lambda _i, _w, _co: False


def g_cucuk(body, rig, coll, lm, p):
    """Cucuk sanggul: a slim gold pin through the bun, slanting up and out, with a small five-petal flower at its
    head (an original, simple form)."""
    centre, chin = lm["head_centre"], lm["chin"]
    knot = Vector((centre.x, _head_back(body, lm) + 0.018, chin + 0.075))
    direction = Vector((0.85, 0.25, 0.45)).normalized()
    start, end = knot - direction * 0.07, knot + direction * 0.09
    bm = bmesh.new()
    deform = bm.verts.layers.deform.verify()
    side = direction.cross(Vector((0, 0, 1))).normalized()
    up = side.cross(direction).normalized()
    segments, radius = 6, 0.0035
    rings = [[bm.verts.new(point + (side * math.cos(a) + up * math.sin(a)) * radius)
              for a in (j / segments * math.tau for j in range(segments))] for point in (start, end)]
    for j in range(segments):
        bm.faces.new((rings[0][j], rings[1][j], rings[1][(j + 1) % segments], rings[0][(j + 1) % segments]))
    # The flower: five flat petals around the pin's head, facing back along it.
    hub = bm.verts.new(end)
    for k in range(5):
        a0 = k / 5 * math.tau
        tip = end + (side * math.cos(a0) + up * math.sin(a0)) * 0.022
        left = end + (side * math.cos(a0 - 0.45) + up * math.sin(a0 - 0.45)) * 0.012
        right = end + (side * math.cos(a0 + 0.45) + up * math.sin(a0 + 0.45)) * 0.012
        verts = [hub, bm.verts.new(left), bm.verts.new(tip), bm.verts.new(right)]
        bm.faces.new(verts)
    for v in bm.verts:
        v[deform][0] = 1.0
    mesh = bpy.data.meshes.new(p["name"])
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(p["name"], mesh)
    coll.objects.link(obj)
    obj.vertex_groups.new(name="Head")
    return [obj], lambda _i, _w, _co: False


BUILDERS = {"top": g_top, "legs": g_legs, "wrap": g_wrap, "hem": g_hem, "tudung": g_tudung, "cap": g_cap,
            "destar": g_destar, "terendak": g_terendak, "selendang": g_selendang, "sanggul": g_sanggul,
            "cucuk": g_cucuk}

# ------------------------------------------------------------------------------------------------- build


def first_image(obj):
    for slot in obj.material_slots:
        if slot.material and slot.material.node_tree:
            for node in slot.material.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image and "normal" not in node.image.name.lower():
                    return node.image
    raise RuntimeError(f"No colour texture on {obj.name}")


def build(name, spec, args, reference):
    spec = {**spec, "id": name}
    coll = hk.collection(name)
    parts = human.load_base(args["raw"], spec["sex"])
    rig = parts["rig"]
    rig.name = f"{name}_rig"
    for obj in parts.values():
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        coll.objects.link(obj)
    hair = [m for style in spec["hair"] for m in human.import_hair(args["raw"], style, rig, coll)]
    heads = [parts["eyes"], parts["brows"], *hair]
    body = parts["body"]
    corrected = human.conform_rest(rig, [body, *heads], reference)
    human.reshape([body, *heads], rig, spec["radial"], spec["head_scale"])
    lm = landmarks(rig, body)

    garments, covers = [], []
    for kind, params in spec["garments"]:
        objects, hidden = BUILDERS[kind](body, rig, coll, lm, params)
        for obj in objects:
            human.bind(obj, rig)
            if not obj.data.uv_layers.get("pattern"):
                human.box_uv(obj, "pattern", 0.5)
            obj.data.materials.append(human.pattern_bake_material(f"{name}_{obj.name}", spec["cloth"][params["cloth"]]))
        garments += objects
        covers.append(hidden)
    removed = human.delete_faces(body, lambda i, w, co: any(h(i, w, co) for h in covers))

    skin_image = bpy.data.images.load(os.path.join(args["raw"], human.UBC_TEXTURES, human.SKIN_TEXTURES[spec["sex"]]))
    neck_z = lm["neck"].z if spec.get("teen") else None
    eye_image = first_image(parts["eyes"])
    hair_images = [(obj, first_image(obj)) for obj in [parts["brows"], *hair]]
    body.data.materials.clear()
    body.data.materials.append(human.skin_bake_material(f"{name}_skin_bake", skin_image, spec["skin"], neck_z))
    parts["eyes"].data.materials.clear()
    eye_tint = spec.get("eye_tint")
    parts["eyes"].data.materials.append(human.texture_bake_material(
        f"{name}_eyes_bake", eye_image, tint=eye_tint, desaturate=0.5 if eye_tint else 0.0))
    tint = tuple(min(1.0, c * 2.2) for c in spec["hair_colour"])
    for obj, image in hair_images:
        obj.data.materials.clear()
        obj.data.materials.append(human.texture_bake_material(f"{name}_{obj.name}_bake", image, desaturate=1.0,
                                                              contrast=1.8, tint=tint))
    skin_parts = [body, *heads]
    size = 1024 if spec["budget"] > 6000 else 512
    atlas = human.bake_atlas(skin_parts + garments, f"{name}_atlas", size)
    mesh, lod = human.finish(name, rig, skin_parts, garments, atlas, spec["budget"], spec["lod"])
    base_height = lm["head_top"]
    rig.scale = (spec["height"] / base_height,) * 3
    hk.set_extras(mesh, hk_character=name)
    hk.set_extras(lod, hk_character=name, hk_lod="1")
    rig["hk_rig"] = "universal"
    tris = sum(len(p.vertices) - 2 for p in mesh.data.polygons)
    lod_tris = sum(len(p.vertices) - 2 for p in lod.data.polygons)
    print(f"HK_HUMAN {name} conform={corrected:.1f}deg hidden={removed} triangles={tris} lod1={lod_tris} "
          f"atlas={size} scale={rig.scale.x:.3f}")
    return rig, mesh, lod


def main():
    args = hk.cli_args()
    out_dir = os.path.abspath(args.get("out", os.path.join(hk.REPO_DIR, "build-cache", "raw")))
    hk.reset_scene(seed=17)
    anim = args.get("anim", os.path.join(hk.REPO_DIR, "build-cache", "raw", "anim_core.glb"))
    reference = human.load_reference_rig(os.path.abspath(anim))
    reference.hide_set(True)
    only = set(args["only"].split(",")) if isinstance(args.get("only"), str) else None
    built = {}
    for name, spec in CHARACTERS.items():
        if only and name not in only:
            continue
        rig, mesh, lod = build(name, spec, args, reference)
        built[name] = (rig, mesh, lod)
        hk.export_glb(os.path.join(out_dir, f"{name}.glb"), [rig])
        rig.hide_set(True)
        mesh.hide_set(True)
        lod.hide_set(True)
    preview = args.get("previews")
    if preview:
        for rig, mesh, lod in built.values():
            mesh.hide_render = True
            lod.hide_render = True
        for name, (rig, mesh, lod) in built.items():
            mesh.hide_set(False)
            mesh.hide_render = False
            for angle, label in ((0, "front"), (60, "three_quarter"), (180, "back")):
                hk.render_preview(os.path.join(os.path.abspath(preview), f"human_{name}_{label}.png"), [mesh],
                                  size=(360, 600), azimuth_deg=angle, elevation_deg=4)
            human.play(rig, "walk")
            hk.render_preview(os.path.join(os.path.abspath(preview), f"human_{name}_walk.png"), [mesh],
                              size=(360, 600), azimuth_deg=60, elevation_deg=4)
            rig.animation_data_clear()
            mesh.hide_render = True


main()
