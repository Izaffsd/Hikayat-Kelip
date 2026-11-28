import { EV } from '../core/events.js';

const DEG = Math.PI / 180;

/**
 * A race course of gates (Chapter 2.1's kite festival race and the trial built on it): hoops the racer passes in
 * order. A gate counts as passed when the racer's path crosses its plane, going the race's way, within its radius
 * plus an assist margin; a crossing farther out (within `reach`) misses it, and so does passing a later gate first.
 * Every missed gate adds a time penalty, so the race never sends anyone back. Plain maths, no allocation per tick.
 *
 * Gates come from the region's `courses` (layouts): `{ p: [x, y, z], yaw: degrees, r: metres }`, yaw being the
 * direction of travel through the hoop (0 = +Z).
 */
export class RaceCourse {
  /**
   * @param {object} options
   * @param {Array<{ p: number[], yaw: number, r: number }>} options.gates in race order
   * @param {{ penalty: number, margin: number, reach: number, lookAhead: number }} options.tuning
   *   data/tuning/race.json `course`
   */
  constructor({ gates, tuning }) {
    this.tuning = tuning;
    this.gates = gates.map((g) => ({
      x: g.p[0],
      y: g.p[1],
      z: g.p[2],
      nx: Math.sin(g.yaw * DEG),
      nz: Math.cos(g.yaw * DEG),
      r: g.r,
    }));
    /** Index of the next gate to pass. */
    this.next = 0;
    this.passed = 0;
    this.missed = 0;
    /** @type {Array<{ index: number, passed: boolean }>} gates decided by the last update */
    this._decided = [];
  }

  /** Back to the first gate. */
  reset() {
    this.next = 0;
    this.passed = 0;
    this.missed = 0;
  }

  /** Number of gates. */
  get total() {
    return this.gates.length;
  }

  /** Whether every gate has been passed or missed. */
  get done() {
    return this.next >= this.gates.length;
  }

  /** Seconds added for missed gates. */
  get penalty() {
    return this.missed * this.tuning.penalty;
  }

  /** The gate to fly through next, or null. */
  get nextGate() {
    return this.gates[this.next] ?? null;
  }

  /**
   * Checks the racer's move this tick against the next gates.
   * @param {{ x: number, y: number, z: number }} from racer's point last tick
   * @param {{ x: number, y: number, z: number }} to racer's point now
   * @returns {Array<{ index: number, passed: boolean }>|null} gates decided this tick (shared array; read before the
   *   next call), or null when none (the common case allocates nothing)
   */
  update(from, to) {
    const last = Math.min(this.gates.length, this.next + 1 + this.tuning.lookAhead);
    for (let i = this.next; i < last; i++) {
      const hit = this._cross(this.gates[i], from, to);
      if (hit === 0) continue;
      const decided = this._decided;
      decided.length = 0;
      // Passing (or crossing near) a later gate first: the ones before it are missed.
      for (let k = this.next; k < i; k++) decided.push(this._mark(k, false));
      decided.push(this._mark(i, hit === 1));
      this.next = i + 1;
      return decided;
    }
    return null;
  }

  /**
   * Marks every remaining gate missed (the finish line was crossed).
   * @returns {number} how many were missed
   */
  finish() {
    const left = Math.max(0, this.gates.length - this.next);
    this.missed += left;
    this.next = this.gates.length;
    return left;
  }

  /**
   * @returns {0|1|2} 0 no crossing, 1 through the hoop, 2 beside it (within reach)
   */
  _cross(g, from, to) {
    const s0 = (from.x - g.x) * g.nx + (from.z - g.z) * g.nz;
    const s1 = (to.x - g.x) * g.nx + (to.z - g.z) * g.nz;
    if (!(s0 < 0 && s1 >= 0)) return 0;
    const t = s0 / (s0 - s1);
    const dx = from.x + (to.x - from.x) * t - g.x;
    const dy = from.y + (to.y - from.y) * t - g.y;
    const dz = from.z + (to.z - from.z) * t - g.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d <= g.r + this.tuning.margin) return 1;
    return d <= this.tuning.reach ? 2 : 0;
  }

  _mark(index, passed) {
    if (passed) this.passed++;
    else this.missed++;
    return { index, passed };
  }
}

/**
 * Follows the racer through a course tick by tick (the story's races and the trials): the racer's point is the feet
 * plus `body` metres (the middle of the body, so a hoop is flown through, not skimmed with the toes). Every gate
 * decided goes out as RACE_GATE; the course starting and stopping as RACE_COURSE. A respawn or teleport does not
 * count as a crossing.
 */
export class CourseTracker {
  /**
   * @param {object} options
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {{ body: number, course: object }} options.tuning data/tuning/race.json
   */
  constructor({ bus, tuning }) {
    this.bus = bus;
    this.tuning = tuning;
    /** @type {RaceCourse|null} */
    this.course = null;
    /** @type {string|null} */
    this.id = null;
    this._prev = { x: 0, y: 0, z: 0 };
    this._point = { x: 0, y: 0, z: 0 };
    this._target = { x: 0, y: 0, z: 0 };
    this._has = false;
    this._off = bus.on(EV.PLAYER_RESPAWNED, () => (this._has = false));
  }

  /** Whether a course is being flown. */
  get active() {
    return this.course !== null;
  }

  /** Whether every gate of the course has been passed or missed. */
  get done() {
    return this.course?.done ?? false;
  }

  /** Seconds added so far for missed gates. */
  get penalty() {
    return this.course?.penalty ?? 0;
  }

  /** The next gate's centre (shared object), or null. */
  get target() {
    const g = this.course?.nextGate;
    if (!g) return null;
    this._target.x = g.x;
    this._target.y = g.y;
    this._target.z = g.z;
    return this._target;
  }

  /**
   * Starts following a course from its first gate.
   * @param {string} id
   * @param {Array<{ p: number[], yaw: number, r: number }>} gates
   */
  start(id, gates) {
    this.course = new RaceCourse({ gates, tuning: this.tuning.course });
    this.id = id;
    this._has = false;
    this.bus.emit(EV.RACE_COURSE, { id, active: true, total: this.course.total });
  }

  /** Stops following the course. */
  stop() {
    if (!this.course) return;
    const id = this.id;
    this.course = null;
    this.id = null;
    this.bus.emit(EV.RACE_COURSE, { id, active: false, total: 0 });
  }

  /**
   * The finish line was crossed: every gate left counts as missed.
   * @returns {number} gates missed at the line
   */
  finish() {
    return this.course ? this.course.finish() : 0;
  }

  /** Forgets the last position (a teleport or respawn must not cross a gate). */
  jump() {
    this._has = false;
  }

  /**
   * One fixed tick, after the player has moved.
   * @param {{ x: number, y: number, z: number }} feet
   */
  fixedUpdate(feet) {
    const course = this.course;
    if (!course || course.done) return;
    const p = this._point;
    p.x = feet.x;
    p.y = feet.y + this.tuning.body;
    p.z = feet.z;
    if (this._has) {
      const decided = course.update(this._prev, p);
      if (decided) {
        for (const d of decided) {
          this.bus.emit(EV.RACE_GATE, {
            id: this.id,
            index: d.index,
            passed: d.passed,
            total: course.total,
            penalty: course.penalty,
          });
        }
      }
    }
    this._prev.x = p.x;
    this._prev.y = p.y;
    this._prev.z = p.z;
    this._has = true;
  }

  dispose() {
    this._off();
  }
}
