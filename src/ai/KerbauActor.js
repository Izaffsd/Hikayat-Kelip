import { Group, Quaternion, Vector3 } from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { wrapAngle } from './PathMover.js';

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Z = new Vector3(0, 0, 1);
const TAU = Math.PI * 2;

/** Leg chains on the quadruped rig (the bone names Tok Belang uses): upper, lower, hoof. */
const LEGS = [
  { leg: 'fore_l', upper: 'upperarm_l', lower: 'forearm_l', paw: 'paw_l', fore: true },
  { leg: 'fore_r', upper: 'upperarm_r', lower: 'forearm_r', paw: 'paw_r', fore: true },
  { leg: 'hind_l', upper: 'thigh_l', lower: 'shin_l', paw: 'hindpaw_l', fore: false },
  { leg: 'hind_r', upper: 'thigh_r', lower: 'shin_r', paw: 'hindpaw_r', fore: false },
];
const TAIL = ['tail1', 'tail2', 'tail3', 'tail4', 'tail5'];

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * One kerbau of the herd as you see it (`ai/Herd.js` runs the herd; this draws one): the buffalo model animated in
 * code on its quadruped rig — a walk that becomes a gallop with speed, the head down to graze, the warning before a
 * stampede (head low and tossing, a foreleg scraping), blowing hard after the run, a swishing tail. Speed comes from
 * how far it moved between ticks. Tuning: data/tuning/kerbau.json.
 */
export class KerbauActor {
  /**
   * @param {object} options
   * @param {{ scene: import('three').Object3D }} options.gltf characters/kerbau
   * @param {import('three').Object3D} options.parent
   * @param {object} options.tuning data/tuning/kerbau.json
   * @param {number} options.seed varies each one's timing
   */
  constructor({ gltf, parent, tuning, seed }) {
    this.tuning = tuning;
    this.root = new Group();
    this.root.name = 'Kerbau';
    this.model = cloneSkinned(gltf.scene);
    this.model.rotation.y = tuning.modelYaw;
    this.model.scale.setScalar(tuning.scale);
    this.root.add(this.model);
    /** @type {Map<string, import('three').Bone>} */
    this.bones = new Map();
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
      (object.name.includes('__lod1') ? this.lodMeshes : this.mainMeshes).push(object);
    });
    this._lod = null;
    this._setLod(false);
    parent.add(this.root);
    this.phase = seed * 0.37;
    this.time = seed * 1.7;
    this.speed = 0;
    this.yaw = 0;
    this._placed = false;
    this._q = new Quaternion();
  }

  /**
   * Per rendered frame.
   * @param {number} dt seconds (animation time)
   * @param {{ x: number, z: number, px: number, pz: number, heading: number, state: string, t: number }} k the kerbau
   * @param {number} alpha tick interpolation
   * @param {number} y the arena floor
   * @param {import('three').Camera} camera
   */
  update(dt, k, alpha, y, camera) {
    const x = k.px + (k.x - k.px) * alpha;
    const z = k.pz + (k.z - k.pz) * alpha;
    if (this._placed && dt > 0) {
      const moved = Math.hypot(x - this.root.position.x, z - this.root.position.z) / dt;
      this.speed += (Math.min(12, moved) - this.speed) * Math.min(1, dt * 8);
    }
    this.root.position.set(x, y, z);
    if (!this._placed) this.yaw = k.heading;
    this._placed = true;
    this.yaw += wrapAngle(k.heading - this.yaw) * Math.min(1, dt * this.tuning.turnRate);
    this.root.rotation.y = this.yaw;
    this.time += dt;
    this._animate(dt, k.state);
    const far = camera.position.distanceTo(this.root.position) > this.tuning.lodDistance;
    if (far !== this._lod && this.lodMeshes.length) this._setLod(far);
  }

  dispose() {
    this.root.removeFromParent();
  }

  _rot(name, ax, az = 0) {
    const bone = this.bones.get(name);
    if (!bone) return;
    bone.quaternion.copy(this.rest.get(name));
    if (ax) bone.quaternion.multiply(this._q.setFromAxisAngle(AXIS_X, ax));
    if (az) bone.quaternion.multiply(this._q.setFromAxisAngle(AXIS_Z, az));
  }

  _animate(dt, state) {
    const t = this.tuning;
    const g = t.gait;
    const speed = this.speed;
    const gallop = smooth(g.gallopFrom - 1, g.gallopFrom + 1, speed);
    const moving = Math.min(1, speed / 1.0);
    const stride = g.walkStride + (g.gallopStride - g.walkStride) * gallop;
    this.phase = (this.phase + (dt * speed) / stride) % 1;
    const warn = state === 'warn';
    for (const { leg, upper, lower, paw, fore } of LEGS) {
      const kind = fore ? 'fore' : 'hind';
      const offset = g.walkOffsets[leg] + (g.gallopOffsets[leg] - g.walkOffsets[leg]) * gallop;
      const c = TAU * (this.phase + offset);
      const amp = (g.swing[kind] + (g.gallopSwing[kind] - g.swing[kind]) * gallop) * moving;
      let swing = Math.sin(c) * amp;
      let flex = Math.max(0, Math.cos(c)) * g.knee[kind] * moving;
      // Before a stampede the right foreleg scrapes the ground.
      if (warn && leg === 'fore_r') {
        const s = Math.sin(this.time * TAU * t.warn.scrapeRate);
        swing = s * t.warn.scrape;
        flex = Math.max(0, -s) * t.warn.scrape;
      }
      this._rot(upper, swing);
      this._rot(lower, flex);
      this._rot(paw, -0.5 * flex);
    }
    const flexSpine = Math.sin(TAU * this.phase) * g.spineFlex * gallop;
    let neck = t.run.neck * gallop;
    let head = t.run.head * gallop;
    let breath = 0;
    if (state === 'graze' && moving < 0.3) {
      neck = t.graze.neck;
      head = t.graze.head + Math.sin(this.time * TAU * t.graze.chewRate) * t.graze.chew;
    } else if (warn) {
      neck = t.warn.neck;
      head = t.warn.head + Math.sin(this.time * TAU * t.warn.tossRate) * t.warn.toss;
    } else if (state === 'settle') {
      breath = Math.sin(this.time * TAU * t.settle.breathRate) * t.settle.breath;
    }
    this._rot('spine1', flexSpine);
    this._rot('spine2', flexSpine * 0.5 + breath);
    this._rot('neck', neck);
    this._rot('head', head);
    const rate = warn ? t.tail.warnRate : t.tail.swishRate;
    for (let i = 0; i < TAIL.length; i++) {
      this._rot(
        TAIL[i],
        0.05 * moving,
        Math.sin(this.time * TAU * rate - i * 0.6) * t.tail.swish * (0.4 + i * 0.15),
      );
    }
    const bob = (g.bob + (g.gallopBob - g.bob) * gallop) * moving;
    this.model.position.y = Math.sin(TAU * this.phase * 2) * bob;
  }

  _setLod(far) {
    this._lod = far;
    for (const mesh of this.mainMeshes) mesh.visible = !far || this.lodMeshes.length === 0;
    for (const mesh of this.lodMeshes) mesh.visible = far;
  }
}
