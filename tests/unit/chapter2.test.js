import { afterEach, describe, expect, it } from 'vitest';
import { PathMover } from '../../src/ai/PathMover.js';
import { GhostRecorder, GhostTrack, ghostState } from '../../src/competitive/Ghost.js';
import { CourseTracker } from '../../src/competitive/RaceCourse.js';
import { RaceTimer } from '../../src/competitive/RaceTimer.js';
import { data } from '../../src/core/Data.js';
import { EventBus } from '../../src/core/EventBus.js';
import { EV } from '../../src/core/events.js';
import { Input } from '../../src/core/Input.js';
import { createDefaultSave } from '../../src/core/saveSchema.js';
import { Time } from '../../src/core/Time.js';
import bindings from '../../src/data/input/bindings.json';
import tuning from '../../src/data/tuning/player.json';
import { CharacterController } from '../../src/physics/CharacterController.js';
import { PhysicsWorld } from '../../src/physics/PhysicsWorld.js';
import { Traversal } from '../../src/player/Traversal.js';
import { Ropes } from '../../src/world/Ropes.js';

/**
 * Chapter 2's new movement and the kite race: the rope swing in the movement lab (a real Rapier world, the real
 * controller and Traversal), the glide's deliberate dive, Adi's flown path segments, the hoops on the race clock,
 * and ghosts that remember gliding.
 */

const labs = [];
afterEach(() => {
  while (labs.length) labs.pop().physics.dispose();
});

/** A floor (top at y = 0) and one swing rope hanging from (0, 7.5, 0), its end 2.9 m above the floor. */
async function ropeLab(spawn) {
  const physics = await PhysicsWorld.create();
  physics.addStaticBox({ x: 0, y: -0.5, z: 0 }, { x: 60, y: 0.5, z: 60 });
  const time = new Time(60);
  const bus = new EventBus();
  const input = new Input({ bus, bindings });
  const cc = new CharacterController(physics, tuning, { x: spawn[0], y: spawn[1], z: spawn[2] });
  const traversal = new Traversal({ character: cc, tuning, input, time, bus, physics });
  const ropes = new Ropes({
    def: { swings: [{ anchor: [0, 7.5, 0], length: 4.6 }] },
    tuning: tuning.rope.free,
  });
  traversal.ropes = ropes;
  const events = [];
  for (const type of [EV.PLAYER_ROPE, EV.PLAYER_JUMPED, EV.PLAYER_GLIDE])
    bus.on(type, (payload) => events.push({ type, ...payload }));
  const intent = { x: 0, z: 0, magnitude: 0, sprintHeld: false };
  const lab = {
    physics,
    cc,
    traversal,
    ropes,
    events,
    stick(x, z) {
      const len = Math.hypot(x, z);
      intent.x = len ? x / len : 0;
      intent.z = len ? z / len : 0;
      intent.magnitude = Math.min(1, len);
    },
    hold(action, down) {
      input.setVirtualButton(action, down);
    },
    tick(n = 1, each) {
      for (let i = 0; i < n; i++) {
        time.tick++;
        input.beginTick(time.tick);
        traversal.fixedUpdate(time.fixedDt, intent);
        physics.step(time.fixedDt);
        ropes.update(time.fixedDt);
        bus.flush();
        each?.();
      }
    },
    until(predicate, max = 600) {
      for (let i = 0; i < max && !predicate(); i++) lab.tick();
      return predicate();
    },
    get feet() {
      return { x: cc.position.x, y: cc.feetY, z: cc.position.z };
    },
  };
  labs.push(lab);
  lab.tick(15);
  events.length = 0;
  return lab;
}

/** Runs at the rope from 6 m away and jumps 2.2 m before it (at run speed); true once caught. */
function runAndJump(lab) {
  lab.stick(0, 1);
  lab.until(() => lab.feet.z > -2.2, 120);
  lab.hold('jump', true);
  lab.tick(12);
  lab.hold('jump', false);
  return lab.until(() => lab.traversal.state === 'swing', 60);
}

