/** Glass glow left on an unlit Pelita (a share of its lit emission): dark, but the panes still read as glass. */
const DIM_GLASS = 0.06;

/**
 * The great lights in the current region (GDD: five Pelita hold the island's memory; each is relit in turn). A Pelita
 * is dark until its story flag (`pelita_<id>`: air, bumi, rimba…) is set: its glass barely glows, its flame is out
 * and it casts no light. Relit, the glass and flame come back and its lamp (data/lighting.json `pelita_<id>`) fades
 * up. Kit placements (LevelBuilder) and story props (StoryActors) register here; the engine sets the state from the
 * save and from story flags.
 */
export class Pelitas {
  /**
   * @param {object} options
   * @param {import('./DayNight.js').DayNight} options.dayNight
   */
  constructor({ dayNight }) {
    this.dayNight = dayNight;
    /**
     * @type {Map<string, { id: string, glass: Array<{ material: any, base: number }>, flames: any[],
     *   position: import('three').Vector3, lamp: any, level: number, target: number, rate: number }>}
     */
    this.entries = new Map();
  }

  /** The ids of the Pelitas here. */
  get ids() {
    return [...this.entries.keys()];
  }

  /**
   * Registers a Pelita: its meshes (their materials must be its own: the caller clones shared ones) and where its
   * light hangs. Starts dark.
   * @param {string} id e.g. 'bumi'
   * @param {import('three').Object3D[]} meshes
   * @param {import('three').Vector3} position lamp position (world)
   */
  add(id, meshes, position) {
    const glass = [];
    const flames = [];
    for (const mesh of meshes) {
      const name = String(mesh.material?.name ?? mesh.name).toLowerCase();
      if (name.includes('flame')) flames.push(mesh);
      else if (name.includes('glass'))
        glass.push({ material: mesh.material, base: mesh.material.emissiveIntensity ?? 1 });
    }
    const entry = { id, glass, flames, position: position.clone(), lamp: null, level: 0, target: 0, rate: 0 };
    this.entries.set(id, entry);
    this._apply(entry);
  }

  /**
   * Lights or darkens a Pelita, at once or fading over `seconds`.
   * @param {string} id
   * @param {boolean} lit
   * @param {number} [seconds=0]
   */
  setLit(id, lit, seconds = 0) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.target = lit ? 1 : 0;
    if (seconds <= 0) {
      entry.level = entry.target;
      entry.rate = 0;
      this._apply(entry);
    } else entry.rate = 1 / seconds;
  }

  /**
   * Whether a Pelita is lit (or lighting).
   * @param {string} id
   * @returns {boolean}
   */
  isLit(id) {
    return (this.entries.get(id)?.target ?? 0) > 0;
  }

  /**
   * Fades the ones changing.
   * @param {number} dt
   */
  update(dt) {
    for (const entry of this.entries.values()) {
      if (entry.level === entry.target) continue;
      const step = entry.rate * dt;
      entry.level =
        entry.level < entry.target
          ? Math.min(entry.target, entry.level + step)
          : Math.max(entry.target, entry.level - step);
      this._apply(entry);
    }
  }

  dispose() {
    for (const entry of this.entries.values()) this._dropLamp(entry);
    this.entries.clear();
  }

  _apply(entry) {
    const level = entry.level;
    for (const { material, base } of entry.glass)
      material.emissiveIntensity = base * (DIM_GLASS + (1 - DIM_GLASS) * level);
    // (Kit flames are instanced in world space: shown or hidden, never scaled.)
    for (const flame of entry.flames) flame.visible = level > 0.02;
    if (level > 0 && !entry.lamp) {
      entry.lamp = this.dayNight.addLamp({
        position: entry.position,
        kind: `pelita_${entry.id}`,
        intensity: 0,
      });
    }
    if (entry.lamp) entry.lamp.intensity = level;
    if (level === 0) this._dropLamp(entry);
  }

  _dropLamp(entry) {
    if (!entry.lamp) return;
    this.dayNight.removeLamp(entry.lamp);
    entry.lamp = null;
  }
}
