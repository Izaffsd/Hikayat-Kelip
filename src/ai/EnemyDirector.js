import { sphereHitsCapsule, inFront } from '../combat/hit.js';
import { EV } from '../core/events.js';
import { Enemy } from './Enemy.js';
import { Herd } from './Herd.js';

const STRIKE_HALF_ANGLE = (65 * Math.PI) / 180;

/**
 * Runs encounters (TECHNICAL Â§6.3, Â§8): spawns the enemies of an encounter on its arena, hands out attack tokens
 * (only N enemies wind up or strike at once, so fights stay readable on a phone), resolves each enemy strike once
 * against the player through the combat system (which decides perfect tangkis, block, perfect langkah, dodge or
 * hit), flies thrown weapons (the hunter's blunted spears and nets: an arc to where the player was, judged by the
 * same tangkis and langkah windows; a net that lands snares him), lets the player's swings hit enemies, holds and
 * frees enemies in a kuncian, keeps enemies apart and off the player, runs a boss's phases (its roar, the shadows it
 * calls) and an encounter's buffalo herd (`ai/Herd.js`: a shield for pounces, a stampede that tramples), and reports
 * when the encounter is cleared.
 * Plain data and maths: it runs headless in the unit tests.
 */
export class EnemyDirector {
  /**
   * @param {object} options
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {object} options.archetypes data/combat/enemies.json
   * @param {number} [options.tokens=2] attack tokens (by difficulty)
   * @param {number} [options.seed=1]
   */
  constructor({ bus, archetypes, tokens = 2, seed = 1 }) {
    this.bus = bus;
    this.archetypes = archetypes;
    this.tokens = tokens;
    /** @type {Enemy[]} */
    this.enemies = [];
    /** @type {object|null} */
    this.encounter = null;
    this._seed = seed >>> 0;
    this._nextId = 1;
    this._cleared = false;
    /**
     * Thrown weapons in flight or lying where they landed.
     * @type {Array<{ id: number, kind: string, owner: number, def: object, x: number, y: number, z: number,
     *   px: number, py: number, pz: number, vx: number, vy: number, vz: number, life: number, passed: boolean,
     *   landed: number }>}
     */
    this.projectiles = [];
    this._nextProjectile = 1;
    /** Shared stand-in for a projectile when the combat system judges it (no allocation per hit). */
    this._incoming = { position: { x: 0, y: 0, z: 0 }, strike: { damage: 0, reach: 0 }, projectile: true };
    /** @type {Map<number, string>} */
    this._lastState = new Map();
  }

