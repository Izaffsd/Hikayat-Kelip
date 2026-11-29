"""Authored poses for traversal states the Universal Animation Libraries lack (Phase 3): the ledge hang and the wau
glide. A pose aims bones' +Y axes at world-space directions from the rest T-pose (character facing -Y, Z up, the
character's left = +X), parents before children, then curls the fingers into a grip. Rig-agnostic for every
character on the universal rig (rest poses are conformed to the clip rig, D-027).

Used headless by build_clips.py, which bakes each pose into a short looping clip in anim_core, and live (over the
Blender MCP) to preview a pose on a character before it ships.
"""

from __future__ import annotations

import math

import bpy
from mathutils import Quaternion, Vector

FINGERS = ("index", "middle", "ring", "pinky")

# Each pose: ordered (bone, direction) aims, finger curl in degrees per joint, thumb curl, an optional "breath"
# (degrees of spine_02 pitch at the loop's midpoint) so the loop is not frozen, and an optional "drop" (metres the
# hips sink, for grounded poses whose bent legs would otherwise lift the feet off the floor).
POSES: dict[str, dict] = {
    # Hanging from a ledge in front (-Y): arms up and slightly out, hands hooked over the edge, legs hanging with
    # soft knees, head tipped up toward the climb.
    "ledge_hang": {
        "aim": [
            ("spine_03", (0.0, -0.1, 1.0)),
            ("clavicle_l", (0.75, -0.1, 0.65)),
            ("clavicle_r", (-0.75, -0.1, 0.65)),
            ("upperarm_l", (0.2, -0.2, 0.96)),
            ("upperarm_r", (-0.2, -0.2, 0.96)),
            ("lowerarm_l", (0.05, -0.32, 0.95)),
            ("lowerarm_r", (-0.05, -0.32, 0.95)),
            ("hand_l", (0.0, -0.8, 0.6)),
            ("hand_r", (0.0, -0.8, 0.6)),
            ("neck_01", (0.0, -0.25, 1.0)),
            ("Head", (0.0, -0.4, 0.92)),
            ("thigh_l", (0.08, -0.14, -1.0)),
            ("thigh_r", (-0.05, -0.04, -1.0)),
            ("calf_l", (0.02, 0.22, -1.0)),
            ("calf_r", (-0.02, 0.32, -1.0)),
            ("foot_l", (0.0, -0.45, -0.9)),
            ("foot_r", (0.0, -0.4, -0.9)),
        ],
        "curl": 62,
        "thumb": 30,
        "breath": 2.0,
    },
    # Holding the wau's crossbar above the head while it carries him: arms up and a little forward, hands close
    # together, body slightly arched, legs together trailing back with bent knees. The game tilts the whole avatar
    # forward along the glide.
    "glide_hold": {
        "aim": [
            ("spine_03", (0.0, 0.08, 1.0)),
            ("clavicle_l", (0.78, -0.05, 0.6)),
            ("clavicle_r", (-0.78, -0.05, 0.6)),
            ("upperarm_l", (0.28, -0.32, 0.9)),
            ("upperarm_r", (-0.28, -0.32, 0.9)),
            ("lowerarm_l", (-0.1, -0.22, 0.97)),
            ("lowerarm_r", (0.1, -0.22, 0.97)),
            ("hand_l", (-0.2, -0.6, 0.78)),
            ("hand_r", (0.2, -0.6, 0.78)),
            ("neck_01", (0.0, -0.3, 1.0)),
            ("Head", (0.0, -0.45, 0.9)),
            ("thigh_l", (0.05, 0.22, -1.0)),
            ("thigh_r", (-0.05, 0.3, -1.0)),
            ("calf_l", (0.0, 0.62, -0.78)),
            ("calf_r", (0.0, 0.7, -0.7)),
            ("foot_l", (0.0, 0.25, -0.97)),
            ("foot_r", (0.0, 0.3, -0.95)),
        ],
        "curl": 68,
        "thumb": 35,
        "breath": 1.5,
    },
    # Hanging on a swing rope (Chapter 2): both hands on the rope above the head, the right hand higher, body hanging
    # straight below them; the left knee drawn up and the right leg trailing. The game tilts the whole avatar about
    # the hands to follow the rope.
    "rope_hang": {
        "aim": [
            ("spine_01", (0.0, 0.04, 1.0)),
            ("spine_03", (0.0, 0.06, 1.0)),
            ("clavicle_l", (0.6, 0.0, 0.8)),
            ("clavicle_r", (-0.58, 0.0, 0.82)),
            ("upperarm_l", (0.08, -0.2, 0.97)),
            ("upperarm_r", (0.36, -0.08, 0.93)),
            ("lowerarm_l", (-0.75, -0.15, 0.64)),
            ("lowerarm_r", (0.3, -0.06, 0.95)),
            ("hand_l", (-0.12, -0.12, 0.98)),
            ("hand_r", (0.04, -0.1, 0.99)),
            ("neck_01", (0.0, -0.18, 1.0)),
            ("Head", (0.0, -0.42, 0.9)),
            ("thigh_l", (0.05, -0.76, -0.65)),
            ("thigh_r", (-0.05, -0.12, -0.99)),
            ("calf_l", (0.0, 0.22, -0.98)),
            ("calf_r", (0.0, 0.32, -0.95)),
            ("foot_l", (0.0, -0.35, -0.94)),
            ("foot_r", (0.0, -0.2, -0.98)),
        ],
        "curl": 80,
        "thumb": 45,
        "breath": 1.5,
    },
    # The kuncian (Chapter 2), Bayu's side: a low stance facing the kneeling villager, who offers its right arm
    # straight toward him; his right hand grips the wrist near his body, his left presses the elbow down further out.
    # Head down, watching the lock. Pairs with "kneel_locked" (CombatSystem places Bayu 0.95 m off the villager's right).
    "kuncian_lock": {
        "drop": 0.1,
        "aim": [
            ("spine_01", (0.0, -0.1, 1.0)),
            ("spine_03", (0.0, -0.32, 0.95)),
            ("clavicle_l", (0.85, -0.3, 0.1)),
            ("clavicle_r", (-0.85, -0.3, 0.1)),
            ("upperarm_l", (-0.44, -0.68, -0.58)),
            ("upperarm_r", (-0.45, -0.35, -0.82)),
            ("lowerarm_l", (-0.42, -0.72, -0.55)),
            ("lowerarm_r", (0.84, -0.49, -0.26)),
            ("hand_l", (-0.3, -0.5, -0.81)),
            ("hand_r", (0.8, -0.55, -0.24)),
            ("neck_01", (0.0, -0.45, 0.89)),
            ("Head", (0.0, -0.72, 0.69)),
            ("thigh_l", (0.2, -0.38, -0.9)),
            ("thigh_r", (-0.18, 0.3, -0.94)),
            ("calf_l", (0.06, 0.12, -0.99)),
            ("calf_r", (-0.04, 0.32, -0.95)),
            ("foot_l", (0.05, -0.55, -0.83)),
            ("foot_r", (-0.05, -0.4, -0.92)),
        ],
        "curl": 72,
        "thumb": 40,
        "breath": 1.0,
    },
    # The kuncian, the villager's side: down on the right knee, bowed forward, the right arm held out straight to the
    # right (toward Bayu), the left hand braced on the left knee.
    "kneel_locked": {
        "drop": 0.42,
        "aim": [
            ("spine_01", (0.06, -0.32, 0.95)),
            ("spine_03", (0.14, -0.55, 0.82)),
            ("clavicle_l", (0.85, -0.25, 0.45)),
            ("clavicle_r", (-0.92, 0.0, 0.38)),
            ("upperarm_l", (0.32, -0.55, -0.77)),
            ("upperarm_r", (-0.96, 0.18, 0.2)),
            ("lowerarm_l", (0.05, -0.6, -0.8)),
            ("lowerarm_r", (-0.97, 0.16, 0.18)),
            ("hand_l", (0.0, -0.5, -0.87)),
            ("hand_r", (-0.95, 0.1, 0.3)),
            ("neck_01", (0.08, -0.75, 0.66)),
            ("Head", (0.05, -0.92, 0.38)),
            ("thigh_l", (0.12, -0.98, -0.12)),
            ("thigh_r", (-0.06, 0.05, -1.0)),
            ("calf_l", (0.0, 0.06, -1.0)),
            ("calf_r", (0.0, 1.0, -0.06)),
            ("foot_l", (0.0, -0.98, -0.2)),
            ("foot_r", (0.0, 0.6, 0.8)),
        ],
        "curl": 35,
        "thumb": 20,
        "breath": 2.0,
    },
    # Buah Angin (Chapter 2), the dive from the wau: the tongkat raised overhead in both hands for a downward strike,
    # body arched back a little, head down watching the target, the left knee tucked and the right leg trailing.
    # The game pitches the whole avatar forward along the plunge.
    "angin_dive": {
        "aim": [
            ("spine_01", (0.0, 0.12, 1.0)),
            ("spine_03", (0.0, 0.18, 0.98)),
            ("clavicle_l", (0.7, 0.05, 0.7)),
            ("clavicle_r", (-0.7, 0.05, 0.7)),
            ("upperarm_l", (0.12, 0.3, 0.95)),
            ("upperarm_r", (-0.12, 0.3, 0.95)),
            ("lowerarm_l", (-0.55, 0.45, 0.7)),
            ("lowerarm_r", (0.55, 0.45, 0.7)),
            ("hand_l", (-0.5, 0.55, 0.67)),
            ("hand_r", (0.5, 0.55, 0.67)),
            ("neck_01", (0.0, -0.35, 0.94)),
            ("Head", (0.0, -0.7, 0.71)),
            ("thigh_l", (0.1, -0.8, -0.6)),
            ("thigh_r", (-0.08, -0.35, -0.94)),
            ("calf_l", (0.0, 0.55, -0.83)),
            ("calf_r", (0.0, 0.8, -0.6)),
            ("foot_l", (0.0, -0.3, -0.95)),
            ("foot_r", (0.0, 0.2, -0.98)),
        ],
        "curl": 75,
        "thumb": 40,
        "breath": 1.0,
    },
    # Pak Mail under Kelam's curse, the harimau jadian (Chapter 2 boss), mid-pounce: the body stretched forward, both
    # clawed hands reaching ahead, legs trailing, head up toward the target. The game arcs the leap.
    "jadian_leap": {
        "aim": [
            ("spine_01", (0.0, -0.55, 0.83)),
            ("spine_03", (0.0, -0.75, 0.66)),
            ("clavicle_l", (0.7, -0.5, 0.5)),
            ("clavicle_r", (-0.7, -0.5, 0.5)),
            ("upperarm_l", (0.2, -0.95, 0.2)),
            ("upperarm_r", (-0.2, -0.95, 0.2)),
            ("lowerarm_l", (0.1, -0.97, 0.1)),
            ("lowerarm_r", (-0.1, -0.97, 0.1)),
            ("hand_l", (0.05, -0.95, -0.25)),
            ("hand_r", (-0.05, -0.95, -0.25)),
            ("neck_01", (0.0, -0.6, 0.8)),
            ("Head", (0.0, -0.35, 0.94)),
            ("thigh_l", (0.1, 0.45, -0.89)),
            ("thigh_r", (-0.08, 0.2, -0.98)),
            ("calf_l", (0.0, 0.8, -0.6)),
            ("calf_r", (0.0, 0.65, -0.76)),
            ("foot_l", (0.0, 0.3, -0.95)),
            ("foot_r", (0.0, 0.2, -0.98)),
        ],
        "curl": 38,
        "thumb": 20,
        "breath": 0.5,
    },
    # The harimau jadian roars (a phase change): chest thrown out, head back, arms wide and low with the claws open,
    # feet planted wide.
    "jadian_roar": {
        "drop": 0.12,
        "aim": [
            ("spine_01", (0.0, -0.08, 1.0)),
            ("spine_03", (0.0, 0.12, 0.99)),
            ("clavicle_l", (0.8, 0.0, 0.6)),
            ("clavicle_r", (-0.8, 0.0, 0.6)),
            ("upperarm_l", (0.92, -0.15, -0.3)),
            ("upperarm_r", (-0.92, -0.15, -0.3)),
            ("lowerarm_l", (0.75, -0.6, 0.15)),
            ("lowerarm_r", (-0.75, -0.6, 0.15)),
            ("hand_l", (0.45, -0.85, 0.25)),
            ("hand_r", (-0.45, -0.85, 0.25)),
            ("neck_01", (0.0, 0.2, 0.98)),
            ("Head", (0.0, 0.75, 0.66)),
            ("thigh_l", (0.25, -0.3, -0.92)),
            ("thigh_r", (-0.25, -0.3, -0.92)),
            ("calf_l", (0.12, 0.3, -0.95)),
            ("calf_r", (-0.12, 0.3, -0.95)),
            ("foot_l", (0.05, -0.6, -0.8)),
            ("foot_r", (-0.05, -0.6, -0.8)),
        ],
        "curl": 30,
        "thumb": 15,
        "breath": 3.0,
    },
}


