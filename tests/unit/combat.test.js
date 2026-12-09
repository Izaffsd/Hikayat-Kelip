import { afterEach, describe, expect, it } from 'vitest';
import { EnemyDirector } from '../../src/ai/EnemyDirector.js';
import { HerdColliders } from '../../src/physics/HerdColliders.js';
import { CombatSystem } from '../../src/combat/CombatSystem.js';
import { EventBus } from '../../src/core/EventBus.js';
import { EV } from '../../src/core/events.js';
import { Input } from '../../src/core/Input.js';
import { Time } from '../../src/core/Time.js';
import buahData from '../../src/data/combat/buah.json';
import archetypes from '../../src/data/combat/enemies.json';
import moves from '../../src/data/combat/moves.json';
import bindings from '../../src/data/input/bindings.json';
import tuning from '../../src/data/tuning/player.json';
import { CharacterController } from '../../src/physics/CharacterController.js';
import { PhysicsWorld } from '../../src/physics/PhysicsWorld.js';
import { Traversal } from '../../src/player/Traversal.js';

/**
 * Combat lab: real physics, Traversal, Input and CombatSystem with the EnemyDirector, ticked like the engine.
 * Test archetypes strike at known ticks so the perfect windows can be checked to the tick.
 */

const FLOOR = { c: [0, -0.5, 0], h: [30, 0.5, 30] };
const ARENA = { cx: 0, cz: 0, hx: 12, hz: 12, y: 0 };
const RECORDED = Object.values(EV).filter(
  (type) =>
    type.startsWith('player:') ||
    type.startsWith('enemy:') ||
    type.startsWith('combat:') ||
    type.startsWith('encounter:'),
);

/** A cursed fighter that winds up as soon as it reaches its orbit and then waits a long time. */
const STRIKER = {
  kind: 'cursed',
  corruption: 999,
  radius: 0.4,
  height: 1.7,
  speed: 2,
  orbit: 1.5,
  poiseMax: 0,
  attack: { windup: 0.5, active: 0.2, recover: 3, damage: 20, reach: 1.9, lunge: 0, cooldown: [0, 0] },
  hitStunSeconds: 0.3,
  staggerSeconds: 1.2,
  freeSeconds: 1,
};
/** Stands still and never attacks. */
const DUMMY = { ...STRIKER, corruption: 30, attack: { ...STRIKER.attack, cooldown: [999, 999] } };

const labs = [];
afterEach(() => {
  while (labs.length) labs.pop().physics.dispose();
});

async function makeLab({
  boxes = [FLOOR],
  spawn = [0, 0.05, 0],
  settings = {},
  abilities = null,
  tokens = 2,
  buah = false,
} = {}) {
  const physics = await PhysicsWorld.create();
  for (const box of boxes) {
    physics.addStaticBox(
      { x: box.c[0], y: box.c[1], z: box.c[2] },
      { x: box.h[0], y: box.h[1], z: box.h[2] },
    );
  }
  const time = new Time(60);
  const bus = new EventBus();
  const input = new Input({ bus, bindings });
  const cc = new CharacterController(physics, tuning, { x: spawn[0], y: spawn[1], z: spawn[2] });
  const all = { has: () => true };
  const traversal = new Traversal({
    character: cc,
    tuning,
    input,
    time,
    bus,
    physics,
    abilities: abilities ?? all,
  });
  const director = new EnemyDirector({
    bus,
    archetypes: { ...archetypes, striker: STRIKER, dummy: DUMMY },
    tokens,
  });
  const herdColliders = new HerdColliders(physics);
  const store = {
    'assists.difficulty': 'normal',
    'assists.widerParry': false,
    'assists.autoLockOn': false,
    ...settings,
  };
  const combat = new CombatSystem({
    traversal,
    character: cc,
    input,
    time,
    bus,
    data: moves,
    abilities: abilities ?? all,
    director,
    settings: { get: (path) => store[path] },
    buah: buah ? buahData : null,
  });
  const events = [];
  for (const type of RECORDED) bus.on(type, (payload) => events.push({ type, tick: time.tick, ...payload }));
  const intent = { x: 0, z: 0, magnitude: 0, sprintHeld: false };
  const player = {
    get feet() {
      return { x: cc.position.x, y: cc.feetY, z: cc.position.z };
    },
    get dodgeOrigin() {
      return combat.dodgeOrigin;
    },
    radius: cc.radius,
    receiveStrike: (enemy) => combat.receiveStrike(enemy),
    snare: (seconds, slow) => combat.snare(seconds, slow),
    receiveImpact: (from, damage, dirX, dirZ) => combat.receiveImpact(from, damage, dirX, dirZ),
  };
  const lab = {
    physics,
    cc,
    time,
    traversal,
    combat,
    director,
    events,
    stick(x, z) {
      const len = Math.hypot(x, z);
      intent.x = len ? x / len : 0;
      intent.z = len ? z / len : 0;
      intent.magnitude = Math.min(1, len);
    },
    press(action) {
      input.setVirtualButton(action, true);
      lab.tick(1);
      input.setVirtualButton(action, false);
    },
    hold(action, down) {
      input.setVirtualButton(action, down);
    },
    tick(n = 1, each) {
      for (let i = 0; i < n; i++) {
        time.tick++;
        time.gameTime += time.fixedDt;
        input.beginTick(time.tick);
        combat.fixedUpdate(time.fixedDt, intent);
        traversal.fixedUpdate(time.fixedDt, intent);
        physics.step(time.fixedDt);
        director.fixedUpdate(time.fixedDt, player);
        herdColliders.sync(director.herd);
        bus.flush();
        each?.();
      }
    },
    until(predicate, max = 600) {
      for (let i = 0; i < max && !predicate(); i++) lab.tick();
      return predicate();
    },
    count(type, match = {}) {
      return events.filter((e) => e.type === type && Object.entries(match).every(([k, v]) => e[k] === v))
        .length;
    },
    last(type) {
      return events.filter((e) => e.type === type).at(-1);
    },
  };
  labs.push(lab);
  lab.tick(15);
  events.length = 0;
  return lab;
}

