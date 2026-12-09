/**
 * Hutan Larangan — Chapter 3, Rimba Bunian (GDD missions 3.1–3.4): the forbidden forest. Giant tualang trees on a
 * dim forest floor, ferns and mossy boulders, a stream through the middle crossed by stepping stones and fallen
 * giants, a glade where Embun keeps the Bunian's trials, and a highland to the north-east where Tok Belang has his den
 * under the roots and the Pelita Rimba waits on its rock.
 *
 * Heights: the stream 0 (deadly: falling in respawns); the south bank (the way in and the glade) ~2 m; the north bank
 * ~3 m rising to the highland (~10 m).
 *
 * Beats, south-west to north-east:
 * - Arrival: the trail from Sawah Emas reaches the forest's edge in the south-west, where the first Bunian arch stands
 *   (3.1 Pintu Bunian).
 * - The glade (Embun, the trials) in the middle of the south bank.
 * - The stream crossings (stones, a fallen giant) to the north bank, where the forest rearranges itself (3.2).
 * - The highland: the den (sarang_belang), the duel clearing and the Pelita Rimba (3.4).
 * Movement routes over roots and branches (root runs, Bunian shortcuts) are laid by M7 on these trees.
 */
import { terrainHeight } from '../../src/world/terrainHeight.js';
import { Layout, rng } from './lib.mjs';

const WATER = 0;

const TERRAIN = {
  center: [0, 0],
  size: [330, 270],
  res: 165,
  base: -2.2,
  seed: 31,
  noise: 0.7,
  palette: {
    wetMud: '#24221a',
    mud: '#30291d',
    earth: '#3a3022',
    grass: '#2c3a22',
    bund: '#2c3a22',
    bank: '#28361f',
    paddy: '#1f2a20',
    dry: [0.02, 0.25],
    high: [0.15, 0.6],
  },
  islands: [
    // The south bank (the way in, the glade) and the north bank, with the stream between them.
    { x: 0, z: 78, rx: 240, rz: 92, h: 2.0 },
    { x: 10, z: -78, rx: 240, rz: 92, h: 3.0 },
    // A bend in the stream: a tongue of the south bank pushing north in the east.
    { x: 70, z: 18, rx: 50, rz: 24, h: 2.0, rot: 20 },
    // The highland in the north-east (the den, the Pelita Rimba).
    { x: 95, z: -78, rx: 62, rz: 46, h: 10.0 },
  ],
  terraces: [],
};

const groundAt = (x, z) => terrainHeight(TERRAIN, x, z);

/** The trail from the forest's edge to the highland (kept clear of trees). */
const TRAIL = [
  [-150, 95],
  [-120, 80],
  [-90, 62],
  [-60, 50],
  [-35, 42],
  [-12, 30],
  [4, 14],
  [12, 2],
  [20, -12],
  [40, -30],
  [62, -48],
  [84, -62],
  [96, -74],
];
/** Clearings: the glade, the stream crossing and the duel clearing (no trees). */
const CLEARINGS = [
  { x: -32, z: 40, r: 16 }, // the glade
  { x: 12, z: 2, r: 10 }, // the crossing (a fallen giant)
  { x: 100, z: -72, r: 14 }, // the duel clearing before the den
  { x: -146, z: 94, r: 10 }, // the arrival
];

