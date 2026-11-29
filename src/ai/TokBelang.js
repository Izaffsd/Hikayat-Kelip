import { Group, Quaternion, Vector3 } from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { PathMover, wrapAngle } from './PathMover.js';

/** Gait phases where paws land: a gallop lands in pairs, a walk one foot at a time. */
const PAW_MARKS_GALLOP = [0, 0.5];
const PAW_MARKS_WALK = [0, 0.25, 0.5, 0.75];
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Z = new Vector3(0, 0, 1);
const TAU = Math.PI * 2;

/** Leg chains on the quadruped rig: upper, lower, paw. */
const LEGS = [
  { leg: 'fore_l', upper: 'upperarm_l', lower: 'forearm_l', paw: 'paw_l', fore: true },
  { leg: 'fore_r', upper: 'upperarm_r', lower: 'forearm_r', paw: 'paw_r', fore: true },
  { leg: 'hind_l', upper: 'thigh_l', lower: 'shin_l', paw: 'hindpaw_l', fore: false },
  { leg: 'hind_r', upper: 'thigh_r', lower: 'shin_r', paw: 'hindpaw_r', fore: false },
];
const TAIL = ['tail1', 'tail2', 'tail3', 'tail4', 'tail5'];

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Tok Belang, the guardian tiger (GDD Characters), as a scripted actor: the 26-bone quadruped rig animated in code
 * (CLAUDE.md: never tiger clips) — a walk that becomes a rotary gallop with speed (legs, spine flex, body bob, a
 * lagging tail), breathing and a slow tail at rest, a low crouch for the standoff and a head-up roar. In the prologue
 * chase (GDD 2:00) it flees along a layout path, keeping a lead on the player: it bolts when Wan closes in and waits,
 * looking back, when he falls behind; steps up or down the path become leaps. A chase can name stops (2.3: the
 * scarecrows) where it pounces — a crouch, a leap at the point with the forelegs reaching and a swipe — before running
 * on; `run` leaves along a path whatever the player does. No collider (it is always ahead).
 * Tuning: data/tuning/tiger.json.
 */
export class TokBelang {
  /**
   * @param {object} options
   * @param {{ scene: import('three').Object3D }} options.gltf characters/tokbelang
   * @param {import('three').Object3D} options.parent
   * @param {object} options.tuning data/tuning/tiger.json
   */
  constructor({ gltf, parent, tuning }) {
    this.tuning = tuning;
    this.root = new Group();
    this.root.name = 'TokBelang';
    this.root.visible = false;
    this.model = cloneSkinned(gltf.scene);
    this.model.rotation.y = tuning.modelYaw;
    this.model.scale.setScalar(tuning.scale);
    this.root.add(this.model);
    /** @type {Map<string, import('three').Bone>} */
    this.bones = new Map();
    /** @type {Map<string, Quaternion>} */
    this.rest = new Map();
    this.mainMeshes = [];
    this.lodMeshes = [];
    this.model.traverse((object) => {
      if (object.isBone) {
        this.bones.set(object.name, object);
        this.rest.set(object.name, object.quaternion.clone());
      }
      if (!object.isSkinnedMesh) return;
      object.frustumCulled = false;
      (object.name.endsWith('__lod1') ? this.lodMeshes : this.mainMeshes).push(object);
    });
    this._lod = null;
    this._setLod(false);
    parent.add(this.root);

    /** 'hidden' | 'chase' | 'toStandoff' | 'standoff' | 'preview' | 'pounce' | 'run' */
    this.mode = 'hidden';
    this.speed = 0;
    this.yaw = 0;
    this.phase = 0;
    this._time = 0;
    this._crouch = 0;
    this._roar = 0;
    /**
     * Sound hook (StoryActors wires it to the bus): `(id, gain)` for the roar, the standoff growl and paw falls.
     * @type {(id: string, gain: number) => void}
     */
    this.onSound = () => {};
    /**
     * Story hook (StoryActors): `('pounce', index, point)` as the paws reach a stop (index -1: a lone pounce).
     * @type {(kind: string, index: number, point: { x: number, y: number, z: number }) => void}
     */
    this.onEvent = () => {};
    this._mover = new PathMover(tuning.chase);
    this._standoff = null;
    /** Points along the chase where it pounces, in order, and the next one. */
    this._stops = [];
    this._stopIndex = 0;
    /** The pounce in progress: time, the point, where it began, the mode to go back to, whether the swipe landed. */
    this._pounce = {
      t: 0,
      index: -1,
      point: null,
      x: 0,
      y: 0,
      z: 0,
      dirX: 0,
      dirZ: 1,
      reach: 0,
      yaw: 0,
      back: 'standoff',
      hit: false,
    };
    this._q = new Quaternion();
    this._v = new Vector3();
    this._pounceAir = 0;
  }

