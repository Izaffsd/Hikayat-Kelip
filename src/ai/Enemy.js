import { approachAngle, wrapAngle } from '../player/Traversal.js';

/**
 * One enemy in an encounter (TECHNICAL §6.3, §8; GDD Enemies). Enemies move on their encounter arena's floor (flat
 * decks; wisps hover above it), which keeps them readable and off the water. Every attack has a telegraphed wind-up
 * and needs an attack token from the director, so only a few threats attack at once.
 *
 * States: `spawn` → `approach` → `circle` ⇄ (`windup` → `attack` → `recover`), `dashWindup` → `dash` (Adi, phase 2;
 * Pak Mail's pounce: aimed at the player, a leap that only strikes on the way down, stopped dead — and staggered — by
 * a buffalo standing in its way, in pairs in his last phase), `roar` (a boss entering a phase),
 * `aim` → `throw` (the hunter's spear or net: it keeps its range, backs away from a close player and only shoves
 * when cornered),
 * `hit` (stun), `stagger` (after a perfect tangkis, a perfect langkah or broken poise: open to punishment and, for
 * the cursed, to a kuncian), `locked` (held in Bayu's kuncian), `defeated` (wisps dissolve into fireflies; cursed
 * villagers are freed — never killed).
 */
export class Enemy {
  /**
   * @param {object} options
   * @param {number} options.id
   * @param {string} options.archetype key in data/combat/enemies.json
   * @param {object} options.def archetype data
   * @param {number} options.x spawn position
   * @param {number} options.z
   * @param {{ cx: number, cz: number, hx: number, hz: number, y: number }} options.arena
   * @param {() => number} options.rng deterministic random in [0, 1)
   */
  constructor({ id, archetype, def, x, z, arena, rng }) {
    this.id = id;
    this.archetype = archetype;
    this.def = def;
    /** @type {'wisp'|'cursed'|'boss'} */
    this.kind = def.kind;
    this.arena = arena;
    this.rng = rng;
    this.radius = def.radius;
    this.height = def.height;
    this.hover = def.hover ?? 0;
    this.position = { x, y: arena.y + this.hover, z };
    this.prev = { x, y: arena.y + this.hover, z };
    this.facing = 0;
    this.prevFacing = 0;
    this.vitalityMax = def.health ?? def.corruption;
    this.vitality = this.vitalityMax;
    this.poise = def.poiseMax;
    /** @type {string} */
    this.state = 'spawn';
    this.stateTime = 0;
    this.phaseIndex = 0;
    this.attackDef = this._phase().attack ?? def.attack;
    this.cooldown = this._roll(this.attackDef.cooldown) * 0.5;
    this.dashCooldown = 2;
    /** Thrown weapons (the hunter): spear and net, picked by weight. */
    this.ranged = def.ranged ?? null;
    this.rangedCooldown = this.ranged ? this._roll(this.ranged.cooldown) * 0.6 : 0;
    /** @type {'spear'|'net'|null} */
    this.throwKind = null;
    this.circleDir = rng() < 0.5 ? -1 : 1;
    this.hasToken = false;
    /** Whether the current attack has been resolved against the player (one hit per swing). */
    this.attackResolved = true;
    this.flurryLeft = 0;
    this.dashLeft = 0;
    /** Length of the current dash, and pounces left in a chain after this one. */
    this.dashTotal = 0;
    this.chainLeft = 0;
    this.dashDirX = 0;
    this.dashDirZ = 0;
    this.knockX = 0;
    this.knockZ = 0;
    this._staggerTime = 0;
    /** Set when a boss crosses into its next phase (the director announces it, then clears it). */
    this.phaseChanged = false;
    /** Corruption (or health) the last hit took. */
    this.lastDamage = 0;
    /** False once a defeated enemy has finished dissolving / walking off. */
    this.alive = true;
  }