  /** Deterministic random in [0, 1) (mulberry32). */
  rng = () => {
    this._seed = (this._seed + 0x6d2b79f5) >>> 0;
    let t = this._seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /**
   * Starts an encounter.
   * @param {{ id: string, arena: { cx: number, cz: number, hx: number, hz: number, y: number },
   *   spawns: Array<{ archetype: string, x: number, z: number }>, herd?: object|null }} encounter (herd: ai/Herd.js)
   */
  start(encounter) {
    this.stop();
    this.encounter = encounter;
    this._cleared = false;
    for (const spawn of encounter.spawns) this.spawn(spawn.archetype, spawn.x, spawn.z);
    this.herd = encounter.herd
      ? new Herd({
          def: encounter.herd,
          arena: encounter.arena,
          rng: this.rng,
          bus: this.bus,
          events: { herd: EV.HERD, hit: EV.HERD_HIT },
        })
      : null;
    if (this.herd) this.bus.emit(EV.HERD, { stage: 'spawn', count: this.herd.kerbau.length });
    this.bus.emit(EV.ENCOUNTER_STARTED, { id: encounter.id });
  }

  /**
   * Adds one enemy to the running encounter.
   * @param {string} archetype
   * @param {number} x
   * @param {number} z
   * @returns {Enemy}
   */
  spawn(archetype, x, z) {
    const def = this.archetypes[archetype];
    if (!def) throw new Error(`EnemyDirector: unknown archetype "${archetype}"`);
    const enemy = new Enemy({
      id: this._nextId++,
      archetype,
      def,
      x,
      z,
      arena: this.encounter.arena,
      rng: this.rng,
    });
    this.enemies.push(enemy);
    this.bus.emit(EV.ENEMY_SPAWNED, { id: enemy.id, archetype });
    return enemy;
  }

  /** Ends the encounter and removes every enemy. */
  stop() {
    for (const enemy of this.enemies) this.bus.emit(EV.ENEMY_REMOVED, { id: enemy.id });
    for (const p of this.projectiles) this.bus.emit(EV.PROJECTILE, { id: p.id, kind: p.kind, stage: 'gone' });
    this.projectiles.length = 0;
    this.enemies.length = 0;
    this._lastState.clear();
    if (this.herd) this.bus.emit(EV.HERD, { stage: 'gone' });
    this.herd = null;
    this.encounter = null;
  }

  /**
   * @param {Enemy} enemy
   * @returns {boolean} whether it may wind up an attack now
   */
  requestToken(enemy) {
    if (enemy.hasToken) return true;
    if (enemy.kind !== 'boss') {
      let holders = 0;
      for (const other of this.enemies) if (other.hasToken) holders++;
      if (holders >= this.tokens) return false;
    }
    enemy.hasToken = true;
    return true;
  }

  /**
   * @param {Enemy} enemy
   */
  releaseToken(enemy) {
    enemy.hasToken = false;
  }

  /**
   * One fixed tick: think, strike, separate, clean up.
   * @param {number} dt
   * @param {{ feet: { x: number, y: number, z: number }, radius: number,
   *   dodgeOrigin?: { x: number, z: number }|null,
   *   receiveStrike(enemy: Enemy): 'perfectParry'|'block'|'perfectDodge'|'dodge'|'hit'|null }} player
   */
  /** Whether an encounter is running and not yet cleared (combat music). */
  get fighting() {
    return !!this.encounter && !this._cleared;
  }

  fixedUpdate(dt, player) {
    if (!this.encounter) return;
    const feet = player.feet;
    for (const enemy of this.enemies) {
      const contact = enemy.radius + player.radius + 0.05;
      enemy.update(dt, feet, this, contact);
      this._announce(enemy);
      if (enemy.striking) this._resolveStrike(enemy, player);
    }
    this._updateProjectiles(dt, player);
    this.herd?.update(dt, player, this.enemies, this);
    this._separate(feet, player.radius);
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (enemy.alive) continue;
      this.enemies.splice(i, 1);
      this._lastState.delete(enemy.id);
      this.bus.emit(EV.ENEMY_REMOVED, { id: enemy.id });
    }
    if (!this._cleared && this.enemies.every((e) => e.state === 'defeated')) {
      this._cleared = true;
      this.bus.emit(EV.ENCOUNTER_CLEARED, { id: this.encounter.id });
    }
  }

  /**
   * The player's swing: an attack sphere against every hittable enemy not yet hit by this swing.
   * @param {{ x: number, y: number, z: number }} centre
   * @param {number} radius
   * @param {{ damage: number, poise: number, knockback: number, guardBreak?: boolean }} move
   * @param {Set<number>} already ids hit earlier in this swing (updated)
   * @param {{ x: number, z: number }} from attacker position (knockback direction)
   * @returns {number} enemies hit
   */
  hitEnemies(centre, radius, move, already, from) {
    let hits = 0;
    for (const enemy of this.enemies) {
      if (!enemy.hittable || already.has(enemy.id)) continue;
      const p = enemy.position;
      if (
        !sphereHitsCapsule(
          centre.x,
          centre.y,
          centre.z,
          radius,
          p.x,
          p.y - enemy.hover,
          p.z,
          enemy.radius,
          enemy.height + enemy.hover,
        )
      ) {
        continue;
      }
      already.add(enemy.id);
      const dx = p.x - from.x;
      const dz = p.z - from.z;
      const len = Math.hypot(dx, dz) || 1;
      const result = enemy.takeHit(
        {
          damage: move.damage,
          poise: move.poise,
          knockback: move.knockback,
          dirX: dx / len,
          dirZ: dz / len,
          guardBreak: move.guardBreak,
        },
        this,
      );
      if (!result) continue;
      hits++;
      this.bus.emit(EV.ENEMY_HIT, {
        id: enemy.id,
        damage: enemy.lastDamage,
        vitality: enemy.vitality,
        max: enemy.vitalityMax,
      });
      if (result === 'stagger') this.bus.emit(EV.ENEMY_STAGGERED, { id: enemy.id, reason: 'poise' });
      if (result === 'defeated')
        this.bus.emit(EV.ENEMY_DEFEATED, { id: enemy.id, archetype: enemy.archetype, kind: enemy.kind });
      if (enemy.phaseChanged) this._phaseChanged(enemy);
    }
    return hits;
  }