/** Starts an encounter with one enemy of `archetype` 1.5 m in front (+Z) and returns it. */
function face(lab, archetype, distance = 1.5) {
  lab.director.start({ id: 'test', arena: ARENA, spawns: [{ archetype, x: 0, z: distance }] });
  lab.traversal.facing = 0;
  return lab.director.enemies[0];
}

/** Waits for the enemy's wind-up and returns the tick its strike lands (first active tick). */
function impactTick(lab) {
  expect(lab.until(() => lab.count(EV.ENEMY_TELEGRAPH) > 0, 240)).toBe(true);
  const telegraph = lab.last(EV.ENEMY_TELEGRAPH);
  return telegraph.tick + Math.round(telegraph.seconds * 60);
}

describe('strikes', () => {
  it('chains three strikes when each is pressed during the previous one', async () => {
    const lab = await makeLab();
    lab.press('strike');
    lab.tick(8);
    lab.press('strike');
    lab.tick(8);
    lab.press('strike');
    lab.tick(60);
    const order = lab.events.filter((e) => e.type === EV.PLAYER_ATTACK).map((e) => e.move);
    expect(order).toEqual(['strike_1', 'strike_2', 'strike_3']);
    expect(lab.combat.state).toBe('idle');
    expect(lab.traversal.state).toBe('ground');
  });

  it('hits an enemy in front once per swing, with hit-stop and Semangat', async () => {
    const lab = await makeLab();
    const dummy = face(lab, 'dummy');
    lab.tick(50);
    lab.press('strike');
    lab.until(() => lab.count(EV.ENEMY_HIT) > 0, 30);
    expect(lab.count(EV.ENEMY_HIT)).toBe(1);
    expect(lab.time.hitStopRemaining).toBeGreaterThan(0);
    lab.tick(30);
    expect(lab.count(EV.ENEMY_HIT)).toBe(1);
    expect(dummy.vitality).toBe(DUMMY.corruption - moves.player.moves.strike_1.damage);
    expect(lab.combat.semangat).toBeGreaterThan(0);
  });
});

describe('tangkis (parry)', () => {
  it('a press within the perfect window before impact staggers the attacker', async () => {
    const lab = await makeLab();
    const striker = face(lab, 'striker');
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick - 5 - 1);
    lab.press('tangkis');
    lab.tick(12);
    expect(lab.count(EV.PLAYER_PARRY, { perfect: true })).toBe(1);
    expect(striker.state).toBe('stagger');
    expect(lab.combat.health).toBe(moves.health.max);
  });

  it('a press earlier than the window only blocks (chip damage)', async () => {
    const lab = await makeLab();
    const striker = face(lab, 'striker');
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick - 18 - 1);
    lab.press('tangkis');
    lab.hold('tangkis', true);
    lab.tick(24);
    lab.hold('tangkis', false);
    expect(lab.count(EV.PLAYER_PARRY, { perfect: false })).toBe(1);
    expect(striker.state).not.toBe('stagger');
    expect(lab.combat.health).toBe(moves.health.max - STRIKER.attack.damage * moves.tangkis.chip);
  });

  it('the touch assist widens the perfect window', async () => {
    const lab = await makeLab({ settings: { 'assists.widerParry': true } });
    face(lab, 'striker');
    const impact = impactTick(lab);
    // 0.15 s + 0.08 s ≈ 14 ticks: 12 ticks early is still perfect with the assist.
    lab.tick(impact - lab.time.tick - 12 - 1);
    lab.press('tangkis');
    lab.tick(20);
    expect(lab.count(EV.PLAYER_PARRY, { perfect: true })).toBe(1);
  });
});

describe('langkah (dodge)', () => {
  it('a perfect step slows time and opens the counter', async () => {
    const lab = await makeLab();
    face(lab, 'striker');
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick - 4 - 1);
    lab.stick(1, 0);
    lab.press('langkah');
    lab.stick(0, 0);
    lab.tick(8);
    expect(lab.count(EV.PLAYER_DODGE, { perfect: true })).toBe(1);
    expect(lab.time.scale).toBeCloseTo(moves.langkah.slowMoScale, 5);
    expect(lab.combat.health).toBe(moves.health.max);
    lab.until(() => lab.combat.state === 'idle', 30);
    lab.press('strike');
    expect(lab.last(EV.PLAYER_ATTACK).move).toBe('counter');
    lab.combat.frameUpdate(1);
    expect(lab.time.scale).toBe(1);
  });

  it('without a defence the strike connects: damage and hit stun', async () => {
    const lab = await makeLab();
    face(lab, 'striker');
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick + 6);
    expect(lab.count(EV.PLAYER_HIT)).toBe(1);
    expect(lab.combat.health).toBe(moves.health.max - STRIKER.attack.damage);
    expect(lab.combat.state === 'hit' || lab.combat.state === 'idle').toBe(true);
  });

  it('with minHealth 1 (the prologue) a hit lands but never defeats', async () => {
    const lab = await makeLab();
    lab.combat.minHealth = 1;
    lab.combat.health = 2;
    face(lab, 'striker');
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick + 6);
    expect(lab.count(EV.PLAYER_HIT)).toBe(1);
    expect(lab.combat.health).toBe(1);
    expect(lab.count(EV.PLAYER_DEFEATED)).toBe(0);
  });

  it('never steps off the edge of a narrow deck', async () => {
    const deck = { c: [0, -0.5, 0], h: [1.2, 0.5, 6] }; // 2.4 m wide
    const lab = await makeLab({ boxes: [deck] });
    for (let i = 0; i < 4; i++) {
      lab.stick(1, 0);
      lab.press('langkah');
      lab.stick(0, 0);
      lab.tick(30);
    }
    expect(lab.traversal.state).toBe('ground');
    expect(Math.abs(lab.combat.cc.position.x)).toBeLessThan(1.2);
    expect(lab.combat.cc.feetY).toBeGreaterThan(-0.05);
  });
});