  /** Whether it is in the world. */
  get visible() {
    return this.mode !== 'hidden';
  }

  /** Feet position (world). */
  get position() {
    return this.root.position;
  }

  /**
   * Flees along a path ahead of the player, then goes to `end` (if given) and waits there, crouched. On the way it
   * pounces at each of `stops` as it passes.
   * @param {Vector3[]} points layout path (feet heights)
   * @param {{ position: { x: number, y: number, z: number }, yaw: number }|null} [end]
   * @param {Array<{ x: number, y: number, z: number }>} [stops]
   */
  chase(points, end = null, stops = []) {
    this._mover.setPath(points);
    this._standoff = end;
    this._stops = stops;
    this._stopIndex = 0;
    this.root.position.copy(points[0]);
    this.yaw = this._mover.heading;
    this.speed = this.tuning.chase.runSpeed;
    this._crouch = 0;
    this._show('chase');
  }

  /**
   * Waits at a point facing `yaw`, crouched (the standoff). Walks there if it is close, else appears there.
   * @param {{ x: number, y: number, z: number }} position
   * @param {number} yaw radians
   */
  standoff(position, yaw) {
    this._standoff = { position: { x: position.x, y: position.y, z: position.z }, yaw };
    const far =
      !this.visible || this.root.position.distanceTo(this._v.set(position.x, position.y, position.z)) > 8;
    if (far) {
      this.root.position.set(position.x, position.y, position.z);
      this.yaw = yaw;
      this.speed = 0;
      this._show('standoff');
      this.onSound('tiger_growl', -2);
    } else {
      this.mode = 'toStandoff';
    }
  }

  /**
   * Holds a gait in place at `speed` (live tuning and test screenshots): animates as if moving, without moving.
   * @param {{ x: number, y: number, z: number }} position
   * @param {number} yaw
   * @param {number} speed m/s; 0 with `crouch` shows the standoff crouch
   * @param {boolean} [crouch=false]
   */
  preview(position, yaw, speed, crouch = false) {
    this.root.position.set(position.x, position.y, position.z);
    this.yaw = yaw;
    this.speed = speed;
    this._crouch = crouch ? 1 : 0;
    this._show(crouch ? 'standoff' : 'preview');
  }

  /**
   * Leaves along a path at a run, whatever the player does, and is gone at its end.
   * @param {Vector3[]} points layout path (feet heights); it starts from where the tiger is
   */
  run(points) {
    this._mover.setPath([this.root.position.clone(), ...points]);
    this._stops = [];
    this._crouch = 0;
    this._show('run');
  }

  /**
   * Pounces once at a point (a swipe at a wisp from where it stands), then goes back to what it was doing.
   * @param {{ x: number, y: number, z: number }} point
   */
  pounce(point) {
    if (!this.visible) return;
    this._startPounce(point, -1);
  }

  /** Lifts its head and roars (story beat). */
  roar() {
    this._roar = 1;
    this.onSound('tiger_roar', 0);
  }

