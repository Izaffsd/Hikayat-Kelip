import { EV } from '../core/events.js';
import { approachAngle } from '../player/Traversal.js';
import { attackCentre } from './hit.js';

const DEG = Math.PI / 180;
/** Presses that can queue the next move of a string. */
const PRESSES = ['strike', 'heavy'];

/**
 * Bayu's silat (TECHNICAL §6; GDD pillar "Silat that feels earned: read, step, parry, lock").
 *
 * Actions run on fixed ticks from data/combat/moves.json: strike chains (a press during a strike queues the next),
 * heavy (breaks guards), the counter after a perfect langkah (Buah Bayang opening), langkah (a directional step
 * with invulnerable frames; perfect when started within the window before impact → slow motion and an opening),
 * tangkis (guard; perfect when pressed within the window before impact → the attacker staggers; later → block with
 * chip damage), hit stun, the Semangat finisher, and the kuncian (the context button on a staggered Cursed villager
 * within reach: Bayu steps to the villager's side and locks the arm; the villager is freed at once, a boss loses a
 * share of its corruption). The buah (data/combat/buah.json, once learned) branch the move graph: a press while a
 * move, a langkah, the wau or the moment after a perfect tangkis runs starts the buah's move instead; Buah Angin is a
 * dive from the air onto a threat below. While an action runs, Traversal is in its `combat` state and this system
 * moves the character (lunges and steps never leave the ground; the dive is the one action in the air). Health
 * regenerates out of combat.
 */
export class CombatSystem {
  /**
   * @param {object} options
   * @param {import('../player/Traversal.js').Traversal} options.traversal
   * @param {import('../physics/CharacterController.js').CharacterController} options.character
   * @param {import('../core/Input.js').Input} options.input
   * @param {import('../core/Time.js').Time} options.time
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {object} options.data data/combat/moves.json
   * @param {{ has(move: string): boolean }} options.abilities
   * @param {import('../ai/EnemyDirector.js').EnemyDirector} options.director
   * @param {{ get(path: string): any }} options.settings
   * @param {object} [options.buah] data/combat/buah.json (none: no buah)
   */
  constructor({ traversal, character, input, time, bus, data, abilities, director, settings, buah = null }) {
    Object.assign(this, { traversal, input, time, bus, data, abilities, director, settings });
    this.cc = character;
    this.buah = buah ?? { windows: {}, buah: {}, moves: {}, dive: null };
    /** Every move by name: the strings in moves.json and the buah's moves. */
    this.moves = { ...data.player.moves, ...this.buah.moves };
    /** Buah branches by `<from>:<press>`. */
    this._branches = new Map();
    for (const [id, b] of Object.entries(this.buah.buah))
      this._branches.set(`${b.from}:${b.press}`, { id, ...b });
    /** @type {'idle'|'attack'|'finisher'|'dodge'|'guard'|'hit'|'kuncian'|'dive'} */
    this.state = 'idle';
    /** Ticks into the current action. */
    this.t = 0;
    this.moveName = '';
    this.move = null;
    this.health = data.health.max;
    /** Health never drops below this (1 = cannot be defeated: the prologue has no failure state, GDD). */
    this.minHealth = 0;
    this.semangat = 0;
    /** Lock-on target (an Enemy) or null; `hardLock` when chosen with the lock button. */
    this.target = null;
    this.hardLock = false;
    this._queued = null;
    /** Tick into the current move at which the queued move starts, and the buah it belongs to (or null). */
    this._queuedAt = 0;
    this._queuedBuah = null;
    this._hitIds = new Set();
    /** Who the last swing hit (a flowing buah turns to someone else). */
    this._lastHitIds = new Set();
    /** When the wau last closed, a langkah last ended and a perfect tangkis last landed (game seconds). */
    this._glideClosedAt = -1e9;
    this._dodgeEndedAt = -1e9;
    this._parryUntil = -1;
    this._prevTraversal = 'ground';
    /** The Buah Angin dive in progress: its velocity, its mark, whether a wall stopped it, the tick it landed. */
    this._dive = { vx: 0, vy: 0, vz: 0, target: null, walled: false, landedAt: 0 };
    this._aim = { x: 0, y: -1, z: 0 };
    this._dodge = { dirX: 0, dirZ: 0, start: -1e9, last: 0, origin: { x: 0, z: 0 } };
    this._guardStart = -1e9;
    this._recovering = 0;
    this._dodgeCooldown = 0;
    this._invulnerable = 0;
    this._sinceCombat = 999;
    this._counterUntil = -1;
    this._slowMoLeft = 0;
    this._knock = { x: 0, z: 0 };
    /** Seconds a net still holds Bayu. */
    this._snareLeft = 0;
    /** The kuncian in progress: the enemy held, where Bayu steps from and to. */
    this._kuncian = { enemy: null, fromX: 0, fromZ: 0, toX: 0, toZ: 0, stepped: 0 };
    this._feet = { x: 0, y: 0, z: 0 };
    this._centre = { x: 0, y: 0, z: 0 };
    this._impactFrom = { x: 0, z: 0 };
    /** Camera shake requests (trauma 0..1), read and cleared by the engine. */
    this.trauma = 0;
  }

  /** Whether any threat is near enough to count as a fight. */
  get inCombat() {
    return this.director.threats(this._currentFeet(), this.data.lockOn.combatRange) > 0;
  }

