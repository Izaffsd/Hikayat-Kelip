import { describe, expect, it } from 'vitest';
import { Group, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { PathMover } from '../../src/ai/PathMover.js';
import { TokBelang } from '../../src/ai/TokBelang.js';
import { RaceTimer, formatRaceTime } from '../../src/competitive/RaceTimer.js';
import { EventBus } from '../../src/core/EventBus.js';
import { EV } from '../../src/core/events.js';
import { createDefaultSave } from '../../src/core/saveSchema.js';
import tigerTuning from '../../src/data/tuning/tiger.json';

const PATH = [
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 1, z: 10 },
  { x: 0, y: 3, z: 14 },
  { x: 0, y: 3, z: 20 },
];

describe('PathMover', () => {
  it('walks the ground length of a path and leaps where it steps up', () => {
    const mover = new PathMover({ leapHeight: 1, leapMinRise: 0.6 });
    mover.setPath(PATH);
    expect(mover.length).toBeCloseTo(20, 5);
    const p = { x: 0, y: 0, z: 0 };
    mover.advance(5, p);
    expect(p).toMatchObject({ x: 0, y: 1, z: 5 });
    expect(mover.lift).toBe(0);
    mover.advance(7, p); // halfway up the 2 m step: on the arc
    expect(p.z).toBeCloseTo(12, 5);
    expect(mover.lift).toBeCloseTo(1, 5);
    expect(p.y).toBeCloseTo(3, 5); // 2 + the arc's top
    mover.advance(100, p);
    expect(mover.done).toBe(true);
    expect(p).toMatchObject({ x: 0, y: 3, z: 20 });
  });

  it('keeps a lead: bolts when the player closes in, waits when he falls behind', () => {
    const mover = new PathMover({ leapHeight: 1, leapMinRise: 0.6 });
    mover.setPath(PATH);
    mover.s = 12;
    const lead = { lead: 6, leadMax: 12, runSpeed: 6, catchUpSpeed: 9 };
    expect(mover.leadSpeed({ x: 0, z: 10 }, lead)).toBe(9); // 2 m behind
    expect(mover.leadSpeed({ x: 0, z: 7 }, lead)).toBe(6); // 5 m behind
    expect(mover.leadSpeed({ x: 0, z: 0 }, lead)).toBe(0); // 12 m behind: waits
    expect(mover.leadSpeed({ x: 0, z: 3 }, lead)).toBeCloseTo(3, 5); // 9 m: slowing
  });
});

describe('RaceTimer', () => {
  it('times a race on game ticks, keeps the best time and reports records', () => {
    const bus = new EventBus();
    const doc = createDefaultSave(0);
    const results = [];
    bus.on(EV.RACE_FINISHED, (r) => results.push(r));
    const timer = new RaceTimer({ bus, doc });
    timer.start('1.1');
    for (let i = 0; i < 60 * 15; i++) timer.fixedUpdate(1 / 60);
    expect(timer.finish(true)).toMatchObject({ id: '1.1', seconds: 15, won: true, best: 15, record: true });
    timer.start('1.1');
    for (let i = 0; i < 60 * 16; i++) timer.fixedUpdate(1 / 60);
    expect(timer.finish(false)).toMatchObject({ seconds: 16, won: false, best: 15, record: false });
    expect(doc.missions.best['1.1']).toBe(15);
    expect(results).toHaveLength(2);
    expect(timer.finish(true)).toBeNull(); // not running
  });

  it('formats m:ss.cc', () => {
    expect(formatRaceTime(0)).toBe('0:00.00');
    expect(formatRaceTime(14.567)).toBe('0:14.57');
    expect(formatRaceTime(75.2)).toBe('1:15.20');
  });
});

describe('Tok Belang (the chase with stops)', () => {
  /** The tiger on a bone-less stand-in model (the animation has nothing to turn; the motion is what is tested). */
  function makeTiger() {
    const tiger = new TokBelang({ gltf: { scene: new Group() }, parent: new Group(), tuning: tigerTuning });
    const events = [];
    tiger.onEvent = (kind, index) => events.push([kind, index]);
    return { tiger, events, camera: new PerspectiveCamera() };
  }
  const LINE = [new Vector3(0, 0, 0), new Vector3(0, 0, 30), new Vector3(0, 0, 60)];
  const STOPS = [
    { x: 1.5, y: 0, z: 15 },
    { x: -1.5, y: 0, z: 40 },
  ];

  it('pounces at each stop in order when it leads, pausing there, then runs on to its end', () => {
    const { tiger, events, camera } = makeTiger();
    tiger.chase(LINE, { position: { x: 0, y: 0, z: 62 }, yaw: 0 }, STOPS);
    const modes = new Set();
    // The player keeps 10 m behind (inside the lead, outside the swipe-on-the-run range).
    for (let i = 0; i < 60 * 30 && tiger.mode !== 'standoff'; i++) {
      tiger.update(1 / 60, { x: 0, y: 0, z: Math.max(0, tiger.position.z - 10) }, camera);
      modes.add(tiger.mode);
    }
    expect(events).toEqual([
      ['pounce', 0],
      ['pounce', 1],
    ]);
    expect(modes.has('pounce')).toBe(true);
    expect(tiger.mode).toBe('standoff');
    expect(tiger.position.z).toBeCloseTo(62, 0);
  });

  it('with the player on its tail it swipes at a stop on the run', () => {
    const { tiger, events, camera } = makeTiger();
    tiger.chase(LINE, null, STOPS);
    const modes = new Set();
    for (let i = 0; i < 60 * 3; i++) {
      tiger.update(1 / 60, { x: 0, y: 0, z: tiger.position.z - 2 }, camera);
      modes.add(tiger.mode);
    }
    expect(events[0]).toEqual(['pounce', 0]);
    expect(modes.has('pounce')).toBe(false);
  });

  it('a lone pounce goes back to waiting; run leaves along a path and is gone at its end', () => {
    const { tiger, events, camera } = makeTiger();
    tiger.standoff({ x: 0, y: 0, z: 0 }, 0);
    tiger.pounce({ x: 0, y: 0, z: 3 });
    expect(tiger.mode).toBe('pounce');
    for (let i = 0; i < 90; i++) tiger.update(1 / 60, { x: 0, y: 0, z: -20 }, camera);
    expect(events).toEqual([['pounce', -1]]);
    expect(tiger.mode).toBe('standoff');
    expect(tiger.position.z).toBeCloseTo(0, 5);
    tiger.run([new Vector3(0, 0, 20)]);
    for (let i = 0; i < 60 * 6 && tiger.visible; i++) tiger.update(1 / 60, { x: 0, y: 0, z: -20 }, camera);
    expect(tiger.visible).toBe(false);
  });
});