def aim(rig: bpy.types.Object, bone: str, direction) -> None:
    """Rotates a pose bone (shortest arc) so its +Y axis points along a world-space direction."""
    pb = rig.pose.bones[bone]
    target = (rig.matrix_world.inverted().to_3x3() @ Vector(direction)).normalized()
    current = pb.matrix.copy()
    axis = current.to_3x3().col[1].normalized()
    rotation = axis.rotation_difference(target).to_matrix()
    posed = (rotation @ current.to_3x3()).to_4x4()
    posed.translation = current.translation
    pb.matrix = posed
    bpy.context.view_layer.update()


def curl_fingers(rig: bpy.types.Object, degrees: float, thumb: float) -> None:
    """Bends every finger joint about its local X axis (a grip); the thumb less."""
    for side in ("l", "r"):
        for finger in FINGERS:
            for joint in ("01", "02", "03"):
                pb = rig.pose.bones.get(f"{finger}_{joint}_{side}")
                if pb:
                    pb.rotation_quaternion = Quaternion((1, 0, 0), math.radians(degrees)) @ pb.rotation_quaternion
        for joint in ("02", "03"):
            pb = rig.pose.bones.get(f"thumb_{joint}_{side}")
            if pb:
                pb.rotation_quaternion = Quaternion((1, 0, 0), math.radians(thumb)) @ pb.rotation_quaternion
    bpy.context.view_layer.update()


