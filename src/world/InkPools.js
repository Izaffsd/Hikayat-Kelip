import { CircleGeometry, Group, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  float,
  mix,
  mx_fractal_noise_float,
  positionWorld,
  sin,
  smoothstep,
  time,
  uniform,
  uv,
  vec3,
} from 'three/tsl';

/**
 * Kelam's ink flooding the land (Chapter 2's paddies at night; GDD: Kelam is ink-like and colour-draining, and an
 * environmental hazard; CULTURE.md: no gore): elliptical pools (region `inkPools`, written by the layouts) whose
 * surface rises from the lowest ground to its `top` and drains again on the story's word. Touching the ink sends
 * Bayu back to safe ground, as deep water does. Each pool is one disc: near-black, slowly flowing veins that pulse a
 * cold violet (the same language as the ink on the cursed), glossy enough to catch the moon, with a soft dark fringe.
 */
export class InkPools {
  /**
   * @param {object} options
   * @param {Array<{ x: number, z: number, rx: number, rz: number, top: number, floor: number }>} options.defs
   */
  constructor({ defs }) {
    this.defs = defs;
    this.group = new Group();
    this.group.name = 'InkPools';
    /** 0 = drained (at the floor, harmless), 1 = full (at the top). */
    this.level = 0;
    this._from = 0;
    this._to = 0;
    this._t = 1;
    this._seconds = 1;
    this._shown = uniform(0);
    this.geometry = new CircleGeometry(1, 48).rotateX(-Math.PI / 2);
    this.material = InkPools.material(this._shown);
    this.meshes = defs.map((def) => {
      const mesh = new Mesh(this.geometry, this.material);
      mesh.scale.set(def.rx, 1, def.rz);
      mesh.position.set(def.x, def.floor, def.z);
      mesh.visible = false;
      mesh.renderOrder = 1;
      this.group.add(mesh);
      return mesh;
    });
  }

  /** Whether the ink is up (deadly) anywhere. */
  get active() {
    return this.level > 0.02;
  }

  /**
   * Raises the ink to `level` of its depth (1 = full) or drains it (0), over `seconds`.
   * @param {number} level
   * @param {number} [seconds=0]
   */
  setLevel(level, seconds = 0) {
    this._from = this.level;
    this._to = Math.min(1, Math.max(0, level));
    this._t = 0;
    this._seconds = Math.max(1e-3, seconds);
    if (seconds <= 0) {
      this._t = 1;
      this._apply(this._to);
    }
  }

  /**
   * Whether a point (feet) is in the ink: inside a pool's outline and below its surface.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @returns {boolean}
   */
  contains(x, y, z) {
    if (!this.active) return false;
    for (let i = 0; i < this.defs.length; i++) {
      const d = this.defs[i];
      const u = (x - d.x) / d.rx;
      const v = (z - d.z) / d.rz;
      if (u * u + v * v > 1) continue;
      if (y < this.meshes[i].position.y - 0.03) return true;
    }
    return false;
  }

  /**
   * @param {number} dt seconds
   */
  update(dt) {
    if (this._t >= 1) return;
    this._t = Math.min(1, this._t + dt / this._seconds);
    const k = this._t * this._t * (3 - 2 * this._t);
    this._apply(this._from + (this._to - this._from) * k);
  }

  dispose() {
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  _apply(level) {
    this.level = level;
    this._shown.value = Math.min(1, level * 4);
    this.defs.forEach((def, i) => {
      const mesh = this.meshes[i];
      mesh.position.y = def.floor + (def.top - def.floor) * level;
      mesh.visible = level > 0.001;
    });
  }

  /**
   * The ink's surface.
   * @param {{ value: number }} shown 0..1, fades the veins in as the ink first spreads
   * @returns {MeshStandardNodeMaterial}
   */
  static material(shown) {
    const material = new MeshStandardNodeMaterial({ roughness: 0.18, metalness: 0 });
    const p = positionWorld;
    const flow = mx_fractal_noise_float(vec3(p.x.mul(0.22), time.mul(0.06), p.z.mul(0.22)));
    // Thin veins, dim: the darkness should win (colour-draining), the violet only a glimmer moving through it.
    const veins = float(1).sub(smoothstep(0.008, 0.045, abs(flow)));
    const pulse = sin(time.mul(1.6).add(p.x.mul(0.15)))
      .mul(0.3)
      .add(0.7);
    // A soft fringe: darker and duller toward the rim, where it meets the field.
    const r = uv().sub(0.5).length().mul(2);
    const rim = smoothstep(0.8, 1.0, r);
    material.colorNode = mix(vec3(0.016, 0.012, 0.03), vec3(0.004, 0.003, 0.008), rim);
    material.emissiveNode = vec3(0.26, 0.08, 0.46).mul(
      veins
        .mul(pulse)
        .mul(0.32)
        .mul(/** @type {any} */ (shown)),
    );
    material.roughnessNode = mix(float(0.16), float(0.6), rim);
    return material;
  }
}