describe('encounters', () => {
  it('only two enemies hold attack tokens at once (normal difficulty)', async () => {
    const lab = await makeLab();
    const spawns = [0, 1, 2, 3, 4].map((i) => ({
      archetype: 'brawler',
      x: Math.sin(i * 1.26) * 4,
      z: Math.cos(i * 1.26) * 4,
    }));
    lab.director.start({ id: 'crowd', arena: ARENA, spawns });
    let most = 0;
    lab.tick(900, () => {
      most = Math.max(most, lab.director.enemies.filter((e) => e.hasToken).length);
      lab.combat.health = moves.health.max; // keep the fight going
    });
    expect(most).toBe(2);
  });

  it('frees a cursed villager at zero corruption (never killed) and clears the encounter', async () => {
    const lab = await makeLab();
    face(lab, 'dummy');
    lab.tick(50);
    for (let i = 0; i < 8 && lab.count(EV.ENEMY_DEFEATED) === 0; i++) {
      lab.press('strike');
      lab.tick(40);
    }
    expect(lab.count(EV.ENEMY_DEFEATED, { kind: 'cursed' })).toBe(1);
    lab.tick(Math.ceil(DUMMY.freeSeconds * 60) + 2);
    expect(lab.count(EV.ENEMY_REMOVED)).toBe(1);
    expect(lab.count(EV.ENCOUNTER_CLEARED)).toBe(1);
  });

  it('a wisp dissolves when its health runs out', async () => {
    const lab = await makeLab();
    // A wisp that stays close (real ones orbit out of reach and dive in; the player chases them).
    lab.director.archetypes.closeWisp = { ...archetypes.wisp, orbit: 1.2, speed: 0.6 };
    lab.director.start({ id: 'wisps', arena: ARENA, spawns: [{ archetype: 'closeWisp', x: 0, z: 1.4 }] });
    const wisp = lab.director.enemies[0];
    wisp.cooldown = 99;
    lab.tick(40);
    for (let i = 0; i < 6 && lab.count(EV.ENEMY_DEFEATED) === 0; i++) {
      lab.traversal.facing = Math.atan2(
        wisp.position.x - lab.combat.cc.position.x,
        wisp.position.z - lab.combat.cc.position.z,
      );
      lab.press('strike');
      lab.tick(30);
    }
    expect(lab.count(EV.ENEMY_DEFEATED, { kind: 'wisp' })).toBe(1);
  });

  it('Cursed Adi enters phase two below half corruption: flurries and a dash', async () => {
    const lab = await makeLab();
    lab.director.start({ id: 'boss', arena: ARENA, spawns: [{ archetype: 'adi', x: 0, z: 1.6 }] });
    const adi = lab.director.enemies[0];
    lab.tick(40);
    adi.vitality = adi.vitalityMax * 0.52;
    adi.cooldown = 99;
    adi._enter('circle');
    lab.traversal.facing = Math.atan2(adi.position.x, adi.position.z - lab.combat.cc.position.z);
    lab.press('heavy');
    lab.tick(40);
    expect(lab.count(EV.ENEMY_PHASE, { phase: 1 })).toBe(1);
    expect(adi.attackDef.flurry).toBe(3);
    expect(adi.def.phases[1].dash).toBeDefined();
  });
});

