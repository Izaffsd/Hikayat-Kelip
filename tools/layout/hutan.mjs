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

/**
 * 3.1's Laluan Akar runs beside the trail, 10 m to its south, from abreast of the first arch to the glade, so the
 * trail itself stays clear (D-084): its line, along-direction `d` and `side` (the trail's south).
 */
const AKAR = (() => {
  const [a, b] = [
    [-112, 76],
    [-32, 40],
  ];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const side = [-d[1], d[0]];
  const off = 10;
  return {
    start: [a[0] + side[0] * off, a[1] + side[1] * off],
    end: [b[0] + side[0] * off, b[1] + side[1] * off],
    len,
    d,
    side,
  };
})();

/** Distance from a point to the Laluan Akar line (with room at its ends for the arches and the tualang's roots). */
function akarDistance(x, z) {
  const { start, d, len } = AKAR;
  const t = Math.max(-4, Math.min(len + 10, (x - start[0]) * d[0] + (z - start[1]) * d[1]));
  return Math.hypot(start[0] + d[0] * t - x, start[1] + d[1] * t - z);
}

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
    if (!dry(x, z, 0.8) || trailDistance(x, z) < 12 || inClearing(x, z, 8) || akarDistance(x, z) < 16)
      continue;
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
    if (!dry(x, z, 0.5) || trailDistance(x, z) < 5 || inClearing(x, z, 3) || akarDistance(x, z) < 11)
      continue;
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
    if (!dry(x, z, 0.2) || trailDistance(x, z) < 4 || inClearing(x, z) || akarDistance(x, z) < 8) continue;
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
  // Embun steps out of the first arch toward the way in (3.1).
  {
    const a = (130 * Math.PI) / 180;
    const [x, z] = [-112 - Math.sin(a) * 0.6, 76 - Math.cos(a) * 0.6];
    L.marker('embun_arch', [x, groundAt(x, z) + 0.05, z], 310);
  }

  // --- 3.1 Laluan Akar, Embun's first trial (D-084): from the first arch along the trail to the glade. A root run
  // along a fallen giant, a leap to a second one, up a tualang's buttress root to the trunk, down, and a Bunian
  // shortcut that opens by the glade. Hoops mark the line (course `laluan_akar`); `akar_line` is the line a trial's
  // ghost is compared along.
  {
    const { start, end, len, d, side } = AKAR;
    const at = (s, l = 0) => [start[0] + d[0] * s + side[0] * l, start[1] + d[1] * s + side[1] * l];
    const deg = (r) => (r * 180) / Math.PI;
    // Yaws: a piece's local +x along d (fallen giants), an arch or hoop facing d, a tualang whose first root climbs d.
    const alongX = deg(Math.atan2(-d[1], d[0]));
    const facing = deg(Math.atan2(d[0], d[1]));
    const climbs = deg(Math.atan2(d[1], -d[0]));
    const log = (s0, l, lift = -0.3) => {
      const [x, z] = at(s0 + 7, l);
      put('kayu_tumbang', x, z, alongX, { lift });
      return groundAt(x, z) + lift + 1.45;
    };
    const top1 = log(4, 0);
    const top2 = log(21.5, 1.2, 0.1);
    // The tualang: its first root's foot (kit hk_roots, Blender 8.77, 0.36 → three 8.77, -0.36) lies on the line at
    // s = 37.5, so the root climbs along d to the trunk ~8.8 m further on.
    const rad = (climbs * Math.PI) / 180;
    const [c, sn] = [Math.cos(rad), Math.sin(rad)];
    const rot = (x, z) => [x * c + z * sn, -x * sn + z * c];
    const footAt = at(37.5, 0.4);
    const footOff = rot(8.77, -0.36);
    const trunk = [footAt[0] - footOff[0], footAt[1] - footOff[1]];
    const trunkY = groundAt(trunk[0], trunk[1]);
    L.put('pokok_tualang', trunk[0], trunkY, trunk[1], climbs);
    const rootAt = (u) => {
      // u from the foot (0) to the head (1) along the first root.
      const fx = 8.77 + (1.19 - 8.77) * u;
      const fz = -0.36 + (-0.05 + 0.36) * u;
      const [ox, oz] = rot(fx, fz);
      const h = 4.99 * u ** 1.12 + 0.05;
      return [trunk[0] + ox, trunkY + h, trunk[1] + oz];
    };
    // The shortcut: an arch past the tualang's forward roots; its twin stands inside the glade (the finish), facing
    // back toward its middle, so taking it is the quickest way in.
    const archA = at(58, 0);
    const archB = at(len + 6, 0);
    L.shortcut(
      'akar_glade',
      { p: [archA[0], groundAt(...archA), archA[1]], yaw: facing },
      { p: [archB[0], groundAt(...archB), archB[1]], yaw: facing + 180 },
    );
    const g1 = at(12, 0);
    const g2 = at(28, 1.2);
    const g3 = rootAt(0.62);
    L.course('laluan_akar', [
      { p: [g1[0], top1 + 1.0, g1[1]], yaw: facing, r: 1.8 },
      { p: [g2[0], top2 + 1.0, g2[1]], yaw: facing, r: 1.8 },
      { p: [g3[0], g3[1] + 1.0, g3[2]], yaw: facing, r: 1.8 },
    ]);
    const head = rootAt(1);
    L.marker('akar_start', [at(1.5)[0], groundAt(...at(1.5)) + 0.2, at(1.5)[1]], facing);
    const ground = (p) => [p[0], groundAt(...p), p[1]];
    L.path('akar_line', [
      ground(at(2)),
      [at(4.5)[0], top1, at(4.5)[1]],
      [at(18)[0], top1, at(18)[1]],
      [at(22)[0], top2, at(22)[1]],
      [at(35)[0], top2, at(35)[1]],
      rootAt(0.05),
      rootAt(0.62),
      [head[0], head[1], head[2]],
      ground(at(53, -1)),
      ground(archA),
      ground(archB),
      ground(end),
    ]);
    L.trigger('h_arch', [-112, groundAt(-112, 76) + 1, 76], { r: 4 });
  }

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