  /** The enemy a kuncian would take now (a staggered Cursed villager within reach), for the prompt; or null. */
  get kuncianTarget() {
    if (!this.abilities.has('kuncian') || this.state === 'kuncian' || this.state === 'hit') return null;
    if (this.traversal.state !== 'ground' && this.traversal.state !== 'combat') return null;
    return this.director.lockable(this._currentFeet(), this.data.kuncian.range);
  }

  /** Whether a Buah Angin dive has reached the ground (its landing strike plays). */
  get diveLanded() {
    return this.state === 'dive' && this._dive.landedAt > 0;
  }

  /** Whether the current dodge ticks are invulnerable. */
  get iFrames() {
    const l = this.data.langkah;
    return this.state === 'dodge' && this.t >= l.iFrom && this.t <= l.iTo;
  }

  /** Where the current langkah began, while it is invulnerable (enemy reach is judged from there). */
  get dodgeOrigin() {
    return this.iFrames ? this._dodge.origin : null;
  }

  /**
   * One fixed tick. Runs before Traversal: when it starts or continues an action it takes the character.
   * @param {number} dt
   * @param {{ x: number, z: number, magnitude: number }} intent
   */
  fixedUpdate(dt, intent) {
    const tvState = this.traversal.state;
    if (this._prevTraversal === 'glide' && tvState !== 'glide') this._glideClosedAt = this.time.gameTime;
    this._prevTraversal = tvState;
    this._updateLock(intent);
    this._regen(dt);
    if (this._snareLeft > 0) {
      this._snareLeft -= dt;
      if (this._snareLeft <= 0) this._freeOfNet();
    }
    if (this._invulnerable > 0) this._invulnerable--;
    if (this._dodgeCooldown > 0) this._dodgeCooldown--;
    switch (this.state) {
      case 'idle':
        if (!this._tryDive()) this._idle(intent);
        break;
      case 'attack':
        this._attackTick(dt, intent);
        break;
      case 'dive':
        this._diveTick(dt);
        break;
      case 'finisher':
        this._finisherTick();
        break;
      case 'dodge':
        this._dodgeTick(intent);
        break;
      case 'guard':
        this._guardTick();
        break;
      case 'hit':
        this._hitTick(dt);
        break;
      case 'kuncian':
        this._kuncianTick();
        break;
      default:
        break;
    }
  }

  /**
   * Real-time update (per rendered frame): slow motion runs on real seconds.
   * @param {number} realDt
   */
  frameUpdate(realDt) {
    if (this._slowMoLeft > 0) {
      this._slowMoLeft -= realDt;
      if (this._slowMoLeft <= 0) this.time.setScale('langkah', 1);
    }
    if (this._kuncianSlowMo > 0) {
      this._kuncianSlowMo -= realDt;
      if (this._kuncianSlowMo <= 0) this.time.setScale('kuncian', 1);
    }
  }

  /**
   * An enemy strike reaches Bayu (the director calls this once per strike).
   * @param {import('../ai/Enemy.js').Enemy} enemy
   * @returns {'perfectParry'|'block'|'perfectDodge'|'dodge'|'hit'|null}
   */
  receiveStrike(enemy) {
    const now = this.time.tick;
    const perfect = this._perfectTicks();
    if (this.state === 'dodge' && this.iFrames) {
      const isPerfect = now - this._dodge.start <= perfect;
      if (isPerfect) {
        const l = this.data.langkah;
        this.time.setScale('langkah', l.slowMoScale);
        this._slowMoLeft = l.slowMoSeconds;
        this._counterUntil = this.time.gameTime + l.counterSeconds;
        this._addSemangat(l.semangat);
      }
      this.bus.emit(EV.PLAYER_DODGE, { perfect: isPerfect });
      return isPerfect ? 'perfectDodge' : 'dodge';
    }
    if (this._invulnerable > 0) return null;
    const facingEnemy = this._facingDot(enemy.position) > 0;
    if (this.state === 'guard' && facingEnemy) {
      const g = this.data.tangkis;
      if (now - this._guardStart <= perfect) {
        this._parryUntil = this.time.gameTime + (this.buah.windows.afterParry ?? 0);
        this._addSemangat(g.semangat);
        this.time.hitStop(g.hitStop);
        this.trauma = Math.max(this.trauma, g.shake);
        this.bus.emit(EV.PLAYER_PARRY, { perfect: true });
        return 'perfectParry';
      }
      this._damage(enemy.strike.damage * g.chip, enemy.position, false);
      this._push(enemy.position, g.pushback);
      this.bus.emit(EV.PLAYER_PARRY, { perfect: false });
      return 'block';
    }
    this._damage(enemy.strike.damage, enemy.position, true);
    return 'hit';
  }

  /**
   * Something heavy runs into Bayu (a stampeding kerbau): a langkah's invulnerable step carries him through; otherwise
   * it knocks him down the way it was going (no tangkis stops a buffalo).
   * @param {{ x: number, z: number }} from
   * @param {number} damage
   * @param {number} dirX direction it was running
   * @param {number} dirZ
   * @returns {'dodge'|'hit'|null}
   */
  receiveImpact(from, damage, dirX, dirZ) {
    if (this.state === 'dodge' && this.iFrames) {
      this.bus.emit(EV.PLAYER_DODGE, { perfect: false });
      return 'dodge';
    }
    if (this._invulnerable > 0) return null;
    const feet = this._currentFeet();
    // Knocked along the run, whichever side of the kerbau he was on.
    this._impactFrom.x = feet.x - dirX;
    this._impactFrom.z = feet.z - dirZ;
    this._damage(damage, this._impactFrom, true);
    return 'hit';
  }

  /** Whether a net holds Bayu. */
  get snared() {
    return this._snareLeft > 0;
  }