describe('kuncian (the lock that frees)', () => {
  /** Parries the striker perfectly and returns it, staggered. */
  function parried(lab, striker) {
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick - 5 - 1);
    lab.press('tangkis');
    lab.tick(6);
    expect(striker.state).toBe('stagger');
  }

  it('after a perfect tangkis the context button takes the arm and frees the villager in one move', async () => {
    const lab = await makeLab();
    const striker = face(lab, 'striker');
    parried(lab, striker);
    expect(lab.combat.kuncianTarget).toBe(striker);
    const semangat = lab.combat.semangat;
    lab.press('context');
    expect(lab.combat.state).toBe('kuncian');
    expect(striker.state).toBe('locked');
    expect(lab.count(EV.KUNCIAN, { stage: 'lock' })).toBe(1);
    // The villager turns its right side (−cos ψ, sin ψ) toward Bayu, who steps to stand off that side.
    const k = moves.kuncian;
    lab.tick(k.approachTicks + 2);
    const feet = { x: lab.traversal.cc.position.x, z: lab.traversal.cc.position.z };
    const right = { x: -Math.cos(striker.facing), z: Math.sin(striker.facing) };
    const to = { x: feet.x - striker.position.x, z: feet.z - striker.position.z };
    const d = Math.hypot(to.x, to.z);
    expect(d).toBeCloseTo(k.standOff, 1);
    expect((to.x * right.x + to.z * right.z) / d).toBeGreaterThan(0.95);
    expect(lab.combat.semangat).toBe(semangat + k.semangat);
    lab.until(() => lab.combat.state === 'idle', k.lockTicks + k.releaseTicks + 10);
    expect(lab.count(EV.KUNCIAN, { stage: 'freed' })).toBe(1);
    expect(lab.count(EV.ENEMY_DEFEATED, { how: 'kuncian', kind: 'cursed' })).toBe(1);
    expect(striker.state).toBe('defeated'); // freed at full corruption: one move
    expect(lab.combat.health).toBe(moves.health.max);
  });

  it('a villager still fighting cannot be locked', async () => {
    const lab = await makeLab();
    face(lab, 'dummy');
    lab.tick(50);
    expect(lab.combat.kuncianTarget).toBeNull();
    lab.press('context');
    expect(lab.combat.state).toBe('idle');
    expect(lab.count(EV.KUNCIAN)).toBe(0);
  });

  it('a perfect langkah leaves the attacker open to a kuncian', async () => {
    const lab = await makeLab();
    const striker = face(lab, 'striker');
    const impact = impactTick(lab);
    lab.tick(impact - lab.time.tick - 4 - 1);
    lab.stick(1, 0);
    lab.press('langkah');
    lab.stick(0, 0);
    expect(lab.until(() => striker.state === 'stagger', 12)).toBe(true);
    expect(lab.count(EV.PLAYER_DODGE, { perfect: true })).toBe(1);
    expect(lab.count(EV.ENEMY_STAGGERED, { reason: 'langkah' })).toBe(1);
  });

  it('a boss loses a share of its corruption and fights on', async () => {
    const lab = await makeLab();
    lab.director.archetypes.testBoss = { ...STRIKER, kind: 'boss', corruption: 100 };
    const boss = face(lab, 'testBoss');
    parried(lab, boss);
    lab.press('context');
    lab.until(() => lab.combat.state === 'idle', 120);
    expect(boss.vitality).toBeCloseTo(100 * (1 - moves.kuncian.bossDamage), 5);
    expect(lab.count(EV.KUNCIAN, { stage: 'released' })).toBe(1);
    expect(boss.state).not.toBe('defeated');
  });

  it('without the ability (Chapter 1) there is no kuncian', async () => {
    const chapter1 = new Set(['strike', 'heavy', 'langkah', 'tangkis']);
    const lab = await makeLab({ abilities: { has: (m) => chapter1.has(m) } });
    const striker = face(lab, 'striker');
    parried(lab, striker);
    expect(lab.combat.kuncianTarget).toBeNull();
    lab.press('context');
    expect(striker.state).toBe('stagger');
  });
});

describe('the Cursed hunter', () => {
  /** A hunter `distance` m in front (+Z); returns it. */
  function hunter(lab, distance = 6) {
    return face(lab, 'hunter', distance);
  }

  it('keeps his distance and throws from range (never walks in to swing)', async () => {
    const lab = await makeLab();
    const h = hunter(lab, 9);
    expect(lab.until(() => lab.count(EV.PROJECTILE, { stage: 'thrown' }) > 0, 400)).toBe(true);
    expect(lab.count(EV.ENEMY_TELEGRAPH, { kind: 'throw' })).toBeGreaterThan(0);
    expect(Math.hypot(h.position.x, h.position.z)).toBeGreaterThan(4);
    expect(lab.count(EV.ENEMY_TELEGRAPH, { kind: 'strike' })).toBe(0);
  });

  it('backs away from a close player', async () => {
    const lab = await makeLab();
    const h = hunter(lab, 2.5);
    lab.tick(90); // spawn time, then he retreats
    expect(Math.hypot(h.position.x, h.position.z)).toBeGreaterThan(3.5);
  });

  /** Throws a spear (or net) straight at Bayu from `distance` m in front, as a hunter there would. */
  function throwAt(lab, kind, distance = 6) {
    lab.director.start({ id: 'test', arena: ARENA, spawns: [{ archetype: 'dummy', x: 8, z: 8 }] });
    const thrower = {
      id: 99,
      ranged: archetypes.hunter.ranged,
      facing: Math.PI,
      position: { x: 0, z: distance },
      arena: ARENA,
    };
    const feet = {
      x: lab.traversal.cc.position.x,
      y: lab.traversal.cc.feetY,
      z: lab.traversal.cc.position.z,
    };
    lab.director.launch(thrower, kind, feet);
    return lab.director.projectiles.at(-1);
  }

  it('a spear reaches a player standing still', async () => {
    const lab = await makeLab();
    throwAt(lab, 'spear');
    expect(lab.until(() => lab.count(EV.PROJECTILE, { stage: 'hit' }) === 1, 60)).toBe(true);
    expect(lab.combat.health).toBe(moves.health.max - archetypes.hunter.ranged.spear.damage);
  });

  it('a perfect tangkis deflects a spear: no damage, no stagger of the distant thrower', async () => {
    const lab = await makeLab();
    const p = throwAt(lab, 'spear');
    const near = () => Math.hypot(p.x - lab.traversal.cc.position.x, p.z - lab.traversal.cc.position.z);
    lab.until(() => near() < (p.def.speed * 5) / 60 + 0.5, 60);
    lab.press('tangkis');
    expect(lab.until(() => lab.count(EV.PROJECTILE, { stage: 'deflected' }) === 1, 20)).toBe(true);
    expect(lab.count(EV.PLAYER_PARRY, { perfect: true })).toBe(1);
    expect(lab.combat.health).toBe(moves.health.max);
  });

  it('a langkah through a spear lets it fly on', async () => {
    const lab = await makeLab();
    const p = throwAt(lab, 'spear');
    const near = () => Math.hypot(p.x - lab.traversal.cc.position.x, p.z - lab.traversal.cc.position.z);
    lab.until(() => near() < (p.def.speed * 4) / 60 + 0.5, 60);
    lab.stick(1, 0);
    lab.press('langkah');
    lab.stick(0, 0);
    lab.until(
      () =>
        lab.count(EV.PROJECTILE, { stage: 'landed' }) === 1 ||
        lab.count(EV.PROJECTILE, { stage: 'hit' }) === 1,
      90,
    );
    expect(lab.count(EV.PROJECTILE, { stage: 'hit' })).toBe(0);
    expect(lab.combat.health).toBe(moves.health.max);
  });

  it('a net that lands on him snares him', async () => {
    const lab = await makeLab();
    throwAt(lab, 'net');
    expect(lab.until(() => lab.count(EV.PLAYER_SNARED, { snared: true }) === 1, 90)).toBe(true);
    expect(lab.traversal.speedScale).toBe(archetypes.hunter.ranged.net.slow);
  });

  it('a net slows Bayu, and langkah presses shake it off sooner', async () => {
    const lab = await makeLab();
    const speedBefore = lab.traversal.speedScale;
    lab.combat.snare(1.6, 0.35);
    expect(lab.combat.snared).toBe(true);
    expect(lab.traversal.speedScale).toBe(0.35);
    lab.stick(0, 1);
    lab.tick(40);
    expect(lab.traversal.speed).toBeLessThan(tuning.move.runSpeed * 0.4);
    lab.press('langkah');
    lab.press('langkah');
    lab.press('langkah');
    lab.until(() => !lab.combat.snared, 60);
    expect(lab.combat.snared).toBe(false);
    expect(lab.traversal.speedScale).toBe(speedBefore);
    expect(lab.count(EV.PLAYER_SNARED, { snared: false })).toBe(1);
  });

  it('light poise: two strikes stagger him, and a kuncian frees him', async () => {
    const lab = await makeLab();
    const h = hunter(lab, 1.4);
    lab.tick(40);
    // Hold him in place for the test: put him right in front again.
    h.position.x = 0;
    h.position.z = 1.4;
    lab.press('strike');
    lab.tick(10);
    lab.press('strike');
    expect(lab.until(() => h.state === 'stagger', 40)).toBe(true);
    h.position.x = 0;
    h.position.z = 1.4;
    lab.until(() => lab.combat.state === 'idle', 40);
    lab.press('context');
    expect(lab.combat.state).toBe('kuncian');
    lab.until(() => lab.combat.state === 'idle', 120);
    expect(h.state).toBe('defeated');
  });
});