  /** Leaves the world. */
  hide() {
    this.mode = 'hidden';
    this.root.visible = false;
    this.speed = 0;
  }

  /**
   * @param {number} dt seconds
   * @param {{ x: number, y: number, z: number }} player feet
   * @param {import('three').Camera} camera
   */
  update(dt, player, camera) {
    if (this.mode === 'hidden') return;
    this._time += dt;
    if (this.mode === 'chase') this._updateChase(dt, player);
    else if (this.mode === 'toStandoff') this._updateToStandoff(dt);
    else if (this.mode === 'pounce') this._updatePounce(dt);
    else if (this.mode === 'run') this._updateRun(dt);
    else if (this.mode !== 'preview') this.speed = Math.max(0, this.speed - this.tuning.chase.accel * dt);
    const p = this.tuning.pounce;
    const crouchTarget =
      this.mode === 'standoff' || (this.mode === 'pounce' && this._pounce.t < p.crouchSeconds) ? 1 : 0;
    this._crouch += (crouchTarget - this._crouch) * Math.min(1, dt * 3);
    this._roar = Math.max(0, this._roar - dt / 1.6);
    this.root.rotation.y = this.yaw;
    this._animate(dt);
    const far = camera.position.distanceTo(this.root.position) > this.tuning.lodDistance;
    if (far !== this._lod && this.lodMeshes.length) this._setLod(far);
  }

  dispose() {
    this.root.removeFromParent();
  }

  _show(mode) {
    this.mode = mode;
    this.root.visible = true;
  }

  _updateChase(dt, player) {
    const c = this.tuning.chase;
    // Close the lead → bolt; comfortable → run; too far ahead → slow down and wait, looking back.
    // A stop within reach: pounce at it — or, with the player on his tail, swipe at it on the run.
    const stop = this._stops[this._stopIndex];
    const pt = this.tuning.pounce;
    if (stop && Math.hypot(stop.x - this.root.position.x, stop.z - this.root.position.z) <= pt.reach) {
      if (this._mover.s - this._mover.project(player) >= pt.minLead) {
        this._startPounce(stop, this._stopIndex);
        return;
      }
      this._roar = Math.max(this._roar, 0.5);
      this.onEvent('pounce', this._stopIndex, stop);
      this._stopIndex++;
    }
    const target = this._mover.leadSpeed(player, c);
    const step = c.accel * dt;
    this.speed += Math.max(-step, Math.min(step, target - this.speed));
    this._mover.advance(this.speed * dt, this.root.position);
    this._turnTo(this._mover.heading, dt);
    if (this._mover.done) this.mode = this._standoff ? 'toStandoff' : 'standoff';
  }

  _updateRun(dt) {
    const c = this.tuning.chase;
    const step = c.accel * dt;
    this.speed += Math.max(-step, Math.min(step, c.runSpeed * this.tuning.pounce.exitPace - this.speed));
    this._mover.advance(this.speed * dt, this.root.position);
    this._turnTo(this._mover.heading, dt);
    if (this._mover.done) this.hide();
  }

  /**
   * @param {{ x: number, y: number, z: number }} point
   * @param {number} index stop index, or -1
   */
  _startPounce(point, index) {
    const po = this._pounce;
    const p = this.root.position;
    const dx = point.x - p.x;
    const dz = point.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    po.t = 0;
    po.index = index;
    po.point = point;
    po.x = p.x;
    po.y = p.y;
    po.z = p.z;
    po.dirX = dx / d;
    po.dirZ = dz / d;
    po.reach = Math.max(0, Math.min(this.tuning.pounce.lunge, d - 0.5));
    po.yaw = Math.atan2(dx, dz);
    po.back = this.mode === 'chase' ? 'chase' : this.mode === 'run' ? 'run' : 'standoff';
    po.hit = false;
    this.mode = 'pounce';
    this.onSound('tiger_growl', -6);
  }