  /**
   * A thrower lets go: the weapon flies from its hand on an arc that would meet the player's chest where he stands
   * now (he can step out of it).
   * @param {Enemy} enemy
   * @param {'spear'|'net'} kind
   * @param {{ x: number, y: number, z: number }} target player feet
   */
  launch(enemy, kind, target) {
    const def = enemy.ranged[kind];
    const f = enemy.facing;
    const x = enemy.position.x + Math.sin(f) * 0.45;
    const z = enemy.position.z + Math.cos(f) * 0.45;
    const y = enemy.arena.y + def.release;
    const dx = target.x - x;
    const dz = target.z - z;
    const horizontal = Math.hypot(dx, dz) || 1;
    const t = horizontal / def.speed;
    const vy = (target.y + 1.1 - y) / t + 0.5 * def.gravity * t;
    const p = {
      id: this._nextProjectile++,
      kind,
      owner: enemy.id,
      def,
      x,
      y,
      z,
      px: x,
      py: y,
      pz: z,
      vx: (dx / horizontal) * def.speed,
      vy,
      vz: (dz / horizontal) * def.speed,
      life: def.life,
      passed: false,
      landed: 0,
    };
    this.projectiles.push(p);
    this.bus.emit(EV.PROJECTILE, { id: p.id, kind, stage: 'thrown', owner: enemy.id });
  }

  /**
   * The nearest enemy a kuncian can take, within `range` of the feet.
   * @param {{ x: number, z: number }} feet
   * @param {number} range
   * @returns {Enemy|null}
   */
  lockable(feet, range) {
    let best = null;
    let bestDist = range;
    for (const enemy of this.enemies) {
      if (!enemy.lockable) continue;
      const d = Math.hypot(enemy.position.x - feet.x, enemy.position.z - feet.z);
      if (d <= bestDist) {
        bestDist = d;
        best = enemy;
      }
    }
    return best;
  }

  /**
   * Bayu takes an enemy in a kuncian.
   * @param {Enemy} enemy
   * @param {number} yaw the way it faces while held
   */
  lock(enemy, yaw) {
    enemy.lock(yaw, this);
    this.bus.emit(EV.KUNCIAN, { id: enemy.id, stage: 'lock', archetype: enemy.archetype, kind: enemy.kind });
  }

  /**
   * The kuncian ends: freed (a Cursed villager, or a boss whose corruption empties) or released (a boss).
   * @param {Enemy} enemy
   * @param {number} bossDamage fraction of a boss's corruption the lock takes
   * @returns {'freed'|'released'}
   */
  releaseLock(enemy, bossDamage) {
    const result = enemy.release(bossDamage, this);
    // A boss's corruption bar follows the lock's bite.
    if (enemy.kind === 'boss') {
      this.bus.emit(EV.ENEMY_HIT, {
        id: enemy.id,
        damage: enemy.vitalityMax * (enemy.def.kuncianDamage ?? bossDamage),
        vitality: enemy.vitality,
        max: enemy.vitalityMax,
      });
    }
    if (result === 'freed') {
      this.bus.emit(EV.ENEMY_DEFEATED, {
        id: enemy.id,
        archetype: enemy.archetype,
        kind: enemy.kind,
        how: 'kuncian',
      });
    } else if (enemy.phaseChanged) this._phaseChanged(enemy);
    this.bus.emit(EV.KUNCIAN, { id: enemy.id, stage: result, archetype: enemy.archetype, kind: enemy.kind });
    return result;
  }