describe('buah (combos from the hikayat)', () => {
  const NO_BUAH = { has: (m) => !m.startsWith('buah_') };

  /** Attack moves started, in order. */
  const attacks = (lab) => lab.events.filter((e) => e.type === EV.PLAYER_ATTACK).map((e) => e.move);

  it('unlearned, Strike then Heavy is the plain string', async () => {
    const lab = await makeLab({ buah: true, abilities: NO_BUAH });
    lab.press('strike');
    lab.tick(8);
    lab.press('strike');
    lab.tick(8);
    lab.press('heavy');
    lab.tick(80);
    expect(attacks(lab)).toEqual(['strike_1', 'strike_2', 'heavy']);
    expect(lab.count(EV.BUAH_USED)).toBe(0);
  });

  it('Buah Akar: Strike, Strike, Heavy sweeps low, Strike rises', async () => {
    const lab = await makeLab({ buah: true });
    lab.press('strike');
    lab.tick(8);
    lab.press('strike');
    lab.tick(8);
    lab.press('heavy');
    lab.tick(16);
    lab.press('strike');
    lab.tick(80);
    expect(attacks(lab)).toEqual(['strike_1', 'strike_2', 'akar_1', 'akar_2']);
    expect(lab.count(EV.BUAH_USED, { id: 'akar' })).toBe(1);
  });

  it('Buah Bulan: Heavy, Heavy spins and hits a target twice', async () => {
    const lab = await makeLab({ buah: true });
    lab.director.archetypes.post = { ...DUMMY, corruption: 999 };
    const dummy = face(lab, 'post', 1.0);
    lab.tick(50);
    lab.press('heavy');
    lab.tick(10);
    lab.press('heavy');
    lab.until(() => lab.combat.moveName === 'bulan', 60);
    expect(lab.combat.moveName).toBe('bulan');
    const before = lab.count(EV.ENEMY_HIT);
    lab.until(() => lab.combat.state === 'idle', 120);
    expect(lab.count(EV.ENEMY_HIT) - before).toBe(2);
    expect(dummy.vitality).toBeLessThan(999);
  });

  it('Buah Air flows to the opponent the last strike did not hit', async () => {
    const lab = await makeLab({ buah: true });
    lab.director.start({
      id: 'test',
      arena: ARENA,
      spawns: [
        { archetype: 'dummy', x: 0, z: 1.3 },
        { archetype: 'dummy', x: 3.5, z: 0 },
      ],
    });
    lab.traversal.facing = 0;
    lab.tick(50);
    const [front, side] = lab.director.enemies;
    front.position.x = 0;
    front.position.z = 1.3;
    side.position.x = 3.5;
    side.position.z = 0;
    for (let i = 0; i < 4; i++) {
      lab.press('strike');
      lab.tick(i < 2 ? 8 : 12);
    }
    lab.until(() => lab.combat.moveName === 'air_1', 60);
    expect(lab.combat.moveName).toBe('air_1');
    // The third strike hit the one in front; the flow turns to the other (+X).
    expect(Math.sin(lab.traversal.facing)).toBeGreaterThan(0.8);
  });

  it('Buah Harimau: Heavy late in a langkah pounces out of it', async () => {
    const lab = await makeLab({ buah: true });
    lab.stick(0, 1);
    lab.press('langkah');
    lab.stick(0, 0);
    lab.until(() => lab.combat.t >= buahData.windows.dodgeCancel, 30);
    lab.press('heavy');
    expect(lab.combat.moveName).toBe('harimau');
    expect(lab.count(EV.BUAH_USED, { id: 'harimau' })).toBe(1);
  });

  it('Heavy long after a langkah is a plain heavy', async () => {
    const lab = await makeLab({ buah: true });
    lab.press('langkah');
    lab.until(() => lab.combat.state === 'idle', 40);
    lab.tick(40);
    lab.press('heavy');
    expect(lab.combat.moveName).toBe('heavy');
  });

  describe('after a perfect tangkis', () => {
    function parried(lab, striker) {
      const impact = impactTick(lab);
      lab.tick(impact - lab.time.tick - 5 - 1);
      lab.press('tangkis');
      lab.tick(6);
      expect(striker.state).toBe('stagger');
    }

    it('Buah Wan: one Strike flows through three strikes on its own', async () => {
      const lab = await makeLab({ buah: true });
      const striker = face(lab, 'striker');
      parried(lab, striker);
      lab.press('strike');
      lab.until(() => lab.combat.state === 'idle', 160);
      expect(attacks(lab)).toEqual(['wan_1', 'wan_2', 'wan_3']);
      expect(lab.count(EV.BUAH_USED, { id: 'wan' })).toBe(1);
    });

    it('Buah Kelip: the Kelip button bursts for half the Semangat', async () => {
      const lab = await makeLab({ buah: true });
      const striker = face(lab, 'striker');
      lab.combat.semangat = 80;
      parried(lab, striker);
      const before = lab.combat.semangat;
      lab.press('kelip');
      expect(lab.combat.state).toBe('finisher');
      expect(lab.combat.moveName).toBe('kelip_burst');
      expect(lab.combat.semangat).toBe(before - buahData.moves.kelip_burst.cost);
      lab.until(() => lab.combat.state === 'idle', 80);
      expect(lab.count(EV.ENEMY_HIT)).toBeGreaterThan(0);
    });

    it('the window closes: a strike long after is a plain strike', async () => {
      const lab = await makeLab({ buah: true });
      const striker = face(lab, 'striker');
      parried(lab, striker);
      lab.until(() => lab.combat.state === 'idle', 60);
      lab.tick(Math.ceil(buahData.windows.afterParry * 60));
      lab.press('strike');
      expect(lab.combat.moveName).toBe('strike_1');
    });
  });

  describe('Buah Angin (the dive from the wau)', () => {
    /** A tower 8 m high whose front edge is at z = -6. */
    const TOWER = { c: [0, 4, -8], h: [1.5, 4, 2] };

    /**
     * Bayu runs off the tower and opens the wau (with `spawns` already past their spawn beat on the floor).
     * @returns {Promise<object>} the lab
     */
    async function gliding({ spawns = [], ...options } = {}) {
      const lab = await makeLab({ buah: true, boxes: [FLOOR, TOWER], spawn: [0, 8.05, -8], ...options });
      if (spawns.length) lab.director.start({ id: 'test', arena: ARENA, spawns });
      lab.traversal.facing = 0;
      lab.tick(40);
      lab.stick(0, 1);
      lab.until(() => lab.traversal.state === 'air', 60);
      lab.hold('jump', true);
      lab.until(() => lab.traversal.state === 'glide', 30);
      lab.stick(0, 0);
      expect(lab.traversal.state).toBe('glide');
      return lab;
    }

    it('Strike on the wau dives on the threat below and lands with a ring that hits it', async () => {
      const lab = await gliding({ spawns: [{ archetype: 'dummy', x: 0, z: 1 }] });
      const dummy = lab.director.enemies[0];
      lab.press('strike');
      expect(lab.combat.state).toBe('dive');
      expect(lab.traversal.state).toBe('combat');
      expect(lab.count(EV.PLAYER_GLIDE, { open: false })).toBeGreaterThan(0);
      expect(lab.last(EV.PLAYER_DIVE).target).toBe(dummy.id);
      lab.hold('jump', false);
      expect(lab.until(() => lab.combat.diveLanded, 90)).toBe(true);
      const land = lab.last(EV.PLAYER_DIVE);
      expect(land.stage).toBe('land');
      expect(land.hits).toBe(1);
      expect(dummy.vitality).toBeLessThan(DUMMY.corruption);
      expect(Math.hypot(land.x - dummy.position.x, land.z - dummy.position.z)).toBeLessThan(
        buahData.dive.impact.radius,
      );
      lab.until(() => lab.combat.state === 'idle', 40);
      expect(lab.traversal.state).toBe('ground');
      expect(lab.count(EV.BUAH_USED, { id: 'angin' })).toBe(1);
    });

    it('swoops over the terraces between and takes a wisp hovering three steps down', async () => {
      // Steps down along +Z: 4.5, 3 and 1.5 m, then the floor; the wisp hovers over the floor 22 m from the tower.
      const steps = [
        { c: [0, 2.25, -9], h: [6, 2.25, 3] },
        { c: [0, 1.5, -3], h: [6, 1.5, 3] },
        { c: [0, 0.75, 3], h: [6, 0.75, 3] },
      ];
      const lab = await gliding({
        boxes: [FLOOR, { c: [0, 3.5, -14], h: [1.5, 3.5, 2] }, ...steps],
        spawn: [0, 7.05, -14],
        spawns: [{ archetype: 'wisp', x: 0, z: 10 }],
      });
      const wisp = lab.director.enemies[0];
      lab.until(() => lab.traversal.cc.position.z > -1, 120);
      expect(lab.traversal.state).toBe('glide');
      wisp.position.x = 0;
      wisp.position.z = 10;
      lab.press('strike');
      expect(lab.last(EV.PLAYER_DIVE).target).toBe(wisp.id);
      lab.hold('jump', false);
      expect(lab.until(() => lab.combat.diveLanded, 90)).toBe(true);
      expect(
        lab.count(EV.ENEMY_HIT, { id: wisp.id }) + lab.count(EV.ENEMY_DEFEATED, { id: wisp.id }),
      ).toBeGreaterThan(0);
      // It came down over the steps to the wisp (which flew in to meet it), not on the first step below.
      const land = lab.last(EV.PLAYER_DIVE);
      expect(land.z).toBeGreaterThan(0);
      expect(Math.hypot(land.x - wisp.position.x, land.z - wisp.position.z)).toBeLessThan(
        buahData.dive.impact.radius + 1,
      );
    });

    it('with nobody below it dives forward and down', async () => {
      const lab = await gliding();
      const z0 = lab.traversal.cc.position.z;
      lab.press('strike');
      expect(lab.combat.state).toBe('dive');
      lab.hold('jump', false);
      expect(lab.until(() => lab.combat.diveLanded, 90)).toBe(true);
      expect(lab.traversal.cc.position.z).toBeGreaterThan(z0 + 2);
    });

    it('just after letting the wau go it still dives; long after, or near the ground, it does not', async () => {
      const lab = await gliding();
      lab.hold('jump', false);
      lab.tick(2);
      expect(lab.traversal.state).toBe('air');
      lab.press('strike');
      expect(lab.combat.state).toBe('dive');

      const late = await gliding();
      late.hold('jump', false);
      late.tick(Math.ceil(buahData.windows.afterGlide * 60) + 2);
      late.press('strike');
      expect(late.combat.state).not.toBe('dive');

      const low = await makeLab({ buah: true, spawn: [0, 2.2, 0] });
      low.hold('jump', true);
      low.tick(3);
      low.press('strike');
      expect(low.combat.state).not.toBe('dive');
    });

    it('unlearned, Strike on the wau does nothing', async () => {
      const lab = await gliding({ abilities: NO_BUAH });
      lab.press('strike');
      expect(lab.combat.state).toBe('idle');
      expect(lab.traversal.state).toBe('glide');
    });
  });
});