  /** Whether the player's attacks can hit it now. */
  get hittable() {
    return this.state !== 'spawn' && this.state !== 'defeated' && this.state !== 'locked';
  }

  /** Whether a kuncian can take it now: a staggered Cursed villager or boss (GDD: "prompt after a stagger"). */
  get lockable() {
    return this.state === 'stagger' && this.kind !== 'wisp' && this.def.kuncian !== false;
  }

  /** Whether it is in a damaging phase this tick (the director resolves it once). A leap strikes on the way down. */
  get striking() {
    if (this.attackResolved) return false;
    if (this.state === 'attack') return true;
    if (this.state !== 'dash') return false;
    const dash = this._phase().dash;
    return !dash.leap || this.dashProgress >= (dash.strikeFrom ?? 0);
  }

  /** How far through the current dash it is (0..1). */
  get dashProgress() {
    return this.dashTotal > 0 ? 1 - this.dashLeft / this.dashTotal : 0;
  }

  /** Whether it is off the ground (mid-leap). */
  get airborne() {
    return this.state === 'dash' && !!this._phase().dash.leap;
  }

  /**
   * Roars (a boss entering a phase): a held beat before it fights on.
   * @param {number} seconds
   * @param {{ releaseToken(enemy: Enemy): void }} director
   */
  roar(seconds, director) {
    if (this.state === 'defeated' || this.state === 'locked') return;
    director.releaseToken(this);
    this.attackResolved = true;
    this.flurryLeft = 0;
    this.chainLeft = 0;
    this.position.y = this.arena.y + this.hover;
    this._staggerTime = seconds;
    this._enter('roar');
  }

  /** Damage and reach of the current strike. */
  get strike() {
    if (this.state === 'dash') return { damage: this._phase().dash.damage, reach: this.radius + 0.6 };
    return { damage: this.attackDef.damage, reach: this.attackDef.reach };
  }

  /** Seconds the pounce/dash wind-up lasts. */
  get dashWindup() {
    return this._phase().dash.windup;
  }

  /** The thrown weapon being aimed (its data), or null. */
  get throwDef() {
    return this.throwKind ? this.ranged[this.throwKind] : null;
  }