  /** Crouch, leap at the point (forelegs reaching, a swipe at the top), land back where it took off from. */
  _updatePounce(dt) {
    const pt = this.tuning.pounce;
    const po = this._pounce;
    po.t += dt;
    const leapEnd = pt.crouchSeconds + pt.leapSeconds;
    this.speed = Math.max(0, this.speed - this.tuning.chase.accel * 2 * dt);
    this._turnTo(po.yaw, dt * 2);
    // Out toward the point and up during the leap; back onto the line during the recovery.
    let out = 0;
    let lift = 0;
    if (po.t > pt.crouchSeconds && po.t <= leapEnd) {
      const u = (po.t - pt.crouchSeconds) / pt.leapSeconds;
      out = smooth(0, 1, u);
      lift = Math.sin(Math.PI * u) * pt.height;
      if (!po.hit && u >= 0.55) {
        po.hit = true;
        this._roar = Math.max(this._roar, 0.5);
        this.onEvent('pounce', po.index, po.point);
      }
    } else if (po.t > leapEnd) {
      out = 1 - smooth(leapEnd, pt.seconds, po.t);
    }
    const p = this.root.position;
    p.x = po.x + po.dirX * po.reach * out;
    p.z = po.z + po.dirZ * po.reach * out;
    p.y = po.y + lift;
    this._pounceAir = lift > 0.15 ? 1 : 0;
    if (po.t >= pt.seconds) {
      p.set(po.x, po.y, po.z);
      this._pounceAir = 0;
      if (po.index >= 0) this._stopIndex = po.index + 1;
      this.mode = po.back;
    }
  }