  /**
   * A thrown net catches Bayu: he moves at `slow` of his speed for `seconds` (langkah presses shake it off sooner).
   * @param {number} seconds
   * @param {number} slow
   */
  snare(seconds, slow) {
    this._snareLeft = Math.max(this._snareLeft, seconds);
    this.traversal.speedScale = slow;
    this.bus.emit(EV.PLAYER_SNARED, { snared: true, seconds });
  }

  _freeOfNet() {
    this._snareLeft = 0;
    this.traversal.speedScale = 1;
    this.bus.emit(EV.PLAYER_SNARED, { snared: false, seconds: 0 });
  }

  /** Full health and empty actions (encounter restart, respawn). */
  reset() {
    this.health = this.data.health.max;
    this.state = 'idle';
    this.t = 0;
    this.target = null;
    this.hardLock = false;
    this._invulnerable = 0;
    this._slowMoLeft = 0;
    this.time.setScale('langkah', 1);
    this.time.setScale('kuncian', 1);
    this._kuncian.enemy = null;
    this._queued = null;
    this._parryUntil = -1;
    this._dodgeEndedAt = -1e9;
    if (this._snareLeft > 0) this._freeOfNet();
    this.bus.emit(EV.PLAYER_HEALTH, { health: this.health, max: this.data.health.max });
    this.bus.emit(EV.LOCK_CHANGED, { id: null });
  }

  // -------------------------------------------------------------------------------------------- starting actions

  _idle(intent) {
    if (this.traversal.state !== 'ground' || !this.cc.grounded) return;
    const input = this.input;
    const buffer = this.traversal._bufferTicks;
    const has = (move) => this.abilities.has(move);
    if (this._tryKuncian()) return;
    if (this._tryParryBuah(intent)) return;
    if (
      has('finisher') &&
      this.semangat >= this.data.semangat.finisherCost &&
      input.pressed('kelip') &&
      this.inCombat
    ) {
      input.consume('kelip');
      this._startFinisher('finisher', this.data.player.finisher);
      return;
    }
    // In a net, langkah shakes at it instead of stepping.
    if (this._snareLeft > 0 && input.pressedWithin('langkah', buffer)) {
      input.consume('langkah');
      this._snareLeft -= this.data.snare.shakeOff;
      this.bus.emit(EV.PLAYER_SNARED, { snared: true, seconds: Math.max(0, this._snareLeft), shake: true });
      if (this._snareLeft <= 0) this._freeOfNet();
      return;
    }
    // Langkah while sprinting out of a fight is the slide (Traversal); otherwise it is a step.
    const slideSpeed = this.traversal.tuning.slide.minSpeed;
    if (has('langkah') && this._dodgeCooldown === 0 && input.pressedWithin('langkah', buffer)) {
      if (this.inCombat || this.traversal.speed < slideSpeed || !this.abilities.has('slide')) {
        input.consume('langkah');
        this._startDodge(intent);
        return;
      }
    }
    if (has('tangkis') && input.pressedWithin('tangkis', buffer)) {
      input.consume('tangkis');
      this._startGuard();
      return;
    }
    if (has('strike') && input.pressedWithin('strike', buffer)) {
      input.consume('strike');
      const counter = has('counter') && this.time.gameTime <= this._counterUntil;
      this._startMove(counter ? 'counter' : 'strike_1', intent, true);
      return;
    }
    if (has('heavy') && input.pressedWithin('heavy', buffer)) {
      input.consume('heavy');
      // Just out of a langkah, the heavy may be a buah (Harimau's pounce).
      const pounce =
        this.time.gameTime - this._dodgeEndedAt <= (this.buah.windows.afterDodge ?? 0)
          ? this._branch('dodge', 'heavy')
          : null;
      if (pounce) this._startMove(pounce.move, intent, true, pounce.id);
      else this._startMove('heavy', intent, true);
    }
  }

  /**
   * The open buah branch for a press while `from` runs, if it is learned.
   * @param {string} from a move name, or 'glide' | 'dodge' | 'parry'
   * @param {string} press 'strike' | 'heavy' | 'kelip'
   * @returns {{ id: string, move: string, at?: number }|null}
   */
  _branch(from, press) {
    const b = this._branches.get(`${from}:${press}`);
    return b && this.abilities.has(`buah_${b.id}`) ? b : null;
  }

  /**
   * Just after a perfect tangkis: strike starts Buah Wan, the Kelip button Buah Kelip (with the Semangat it costs).
   * @param {{ x: number, z: number, magnitude: number }|null} intent
   * @returns {boolean}
   */
  _tryParryBuah(intent) {
    if (this.time.gameTime > this._parryUntil) return false;
    const buffer = this.traversal._bufferTicks;
    const strike = this._branch('parry', 'strike');
    if (strike && this.input.pressedWithin('strike', buffer)) {
      this.input.consume('strike');
      this._parryUntil = -1;
      this._startMove(strike.move, intent, true, strike.id);
      return true;
    }
    const burst = this._branch('parry', 'kelip');
    const def = burst ? this.moves[burst.move] : null;
    if (def && this.semangat >= def.cost && this.input.pressedWithin('kelip', buffer)) {
      this.input.consume('kelip');
      this._parryUntil = -1;
      this._startFinisher(burst.move, def, burst.id);
      return true;
    }
    return false;
  }

  _begin(state) {
    this.state = state;
    this.t = 0;
    this._sinceCombat = 0;
    const tv = this.traversal;
    tv.state = 'combat';
    tv.velocity.x = tv.velocity.y = tv.velocity.z = 0;
    tv.speed = 0;
  }