  /**
   * One fixed tick.
   * @param {number} dt
   * @param {{ x: number, y: number, z: number }} player feet
   * @param {{ requestToken(enemy: Enemy): boolean, releaseToken(enemy: Enemy): void,
   *   launch?(enemy: Enemy, kind: string, target: { x: number, y: number, z: number }): void }} director
   * @param {number} contact minimum centre distance to the player (radii)
   */
  update(dt, player, director, contact) {
    this.prev.x = this.position.x;
    this.prev.y = this.position.y;
    this.prev.z = this.position.z;
    this.prevFacing = this.facing;
    this.stateTime += dt;
    const dx = player.x - this.position.x;
    const dz = player.z - this.position.z;
    const dist = Math.hypot(dx, dz) || 1e-4;
    const toPlayer = Math.atan2(dx, dz);
    const def = this.def;

    // Knockback slides it, fading quickly.
    this._step(this.knockX * dt, this.knockZ * dt);
    const decay = Math.exp(-9 * dt);
    this.knockX *= decay;
    this.knockZ *= decay;

    switch (this.state) {
      case 'spawn':
        if (this.stateTime >= 0.6) {
          if (def.introRoar) {
            // A boss announces itself before it comes for you.
            this._staggerTime = def.roarSeconds;
            this._enter('roar');
          } else this._enter('approach');
        }
        break;
      case 'approach': {
        this._turn(toPlayer, dt, 8);
        const step = Math.min(def.speed * dt, Math.max(0, dist - def.orbit));
        this._step((dx / dist) * step, (dz / dist) * step);
        if (dist <= def.orbit + 0.3) this._enter('circle');
        break;
      }
      case 'circle': {
        this._turn(toPlayer, dt, 6);
        // Hold the orbit distance, drift around the player, sometimes change direction. A thrower backs away from
        // a close player at its retreat speed (it is caught at the arena's edge).
        let radial = (dist - def.orbit) * 2;
        if (this.ranged) radial = Math.max(-def.retreatSpeed, Math.min(def.speed, radial));
        const tangential = def.speed * 0.45 * this.circleDir;
        const rx = dx / dist;
        const rz = dz / dist;
        this._step((rx * radial + -rz * tangential) * dt, (rz * radial + rx * tangential) * dt);
        if (this.rng() < dt * 0.4) this.circleDir = -this.circleDir;
        this.cooldown -= dt;
        this.dashCooldown -= dt;
        this.rangedCooldown -= dt;
        const dash = this._phase().dash;
        const r = this.ranged;
        const inRange = r && dist >= r.minRange && dist <= r.maxRange;
        // A thrower only swings when the player is right on it; a pouncer only claws when he is close.
        const melee = r ? dist <= this.attackDef.reach + 0.6 : dist <= (def.meleeRange ?? Infinity);
        if (dash && this.dashCooldown <= 0 && dist > (dash.minRange ?? 3.5) && director.requestToken(this)) {
          this.chainLeft = (dash.chain ?? 1) - 1;
          this._enter('dashWindup');
        } else if (inRange && this.rangedCooldown <= 0 && director.requestToken(this)) {
          this.throwKind = this._pickThrow();
          this._enter('aim');
        } else if (melee && this.cooldown <= 0 && director.requestToken(this)) {
          this.flurryLeft = (this.attackDef.flurry ?? 1) - 1;
          this._enter('windup');
        }
        break;
      }
      case 'windup':
        this._turn(toPlayer, dt, 10);
        if (this.stateTime >= this.attackDef.windup) {
          this.attackResolved = false;
          this._enter('attack');
        }
        break;
      case 'attack': {
        // Lunge toward the player during the active window, never into them.
        const speed = this.attackDef.lunge;
        const step = Math.min(speed * dt, Math.max(0, dist - contact));
        this._step(Math.sin(this.facing) * step, Math.cos(this.facing) * step);
        if (this.stateTime >= this.attackDef.active) {
          this.attackResolved = true;
          this._enter('recover');
        }
        break;
      }
      case 'recover':
        if (this.flurryLeft > 0 && this.stateTime >= (this.attackDef.flurryGap ?? 0.3)) {
          // Follow-up swings come after a short gap, each with its full tell (GDD: every wind-up ≥ 0.35 s).
          this.flurryLeft--;
          this._enter('windup');
          break;
        }
        if (this.stateTime >= this.attackDef.recover) {
          director.releaseToken(this);
          this.cooldown = this._roll(this.attackDef.cooldown);
          this._enter('circle');
        }
        break;
      case 'aim':
        this._turn(toPlayer, dt, 9);
        if (this.stateTime >= this.throwDef.windup) {
          director.launch?.(this, this.throwKind, player);
          this._enter('throw');
        }
        break;
      case 'throw':
        // Follow-through, then back to keeping the range.
        if (this.stateTime >= this.ranged.followThrough) {
          director.releaseToken(this);
          this.rangedCooldown = this._roll(this.ranged.cooldown);
          this.throwKind = null;
          this._enter('circle');
        }
        break;
      case 'dashWindup': {
        const dash = this._phase().dash;
        this._turn(toPlayer, dt, 12);
        if (this.stateTime >= this.dashWindup) {
          this.dashDirX = Math.sin(this.facing);
          this.dashDirZ = Math.cos(this.facing);
          // An aimed pounce lands just past where the player stands now.
          this.dashLeft = dash.aimed
            ? Math.min(dash.distance, Math.max(dash.minDistance ?? 0, dist + (dash.overshoot ?? 0)))
            : dash.distance;
          this.dashTotal = this.dashLeft;
          this.attackResolved = false;
          this._enter('dash');
        }
        break;
      }
      case 'dash': {
        const dash = this._phase().dash;
        const step = Math.min(dash.speed * dt, this.dashLeft);
        const moved = this._step(this.dashDirX * step, this.dashDirZ * step);
        this.dashLeft -= step;
        const base = this.arena.y + this.hover;
        if (dash.leap) {
          const u = this.dashProgress;
          this.position.y = base + dash.leap * 4 * u * (1 - u);
        }
        // A buffalo standing in the way stops it dead, and it staggers (GDD: the herd as a shield).
        if (dash.blockedStagger && director.obstacle?.(this)) {
          this.position.y = base;
          this.chainLeft = 0;
          this.dashCooldown = this._roll(dash.cooldown);
          this.stagger(dash.blockedStagger, director);
          break;
        }
        if (this.dashLeft <= 1e-3 || moved < step * 0.5) {
          this.position.y = base;
          this.attackResolved = true;
          if (this.chainLeft > 0) {
            // The next pounce of a chain: a shorter wind-up, still telegraphed.
            this.chainLeft--;
            this._enter('dashWindup');
            this.stateTime = dash.windup - (dash.chainWindup ?? dash.windup);
            break;
          }
          this.dashCooldown = this._roll(dash.cooldown);
          this._enter('recover');
          this.stateTime = -0.2; // a longer opening after the big lunge
        }
        break;
      }
      case 'roar':
        if (this.stateTime >= this._staggerTime) this._enter('circle');
        break;
      case 'hit':
        if (this.stateTime >= def.hitStunSeconds) this._enter('circle');
        break;
      case 'stagger':
        if (this.stateTime >= this._staggerTime) {
          this.poise = def.poiseMax;
          this._enter('circle');
        }
        break;
      case 'locked':
        // Held in a kuncian: Bayu's move ends it (free or release); never longer than the safety limit.
        if (this.stateTime >= 4) this._enter('circle');
        break;
      case 'defeated':
        if (this.stateTime >= (this.kind === 'wisp' ? def.dissolveSeconds : def.freeSeconds))
          this.alive = false;
        break;
      default:
        break;
    }
  }