  _updateToStandoff(dt) {
    const c = this.tuning.chase;
    const goal = this._standoff.position;
    const p = this.root.position;
    const dx = goal.x - p.x;
    const dz = goal.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.15) {
      this._turnTo(this._standoff.yaw, dt);
      this.speed = Math.max(0, this.speed - c.accel * dt);
      if (Math.abs(wrapAngle(this._standoff.yaw - this.yaw)) < 0.05) {
        this.mode = 'standoff';
        this.onSound('tiger_growl', -2);
      }
      return;
    }
    const target = Math.min(c.runSpeed, Math.max(c.standoffWalk, d * 1.5));
    const step = c.accel * dt;
    this.speed += Math.max(-step, Math.min(step, target - this.speed));
    const move = Math.min(d, this.speed * dt);
    p.x += (dx / d) * move;
    p.z += (dz / d) * move;
    p.y += (goal.y - p.y) * Math.min(1, dt * 4);
    this._turnTo(Math.atan2(dx, dz), dt);
  }

  _turnTo(yaw, dt) {
    this.yaw += wrapAngle(yaw - this.yaw) * Math.min(1, dt * this.tuning.chase.turnRate);
  }

  /**
   * Paw falls between two gait phases: in a gallop the hind pair lands as the cycle turns over and the fore pair half a
   * cycle later; in a walk each foot lands in turn.
   * @param {number} before phase 0..1
   * @param {number} after phase 0..1
   * @param {number} gallop 0..1
   * @param {number} moving 0..1
   */
  _pawFalls(before, after, gallop, moving) {
    const marks = gallop > 0.5 ? PAW_MARKS_GALLOP : PAW_MARKS_WALK;
    for (const mark of marks) {
      const crossed = before <= after ? before < mark && after >= mark : before < mark || after >= mark;
      if (crossed) this.onSound('paw', -14 + 10 * moving * (0.5 + 0.5 * gallop));
    }
  }

  /** Sets a bone to its rest rotation turned by `ax` about its X axis and `az` about its Z axis. */
  _rot(name, ax, az = 0) {
    const bone = this.bones.get(name);
    if (!bone) return;
    bone.quaternion.copy(this.rest.get(name));
    if (ax) bone.quaternion.multiply(this._q.setFromAxisAngle(AXIS_X, ax));
    if (az) bone.quaternion.multiply(this._q.setFromAxisAngle(AXIS_Z, az));
  }

  _animate(dt) {
    const { gait: g, idle, crouch: k, signs } = this.tuning;
    const speed = this.speed;
    const gallop = smooth(g.gallopFrom - 1, g.gallopFrom + 1, speed);
    const moving = clamp01(speed / 1.5);
    const stride = g.walkStride + (g.gallopStride - g.walkStride) * gallop;
    const before = this.phase;
    this.phase = (this.phase + (dt * speed) / stride) % 1;
    const c = this._crouch;
    const airborne = (this.mode === 'chase' && this._mover.lift > 0.2) || this._pounceAir ? 1 : 0;
    if (moving > 0.3 && !airborne) this._pawFalls(before, this.phase, gallop, moving);
    for (let l = 0; l < LEGS.length; l++) {
      const { leg, upper, lower, paw, fore } = LEGS[l];
      const kind = fore ? 'fore' : 'hind';
      const offset = g.walkOffsets[leg] + (g.gallopOffsets[leg] - g.walkOffsets[leg]) * gallop;
      const t = TAU * (this.phase + offset);
      const amp = (g.swing[kind] + (g.gallopSwing[kind] - g.swing[kind]) * gallop) * moving;
      // Mid-leap: forelegs reach forward, hind legs trail.
      const reach = airborne * (fore ? 0.6 : -0.6);
      const swing = (Math.sin(t) * amp + reach) * signs.leg;
      const flex = Math.max(0, Math.cos(t)) * g.knee[kind] * moving * signs.knee;
      const crouchUpper = c * (fore ? k.arm : k.thigh);
      const crouchLower = c * (fore ? k.forearm : k.shin);
      this._rot(upper, swing + crouchUpper);
      this._rot(lower, flex + crouchLower);
      this._rot(paw, -0.5 * (flex + crouchLower));
    }
    const breath = Math.sin(this._time * TAU * idle.breathRate) * idle.breath * (1 - moving);
    const flex = Math.sin(TAU * this.phase) * g.spineFlex * gallop * signs.spine;
    this._rot('spine1', flex + c * k.spine);
    this._rot('spine2', flex * 0.6 + breath);
    this._rot('chest', -flex * 0.3 - c * k.spine * 0.5);
    const roar = Math.sin(Math.min(1, this._roar * 1.4) * Math.PI) * 0.5;
    this._rot('neck', (-flex * g.neckCounter + c * k.head * 0.5 - roar * 0.6) * signs.neck);
    this._rot(
      'head',
      (c * k.head * 0.5 - roar * 0.5 + Math.sin(this._time * 30) * 0.03 * this._roar) * signs.neck,
    );
    // Tail: lifts and waves with the stride, sways slowly at rest, lashes in the standoff.
    const restSway = idle.tailSway * (1 - moving * 0.7) * (1 + c);
    for (let i = 0; i < TAIL.length; i++) {
      const wave = Math.sin(TAU * this.phase - i * g.tailLag);
      const lift = (g.tailLift * moving + wave * g.tailLift * moving * 0.5) * signs.tail;
      const sway =
        Math.sin(this._time * TAU * idle.tailRate * (1 + c) - i * 0.5) * restSway * 0.4 +
        wave * g.tailSway * moving * 0.3;
      this._rot(TAIL[i], lift, sway);
    }
    const bob = (g.bob + (g.gallopBob - g.bob) * gallop) * moving;
    this.model.position.y = Math.sin(TAU * this.phase * 2) * bob - c * k.drop;
  }

  _setLod(far) {
    this._lod = far;
    for (const mesh of this.mainMeshes) mesh.visible = !far || this.lodMeshes.length === 0;
    for (const mesh of this.lodMeshes) mesh.visible = far;
  }
}