  _end() {
    this.state = 'idle';
    this.t = 0;
    this.move = null;
    this.moveName = '';
    const tv = this.traversal;
    tv.state = this.cc.grounded ? 'ground' : 'air';
  }

  _startMove(name, intent, snap, buahId = null) {
    const move = this.moves[name];
    this.move = move;
    this.moveName = name;
    this._queued = null;
    this._queuedBuah = null;
    const last = this._lastHitIds;
    this._lastHitIds = this._hitIds;
    this._hitIds = last;
    this._hitIds.clear();
    this._begin('attack');
    const turned = move.retarget ? this._retarget(move.retarget) : false;
    if (!turned) this._face(intent, snap ? Math.PI : 0);
    if (move.invulnerable) this._invulnerable = Math.max(this._invulnerable, move.invulnerable);
    if (name === 'counter') this._counterUntil = -1;
    const seconds = (move.startup + move.active + move.recovery) / 60;
    this.bus.emit(EV.PLAYER_ATTACK, { move: name, buah: buahId });
    if (buahId) this.bus.emit(EV.BUAH_USED, { id: buahId, move: name });
    this.bus.emit(EV.COMBAT_ACTION, { action: 'attack', move: name, clip: move.clip, seconds });
  }

  /**
   * A burst round Bayu that hits every enemy near: the Semangat finisher (all of the meter) or Buah Kelip (its cost).
   * @param {string} name
   * @param {object} f move data
   * @param {string|null} [buahId]
   */
  _startFinisher(name, f, buahId = null) {
    this.semangat = f.cost ? Math.max(0, this.semangat - f.cost) : 0;
    this.bus.emit(EV.SEMANGAT_CHANGED, { value: this.semangat, max: this.data.semangat.max });
    this.move = f;
    this.moveName = name;
    this._hitIds.clear();
    this._begin('finisher');
    this._invulnerable = f.startup + f.active + f.recovery;
    const seconds = (f.startup + f.active + f.recovery) / 60;
    this.bus.emit(EV.PLAYER_ATTACK, { move: name, buah: buahId });
    if (buahId) this.bus.emit(EV.BUAH_USED, { id: buahId, move: name });
    this.bus.emit(EV.COMBAT_ACTION, { action: 'finisher', move: name, clip: f.clip, seconds });
  }

  _startDodge(intent) {
    let dx = intent.x;
    let dz = intent.z;
    if (intent.magnitude < 0.2) {
      // No direction: step back from the target, or back from where Bayu faces.
      const facing = this.traversal.facing;
      dx = -Math.sin(facing);
      dz = -Math.cos(facing);
      if (this.target) {
        const p = this.target.position;
        const feet = this._currentFeet();
        const len = Math.hypot(feet.x - p.x, feet.z - p.z) || 1;
        dx = (feet.x - p.x) / len;
        dz = (feet.z - p.z) / len;
      }
    }
    this._dodge.dirX = dx;
    this._dodge.dirZ = dz;
    this._dodge.start = this.time.tick;
    this._dodge.last = 0;
    const feet = this._currentFeet();
    this._dodge.origin.x = feet.x;
    this._dodge.origin.z = feet.z;
    this._begin('dodge');
    if (!this.target) this.traversal.facing = Math.atan2(dx, dz);
    const l = this.data.langkah;
    this.bus.emit(EV.COMBAT_ACTION, {
      action: 'dodge',
      move: 'langkah',
      clip: l.clip,
      seconds: l.ticks / 60,
    });
  }

  _startGuard() {
    this._guardStart = this.time.tick;
    this._recovering = 0;
    this._begin('guard');
    this._face(null, Math.PI);
    const g = this.data.tangkis;
    this.bus.emit(EV.COMBAT_ACTION, {
      action: 'guard',
      move: 'tangkis',
      clip: g.clip,
      seconds: g.guardTicks / 60,
    });
  }

  // -------------------------------------------------------------------------------------------- running actions

  _attackTick(dt, intent) {
    const m = this.move;
    this.t++;
    // A stagger mid-combo: the kuncian cuts in once the swing has landed.
    if (this.t > m.startup + m.active && this._tryKuncian()) return;
    if (this.t > 2 && !m.auto) {
      for (const press of PRESSES) {
        if (!this.input.pressed(press)) continue;
        const b = this._branch(this.moveName, press);
        const next = b ? b.move : press === 'strike' ? m.next : m.heavyNext;
        if (!next) continue;
        this.input.consume(press);
        this._queued = next;
        this._queuedBuah = b?.id ?? null;
        this._queuedAt = b ? (b.at ?? (m.comboFrom || m.startup + m.active + 2)) : m.comboFrom;
        break;
      }
    }
    // A buah that flows on by itself (Buah Wan).
    if (m.auto && m.next && !this._queued) {
      this._queued = m.next;
      this._queuedAt = m.comboFrom;
    }
    if (m.rehit?.includes(this.t)) this._hitIds.clear();
    if (this.t <= m.startup) this._face(intent, this.data.lockOn.turnDeg * DEG * dt);
    if (this.t <= m.lungeTicks) this._lunge(m.lunge * dt);
    if (this.t > m.startup && this.t <= m.startup + m.active) this._swing(m, m.shape.radius, m.shape);
    if (this._queued && this._queuedAt && this.t >= this._queuedAt) {
      this._startMove(this._queued, intent, false, this._queuedBuah);
      return;
    }
    if (this.t >= m.startup + m.active + m.recovery) this._end();
  }

