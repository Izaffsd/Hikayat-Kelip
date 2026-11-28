import {
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';

const UP = new Vector3(0, 1, 0);

/**
 * Rope swings (GDD traversal, Chapter 2: "Swing on washing lines, fishing nets, vines"): each rope hangs from an
 * anchor on a line strung between two poles (region `ropes`, written by the layouts). A free rope is a damped
 * pendulum, so it swings on after Bayu lets go and settles; a held rope runs from its anchor through his hands.
 * Traversal asks `nearest` for the rope within reach of the hands. Every rope and span is one instance of a thin
 * cylinder: one draw call for all of them, and nothing allocated per frame.
 */
export class Ropes {
  /**
   * @param {object} options
   * @param {{ swings: Array<{ anchor: number[], length: number }>, spans?: Array<number[][]> }} options.def
   * @param {{ gravity: number, damping: number, radius: number, colour: string }} options.tuning
   *   data/tuning/player.json `rope.free`
   */
  constructor({ def, tuning }) {
    this.tuning = tuning;
    /**
     * @type {Array<{ ax: number, ay: number, az: number, length: number, ex: number, ey: number, ez: number,
     *   px: number, py: number, pz: number, held: boolean }>}
     */
    this.ropes = def.swings.map(({ anchor: [ax, ay, az], length }) => ({
      ax,
      ay,
      az,
      length,
      ex: ax,
      ey: ay - length,
      ez: az,
      px: ax,
      py: ay - length,
      pz: az,
      held: false,
    }));
    const spans = def.spans ?? [];
    this.geometry = new CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, 0.5, 0);
    this.material = new MeshStandardNodeMaterial({ color: tuning.colour, roughness: 0.95 });
    this.mesh = new InstancedMesh(
      this.geometry,
      this.material,
      Math.max(1, this.ropes.length + spans.length),
    );
    this.mesh.name = 'Ropes';
    this.mesh.frustumCulled = false; // ropes move; one small draw
    this.mesh.castShadow = false;
    this._matrix = new Matrix4();
    this._q = new Quaternion();
    this._from = new Vector3();
    this._dir = new Vector3();
    this._scale = new Vector3();
    spans.forEach(([a, b], i) => this._segment(this.ropes.length + i, a[0], a[1], a[2], b[0], b[1], b[2]));
    if (!this.ropes.length && !spans.length) this.mesh.count = 0;
    /** Result of `nearest` (reused). */
    this.hit = { index: -1, distance: Infinity, grip: 0 };
    this._sync();
  }

  /**
   * The free rope nearest to a point (Bayu's hands), within `radius`. The reach runs a little past the top of the
   * rope (`tuning.topReach` m above the anchor, the line it hangs from), so a leap that sails high over the rope
   * still takes it (GDD: assist, don't punish).
   * @param {{ x: number, y: number, z: number }} p
   * @param {number} radius
   * @returns {{ index: number, distance: number, grip: number }|null} `grip`: distance from the anchor along the rope
   *   (0 when caught at or above the top)
   */
  nearest(p, radius) {
    const hit = this.hit;
    hit.index = -1;
    hit.distance = radius;
    for (let i = 0; i < this.ropes.length; i++) {
      const r = this.ropes[i];
      if (r.held) continue;
      const dx = r.ex - r.ax;
      const dy = r.ey - r.ay;
      const dz = r.ez - r.az;
      const len2 = dx * dx + dy * dy + dz * dz || 1;
      const above = -(this.tuning.topReach ?? 0) / r.length;
      const t = Math.min(
        1,
        Math.max(above, ((p.x - r.ax) * dx + (p.y - r.ay) * dy + (p.z - r.az) * dz) / len2),
      );
      const cx = r.ax + dx * t - p.x;
      const cy = r.ay + dy * t - p.y;
      const cz = r.az + dz * t - p.z;
      const d = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (d < hit.distance) {
        hit.index = i;
        hit.distance = d;
        hit.grip = Math.max(0, t) * r.length;
      }
    }
    return hit.index >= 0 ? hit : null;
  }

  /**
   * Bayu holds a rope at a point (every tick while swinging): the rope runs from its anchor through the hands.
   * @param {number} index
   * @param {{ x: number, y: number, z: number }} hands
   */
  hold(index, hands) {
    const r = this.ropes[index];
    r.held = true;
    const dx = hands.x - r.ax;
    const dy = hands.y - r.ay;
    const dz = hands.z - r.az;
    const s = r.length / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1);
    r.px = r.ex;
    r.py = r.ey;
    r.pz = r.ez;
    r.ex = r.ax + dx * s;
    r.ey = r.ay + dy * s;
    r.ez = r.az + dz * s;
  }

  /**
   * Lets go: the rope swings on with the motion it had and settles.
   * @param {number} index
   */
  release(index) {
    const r = this.ropes[index];
    if (r) r.held = false;
  }

  /** Lets go of every rope (respawn, region change). */
  releaseAll() {
    for (const r of this.ropes) r.held = false;
  }

  /**
   * Free ropes swing and settle; every rope is redrawn.
   * @param {number} dt seconds
   */
  update(dt) {
    if (dt <= 0) return;
    const t = this.tuning;
    const damp = Math.exp(-t.damping * dt);
    for (const r of this.ropes) {
      if (r.held) continue;
      // Verlet on the free end, then back onto the sphere of the rope's length.
      const vx = (r.ex - r.px) * damp;
      const vy = (r.ey - r.py) * damp;
      const vz = (r.ez - r.pz) * damp;
      r.px = r.ex;
      r.py = r.ey;
      r.pz = r.ez;
      let x = r.ex + vx - r.ax;
      let y = r.ey + vy - t.gravity * dt * dt - r.ay;
      let z = r.ez + vz - r.az;
      const s = r.length / (Math.sqrt(x * x + y * y + z * z) || 1);
      x *= s;
      y *= s;
      z *= s;
      r.ex = r.ax + x;
      r.ey = r.ay + y;
      r.ez = r.az + z;
    }
    this._sync();
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }

  _sync() {
    for (let i = 0; i < this.ropes.length; i++) {
      const r = this.ropes[i];
      this._segment(i, r.ax, r.ay, r.az, r.ex, r.ey, r.ez);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  _segment(i, ax, ay, az, bx, by, bz) {
    const dir = this._dir.set(bx - ax, by - ay, bz - az);
    const length = dir.length() || 1e-3;
    this._q.setFromUnitVectors(UP, dir.multiplyScalar(1 / length));
    const radius = this.tuning.radius;
    this._matrix.compose(this._from.set(ax, ay, az), this._q, this._scale.set(radius, length, radius));
    this.mesh.setMatrixAt(i, this._matrix);
  }
}