  /**
   * Enemies still fighting within a range (combat or not, lock-on).
   * @param {{ x: number, z: number }} feet
   * @param {number} range
   * @returns {number}
   */
  threats(feet, range) {
    let n = 0;
    for (const enemy of this.enemies) {
      if (enemy.state === 'defeated') continue;
      if (Math.hypot(enemy.position.x - feet.x, enemy.position.z - feet.z) <= range) n++;
    }
    return n;
  }

  /**
   * The threat that best matches a direction (lock-on): nearest within range, inside the cone, by angle then distance.
   * @param {{ x: number, z: number }} feet
   * @param {number} yaw preferred direction
   * @param {number} range
   * @param {number} halfAngle radians
   * @returns {Enemy|null}
   */
  pick(feet, yaw, range, halfAngle) {
    let best = null;
    let bestScore = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.state === 'defeated' || enemy.state === 'spawn') continue;
      const dx = enemy.position.x - feet.x;
      const dz = enemy.position.z - feet.z;
      const dist = Math.hypot(dx, dz);
      if (dist > range) continue;
      const cos = dist > 1e-4 ? (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / dist : 1;
      if (cos < Math.cos(halfAngle)) continue;
      const score = (1 - cos) * 6 + dist;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  _resolveStrike(enemy, player) {
    // A step that started inside the swing still counts against it (that is what makes it a perfect langkah).
    const feet = player.dodgeOrigin ?? player.feet;
    const p = enemy.position;
    const { reach } = enemy.strike;
    const dist = Math.hypot(feet.x - p.x, feet.z - p.z);
    const dash = enemy.state === 'dash';
    if (dist > reach + player.radius) return;
    if (!dash && !inFront(p.x, p.z, enemy.facing, feet.x, feet.z, STRIKE_HALF_ANGLE)) return;
    enemy.attackResolved = true;
    const outcome = player.receiveStrike(enemy);
    if (outcome === 'perfectParry') {
      enemy.stagger(enemy.def.staggerSeconds ?? 1.2, this);
      this.bus.emit(EV.ENEMY_STAGGERED, { id: enemy.id, reason: 'parry' });
    } else if (outcome === 'perfectDodge' && enemy.kind !== 'wisp' && enemy.kind !== 'boss') {
      // A perfect langkah leaves the attacker overreaching: open (GDD: a perfect langkah or tangkis opens a kuncian).
      enemy.stagger(enemy.def.openSeconds ?? 0.9, this);
      this.bus.emit(EV.ENEMY_STAGGERED, { id: enemy.id, reason: 'langkah' });
    }
  }

  /** Flies, judges and retires thrown weapons. */
  _updateProjectiles(dt, player) {
    const floor = this.encounter.arena.y;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.px = p.x;
      p.py = p.y;
      p.pz = p.z;
      if (p.landed > 0) {
        p.landed -= dt;
        if (p.landed <= 0) this._retire(i, 'gone');
        continue;
      }
      p.vy -= p.def.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.life -= dt;
      const feet = player.feet;
      if (
        !p.passed &&
        sphereHitsCapsule(p.x, p.y, p.z, p.def.radius, feet.x, feet.y, feet.z, player.radius, 1.75)
      ) {
        const incoming = this._incoming;
        // Judged as coming from behind its flight (facing checks, knockback).
        incoming.position.x = p.x - p.vx * 0.25;
        incoming.position.y = p.y;
        incoming.position.z = p.z - p.vz * 0.25;
        incoming.strike.damage = p.def.damage;
        const outcome = player.receiveStrike(incoming);
        if (outcome === null || outcome === 'dodge' || outcome === 'perfectDodge') {
          p.passed = true; // stepped through it: it flies on
          continue;
        }
        if (outcome === 'hit' && p.def.snareSeconds) player.snare?.(p.def.snareSeconds, p.def.slow);
        this._retire(i, outcome === 'perfectParry' ? 'deflected' : outcome === 'block' ? 'blocked' : 'hit');
        continue;
      }
      if (p.y <= floor + 0.04 || p.life <= 0) {
        p.y = Math.max(p.y, floor + 0.04);
        p.landed = p.def.linger;
        this.bus.emit(EV.PROJECTILE, { id: p.id, kind: p.kind, stage: 'landed', x: p.x, y: p.y, z: p.z });
      }
    }
  }