  /**
   * The player's attack connects.
   * @param {{ damage: number, poise: number, knockback: number, dirX: number, dirZ: number, guardBreak?: boolean }} hit
   * @param {{ releaseToken(enemy: Enemy): void }} director
   * @returns {'hit'|'stagger'|'defeated'|null}
   */
  takeHit(hit, director) {
    if (!this.hittable) return null;
    // Some bosses give way mostly to the kuncian: strikes wear their corruption down at a share of their damage.
    this.lastDamage = hit.damage * (this.def.strikeScale ?? 1);
    this.vitality = Math.max(0, this.vitality - this.lastDamage);
    this.knockX = hit.dirX * hit.knockback * 3;
    this.knockZ = hit.dirZ * hit.knockback * 3;
    if (this.vitality <= 0) {
      this.defeat(director);
      return 'defeated';
    }
    this._checkPhase();
    if (this.def.poiseMax > 0) {
      this.poise -= hit.poise;
      if (this.poise <= 0 || (hit.guardBreak && !this.def.armor)) {
        this.stagger(this.def.staggerSeconds, director);
        return 'stagger';
      }
    }
    // Cursed fighters keep their heavy swing through light hits (poise); wisps and idle enemies flinch. An armoured
    // boss never flinches: only breaking its poise (or a perfect tangkis or langkah) opens it.
    const committed =
      this.state === 'windup' ||
      this.state === 'attack' ||
      this.state === 'dashWindup' ||
      this.state === 'dash';
    if (!this.def.armor && (this.def.poiseMax === 0 || !committed)) {
      director.releaseToken(this);
      this.attackResolved = true;
      this._enter('hit');
    }
    return 'hit';
  }