def apply_pose(rig: bpy.types.Object, name: str, breath: float = 0.0) -> None:
    """Resets the rig to rest, then applies a named pose (`breath` in 0..1 adds the pose's chest rise)."""
    spec = POSES[name]
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion()
        pb.location = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()
    drop = spec.get("drop", 0.0)
    if drop and "pelvis" in rig.pose.bones:
        pb = rig.pose.bones["pelvis"]
        moved = pb.matrix.copy()
        moved.translation.z -= drop / rig.matrix_world.to_scale().z
        pb.matrix = moved
        bpy.context.view_layer.update()
    for bone, direction in spec["aim"]:
        if bone in rig.pose.bones:
            aim(rig, bone, direction)
    curl_fingers(rig, spec["curl"], spec["thumb"])
    if breath and "spine_02" in rig.pose.bones:
        pb = rig.pose.bones["spine_02"]
        pb.rotation_quaternion = Quaternion((1, 0, 0), math.radians(-spec["breath"] * breath)) @ pb.rotation_quaternion
        bpy.context.view_layer.update()


def bake_pose_action(rig: bpy.types.Object, name: str, fps: int = 30, seconds: float = 2.0) -> bpy.types.Action:
    """Bakes a pose into a looping action: rest of the pose at the start and end, a slight breath in the middle."""
    action = bpy.data.actions.new(name)
    if rig.animation_data is None:
        rig.animation_data_create()
    rig.animation_data.action = action
    last = int(round(fps * seconds))
    for frame, breath in ((1, 0.0), (1 + last // 2, 1.0), (1 + last, 0.0)):
        apply_pose(rig, name, breath)
        for pb in rig.pose.bones:
            pb.keyframe_insert("rotation_quaternion", frame=frame, group=pb.name)
        if POSES[name].get("drop") and "pelvis" in rig.pose.bones:
            rig.pose.bones["pelvis"].keyframe_insert("location", frame=frame, group="pelvis")
    return action
