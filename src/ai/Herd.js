/**
 * Pak Mail's buffalo herd in the flooding paddy (GDD boss: "the buffalo herd becomes a hazard and a shield"). Plain
 * simulation on the encounter's arena, no rendering (EnemyViews draws them):
 * - Grazing or walking, each kerbau is a shield: a pounce that runs into one is stopped dead and the boss staggers
 *   (EnemyDirector `obstacle`).
 * - From the boss's phase `fromPhase`, the herd stampedes every `interval` seconds, alternately east and west: each
 *   kerbau turns to face the run, paws and bellows for `telegraph` seconds (its row is the danger), then runs straight
 *   across at `speed` to the far side, where it settles and wanders to a new grazing spot. A running kerbau tramples
 *   the player (unless a langkah's invulnerable step carries him through) and staggers the boss.
 * Tuning: the encounter's `herd` (data/encounters.json). Positions are reused; nothing is allocated per tick.
 */
export class Herd {
  /**
   * @param {object} options
   * @param {object} options.def the encounter's \`herd\`: { spots: [[x, z]], radius, length, speed, walk, telegraph,
   *   interval: [min, max], firstDelay, fromPhase, damage, knockback, stagger, margin }
   * @param {{ cx: number, cz: number, hx: number, hz: number, y: number }} options.arena
   * @param {() => number} options.rng
   * @param {{ emit(type: string, payload?: object): void }} options.bus
   * @param {Record<string, string>} options.events event names: herd, hit
   */
  constructor({ def, arena, rng, bus, events }) {
    Object.assign(this, { def, arena, rng, bus, events });
    /**
     * @type {Array<{ id: number, x: number, z: number, px: number, pz: number, heading: number, state: 'graze'|'warn'|'run'|'settle'|'walk',
     *   t: number, tx: number, tz: number, hitPlayer: boolean, hitIds: Set<number> }>}
     */
    this.kerbau = def.spots.map(([x, z], id) => ({
      id,
      x,
      z,
      px: x,
      pz: z,
      heading: rng() * Math.PI * 2,
      state: 'graze',
      t: rng() * 2,
      tx: x,
      tz: z,
      hitPlayer: false,
      hitIds: new Set(),
    }));
    /** Whether stampedes run (the boss reached \`fromPhase\`), seconds to the next one and its direction (±1 in x). */
    this.active = false;
    this.next = 0;
    this.dir = 1;
    /** Where the latest stampede is: 'calm' | 'warn' | 'run'. */
    this.stage = 'calm';
  }

  /**
   * The boss entered a phase: stampedes begin at \`fromPhase\`.
   * @param {number} phase
   */
  onPhase(phase) {
    if (phase >= this.def.fromPhase && !this.active) {
      this.active = true;
      this.next = this.def.firstDelay;
    }
  }

  /**
   * Starts a stampede now (missions, tests): every kerbau faces \`dir\` (±1 along x) and warns.
   * @param {number} [dir]
   */
  stampede(dir = this.dir) {
    this.dir = dir;
    const heading = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    for (const k of this.kerbau) {
      k.state = 'warn';
      k.t = 0;
      k.heading = heading;
      k.hitPlayer = false;
      k.hitIds.clear();
    }
    this.stage = 'warn';
    this.bus.emit(this.events.herd, { stage: 'warn', dir });
  }

  /**
   * The standing kerbau a body of \`radius\` at (x, z) runs into, or null (a running one tramples instead).
   * @param {number} x
   * @param {number} z
   * @param {number} radius
   * @returns {object|null}
   */
  blocking(x, z, radius) {
    for (const k of this.kerbau) {
      if (k.state === 'run') continue;
      if (this._overlaps(k, x, z, radius)) return k;
    }
    return null;
  }