describe('rope swing', () => {
  it('a running jump catches the rope, and the run carries into the swing', async () => {
    const lab = await ropeLab([0, 0.05, -6]);
    expect(runAndJump(lab)).toBe(true);
    expect(lab.events.filter((e) => e.type === EV.PLAYER_ROPE && e.held)).toHaveLength(1);
    expect(lab.ropes.ropes[0].held).toBe(true);
    // The hands are on the rope's sphere and the body hangs below them.
    const s = lab.traversal.swing;
    expect(Math.hypot(s.hx - s.ax, s.hy - s.ay, s.hz - s.az)).toBeCloseTo(s.grip, 3);
    expect(lab.feet.y).toBeGreaterThan(0.3); // the feet clear the floor at the bottom of the arc
  });

  it('pumping along the swing builds the arc; jump lets go with lift and the swing carries on into a glide', async () => {
    const lab = await ropeLab([0, 0.05, -6]);
    expect(runAndJump(lab)).toBe(true);
    let low = Infinity;
    let high = -Infinity;
    lab.stick(0, 1);
    lab.tick(240, () => {
      low = Math.min(low, lab.feet.y);
      high = Math.max(high, lab.feet.y);
    });
    expect(high - low).toBeGreaterThan(3);
    // Let go on the way forward, holding jump: up and away, then the wau.
    expect(lab.until(() => lab.traversal.swing.vz > 3 && lab.feet.z > 1, 240)).toBe(true);
    lab.hold('jump', true);
    lab.tick(2);
    expect(lab.traversal.state).toBe('air');
    expect(lab.traversal.velocity.y).toBeGreaterThan(3);
    expect(lab.ropes.ropes[0].held).toBe(false);
    expect(lab.until(() => lab.traversal.state === 'glide', 120)).toBe(true);
    expect(lab.until(() => lab.traversal.state === 'ground', 900)).toBe(true);
    lab.hold('jump', false);
    expect(lab.feet.z).toBeGreaterThan(8);
  });

  it('langkah drops off without a leap, and the same rope is not caught again at once', async () => {
    const lab = await ropeLab([0, 0.05, -6]);
    expect(runAndJump(lab)).toBe(true);
    lab.stick(0, 0);
    lab.tick(30);
    lab.hold('langkah', true);
    lab.tick(1);
    lab.hold('langkah', false);
    expect(lab.traversal.state).toBe('air');
    expect(lab.traversal.velocity.y).toBeLessThan(3);
    lab.tick(10);
    expect(lab.traversal.state).not.toBe('swing');
  });

  it('with the grab assist off, only the context button catches the rope', async () => {
    const lab = await ropeLab([0, 0.05, -6]);
    lab.traversal.assist.autoMantle = false;
    expect(runAndJump(lab)).toBe(false);
    const lab2 = await ropeLab([0, 0.05, -6]);
    lab2.traversal.assist.autoMantle = false;
    lab2.stick(0, 1);
    lab2.until(() => lab2.feet.z > -2.2, 120);
    lab2.hold('jump', true);
    lab2.tick(12);
    lab2.hold('jump', false);
    lab2.hold('context', true);
    expect(lab2.until(() => lab2.traversal.state === 'swing', 40)).toBe(true);
  });

  it('a free rope swings on after it is let go and settles back to hanging', () => {
    const ropes = new Ropes({
      def: { swings: [{ anchor: [0, 7.5, 0], length: 4.6 }] },
      tuning: tuning.rope.free,
    });
    ropes.hold(0, { x: 3, y: 4, z: 0 });
    ropes.hold(0, { x: 3.1, y: 4, z: 0 });
    ropes.release(0);
    for (let i = 0; i < 60 * 20; i++) ropes.update(1 / 60);
    const r = ropes.ropes[0];
    expect(Math.hypot(r.ex - r.ax, r.ey - r.ay, r.ez - r.az)).toBeCloseTo(4.6, 3);
    expect(Math.abs(r.ex)).toBeLessThan(0.05);
    expect(ropes.nearest({ x: 0.3, y: 4, z: 0 }, 0.75)?.index).toBe(0);
    expect(ropes.nearest({ x: 2, y: 4, z: 0 }, 0.75)).toBeNull();
  });
});

