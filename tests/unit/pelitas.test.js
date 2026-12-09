import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { Pelitas } from '../../src/world/Pelitas.js';

/** A stand-in lamp pool (DayNight's addLamp/removeLamp). */
function fakeDayNight() {
  return {
    lamps: [],
    addLamp(lamp) {
      const entry = { ...lamp };
      this.lamps.push(entry);
      return entry;
    },
    removeLamp(entry) {
      this.lamps.splice(this.lamps.indexOf(entry), 1);
    },
  };
}

function pelitaMeshes() {
  const glass = {
    name: 'glass',
    material: { name: 'sawah_pelita_bumi_glass', emissiveIntensity: 2.5 },
    visible: true,
  };
  const flame = { name: 'flame', material: { name: 'sawah_flame', emissiveIntensity: 6 }, visible: true };
  const stone = { name: 'stone', material: { name: 'sawah_stone', emissiveIntensity: 1 }, visible: true };
  return { glass, flame, stone };
}

describe('Pelitas (the great lights)', () => {
  it('a Pelita starts dark: dim glass, no flame, no lamp; other materials untouched', () => {
    const dayNight = fakeDayNight();
    const pelitas = new Pelitas({ dayNight });
    const { glass, flame, stone } = pelitaMeshes();
    pelitas.add('bumi', [glass, flame, stone], new Vector3(0, 1.5, 0));
    expect(glass.material.emissiveIntensity).toBeLessThan(0.3);
    expect(flame.visible).toBe(false);
    expect(stone.material.emissiveIntensity).toBe(1);
    expect(dayNight.lamps).toHaveLength(0);
    expect(pelitas.isLit('bumi')).toBe(false);
  });

  it('relit, it fades up to full glow with its own lamp; darkened, the lamp goes', () => {
    const dayNight = fakeDayNight();
    const pelitas = new Pelitas({ dayNight });
    const { glass, flame } = pelitaMeshes();
    pelitas.add('bumi', [glass, flame], new Vector3(0, 1.5, 0));
    pelitas.setLit('bumi', true, 1);
    pelitas.update(0.5);
    expect(dayNight.lamps).toHaveLength(1);
    expect(dayNight.lamps[0].kind).toBe('pelita_bumi');
    expect(dayNight.lamps[0].intensity).toBeCloseTo(0.5, 5);
    expect(flame.visible).toBe(true);
    pelitas.update(0.6);
    expect(glass.material.emissiveIntensity).toBeCloseTo(2.5, 5);
    expect(dayNight.lamps[0].intensity).toBe(1);
    pelitas.setLit('bumi', false);
    expect(dayNight.lamps).toHaveLength(0);
    expect(flame.visible).toBe(false);
  });

  it('setting a Pelita that is not here does nothing', () => {
    const pelitas = new Pelitas({ dayNight: fakeDayNight() });
    expect(() => pelitas.setLit('rimba', true)).not.toThrow();
    expect(pelitas.ids).toEqual([]);
  });
});