/** Distance from a point to the trail polyline. */
function trailDistance(x, z) {
  let best = Infinity;
  for (let i = 1; i < TRAIL.length; i++) {
    const [ax, az] = TRAIL[i - 1];
    const [bx, bz] = TRAIL[i];
    const ex = bx - ax;
    const ez = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}

const inClearing = (x, z, margin = 0) => CLEARINGS.some((c) => Math.hypot(x - c.x, z - c.z) < c.r + margin);

export function hutan() {
  const L = new Layout('hutan', {
    kits: ['kits/hutan_kit'],
    light: 'forest',
    weather: 'clear',
    water: { level: WATER, size: 900, deadly: true },
    terrain: TERRAIN,
  });
  const random = rng(3003);
  const put = (piece, x, z, yaw = 0, { lift = 0, scale = 1 } = {}) =>
    L.put(piece, x, groundAt(x, z) + lift, z, yaw, 0, 0, scale);
  const [x0, z0] = [TERRAIN.center[0] - TERRAIN.size[0] / 2 + 8, TERRAIN.center[1] - TERRAIN.size[1] / 2 + 8];
  const [x1, z1] = [TERRAIN.center[0] + TERRAIN.size[0] / 2 - 8, TERRAIN.center[1] + TERRAIN.size[1] / 2 - 8];
  const dry = (x, z, above = 0.4) => groundAt(x, z) > WATER + above;

  // --- Giant tualang trees: spaced out, off the trail and the clearings, on dry ground.
  const giants = [];
  for (let tries = 0; giants.length < 30 && tries < 4000; tries++) {
    const x = x0 + random() * (x1 - x0);
    const z = z0 + random() * (z1 - z0);
    if (!dry(x, z, 0.8) || trailDistance(x, z) < 12 || inClearing(x, z, 8)) continue;
    if (giants.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 30)) continue;
    giants.push([x, z]);
    put('pokok_tualang', x, z, random() * 360, { scale: 0.9 + random() * 0.25 });
  }
  // Two giants frame the forest's edge either side of the trail (the way in reads at once).
  for (const [x, z, yaw] of [
    [-134, 72, 40],
    [-128, 100, 200],
  ]) {
    giants.push([x, z]);
    put('pokok_tualang', x, z, yaw, { scale: 1.1 });
  }

  // --- The understory: smaller trees, ferns, boulders, glowing fungi.
  const smalls = [];
  for (let tries = 0; smalls.length < 150 && tries < 6000; tries++) {
    const x = x0 + random() * (x1 - x0);
    const z = z0 + random() * (z1 - z0);
    if (!dry(x, z, 0.5) || trailDistance(x, z) < 5 || inClearing(x, z, 3)) continue;
    if (giants.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 11)) continue;
    if (smalls.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 8)) continue;
    smalls.push([x, z]);
    put('pokok_hutan', x, z, random() * 360, { scale: 0.8 + random() * 0.45 });
  }
  for (let k = 0; k < 520; k++) {
    const x = x0 + random() * (x1 - x0);
    const z = z0 + random() * (z1 - z0);
    if (!dry(x, z, 0.3) || trailDistance(x, z) < 2.2) continue;
    put('paku_pakis', x, z, random() * 360, { scale: 0.75 + random() * 0.6 });
  }
  for (let k = 0; k < 46; k++) {
    const x = x0 + random() * (x1 - x0);
    const z = z0 + random() * (z1 - z0);
    if (!dry(x, z, 0.2) || trailDistance(x, z) < 4 || inClearing(x, z)) continue;
    put('batu_lumut', x, z, random() * 360, { lift: -0.25, scale: 0.6 + random() * 0.9 });
  }
  // Glowing fungi at the feet of the giants and round the glade.
  for (const [gx, gz] of giants) {
    for (let k = 0; k < 2; k++) {
      const a = random() * Math.PI * 2;
      const r = 4 + random() * 4;
      const x = gx + Math.cos(a) * r;
      const z = gz + Math.sin(a) * r;
      if (dry(x, z)) put('cendawan_cahaya', x, z, random() * 360, { scale: 0.8 + random() * 0.6 });
    }
  }
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const x = CLEARINGS[0].x + Math.cos(a) * (CLEARINGS[0].r - 1.5);
    const z = CLEARINGS[0].z + Math.sin(a) * (CLEARINGS[0].r - 1.5);
    put('cendawan_cahaya', x, z, random() * 360, { scale: 1.0 + random() * 0.5 });
  }

  // --- The way in: the trail's start at the forest's edge and the first Bunian arch (3.1).
  L.marker('spawn', [-146, groundAt(-146, 93) + 0.2, 93], 117);
  put('gerbang_bunian', -112, 76, 130);
  L.marker('pintu_bunian', [-112, groundAt(-112, 76) + 0.2, 76], 130);

  // --- The glade: Embun keeps the trials here.
  const glade = CLEARINGS[0];
  L.marker('glade', [glade.x, groundAt(glade.x, glade.z) + 0.2, glade.z], 0);
  L.marker('embun', [glade.x + 4, groundAt(glade.x + 4, glade.z - 5) + 0.05, glade.z - 5], 200);
  // A Bunian shortcut (D-083): the glade's arch opens near the stream crossing, 45 m north (walk through it northward).
  L.shortcut(
    'glade_crossing',
    { p: [glade.x - 6, groundAt(glade.x - 6, glade.z - 9), glade.z - 9], yaw: 200 },
    { p: [-4, groundAt(-4, 20), 20], yaw: 200 },
  );
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    put('batu_lumut', glade.x + Math.cos(a) * 11, glade.z + Math.sin(a) * 11, random() * 360, {
      lift: -0.3,
      scale: 0.8,
    });
  }

  // --- The stream crossings: a fallen giant lies along the trail across the channel (its top ~1.3 m over the water);
  // upstream, a line of stepping stones; downstream, another fallen giant.
  put('kayu_tumbang', 12, 2, 60, { lift: -groundAt(12, 2) - 0.2 });
  L.marker('crossing', [6, groundAt(6, 12) + 0.2, 12], 150);
  for (let k = 0; k < 4; k++) {
    const z = 9 - k * 4.8;
    put('batu_titi', -30 + k * 0.6, z, 90, { lift: -groundAt(-30 + k * 0.6, z) + 0.12 });
  }
  put('kayu_tumbang', 52, 6, 105, { lift: -groundAt(52, 6) - 0.2 });

  // --- The highland: the den under the roots, the duel clearing, the Pelita Rimba on its rock.
  const den = { x: 104, z: -86 };
  put('sarang_belang', den.x, den.z, 180);
  L.marker('den', [den.x, groundAt(den.x, den.z - 4) + 0.2, den.z - 4], 180);
  const arena = CLEARINGS[2];
  L.marker('arena_rimba', [arena.x, groundAt(arena.x, arena.z) + 0.2, arena.z], 0);
  put('pelita_rimba', 118, -70, 230);
  L.marker('pelita_rimba', [116, groundAt(116, -70) + 0.2, -71], 50);
  L.trigger('h_highland', [arena.x, groundAt(arena.x, arena.z) + 1, arena.z], { r: 14 });

  // Hanging vines from a few giants' limbs (decoration).
  for (const [gx, gz] of giants.slice(0, 10)) put('akar_gantung', gx + 6, gz, random() * 360, { lift: 11 });

  // Fireflies: a few in the glade by day, the forest's own at night (3.2), along the stream.
  L.fireflies.push(
    {
      center: [glade.x, groundAt(glade.x, glade.z) + 2, glade.z],
      radius: 12,
      height: 3,
      weight: 0.8,
      sync: false,
    },
    { center: [0, 1.5, 0], radius: 45, height: 2, weight: 0.4, sync: false },
  );
  // The rest gather round the giants, so the night forest glows here and there rather than everywhere at once.
  for (const [gx, gz] of giants.slice(0, 12))
    L.fireflies.push({
      center: [gx, groundAt(gx, gz) + 3, gz],
      radius: 9,
      height: 4,
      weight: 0.5,
      sync: false,
    });
  L.path(
    'trail',
    TRAIL.map(([x, z]) => [x, groundAt(x, z), z]),
  );
  L.trigger('h_glade', [glade.x, groundAt(glade.x, glade.z) + 1, glade.z], { r: glade.r });
  return L.toJSON();
}