  /**
   * One fixed tick.
   * @param {number} dt
   * @param {{ feet: { x: number, z: number }, radius: number, receiveImpact?(from: object, damage: number,
   *   dirX: number, dirZ: number): string|null }} player
   * @param {Array<import('./Enemy.js').Enemy>} enemies
   * @param {{ releaseToken(enemy: object): void }} director
   */
  update(dt, player, enemies, director) {
    const d = this.def;
    if (this.active) {
      this.next -= dt;
      if (this.next <= 0 && this.kerbau.every((k) => k.state === 'graze' || k.state === 'walk')) {
        this.stampede(this.dir);
        this.dir = -this.dir;
        this.next = d.interval[0] + (d.interval[1] - d.interval[0]) * this.rng();
      }
    }
    const a = this.arena;
    let running = 0;
    for (const k of this.kerbau) {
      k.px = k.x;
      k.pz = k.z;
      k.t += dt;
      switch (k.state) {
        case 'graze':
          // Now and then it ambles to another spot nearby.
          if (k.t > 4 + this.rng() * 6) this._wander(k, 2.5);
          break;
        case 'walk': {
          const dx = k.tx - k.x;
          const dz = k.tz - k.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.1) {
            k.state = 'graze';
            k.t = 0;
            break;
          }
          const step = Math.min(dist, d.walk * dt);
          k.x += (dx / dist) * step;
          k.z += (dz / dist) * step;
          k.heading = Math.atan2(dx, dz);
          break;
        }
        case 'warn':
          if (k.t >= d.telegraph) {
            k.state = 'run';
            k.t = 0;
            running++;
            if (this.stage === 'warn') {
              this.stage = 'run';
              this.bus.emit(this.events.herd, { stage: 'run', dir: this.dir });
            }
          }
          break;
        case 'run': {
          running++;
          k.x += Math.sin(k.heading) * d.speed * dt;
          k.z += Math.cos(k.heading) * d.speed * dt;
          this._trample(k, player, enemies, director);
          const edge = a.cx + Math.sign(Math.sin(k.heading)) * (a.hx - d.margin);
          if ((Math.sin(k.heading) > 0 && k.x >= edge) || (Math.sin(k.heading) < 0 && k.x <= edge)) {
            k.x = edge;
            k.state = 'settle';
            k.t = 0;
          }
          break;
        }
        case 'settle':
          // Blowing hard after the run, then off to graze somewhere back toward the middle.
          if (k.t >= 1.2) this._wander(k, a.hx * 0.45, true);
          break;
        default:
          break;
      }
    }
    if (this.stage === 'run' && running === 0 && this.kerbau.every((k) => k.state !== 'warn')) {
      this.stage = 'calm';
      this.bus.emit(this.events.herd, { stage: 'settle' });
    }
  }

  /** A running kerbau meets the player or an enemy: tramples once per run. */
  _trample(k, player, enemies, director) {
    const d = this.def;
    const dirX = Math.sin(k.heading);
    const dirZ = Math.cos(k.heading);
    if (!k.hitPlayer && this._overlaps(k, player.feet.x, player.feet.z, player.radius)) {
      k.hitPlayer = true;
      const outcome = player.receiveImpact?.(k, d.damage, dirX, dirZ) ?? null;
      this.bus.emit(this.events.hit, { kerbau: k.id, target: 'player', outcome });
    }
    for (const enemy of enemies) {
      if (enemy.state === 'defeated' || enemy.state === 'locked' || enemy.airborne || k.hitIds.has(enemy.id))
        continue;
      if (!this._overlaps(k, enemy.position.x, enemy.position.z, enemy.radius)) continue;
      k.hitIds.add(enemy.id);
      enemy.knockX = dirX * d.knockback;
      enemy.knockZ = dirZ * d.knockback;
      if (enemy.kind === 'wisp')
        enemy.takeHit({ damage: d.damage, poise: 0, knockback: 0, dirX, dirZ }, director);
      else enemy.stagger(d.stagger, director);
      this.bus.emit(this.events.hit, { kerbau: k.id, target: 'enemy', id: enemy.id });
    }
  }

  /** Picks a new grazing spot within \`range\` m (toward the middle after a run) inside the arena, and walks there. */
  _wander(k, range, inward = false) {
    const a = this.arena;
    const m = this.def.margin;
    const towardMiddle = inward ? Math.sign(a.cx - k.x) * range * (0.5 + this.rng() * 0.5) : 0;
    k.tx = Math.min(
      a.cx + a.hx - m,
      Math.max(a.cx - a.hx + m, k.x + towardMiddle + (this.rng() - 0.5) * range),
    );
    k.tz = Math.min(a.cz + a.hz - m, Math.max(a.cz - a.hz + m, k.z + (this.rng() - 0.5) * range * 2));
    k.state = 'walk';
    k.t = 0;
  }

  /** Whether a circle of \`radius\` at (x, z) touches the kerbau's body (a capsule along its heading). */
  _overlaps(k, x, z, radius) {
    const d = this.def;
    const ax = Math.sin(k.heading);
    const az = Math.cos(k.heading);
    const along = Math.max(-d.length, Math.min(d.length, (x - k.x) * ax + (z - k.z) * az));
    const px = k.x + ax * along - x;
    const pz = k.z + az * along - z;
    return Math.hypot(px, pz) < d.radius + radius;
  }
}
