import { describe, expect, it } from 'vitest';
import { BunianArches } from '../../src/world/BunianArches.js';

const TUNING = { halfWidth: 1.0, height: 2.6, exit: 0.8, cooldown: 0.8 };

describe('Bunian shortcuts (D-083)', () => {
  // Arch A at the origin facing +z; arch B at (50, 3, 20) facing +x (yaw 90).
  const links = [{ id: 'p', a: { p: [0, 0, 0], yaw: 0 }, b: { p: [50, 3, 20], yaw: 90 } }];

  it('walking through one doorway comes out of its twin, same way through, same offset, turned', () => {
    const arches = new BunianArches({ links, tuning: TUNING });
    const r = arches.check({ x: 0.4, y: 0, z: -0.1 }, { x: 0.4, y: 0, z: 0.1 }, 1 / 60);
    expect(r).not.toBeNull();
    expect(r.to).toBe(1);
    // B's axis is +x, its across axis (local +x) is −z in the world: 0.4 across → z = 20 − 0.4; out 0.8 past it.
    expect(r.x).toBeCloseTo(50.8, 5);
    expect(r.z).toBeCloseTo(19.6, 5);
    expect(r.y).toBeCloseTo(3, 5);
    expect(r.turn).toBeCloseTo(Math.PI / 2, 5);
  });

  it('works both ways and from the twin back, after the cooldown', () => {
    const arches = new BunianArches({ links, tuning: TUNING });
    const back = arches.check({ x: 0, y: 0, z: 0.1 }, { x: 0, y: 0, z: -0.1 }, 1 / 60);
    expect(back.x).toBeCloseTo(49.2, 5); // out of B on its −x side
    // Straight after, nothing (no ping-pong).
    expect(arches.check({ x: 50.1, y: 3, z: 20 }, { x: 49.9, y: 3, z: 20 }, 1 / 60)).toBeNull();
    for (let i = 0; i < 60; i++) arches.check({ x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: 5 }, 1 / 60);
    const fromB = arches.check({ x: 49.9, y: 3, z: 20 }, { x: 50.1, y: 3, z: 20 }, 1 / 60);
    expect(fromB.to).toBe(0);
    expect(fromB.z).toBeCloseTo(0.8, 5);
    expect(fromB.turn).toBeCloseTo(-Math.PI / 2, 5);
  });

  it('only the doorway counts: beside the arch, over it, or not crossing does nothing', () => {
    const arches = new BunianArches({ links, tuning: TUNING });
    expect(arches.check({ x: 1.6, y: 0, z: -0.1 }, { x: 1.6, y: 0, z: 0.1 }, 1 / 60)).toBeNull();
    expect(arches.check({ x: 0, y: 3.5, z: -0.1 }, { x: 0, y: 3.5, z: 0.1 }, 1 / 60)).toBeNull();
    expect(arches.check({ x: 0, y: 0, z: 0.1 }, { x: 0, y: 0, z: 0.5 }, 1 / 60)).toBeNull();
    expect(new BunianArches({ links: [], tuning: TUNING }).any).toBe(false);
  });
});