describe('the wau dives on purpose', () => {
  it('steering 40° off the heading keeps cruising; pushing straight on dives', () => {
    const t = tuning.glide;
    const smooth = (a, b, x) => {
      const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return k * k * (3 - 2 * k);
    };
    expect(smooth(t.diveFrom, 1, Math.cos((40 * Math.PI) / 180))).toBe(0);
    expect(smooth(t.diveFrom, 1, 1)).toBe(1);
  });
});

describe('Adi on his wau', () => {
  it('flown segments carry no leap, and the time left counts them at the glide pace', () => {
    const mover = new PathMover({ leapHeight: 1, leapMinRise: 0.6 });
    const deck = { x: 0, y: 8, z: 0 };
    const out = { x: 0, y: 0, z: 0 };
    mover.setPath([
      { x: 0, y: 8, z: -2 },
      deck,
      Object.assign({ x: 0, y: 1, z: 30 }, { air: true }),
      { x: 0, y: 1, z: 40 },
    ]);
    mover.advance(10, out); // into the flight
    expect(mover.air).toBe(true);
    expect(mover.lift).toBe(0);
    expect(out.y).toBeCloseTo(8 - (7 * 8) / 30, 3);
    expect(mover.remainingTime(5, 8.5)).toBeCloseTo(22 / 8.5 + 10 / 5, 3);
    mover.advance(25, out);
    expect(mover.air).toBe(false);
  });
});

describe('the kite race', () => {
  it('missed hoops go on the clock, and the rival wins if the penalty outlasts his lead', () => {
    const bus = new EventBus();
    const doc = createDefaultSave();
    const course = new CourseTracker({ bus, tuning: data('tuning/race') });
    const gates = [];
    bus.on(EV.RACE_GATE, (g) => gates.push(g));
    course.start('test', [
      { p: [0, 2, 0], yaw: 0, r: 1.8 },
      { p: [0, 2, 10], yaw: 0, r: 1.8 },
    ]);
    // Through the first hoop, under the second (10 m below its centre is within reach).
    for (const z of [-1, 1]) course.fixedUpdate({ x: 0, y: 1, z });
    bus.flush();
    for (const z of [9, 11]) course.fixedUpdate({ x: 0, y: -9, z });
    bus.flush();
    expect(gates.map((g) => g.passed)).toEqual([true, false]);
    expect(course.done).toBe(true);
    const timer = new RaceTimer({ bus, doc });
    timer.start('2.1');
    timer.seconds = 30;
    const result = timer.finish(true, course.penalty);
    expect(result.seconds).toBe(32);
    expect(result.penalty).toBe(2);
    course.dispose();
  });

  it('a respawn does not count as flying through a hoop', () => {
    const bus = new EventBus();
    const course = new CourseTracker({ bus, tuning: data('tuning/race') });
    course.start('test', [{ p: [0, 2, 0], yaw: 0, r: 1.8 }]);
    course.fixedUpdate({ x: 0, y: 1, z: -1 });
    bus.emit(EV.PLAYER_RESPAWNED, { reason: 'water' });
    bus.flush();
    course.fixedUpdate({ x: 0, y: 1, z: 1 });
    expect(course.done).toBe(false);
    course.dispose();
  });
});

describe('ghosts remember gliding', () => {
  it('records a state per sample and plays it back; older ghosts without states run', () => {
    expect(['ground', 'step', 'air', 'wallRun', 'glide', 'swing'].map(ghostState)).toEqual([
      0, 0, 1, 1, 2, 3,
    ]);
    const recorder = new GhostRecorder(20);
    recorder.begin();
    recorder.sample(0, { x: 0, y: 8, z: 0 }, 0, 'ground');
    recorder.sample(0.05, { x: 0, y: 8, z: 0.4 }, 0, 'glide');
    recorder.sample(0.1, { x: 0, y: 7.9, z: 0.8 }, 0, 'glide');
    const ghost = recorder.finish(0.1);
    expect(ghost.states).toEqual([0, 2, 2]);
    const out = { x: 0, y: 0, z: 0 };
    expect(new GhostTrack(ghost).at(0.08, out).state).toBe('glide');
    const { states, ...old } = ghost;
    expect(states).toHaveLength(3);
    expect(new GhostTrack(old).at(0.08, out).state).toBe('ground');
  });
});