  /**
   * Knocked off balance (perfect tangkis, broken poise): open for punishment.
   * @param {number} seconds
   * @param {{ releaseToken(enemy: Enemy): void }} director
   */
  stagger(seconds, director) {
    director.releaseToken(this);
    this.attackResolved = true;
    this.flurryLeft = 0;
    this.chainLeft = 0;
    this.position.y = this.arena.y + this.hover;
    this._staggerTime = seconds;
    this._enter('stagger');
  }

  /**
   * Taken in a kuncian: it stops where it is, facing `yaw`, until `release`.
   * @param {number} yaw
   * @param {{ releaseToken(enemy: Enemy): void }} director
   */
  lock(yaw, director) {
    director.releaseToken(this);
    this.attackResolved = true;
    this.flurryLeft = 0;
    this.chainLeft = 0;
    this.position.y = this.arena.y + this.hover;
    this.knockX = this.knockZ = 0;
    this.facing = yaw;
    this._enter('locked');
  }

  /**
   * The kuncian ends: a Cursed villager is freed at once; a boss loses `bossDamage` of its corruption (freed if that
   * empties it) and staggers a moment longer.
   * @param {number} bossDamage fraction of the boss's corruption
   * @param {{ releaseToken(enemy: Enemy): void }} director
   * @returns {'freed'|'released'}
   */
  release(bossDamage, director) {
    if (this.kind !== 'boss') {
      this.vitality = 0;
      this.defeat(director);
      return 'freed';
    }
    this.vitality = Math.max(0, this.vitality - this.vitalityMax * (this.def.kuncianDamage ?? bossDamage));
    if (this.vitality <= 0) {
      this.defeat(director);
      return 'freed';
    }
    this._checkPhase();
    this.poise = this.def.poiseMax;
    this.stagger(0.6, director);
    return 'released';
  }

  /**
   * @param {{ releaseToken(enemy: Enemy): void }} director
   */
  defeat(director) {
    director.releaseToken(this);
    this.attackResolved = true;
    this.position.y = this.arena.y + this.hover;
    this._enter('defeated');
  }

  /** Spear or net, by their weights. */
  _pickThrow() {
    const r = this.ranged;
    const total = r.spear.weight + r.net.weight;
    return this.rng() * total < r.spear.weight ? 'spear' : 'net';
  }

  /** Current boss phase (or the archetype itself). */
  _phase() {
    return this.def.phases?.[this.phaseIndex] ?? this.def;
  }

  _checkPhase() {
    const phases = this.def.phases;
    if (!phases) return;
    while (
      this.phaseIndex < phases.length - 1 &&
      this.vitality / this.vitalityMax < phases[this.phaseIndex].until
    ) {
      this.phaseIndex++;
      this.attackDef = phases[this.phaseIndex].attack;
      this.phaseChanged = true;
    }
  }

  _enter(state) {
    this.state = state;
    this.stateTime = 0;
  }

  _turn(target, dt, rate) {
    this.facing = approachAngle(this.facing, target, rate * dt);
  }

  _roll([min, max]) {
    return min + (max - min) * this.rng();
  }

  /** Moves on the arena floor, clamped inside it; returns the distance actually moved. */
  _step(dx, dz) {
    const a = this.arena;
    const m = this.radius;
    const x = Math.min(a.cx + a.hx - m, Math.max(a.cx - a.hx + m, this.position.x + dx));
    const z = Math.min(a.cz + a.hz - m, Math.max(a.cz - a.hz + m, this.position.z + dz));
    const moved = Math.hypot(x - this.position.x, z - this.position.z);
    this.position.x = x;
    this.position.z = z;
    return moved;
  }

  /**
   * Facing interpolated for rendering.
   * @param {number} alpha
   * @returns {number}
   */
  interpolatedFacing(alpha) {
    return this.prevFacing + wrapAngle(this.facing - this.prevFacing) * alpha;
  }
}