describe('Pak Mail, the harimau jadian, and his herd', () => {
  const ARENA2 = { cx: 0, cz: 0, hx: 14, hz: 10, y: 0 };
  const HERD = {
    spots: [],
    radius: 0.7,
    length: 0.95,
    speed: 8.5,
    walk: 1.1,
    telegraph: 1.0,
    interval: [9, 13],
    firstDelay: 3,
    fromPhase: 1,
    damage: 16,
    knockback: 8,
    stagger: 2.6,
    margin: 1.5,
  };

  /** Pak Mail `distance` m in front (+Z), with a herd at `spots`; waits out his spawn beat. */
  function boss(lab, distance = 8, spots = []) {
    lab.director.start({
      id: 'test',
      arena: ARENA2,
      spawns: [{ archetype: 'pakmail', x: 0, z: distance }],
      herd: { ...HERD, spots },
    });
    lab.traversal.facing = 0;
    const mail = lab.director.enemies[0];
    lab.until(() => mail.state !== 'spawn' && mail.state !== 'approach', 120);
    return mail;
  }

  it('pounces at range: aimed at Bayu, up in an arc, striking only on the way down', async () => {
    const lab = await makeLab();
    const mail = boss(lab);
    expect(lab.until(() => mail.state === 'dash', 400)).toBe(true);
    const peak = { y: 0, struckEarly: false };
    lab.until(() => {
      peak.y = Math.max(peak.y, mail.position.y);
      if (mail.dashProgress < 0.55 && lab.count(EV.PLAYER_HIT) > 0) peak.struckEarly = true;
      return mail.state !== 'dash';
    }, 120);
    expect(peak.y).toBeGreaterThan(1.0);
    expect(peak.struckEarly).toBe(false);
    expect(lab.count(EV.PLAYER_HIT)).toBe(1);
    expect(lab.last(EV.PLAYER_HIT).damage).toBe(18);
    expect(mail.position.y).toBe(ARENA2.y);
  });

  it('a kerbau standing between them stops the pounce dead, and he staggers (open to a kuncian)', async () => {
    const lab = await makeLab();
    const mail = boss(lab, 9, [[0, 4.5]]);
    // Keep the kerbau grazing for the test.
    lab.director.herd.kerbau[0].t = -100;
    const blocked = [];
    lab.director.bus.on(EV.ENEMY_BLOCKED, (e) => blocked.push(e));
    // As he winds up, the kerbau is standing halfway between them, across his line.
    expect(lab.until(() => mail.state === 'dashWindup', 400)).toBe(true);
    const k = lab.director.herd.kerbau[0];
    k.x = mail.position.x / 2;
    k.z = mail.position.z / 2;
    k.heading = Math.atan2(mail.position.x, mail.position.z) + Math.PI / 2;
    const half = { x: k.x, z: k.z };
    lab.until(() => mail.state !== 'dashWindup' && mail.state !== 'dash', 200);
    expect(blocked).toHaveLength(1);
    expect(mail.state).toBe('stagger');
    expect(mail.lockable).toBe(true);
    expect(lab.count(EV.PLAYER_HIT)).toBe(0);
    // Stopped on his side of the kerbau.
    expect(Math.hypot(mail.position.x, mail.position.z)).toBeGreaterThan(Math.hypot(half.x, half.z));
  });

  it('a stampede warns, then a running kerbau tramples Bayu in its row and staggers the boss in another', async () => {
    const lab = await makeLab();
    const mail = boss(lab, 6, [
      [-10, 0],
      [-10, 5],
    ]);
    mail.cooldown = 99;
    mail.dashCooldown = 99;
    const herd = lab.director.herd;
    const stages = [];
    lab.director.bus.on(EV.HERD, (e) => stages.push(e.stage));
    herd.stampede(1);
    expect(herd.kerbau.every((k) => k.state === 'warn')).toBe(true);
    // Hold Pak Mail in the second row, just ahead of its kerbau.
    lab.until(() => herd.kerbau[0].state === 'run', 120);
    let stateWhenHit = null;
    for (let i = 0; i < 300 && herd.kerbau[0].state === 'run'; i++) {
      lab.tick(1, () => {
        if (!stateWhenHit && lab.count(EV.HERD_HIT, { target: 'enemy' })) stateWhenHit = mail.state;
        if (stateWhenHit) return;
        mail.position.x = herd.kerbau[1].x + 2.2;
        mail.position.z = 5;
      });
    }
    expect(stages).toEqual(expect.arrayContaining(['warn', 'run']));
    expect(lab.count(EV.HERD_HIT, { target: 'player' })).toBe(1);
    expect(lab.count(EV.PLAYER_HIT)).toBe(1);
    expect(lab.count(EV.HERD_HIT, { target: 'enemy' })).toBe(1);
    expect(stateWhenHit).toBe('stagger');
    lab.until(() => herd.stage === 'calm', 400);
    expect(stages).toContain('settle');
  });

  it('a standing kerbau is solid: Bayu walking into it stops at its flank; running, it does not block', async () => {
    const lab = await makeLab();
    const mail = boss(lab, 12, [[0, 3]]);
    mail.cooldown = 99;
    mail.dashCooldown = 99;
    const herd = lab.director.herd;
    const k = herd.kerbau[0];
    k.t = -100;
    k.heading = Math.PI / 2; // side-on across his way
    lab.tick(2);
    lab.stick(0, 1);
    lab.tick(90, () => {
      mail.position.x = 8; // out of the way
      mail.position.z = 8;
    });
    // Stopped against the body (its flank at z = 3 - 0.7), never inside it.
    const reached = lab.cc.position.z;
    expect(reached).toBeLessThan(3 - HERD.radius - lab.cc.radius + 0.1);
    expect(reached).toBeGreaterThan(3 - HERD.radius - lab.cc.radius - 0.4);
    // The same buffalo on the run is no wall (it tramples instead).
    k.state = 'run';
    k.x = 30; // far off, running away
    lab.tick(60);
    expect(lab.cc.position.z).toBeGreaterThan(3.5);
  });

  it('Pak Mail on foot goes round a standing kerbau, never through it; the herd keeps apart', async () => {
    const lab = await makeLab();
    const mail = boss(lab, 9, [
      [0, 4.5],
      [1, 4.5],
    ]);
    const herd = lab.director.herd;
    for (const k of herd.kerbau) {
      k.t = -100;
      k.heading = Math.PI / 2;
    }
    lab.tick(30);
    // The two buffalo nose to tail no longer: a body's width apart.
    const [a, b] = herd.kerbau;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2 * (HERD.radius + HERD.length * 0.6) - 0.05);
    // Pak Mail put inside one is out of it after the next tick.
    mail.cooldown = 99;
    mail.dashCooldown = 99;
    mail.position.x = a.x;
    mail.position.z = a.z + 0.2;
    lab.tick(1);
    expect(herd._overlaps(a, mail.position.x, mail.position.z, mail.radius - 0.02)).toBe(false);
  });

  it('a langkah out of the row lets the kerbau thunder past', async () => {
    const lab = await makeLab();
    const mail = boss(lab, 9, [[-10, 0]]);
    mail.cooldown = 99;
    mail.dashCooldown = 99;
    const k = lab.director.herd.kerbau[0];
    lab.director.herd.stampede(1);
    lab.until(() => k.state === 'run' && k.x > -2.4, 300);
    lab.stick(0, -1);
    lab.press('langkah');
    lab.stick(0, 0);
    lab.until(() => k.x > 3 || k.state !== 'run', 120);
    expect(lab.count(EV.PLAYER_HIT)).toBe(0);
  });

  it('below a third of his corruption he roars and calls three of Kelam’s shadows; the herd wakes from phase 2', async () => {
    const lab = await makeLab();
    const mail = boss(lab, 6, [[-8, 6]]);
    expect(lab.director.herd.active).toBe(false);
    mail.vitality = mail.vitalityMax * 0.6;
    mail.takeHit({ damage: 1, poise: 0, knockback: 0, dirX: 0, dirZ: 1 }, lab.director);
    lab.director._phaseChanged(mail);
    expect(lab.director.herd.active).toBe(true);
    expect(mail.state).toBe('roar');
    mail.vitality = mail.vitalityMax * 0.3;
    mail.takeHit({ damage: 1, poise: 0, knockback: 0, dirX: 0, dirZ: 1 }, lab.director);
    lab.director._phaseChanged(mail);
    expect(mail.phaseIndex).toBe(2);
    expect(lab.director.enemies.filter((e) => e.archetype === 'wisp')).toHaveLength(3);
    expect(lab.count(EV.ENEMY_PHASE)).toBe(2);
  });
});