  _finisherTick() {
    const f = this.move;
    this.t++;
    if (this.t > f.startup && this.t <= f.startup + f.active) {
      const feet = this._currentFeet();
      this._centre.x = feet.x;
      this._centre.y = feet.y + 1;
      this._centre.z = feet.z;
      const hits = this.director.hitEnemies(this._centre, f.radius, f, this._hitIds, feet);
      if (hits && this.t === f.startup + 1) {
        this.time.hitStop(f.hitStop);
        this.trauma = Math.max(this.trauma, f.shake);
      }
    }
    if (this.t >= f.startup + f.active + f.recovery) this._end();
  }

  _dodgeTick(intent) {
    const l = this.data.langkah;
    this.t++;
    // Late in the step, heavy pounces out of it (Buah Harimau).
    const pounce =
      this.t >= (this.buah.windows.dodgeCancel ?? Infinity) ? this._branch('dodge', 'heavy') : null;
    if (pounce && this.input.pressed('heavy')) {
      this.input.consume('heavy');
      this._dodgeCooldown = l.cooldown;
      this._startMove(pounce.move, intent, true, pounce.id);
      return;
    }
    const u = Math.min(1, this.t / l.ticks);
    const eased = 1 - (1 - u) ** 2.4;
    const step = (eased - this._dodge.last) * l.distance;
    this._dodge.last = eased;
    this._moveSafely(this._dodge.dirX * step, this._dodge.dirZ * step);
    if (this.target) this._face(null, Math.PI);
    if (this.t >= l.ticks) {
      this._dodgeCooldown = l.cooldown;
      this._dodgeEndedAt = this.time.gameTime;
      this._end();
    }
  }

  _guardTick() {
    const g = this.data.tangkis;
    this.t++;
    // Straight from a perfect tangkis into the lock, or into a buah.
    if (this._tryKuncian()) return;
    if (this._tryParryBuah(null)) return;
    if (this.target) this._face(null, Math.PI);
    if (this._recovering > 0) {
      if (--this._recovering === 0) this._end();
      return;
    }
    if (this.t >= g.guardTicks && !this.input.held('tangkis')) this._recovering = g.recovery;
  }

  _hitTick(dt) {
    this.t++;
    const k = this._knock;
    this._moveSafely(k.x * dt, k.z * dt);
    const decay = Math.exp(-10 * dt);
    k.x *= decay;
    k.z *= decay;
    if (this.t >= this.data.health.hitStunTicks) this._end();
  }

  /**
   * The context button with a lockable enemy in reach starts the kuncian.
   * @returns {boolean}
   */
  _tryKuncian() {
    if (!this.abilities.has('kuncian')) return false;
    if (!this.input.pressedWithin('context', this.traversal._bufferTicks)) return false;
    const enemy = this.director.lockable(this._currentFeet(), this.data.kuncian.range);
    if (!enemy) return false;
    this.input.consume('context');
    this._startKuncian(enemy);
    return true;
  }