  _retire(index, stage) {
    const p = this.projectiles[index];
    this.projectiles.splice(index, 1);
    this.bus.emit(EV.PROJECTILE, { id: p.id, kind: p.kind, stage, x: p.x, y: p.y, z: p.z });
  }

  /**
   * Whether a dashing enemy has run into one of the herd's standing kerbau (it stops dead and staggers).
   * @param {Enemy} enemy
   * @returns {boolean}
   */
  obstacle(enemy) {
    const kerbau = this.herd?.blocking(enemy.position.x, enemy.position.z, enemy.radius);
    if (!kerbau) return false;
    this.bus.emit(EV.ENEMY_BLOCKED, { id: enemy.id, kerbau: kerbau.id });
    return true;
  }

  /** A boss entered a phase: announce it, roar, call the phase's shadows, wake the herd. */
  _phaseChanged(enemy) {
    enemy.phaseChanged = false;
    this.bus.emit(EV.ENEMY_PHASE, { id: enemy.id, phase: enemy.phaseIndex });
    const phase = enemy._phase();
    if (enemy.def.roarSeconds) enemy.roar(enemy.def.roarSeconds, this);
    const summon = phase.summon;
    if (summon && this.encounter) {
      const a = this.encounter.arena;
      for (let i = 0; i < summon.count; i++) {
        const angle = (i / summon.count) * Math.PI * 2 + this.rng();
        const x = Math.min(
          a.cx + a.hx - 1,
          Math.max(a.cx - a.hx + 1, enemy.position.x + Math.sin(angle) * summon.radius),
        );
        const z = Math.min(
          a.cz + a.hz - 1,
          Math.max(a.cz - a.hz + 1, enemy.position.z + Math.cos(angle) * summon.radius),
        );
        this.spawn(summon.archetype, x, z);
      }
    }
    this.herd?.onPhase(enemy.phaseIndex);
  }

  _announce(enemy) {
    const last = this._lastState.get(enemy.id);
    if (last === enemy.state) return;
    this._lastState.set(enemy.id, enemy.state);
    if (enemy.state === 'aim') {
      this.bus.emit(EV.ENEMY_TELEGRAPH, {
        id: enemy.id,
        kind: 'throw',
        weapon: enemy.throwKind,
        seconds: enemy.throwDef.windup,
      });
      return;
    }
    if (enemy.state === 'windup' || enemy.state === 'dashWindup') {
      const seconds =
        enemy.state === 'dashWindup' ? enemy.dashWindup - enemy.stateTime : enemy.attackDef.windup;
      this.bus.emit(EV.ENEMY_TELEGRAPH, {
        id: enemy.id,
        kind: enemy.state === 'dashWindup' ? 'dash' : 'strike',
        seconds,
        archetype: enemy.archetype,
      });
      return;
    }
    if (enemy.state === 'roar') this.bus.emit(EV.ENEMY_ROAR, { id: enemy.id, archetype: enemy.archetype });
  }

  _separate(feet, playerRadius) {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.state === 'defeated') continue;
      // Off the player (the player pushes enemies; enemies never block the player's capsule).
      if (a.kind !== 'wisp') {
        const dx = a.position.x - feet.x;
        const dz = a.position.z - feet.z;
        const d = Math.hypot(dx, dz);
        const min = a.radius + playerRadius + 0.05;
        if (d < min) a._step(((dx || 1e-3) / (d || 1)) * (min - d), ((dz || 0) / (d || 1)) * (min - d));
      }
      // Round the standing kerbau, not through them (a pounce is stopped by `obstacle` instead).
      if (this.herd && !a.airborne && a.state !== 'dash') this.herd.pushOut(a);
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.state === 'defeated') continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        const min = a.radius + b.radius + 0.25;
        if (d >= min || d < 1e-5) continue;
        const push = (min - d) / 2;
        a._step((-dx / d) * push, (-dz / d) * push);
        b._step((dx / d) * push, (dz / d) * push);
      }
    }
  }
}
