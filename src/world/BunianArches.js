/**
 * Bunian shortcuts (GDD Chapter 3: "step through shimmering arches to a linked spot"; D-083): arches in linked pairs.
 * Walking through an arch's doorway — crossing its plane inside the opening — brings Bayu out of its twin, going the
 * same way through it, at the same offset across it and the same height above its foot, with his speed kept and
 * turned by the difference between the two arches' facings (the camera turns with him). A short cooldown stops the
 * twin sending him straight back. Pure geometry: the engine moves the player and plays the shimmer.
 *
 * An arch faces along its yaw: the doorway's axis is local +z rotated about Y by `yaw` (degrees, the layout's
 * placement yaw), its width runs along local x.
 */
export class BunianArches {
  /**
   * @param {object} options
   * @param {Array<{ id: string, a: { p: number[], yaw: number }, b: { p: number[], yaw: number } }>} options.links
   * @param {{ halfWidth: number, height: number, exit: number, cooldown: number }} options.tuning
   */
  constructor({ links, tuning }) {
    this.tuning = tuning;
    /** @type {Array<{ id: string, x: number, y: number, z: number, yaw: number, nx: number, nz: number, twin: number }>} */
    this.arches = [];
    for (const link of links ?? []) {
      const i = this.arches.length;
      this.arches.push(arch(link.id, link.a, i + 1), arch(link.id, link.b, i));
    }
    this._cooldown = 0;
    /** Reused result of `check`. */
    this._result = { id: '', from: 0, to: 0, x: 0, y: 0, z: 0, turn: 0 };
  }

  /** Whether there is any arch here. */
  get any() {
    return this.arches.length > 0;
  }

  /**
   * Looks for a doorway crossed between two feet positions on consecutive ticks.
   * @param {{ x: number, y: number, z: number }} prev feet on the previous tick
   * @param {{ x: number, y: number, z: number }} now feet now
   * @param {number} dt
   * @returns {{ id: string, from: number, to: number, x: number, y: number, z: number, turn: number }|null} where to
   *   go (feet) and the turn (radians about Y) to apply to velocity, facing and camera; shared, valid until the next call
   */
  check(prev, now, dt) {
    this._cooldown = Math.max(0, this._cooldown - dt);
    if (this._cooldown > 0) return null;
    const t = this.tuning;
    for (let i = 0; i < this.arches.length; i++) {
      const a = this.arches[i];
      const z0 = (prev.x - a.x) * a.nx + (prev.z - a.z) * a.nz;
      const z1 = (now.x - a.x) * a.nx + (now.z - a.z) * a.nz;
      if (z0 === z1 || z0 < 0 === z1 < 0) continue;
      // Where the move met the doorway's plane.
      const u = z0 / (z0 - z1);
      const cx = prev.x + (now.x - prev.x) * u;
      const cz = prev.z + (now.z - prev.z) * u;
      const cy = prev.y + (now.y - prev.y) * u;
      const across = (cx - a.x) * a.nz - (cz - a.z) * a.nx;
      const up = cy - a.y;
      if (Math.abs(across) > t.halfWidth || up < -0.6 || up > t.height) continue;
      const b = this.arches[a.twin];
      const way = z1 > z0 ? 1 : -1;
      const r = this._result;
      r.id = a.id;
      r.from = i;
      r.to = a.twin;
      r.x = b.x + b.nz * across + b.nx * way * t.exit;
      r.z = b.z - b.nx * across + b.nz * way * t.exit;
      r.y = b.y + Math.max(0, up);
      r.turn = b.yaw - a.yaw;
      this._cooldown = t.cooldown;
      return r;
    }
    return null;
  }
}

/** One arch: its foot, facing and the index of its twin. */
function arch(id, end, twin) {
  const yaw = ((end.yaw ?? 0) * Math.PI) / 180;
  return { id, x: end.p[0], y: end.p[1], z: end.p[2], yaw, nx: Math.sin(yaw), nz: Math.cos(yaw), twin };
}