  /**
   * Takes the arm: the villager turns its right side to Bayu and kneels; Bayu steps to stand off that side, facing it.
   * @param {import('../ai/Enemy.js').Enemy} enemy
   */
  _startKuncian(enemy) {
    const k = this.data.kuncian;
    const feet = this._currentFeet();
    const p = enemy.position;
    let dx = feet.x - p.x;
    let dz = feet.z - p.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) {
      dx = Math.sin(this.traversal.facing + Math.PI);
      dz = Math.cos(this.traversal.facing + Math.PI);
    } else {
      dx /= len;
      dz /= len;
    }
    const lock = this._kuncian;
    lock.enemy = enemy;
    lock.fromX = feet.x;
    lock.fromZ = feet.z;
    lock.toX = p.x + dx * k.standOff;
    lock.toZ = p.z + dz * k.standOff;
    lock.stepped = 0;
    this._begin('kuncian');
    this._invulnerable = k.approachTicks + k.lockTicks + k.releaseTicks + 1;
    this.traversal.facing = Math.atan2(-dx, -dz);
    // A character's right is (−cos ψ, sin ψ): the villager's right side faces Bayu.
    this.director.lock(enemy, Math.atan2(dz, -dx));
    const seconds = (k.approachTicks + k.lockTicks + k.releaseTicks) / 60;
    this.bus.emit(EV.COMBAT_ACTION, { action: 'kuncian', move: 'kuncian', clip: k.clip, seconds });
  }

  _kuncianTick() {
    const k = this.data.kuncian;
    const lock = this._kuncian;
    this.t++;
    if (this.t <= k.approachTicks) {
      const u = this.t / k.approachTicks;
      const eased = 1 - (1 - u) ** 2;
      const x = lock.fromX + (lock.toX - lock.fromX) * eased;
      const z = lock.fromZ + (lock.toZ - lock.fromZ) * eased;
      const feet = this._currentFeet();
      this._moveSafely(x - feet.x, z - feet.z);
    }
    if (this.t === k.approachTicks) {
      // The lock lands: a beat of stillness and slow time.
      this.time.hitStop(k.hitStop);
      this.trauma = Math.max(this.trauma, k.shake);
      this.time.setScale('kuncian', k.slowMoScale);
      this._kuncianSlowMo = k.slowMoSeconds;
      this._addSemangat(k.semangat);
    }
    if (this.t === k.approachTicks + k.lockTicks && lock.enemy) {
      this.director.releaseLock(lock.enemy, k.bossDamage);
      lock.enemy = null;
    }
    if (this.t >= k.approachTicks + k.lockTicks + k.releaseTicks) this._end();
  }

  // -------------------------------------------------------------------------------------------- Buah Angin

  /**
   * On the wau, or just after it closes, with air below: strike dives (Buah Angin).
   * @returns {boolean}
   */
  _tryDive() {
    const d = this.buah.dive;
    const b = d ? this._branch('glide', 'strike') : null;
    if (!b) return false;
    const tv = this.traversal;
    const gliding = tv.state === 'glide';
    const afterGlide =
      tv.state === 'air' && this.time.gameTime - this._glideClosedAt <= (this.buah.windows.afterGlide ?? 0);
    if (!gliding && !afterGlide) return false;
    if (!this.input.pressedWithin('strike', tv._bufferTicks)) return false;
    const feet = this._currentFeet();
    if (tv.probe && tv.probe.groundBelow(feet, d.minHeight) < d.minHeight) return false;
    this.input.consume('strike');
    this._startDive(b.id, gliding);
    return true;
  }

  /**
   * Folds the wau and swoops on the threat nearest the facing below (or forward and down): the dive keeps the glide's
   * momentum and steers toward its mark, so it arcs over the terraces between and comes down steeply at the end.
   * @param {string} id the buah
   * @param {boolean} gliding
   */
  _startDive(id, gliding) {
    const d = this.buah.dive;
    const feet = this._currentFeet();
    const dive = this._dive;
    dive.target = this._diveTarget(feet);
    dive.walled = false;
    dive.landedAt = 0;
    const v = this.traversal.velocity;
    dive.vx = v.x;
    dive.vz = v.z;
    dive.vy = Math.min(v.y, -d.kick);
    this.move = d;
    this.moveName = 'angin';
    this._hitIds.clear();
    this._begin('dive');
    if (gliding) this.bus.emit(EV.PLAYER_GLIDE, { open: false });
    this._invulnerable = d.maxTicks + d.recovery;
    this.bus.emit(EV.PLAYER_ATTACK, { move: 'angin', buah: id });
    this.bus.emit(EV.BUAH_USED, { id, move: 'angin' });
    this.bus.emit(EV.PLAYER_DIVE, { stage: 'start', target: dive.target?.id ?? null });
    this.bus.emit(EV.COMBAT_ACTION, {
      action: 'dive',
      move: 'angin',
      clip: d.clip,
      seconds: d.maxTicks / 60,
    });
  }

  /**
   * Where the dive is heading now (feet), into `_aim`: just short of a threat on the ground (the landing ring takes
   * it), or straight through one in the air (the body passes its centre) on down to the ground; with none, forward and
   * down.
   */
  _diveAim(feet) {
    const d = this.buah.dive;
    const dive = this._dive;
    const aim = this._aim;
    const target = dive.target;
    if (target && target.hittable) {
      const p = target.position;
      const tx = p.x - feet.x;
      const tz = p.z - feet.z;
      const h = Math.hypot(tx, tz) || 1;
      const flying = target.hover > 0.3;
      const reach = flying ? h : Math.max(0, h - (target.radius + this.cc.radius + 0.2));
      aim.x = (tx / h) * reach;
      aim.z = (tz / h) * reach;
      aim.y = (flying ? p.y - 0.9 : p.y - target.hover) - feet.y;
    } else {
      const facing = this.traversal.facing;
      aim.x = Math.sin(facing);
      aim.z = Math.cos(facing);
      aim.y = -Math.tan(d.pitchDeg * DEG);
    }
    // Never flatter than the minimum pitch: a dive always comes down.
    const flat = Math.hypot(aim.x, aim.z);
    const steepest = -flat * Math.tan(d.minPitchDeg * DEG);
    if (aim.y > steepest) aim.y = steepest;
    if (flat < 1e-3 && aim.y > -1e-3) aim.y = -1;
    const len = Math.hypot(aim.x, aim.y, aim.z);
    aim.x /= len;
    aim.y /= len;
    aim.z /= len;
  }

  _diveTick(dt) {
    const d = this.buah.dive;
    const dive = this._dive;
    // A hazard took Bayu mid-dive (Traversal is respawning him): the dive is over.
    if (this.traversal.state !== 'combat') {
      this.state = 'idle';
      this.t = 0;
      this.move = null;
      this.moveName = '';
      return;
    }
    this.t++;
    if (dive.landedAt) {
      if (this.t - dive.landedAt >= d.recovery) this._end();
      return;
    }
    let feet = this._currentFeet();
    if (!dive.walled) {
      // Steer the velocity toward the mark at a speed that builds over the dive (a pursuit curve).
      this._diveAim(feet);
      const speed = d.speed * Math.min(1, 0.6 + (0.4 * this.t) / d.rampTicks);
      const k = Math.min(1, d.steer * dt);
      dive.vx += (this._aim.x * speed - dive.vx) * k;
      dive.vy += (this._aim.y * speed - dive.vy) * k;
      dive.vz += (this._aim.z * speed - dive.vz) * k;
      dive.vy = Math.min(dive.vy, -d.kick);
      const flat = Math.hypot(dive.vx, dive.vz);
      if (flat > 0.5) this.traversal.facing = Math.atan2(dive.vx, dive.vz);
    }
    const moved = this.cc.move(dive.vx * dt, dive.vy * dt, dive.vz * dt);
    feet = this._currentFeet();
    this._centre.x = feet.x;
    this._centre.y = feet.y + 0.9;
    this._centre.z = feet.z;
    if (this.director.hitEnemies(this._centre, d.air.radius, d.air, this._hitIds, feet)) {
      this.time.hitStop(d.air.hitStop);
      this.trauma = Math.max(this.trauma, d.air.shake);
    }
    if (this.cc.grounded) {
      this._diveImpact(feet);
      return;
    }
    const wanted = Math.hypot(dive.vx, dive.vz) * dt;
    if (this.cc.hitWall && wanted > 1e-3 && Math.hypot(moved.x, moved.z) < wanted * 0.5) {
      // Against a bank or a wall: drop straight down the rest of the way.
      dive.walled = true;
      dive.vx = 0;
      dive.vz = 0;
      dive.vy = -d.speed;
    }
    if (this.t >= d.maxTicks) {
      // Never reached the ground: fall on from here.
      const v = this.traversal.velocity;
      v.x = dive.vx * 0.4;
      v.y = dive.vy * 0.4;
      v.z = dive.vz * 0.4;
      this._end();
    }
  }

  /** The landing: a ring round the feet hits every enemy near, with weight. */
  _diveImpact(feet) {
    const d = this.buah.dive;
    const impact = d.impact;
    this._dive.landedAt = this.t;
    this._centre.x = feet.x;
    this._centre.y = feet.y + impact.height;
    this._centre.z = feet.z;
    this._lastHitIds.clear();
    const hits = this.director.hitEnemies(this._centre, impact.radius, impact, this._lastHitIds, feet);
    this.time.hitStop(impact.hitStop);
    this.trauma = Math.max(this.trauma, impact.shake);
    if (hits) this._addSemangat(d.semangat + this.data.semangat.perHit * hits);
    this.bus.emit(EV.PLAYER_DIVE, { stage: 'land', hits, x: feet.x, y: feet.y, z: feet.z });
    this.bus.emit(EV.COMBAT_ACTION, {
      action: 'impact',
      move: 'angin',
      clip: d.impactClip,
      startAt: d.impactStartAt,
      seconds: d.recovery / 60,
    });
  }

  /**
   * The threat a dive takes: nearest the facing within the cone and range, below Bayu (or barely above).
   * @param {{ x: number, y: number, z: number }} feet
   * @returns {import('../ai/Enemy.js').Enemy|null}
   */
  _diveTarget(feet) {
    const d = this.buah.dive;
    const facing = this.traversal.facing;
    const cosMax = Math.cos(d.coneDeg * DEG);
    let best = null;
    let bestScore = Infinity;
    for (const enemy of this.director.enemies) {
      if (!enemy.hittable) continue;
      const p = enemy.position;
      if (p.y - feet.y > d.above) continue;
      const dx = p.x - feet.x;
      const dz = p.z - feet.z;
      const dist = Math.hypot(dx, dz);
      if (dist > d.range) continue;
      const cos = dist > 1e-3 ? (dx * Math.sin(facing) + dz * Math.cos(facing)) / dist : 1;
      if (cos < cosMax) continue;
      const score = (1 - cos) * 6 + dist;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  /**
   * A flowing buah turns to the nearest threat within `range` that the last swing did not hit (or the nearest).
   * @param {number} range m
   * @returns {boolean} whether it turned
   */
  _retarget(range) {
    const feet = this._currentFeet();
    let nearest = null;
    let nearestDist = range;
    let fresh = null;
    let freshDist = range;
    for (const enemy of this.director.enemies) {
      if (!enemy.hittable) continue;
      const dist = Math.hypot(enemy.position.x - feet.x, enemy.position.z - feet.z);
      if (dist <= nearestDist) {
        nearest = enemy;
        nearestDist = dist;
      }
      if (dist <= freshDist && !this._lastHitIds.has(enemy.id)) {
        fresh = enemy;
        freshDist = dist;
      }
    }
    const best = fresh ?? nearest;
    if (!best) return false;
    this.target = best;
    this.traversal.facing = Math.atan2(best.position.x - feet.x, best.position.z - feet.z);
    return true;
  }

  /**
   * Tests the move's attack sphere against the enemies and applies the feel on contact.
   * @param {object} m move data
   * @param {number} radius
   * @param {{ forward: number, height: number }} shape
   */
  _swing(m, radius, shape) {
    const feet = this._currentFeet();
    attackCentre(feet, this.traversal.facing, shape, this._centre);
    const hits = this.director.hitEnemies(this._centre, radius, m, this._hitIds, feet);
    if (!hits) return;
    this.time.hitStop(m.hitStop);
    this.trauma = Math.max(this.trauma, m.shake);
    this._addSemangat(this.data.semangat.perHit * hits);
  }

  // -------------------------------------------------------------------------------------------- movement helpers

  /** Turns toward the lock target (in magnet range) or the stick, by at most `maxStep` radians. */
  _face(intent, maxStep) {
    const tv = this.traversal;
    let yaw = null;
    const feet = this._currentFeet();
    if (this.target) {
      const p = this.target.position;
      const d = Math.hypot(p.x - feet.x, p.z - feet.z);
      if (d <= this.data.lockOn.magnetRange || this.hardLock) yaw = Math.atan2(p.x - feet.x, p.z - feet.z);
    }
    if (yaw === null && intent && intent.magnitude > 0.2) yaw = Math.atan2(intent.x, intent.z);
    if (yaw !== null) tv.facing = approachAngle(tv.facing, yaw, maxStep);
  }

  /** Lunges along the facing, stopping short of the target. */
  _lunge(distance) {
    let d = distance;
    if (this.target) {
      const feet = this._currentFeet();
      const p = this.target.position;
      const gap = Math.hypot(p.x - feet.x, p.z - feet.z) - (this.cc.radius + this.target.radius + 0.1);
      d = Math.max(0, Math.min(d, gap));
    }
    const facing = this.traversal.facing;
    this._moveSafely(Math.sin(facing) * d, Math.cos(facing) * d);
  }

  /** Moves on the ground, refusing steps that would leave it (no dodging off the jetty). */
  _moveSafely(dx, dz) {
    const feet = this._currentFeet();
    const probe = this.traversal.probe;
    if (probe && (dx || dz)) {
      const len = Math.hypot(dx, dz);
      const ahead = this.cc.radius * 0.8 + len;
      const ground = probe.groundAt(
        feet.x + (dx / len) * ahead,
        feet.y + 0.4,
        feet.z + (dz / len) * ahead,
        1.0,
      );
      if (Number.isNaN(ground) || feet.y - ground > 0.45) return;
    }
    this.cc.move(dx, 0, dz);
  }

  _push(from, distance) {
    const feet = this._currentFeet();
    const dx = feet.x - from.x;
    const dz = feet.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    this._moveSafely((dx / len) * distance * 0.25, (dz / len) * distance * 0.25);
  }

  _damage(amount, from, stun) {
    const h = this.data.health;
    // A story can keep Bayu (or young Wan) from being defeated: hits still land, health never empties.
    this.health = Math.max(this.minHealth, this.health - amount);
    this._sinceCombat = 0;
    this._invulnerable = h.invulnerableTicks;
    this.bus.emit(EV.PLAYER_HIT, { damage: amount, health: this.health });
    this.bus.emit(EV.PLAYER_HEALTH, { health: this.health, max: h.max });
    this.trauma = Math.max(this.trauma, 0.3);
    if (this.health <= 0) {
      this.bus.emit(EV.PLAYER_DEFEATED, {});
      return;
    }
    if (!stun || (this.traversal.state !== 'ground' && this.traversal.state !== 'combat')) return;
    const feet = this._currentFeet();
    const dx = feet.x - from.x;
    const dz = feet.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    this._knock.x = (dx / len) * h.knockback * 4;
    this._knock.z = (dz / len) * h.knockback * 4;
    this._begin('hit');
    this.bus.emit(EV.COMBAT_ACTION, {
      action: 'hit',
      move: 'hit',
      clip: 'hit_chest',
      seconds: h.hitStunTicks / 60,
    });
  }

  // -------------------------------------------------------------------------------------------- lock-on, meters

  _updateLock(intent) {
    const lock = this.data.lockOn;
    const feet = this._currentFeet();
    const previous = this.target;
    if (this.input.pressed('lockon')) {
      this.input.consume('lockon');
      if (this.hardLock) {
        this.hardLock = false;
        this.target = null;
      } else {
        const pick = this.director.pick(feet, this.traversal.facing, lock.range, Math.PI);
        if (pick) {
          this.target = pick;
          this.hardLock = true;
        }
      }
    }
    const t = this.target;
    if (t && (t.state === 'defeated' || !this.director.enemies.includes(t))) {
      this.target = null;
      this.hardLock = false;
    } else if (t && Math.hypot(t.position.x - feet.x, t.position.z - feet.z) > lock.range * 1.3) {
      this.target = null;
      this.hardLock = false;
    }
    if (!this.hardLock) {
      // Soft lock: the threat nearest the stick (or facing); touch assist: the nearest threat anywhere.
      const auto = this._autoLock();
      const yaw = intent.magnitude > 0.2 ? Math.atan2(intent.x, intent.z) : this.traversal.facing;
      this.target = this.director.pick(feet, yaw, lock.range, auto ? Math.PI : lock.softAngleDeg * DEG);
    }
    if (this.target !== previous) this.bus.emit(EV.LOCK_CHANGED, { id: this.target?.id ?? null });
  }

  _autoLock() {
    const setting = this.settings?.get('assists.autoLockOn');
    if (setting === 'auto') return this.input.device === 'touch';
    return setting === true;
  }

  _regen(dt) {
    const h = this.data.health;
    if (this.state !== 'idle' || this.inCombat) {
      this._sinceCombat = 0;
      return;
    }
    this._sinceCombat += dt;
    if (this._sinceCombat < h.regenDelay || this.health >= h.max) return;
    this.health = Math.min(h.max, this.health + h.regenRate * dt);
    this.bus.emit(EV.PLAYER_HEALTH, { health: this.health, max: h.max });
  }

  _addSemangat(amount) {
    const max = this.data.semangat.max;
    const value = Math.min(max, this.semangat + amount);
    if (value === this.semangat) return;
    this.semangat = value;
    this.bus.emit(EV.SEMANGAT_CHANGED, { value, max });
  }

  _perfectTicks() {
    const d = this.data;
    const difficulty = this.settings?.get('assists.difficulty') ?? 'normal';
    let seconds = d.perfectSeconds[difficulty] ?? d.perfectSeconds.normal;
    if (this.input.device === 'touch') seconds += d.touchBonusSeconds;
    const wider = this.settings?.get('assists.widerParry');
    if (wider === true || (wider === 'auto' && this.input.device === 'touch'))
      seconds += d.widerParryBonusSeconds;
    return Math.round(seconds * 60);
  }

  _facingDot(p) {
    const feet = this._currentFeet();
    const dx = p.x - feet.x;
    const dz = p.z - feet.z;
    const len = Math.hypot(dx, dz) || 1;
    const f = this.traversal.facing;
    return (dx * Math.sin(f) + dz * Math.cos(f)) / len;
  }

  _currentFeet() {
    this._feet.x = this.cc.position.x;
    this._feet.y = this.cc.feetY;
    this._feet.z = this.cc.position.z;
    return this._feet;
  }
}
