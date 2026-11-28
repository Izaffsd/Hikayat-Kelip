import { describe, expect, it } from 'vitest';
import { RaceCourse } from '../../src/competitive/RaceCourse.js';

const TUNING = { penalty: 2, margin: 0.4, reach: 25, lookAhead: 1 };

/** Three gates in a row along +Z (yaw 0), 10 m apart, 6 m up, radius 1.8. */
function course() {
  return new RaceCourse({
    gates: [0, 10, 20].map((z) => ({ p: [0, 6, z], yaw: 0, r: 1.8 })),
    tuning: TUNING,
  });
}

/** Moves the racer from `a` to `b` in small steps, collecting every decided gate. */
function fly(c, a, b, steps = 40) {
  const out = [];
  let prev = { x: a[0], y: a[1], z: a[2] };
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const p = { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t };
    for (const d of c.update(prev, p) ?? []) out.push({ ...d });
    prev = p;
  }
  return out;
}

describe('race course gates', () => {
  it('passes gates flown through in order, with no penalty', () => {
    const c = course();
    expect(fly(c, [0, 6, -5], [0.5, 6.2, 25])).toEqual([
      { index: 0, passed: true },
      { index: 1, passed: true },
      { index: 2, passed: true },
    ]);
    expect(c.done).toBe(true);
    expect(c.penalty).toBe(0);
  });

  it('gives the assist margin: just outside the hoop still counts', () => {
    const c = course();
    expect(fly(c, [2.1, 6, -5], [2.1, 6, 5])).toEqual([{ index: 0, passed: true }]);
  });

  it('misses a gate crossed beside it, adds the penalty and moves on', () => {
    const c = course();
    expect(fly(c, [0, 1, -5], [0, 1, 5])).toEqual([{ index: 0, passed: false }]); // 5 m under the hoop
    expect(c.penalty).toBe(2);
    expect(c.nextGate.z).toBe(10);
  });

  it('ignores crossings far away and backwards', () => {
    const c = course();
    expect(fly(c, [40, 6, -5], [40, 6, 5])).toEqual([]); // beyond reach
    expect(fly(c, [0, 6, 5], [0, 6, -5])).toEqual([]); // the wrong way
    expect(c.next).toBe(0);
  });

  it('skipping ahead through a later gate misses the ones before it', () => {
    const c = course();
    expect(fly(c, [0, 6, 5], [0, 6, 15])).toEqual([
      { index: 0, passed: false },
      { index: 1, passed: true },
    ]);
    expect(c.penalty).toBe(2);
  });

  it('the finish line misses every gate left', () => {
    const c = course();
    fly(c, [0, 6, -5], [0, 6, 5]);
    expect(c.finish()).toBe(2);
    expect(c.penalty).toBe(4);
    expect(c.done).toBe(true);
  });

  it('allocates nothing on ticks that decide no gate', () => {
    const c = course();
    expect(c.update({ x: 0, y: 6, z: -5 }, { x: 0, y: 6, z: -4 })).toBeNull();
  });
});
