import { EV } from '../core/events.js';

/**
 * Kelip's call (GDD "Kelip guidance", TECHNICAL §9): there is no minimap or waypoint arrow. Calling Kelip (the
 * firefly button) sends the world's fireflies flashing in a wave toward the current objective, plus a short stream
 * of guide motes from Bayu along the way so it reads anywhere. Kelip also calls by itself: once, a moment after a
 * step with a new goal begins (so a new objective always comes with its direction; D-080), and whenever Bayu wanders
 * without getting closer for a while. With the show-path assist on (GDD accessibility), the guide trail alone (no
 * wave, no sound) leaves Bayu toward the goal every couple of seconds. In a fight with a full Semangat meter the same button is the finisher
 * (CombatSystem takes the press first).
 */
export class KelipGuide {
  /**
   * @param {object} options
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {import('../core/Input.js').Input} options.input
   * @param {{ guideTarget: { x: number, y: number, z: number }|null, step: object|null }} options.missions
   * @param {() => { x: number, y: number, z: number }} options.feet
   * @param {(origin: object, target: object) => void} options.wave starts the visual wave
   * @param {(origin: object, target: object) => void} [options.path] the quiet trail (show-path assist)
   * @param {() => boolean} [options.showPath] whether the show-path assist is on
   * @param {object} options.tuning { cooldown, lostSeconds, lostProgress, newGoalDelay, newGoalMinDistance,
   *   pathEvery, pathMinDistance }
   */
  constructor({ bus, input, missions, feet, wave, path = null, showPath = () => false, tuning }) {
    Object.assign(this, { bus, input, missions, feet, wave, path, showPath, tuning });
    this._pathIn = 0;
    this._cooldown = 0;
    this._lost = 0;
    this._best = Infinity;
    this._lastTarget = null;
    /** A step began: look at its goal on the next tick. */
    this._stepBegan = false;
    /** Whether that step's guide moves on its own (a course's hoops): no call for each hoop. */
    this._course = false;
    /** Seconds until Kelip shows the way to a new goal by itself (0: nothing pending). */
    this._announce = 0;
    /** The goal last shown by itself (the same goal over two steps is shown once). */
    this._announced = null;
    this._off = [
      // A mission (re)starting shows its first goal again, even one shown before (Restart from checkpoint).
      bus.on(EV.MISSION_STARTED, () => (this._announced = null)),
      bus.on(EV.MISSION_STEP, ({ step, guide }) => {
        this._stepBegan = !!step;
        this._course = guide === 'course';
        if (!step) this._announce = 0;
      }),
    ];
  }

  /**
   * @param {number} dt
   */
  fixedUpdate(dt) {
    this._cooldown = Math.max(0, this._cooldown - dt);
    if (this.input.pressed('kelip')) {
      this.input.consume('kelip');
      this._announce = 0;
      this.call(undefined, 'button');
      return;
    }
    const target = this.missions.guideTarget;
    if (!target) {
      this._lost = 0;
      this._announce = 0;
      this._stepBegan = false;
      return;
    }
    if (this._stepBegan) {
      this._stepBegan = false;
      const known =
        this._announced && Math.hypot(target.x - this._announced.x, target.z - this._announced.z) < 3;
      // A step can opt out (`announce: false`: 1.2 teaches calling Kelip by pressing the button).
      if (!this._course && !known && this.missions.step?.announce !== false) {
        this._announce = this.tuning.newGoalDelay;
      }
    }
    // Lost: no progress toward the goal for a while → Kelip calls on its own.
    if (!this._lastTarget || this._lastTarget.x !== target.x || this._lastTarget.z !== target.z) {
      this._lastTarget = { ...target };
      this._best = Infinity;
      this._lost = 0;
    }
    const feet = this.feet();
    const d = Math.hypot(target.x - feet.x, target.z - feet.z);
    if (this._announce > 0) {
      this._announce -= dt;
      if (this._announce <= 0) {
        this._announced = { x: target.x, z: target.z };
        if (d > this.tuning.newGoalMinDistance) this.call(target, 'auto');
      }
    }
    // Show path: the trail alone, again and again, while the goal is still a way off.
    this._pathIn -= dt;
    if (this.path && this._pathIn <= 0 && d > this.tuning.pathMinDistance && this.showPath()) {
      this._pathIn = this.tuning.pathEvery;
      this.path({ x: feet.x, y: feet.y, z: feet.z }, target);
    }
    if (d < this._best - this.tuning.lostProgress) {
      this._best = d;
      this._lost = 0;
    } else {
      this._lost += dt;
    }
    if (this._lost >= this.tuning.lostSeconds && d > 6) {
      this._lost = 0;
      this.call(target, 'lost');
    }
  }

  /**
   * Calls Kelip now (button, by itself, or a mission's `kelipWave`).
   * @param {{ x: number, y: number, z: number }|null} [target]
   * @param {'button'|'lost'|'auto'|'mission'} [source]
   */
  call(target = this.missions.guideTarget, source = 'mission') {
    if (this._cooldown > 0) return;
    this._cooldown = this.tuning.cooldown;
    const feet = this.feet();
    if (target) this.wave({ x: feet.x, y: feet.y, z: feet.z }, target);
    this.bus.emit(EV.KELIP_CALLED, { target: target ?? null, source });
  }

  dispose() {
    for (const off of this._off) off();
  }
}
