/**
 * Sawah Emas — Chapter 2, Wau Bulan (GDD missions 2.1–2.4): golden rice terraces climbing a hill to the Pelita Bumi,
 * a village of stilt houses on the dry valley floor, the harvested field where the kite festival is held, paddies
 * crossed by rope swings at night, a scarecrow field, and a wide paddy by the river where Pak Mail is fought.
 *
 * Heights: the river 0 (deadly: falling in respawns); the valley floor ~0.7; terraces step 1 m up the hill to the crown
 * at ~12.7 m, where the Pelita Bumi stands (visible from the arrival path: the region's landmark).
 *
 * Beats, west to east:
 * - Arrival: the path from Kampung Berembang comes in along the river at the west end, into the village.
 * - 2.1 Pesta Wau: the festival field east of the village (stalls, kites on stands, bunting, haystacks); the race
 *   runs out over the paddies and back (M2 adds its course).
 * - 2.2 Bendang Berbisik: the lower west paddies at night, bamboo poles carrying rope swings over the channels.
 * - 2.3 Bayang Belang: the scarecrow terraces on the hill's east flank.
 * - 2.4 Pelita Bumi: Pak Mail's house at the foot of the hill, the flood paddy by the river (the boss arena), then the
 *   climb up the terraces to the Pelita Bumi on the crown.
 */
import { terrainHeight } from '../../src/world/terrainHeight.js';
import { Layout, rng } from './lib.mjs';

const WATER = 0;
const VALLEY = 0.7;
const STEP = 1.0;

const HILL = {
  x: 70,
  z: -40,
  rx: 85,
  rz: 62,
  base: VALLEY,
  h: VALLEY + 12 * STEP,
  step: STEP,
  bank: 1.3,
  top: 0.1,
};
const WEST_PADDIES = {
  x: -15,
  z: -70,
  rx: 42,
  rz: 26,
  base: VALLEY,
  h: VALLEY + 3 * STEP,
  step: STEP,
  bank: 1.3,
  top: 0.25,
};
const FLOOD_PADDY = { x: 112, z: 52, rx: 30, rz: 22, base: 0.5, h: 0.5, step: STEP, bank: 1.2, top: 0.9 };

/** The rope poles: tiang_buluh scaled up (a thick buluh betong, ~8 m), its hk_anchor, the line's sag, the gap left
 * under a hanging rope's end, and the swing's hold (data/tuning/player.json rope: hands 1.98 m above the feet, the
 * lowest grip 0.2 m above the rope's end). */
const POLE = { scale: 1.35, anchor: 5.95, sag: 0.3, clearance: 2.9, hands: 1.98, endMargin: 0.2 };

/**
 * 2.2 Bendang Berbisik: Kelam's ink rises out of the paddy water on the west paddies' outer two terrace rings (0.7 and
 * 1.7 m), INK.depth over each, as the water would lie; the bunds and banks stay dry and the upper rings (2.7, 3.7)
 * are an island. Ring 1's pool ends at its outer bank (INK.ring1 of the field's radii). Ropes cross it, their swings
 * kept INK.clear above the ink.
 */
const INK = { depth: 0.12, clear: 0.5, ring1: 0.655 };

/**
 * 2.3 Bayang Belang on the hill's east flank. Terrace ring k is the paddy 1 m per ring above the valley (11 just under
 * the crown, 1 at the foot); RING gives the elliptical distance of each paddy's middle (`d11` for ring 11, `step`
 * apart). Angles θ are degrees round the hill: 0 east, negative toward the north-east (−z).
 * The chase runs switchbacks down the flank, ring by ring, from just under the crown's north-east edge to ring 2 in
 * the east, where the old scarecrow stands; four scarecrows stand by the way (`stops`: Tok Belang pounces at each).
 * Bayu ends the chase on ring 5 straight up the slope from it, 3 m above: the jump and glide down onto the swarm
 * teaches Buah Angin.
 */
const RING = { d11: 0.143, step: 0.0697, out: 0.021 };
const BELANG = {
  legs: [
    [10, -62, -16],
    [9, -13, -50],
    [8, -53, -10],
    [7, -6, -44],
    [6, -47, -47],
    [5, -44, -4],
    [4, -2, -2],
    [3, -5, -5],
    [2, -8, -10],
  ],
  stops: [
    [10, -48],
    [9, -32],
    [7, -26],
    [5, -24],
  ],
  old: [2, 0],
  view: [5, 0],
};

/**
 * The kite festival race (2.1, GDD "kite festival race through the harvest"): from the festival's launch tower out
 * over the paddies, up the terraces past the Pelita Bumi to the crown's tower, and the long glide home. Gates are
 * hoops hung from flying kites; their centres sit on the glide a racer flies at cruise (data/tuning/player.json
 * glide: 8.5 m/s, sinking 2.3 m/s), 1 m above the feet (the racer's point, data/tuning/race.json).
 */
const RACE = {
  ratio: 8.5 / 2.3,
  body: 1.0,
  deck: 7.5, // pelantar_wau's top deck above its origin
  stair: 15, // the stair runs back this far from the launch edge
  open: { d: 2, lift: 0.5 }, // where a glide settles after leaving the deck
  festival: { x: -10, z: 20, yaw: 143.13 }, // launch edge, launching south-east toward the hill
  crown: { x: 76, z: -40, yaw: -44.6 }, // the crown tower's stair foot (east of the Pelita), launching south-west
};

const TERRAIN = {
  center: [20, -5],
  size: [360, 270],
  res: 180,
  base: -0.8,
  seed: 11,
  noise: 0.18,
  palette: {
    wetMud: '#4a4228',
    mud: '#7a6640',
    earth: '#94844e',
    grass: '#7a9a3e',
    bund: '#7a9a40',
    bank: '#5a7a34',
    paddy: '#1f2a20',
    dry: [0.02, 0.25],
    high: [0.15, 0.6],
  },
  islands: [{ x: 10, z: -10, rx: 240, rz: 132, h: VALLEY }],
  terraces: [HILL, WEST_PADDIES, FLOOD_PADDY],
};

const groundAt = (x, z) => terrainHeight(TERRAIN, x, z);

/** A point on the hill at angle θ (degrees) and elliptical distance d, on the ground. */
const onHill = (theta, d) => {
  const a = (theta * Math.PI) / 180;
  const x = HILL.x + Math.cos(a) * HILL.rx * d;
  const z = HILL.z + Math.sin(a) * HILL.rz * d;
  return [x, groundAt(x, z), z];
};
/** The middle of terrace ring k's paddy (`out`: a share of a ring further out). */
const ringD = (k, out = 0) => RING.d11 + (11 - k) * RING.step + out * RING.step;
/** Yaw (degrees, the layout's convention: 0 = +Z) from one point toward another. */
const yawTo = (a, b) => (Math.atan2(b[0] - a[0], b[2] - a[2]) * 180) / Math.PI;

/**
 * A path along terrace rings: each leg runs round ring k from θ0 to θ1, sampled about every 2 m; between legs the path
 * steps straight down to the next ring (a leap for the tiger, PathMover `leapMinRise`).
 * @param {number[][]} legs [k, θ0, θ1]
 * @returns {number[][]}
 */
function terracePath(legs) {
  const points = [];
  for (const [k, from, to] of legs) {
    const d = ringD(k);
    const arc = (Math.abs(to - from) * Math.PI * HILL.rx * d) / 180;
    const n = Math.max(1, Math.ceil(arc / 2));
    for (let i = from === to ? n : 0; i <= n; i++) points.push(onHill(from + ((to - from) * i) / n, d));
  }
  return points;
}

/** Rice in the paddies (src/world/Rice.js): ripe gold at the tips over green stems. */
const RICE = {
  spacing: 0.95,
  height: [0.8, 1.1],
  chunk: 24,
  blades: 5,
  base: '#3b5524',
  mid: '#8a9636',
  tip: '#dcb64c',
  wind: 0.12,
  seed: 7,
};

export function sawah() {
  const L = new Layout('sawah', {
    kits: ['kits/kampung_kit', 'kits/sawah_kit'],
    light: 'golden',
    weather: 'clear',
    water: { level: WATER, size: 900, deadly: true },
    terrain: TERRAIN,
    rice: RICE,
  });
  const random = rng(2002);
  const put = (piece, x, z, yaw = 0, { lift = 0, scale = 1 } = {}) =>
    L.put(piece, x, groundAt(x, z) + lift, z, yaw, 0, 0, scale);

  // --- The village (west): stilt houses round a yard, a rice barn, palms and pelita posts.
  const houses = [
    { x: -118, z: 22, yaw: 90 },
    { x: -112, z: -4, yaw: 75 },
    { x: -96, z: 34, yaw: 180 },
    { x: -86, z: 6, yaw: 120, veranda: true },
    { x: -100, z: -24, yaw: 30 },
    { x: -72, z: 30, yaw: 200 },
  ];
  houses.forEach((h, i) => L.house({ ...h, y: groundAt(h.x, h.z), depth: 2, seed: 40 + i }));
  put('jelapang', -78, -8, 15);
  put('jelapang', -124, 44, 80);
  for (const [x, z] of [
    [-130, 8],
    [-108, 52],
    [-80, 52],
    [-66, 4],
    [-92, -40],
    [-126, -20],
  ])
    put('kelapa', x, z, random() * 360);
  put('pokok_hujan', -92, 16, 30);
  for (const [x, z] of [
    [-104, 12],
    [-90, 26],
    [-80, 14],
  ])
    put('pelita_post', x, z, random() * 360);
  for (const [x, z, yaw] of [
    [-60, 40, 90],
    [-60, 37, 90],
    [-60, 34, 90],
  ])
    put('pagar_buluh', x, z, yaw);
  put('timbunan_jerami', -70, -16);
  put('net_rack', -108, 30, 40);
  put('washing_line', -94, 2, 70);
  L.marker('spawn', [-138, groundAt(-138, 30) + 0.2, 30], 90);
  L.marker('village', [-96, groundAt(-96, 10) + 0.2, 10], 90);

  // --- The festival field (2.1): stalls in a ring, kites on stands, bunting, haystacks, a rain tree for shade.
  const FEST = { x: -30, z: 48 };
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    const x = FEST.x + Math.cos(a) * 26;
    const z = FEST.z + Math.sin(a) * 18;
    put('stall_gerai', x, z, (Math.atan2(FEST.x - x, FEST.z - z) * 180) / Math.PI);
  }
  ['wau_stand_green', 'wau_stand_blue', 'wau_stand_maroon', 'wau_stand_blue', 'wau_stand_green'].forEach(
    (kite, k) => put(kite, FEST.x - 12 + k * 6, FEST.z - 10, 0),
  );
  for (let k = 0; k < 4; k++) put('bunting_6', FEST.x - 9 + k * 6.2, FEST.z + 14, 0);
  for (const [x, z] of [
    [-58, 70],
    [-6, 74],
    [8, 30],
    [-52, 22],
  ])
    put('timbunan_jerami', x, z, random() * 360);
  put('pokok_hujan', -2, 62, 120, { scale: 1.1 });
  put('pokok_hujan', -62, 56, 250);
  L.marker('festival', [FEST.x, groundAt(FEST.x, FEST.z) + 0.2, FEST.z], 0);
  // Pak Mail keeps the kite stall nearest the launch tower.
  L.marker('pakmail', [-12.5, groundAt(-12.5, 33) + 0.05, 33], 200);
  L.trigger('s_pakmail', [-12.5, groundAt(-12.5, 33) + 1, 33], { r: 3.5 });
  L.marker('adi_festival', [-15.5, groundAt(-15.5, 35) + 0.05, 35], 120);
  // Festival-goers: a pair talking by Pak Mail's stall, and a few at the finish line facing the course.
  for (const [name, x, z, yaw] of [
    ['crowd_1', -8.5, 37.5, 250],
    ['crowd_2', -10, 39, 70],
    ['crowd_3', 3.5, 34.5, 150],
    ['crowd_4', 6.5, 36, 160],
    ['crowd_5', 12, 33, 200],
  ])
    L.marker(name, [x, groundAt(x, z) + 0.05, z], yaw);
  festivalRace(L, put);

  // --- The west paddies (2.2): pairs of tall bamboo poles across the terrace banks, a line strung between each pair
  //     and a swing rope hanging from its middle (Traversal `swing`). The rope ends ~2.9 m above the ground, so a
  //     running jump reaches it and the feet clear the paddy at the bottom of the arc.
  const ropeRig = (x, z, yawDeg, { gap = 7, above = null } = {}) => {
    const a = (yawDeg * Math.PI) / 180;
    const dx = (Math.sin(a) * gap) / 2;
    const dz = (Math.cos(a) * gap) / 2;
    const ends = [
      [x - dx, z - dz],
      [x + dx, z + dz],
    ].map(([px, pz]) => {
      put('tiang_buluh', px, pz, random() * 360, { scale: POLE.scale });
      return [px, groundAt(px, pz) + POLE.anchor * POLE.scale, pz];
    });
    const anchor = [x, Math.min(ends[0][1], ends[1][1]) - POLE.sag, z];
    let length = anchor[1] - groundAt(x, z) - POLE.clearance;
    // Over the ink, the lowest swing keeps the feet clear of it.
    if (above !== null) length = Math.min(length, anchor[1] - above - POLE.hands + POLE.endMargin);
    L.rope(anchor, length, ends);
  };
  // Three rigs carry Bayu from the dry west edge to the island, one more off its east side (swung east–west).
  const ringInk = (ground) => ({ above: ground + INK.depth + INK.clear });
  // The first hangs 1.5 m inside the ink's edge: a running jump from the dry bank meets it near the top of the jump.
  ropeRig(-55.5, -70, 0, ringInk(VALLEY)); // over the outer ring (0.7 m)
  ropeRig(-47, -70, 0, ringInk(VALLEY));
  ropeRig(-38.5, -70, 0, ringInk(VALLEY + STEP)); // over the second ring (1.7 m), a swing short of the island
  ropeRig(10.5, -70, 0, ringInk(VALLEY + STEP)); // across the channel between the island and the hill
  L.marker('ropes', [-60, groundAt(-60, -70) + 0.2, -70], 90);
  for (const [ring, scale] of [
    [0, 1],
    [1, INK.ring1],
  ]) {
    const ground = WEST_PADDIES.base + ring * STEP;
    L.inkPool({
      x: WEST_PADDIES.x,
      z: WEST_PADDIES.z,
      rx: WEST_PADDIES.rx * scale,
      rz: WEST_PADDIES.rz * scale,
      top: ground + INK.depth,
      floor: ground - 0.15,
    });
  }
  // 2.2: the night watch at the dry west edge, the ink's edge, the island, the fight on the field's crown.
  L.marker('night_watch', [-64, groundAt(-64, -70) + 0.2, -70], 90);
  L.marker('pakmail_watch', [-65.5, groundAt(-65.5, -67.5) + 0.05, -67.5], 110);
  L.trigger('s_ink_edge', [-59, groundAt(-59, -70) + 1, -70], { r: 3.5 });
  // Anywhere on the island counts (a glide off the last rope can carry far across it).
  L.trigger('s_island', [-15, 4.5, -70], { h: [19, 2.6, 8.5] });
  L.marker('island', [-32.5, groundAt(-32.5, -70) + 0.2, -70], 90);
  L.marker('crown_west', [-23, groundAt(-23, -70) + 0.2, -70], 90);
  L.marker('hunter_ground', [-12, groundAt(-12, -70) + 0.2, -70], -90);
  put('pondok_sawah', -20, -56, 160);
  put('pondok_sawah', 4, -86, 20);
  put('pintu_air', -40, -48, 0);
  put('titian_sawah', -52, -60, 90);
  L.marker('west_paddies', [-50, groundAt(-50, -40) + 0.2, -40], 160);

  // --- The terrace hill: field huts on the lower steps, scarecrows across the east flank (2.3), the Pelita Bumi.
  for (const [x, z, yaw] of [
    [40, -10, 200],
    [100, -18, 250],
    [52, -78, 30],
    [92, -70, 300],
  ])
    put('pondok_sawah', x, z, yaw);
  // Scarecrows across the east flank's paddies (2.3's own stand by its chase and are story props).
  for (const [k, theta] of [
    [10, -78],
    [9, 8],
    [8, 14],
    [7, 18],
    [6, -16],
    [6, 26],
    [4, -30],
    [4, 22],
    [3, -40],
    [3, 32],
    [2, -30],
    [1, 12],
  ]) {
    const [x, , z] = onHill(theta, ringD(k, 0.25));
    put(k % 2 ? 'orang_orang_a' : 'orang_orang_b', x, z, random() * 360);
  }
  belangChase(L);
  put('pelita_bumi', HILL.x, HILL.z, 0);
  L.marker('pelita_bumi', [HILL.x + 3, groundAt(HILL.x + 3, HILL.z) + 0.2, HILL.z], -90);
  L.marker('scarecrows', [HILL.x + 40, groundAt(HILL.x + 40, HILL.z - 4) + 0.2, HILL.z - 4], -90);
  L.lamp('pelita', [HILL.x, groundAt(HILL.x, HILL.z) + 1.6, HILL.z]);

  // --- Pak Mail's house at the foot of the hill and the flood paddy by the river (2.4).
  L.house({ x: 76, z: 24, y: groundAt(76, 24), yaw: 200, depth: 2, veranda: true, seed: 61 });
  put('jelapang', 90, 30, 110);
  put('pintu_air', 96, 46, 60);
  put('titian_sawah', 140, 40, 30);
  L.marker('mail_house', [76, groundAt(76, 20) + 0.2, 20], 20);
  L.marker('arena', [FLOOD_PADDY.x, groundAt(FLOOD_PADDY.x, FLOOD_PADDY.z) + 0.2, FLOOD_PADDY.z], 0);
  pelitaBumi(L);

  // --- Palms along the river, rain trees on the valley edges.
  for (let k = 0; k < 22; k++) {
    const x = -150 + k * 14 + (random() - 0.5) * 6;
    const z = 104 + (random() - 0.5) * 10;
    if (groundAt(x, z) > WATER + 0.3) put('kelapa', x, z, random() * 360, { scale: 0.85 + random() * 0.3 });
  }
  for (const [x, z] of [
    [-140, -60],
    [150, -40],
    [140, -100],
    [-40, -110],
    [30, 88],
  ])
    put('pokok_hujan', x, z, random() * 360);

  // A few fireflies stay by the Pelita Bumi even by day; more come out over the west paddies at night (2.2).
  L.fireflies.push(
    {
      center: [HILL.x, groundAt(HILL.x, HILL.z) + 3, HILL.z],
      radius: 6,
      height: 3,
      weight: 0.5,
      sync: false,
    },
    { center: [-15, VALLEY + 3 * STEP + 2.5, -70], radius: 26, height: 3, weight: 0.8, sync: false },
  );

  L.trigger('s_festival', [FEST.x, groundAt(FEST.x, FEST.z) + 1, FEST.z], { r: 22 });
  return L.toJSON();
}

/**
 * The festival race (see RACE): both launch towers, the hoops (`race_2_1`; the lesson flies the first two,
 * `lesson_2_1`), the finish line, the start markers and Adi's line (`race_adi_sawah`: feet positions; points with a
 * 4th value 1 are flown on his wau).
 * @param {Layout} L
 * @param {Function} put places a piece on the ground
 */
function festivalRace(L, put) {
  const dirOf = (yaw) => [Math.sin((yaw * Math.PI) / 180), Math.cos((yaw * Math.PI) / 180)];
  const along = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
  const ground = (p) => groundAt(p[0], p[1]);
  const at = (p, lift = 0) => [p[0], ground(p) + lift, p[1]];

  // The towers: the festival's stands on the field (origin = launch edge); the crown's stair foot is on the crown,
  // its deck reaching out over the terraces below.
  const f = RACE.festival;
  const fDir = dirOf(f.yaw);
  const fEdge = [f.x, f.z];
  const fBase = ground(fEdge);
  put('pelantar_wau', f.x, f.z, f.yaw);
  const c = RACE.crown;
  const cDir = dirOf(c.yaw);
  const cFoot = [c.x, c.z];
  const cEdge = along(cFoot, cDir, RACE.stair);
  const cBase = ground(cFoot);
  L.put('pelantar_wau', cEdge[0], cBase, cEdge[1], c.yaw);

  /** Feet on the cruise glide `d` m out from a launch edge, `side` m to its left. */
  const glide = (edge, base, dir, d, side = 0) => {
    const [x, z] = along(edge, dir, d);
    const feet = base + RACE.deck + RACE.open.lift - Math.max(0, d - RACE.open.d) / RACE.ratio;
    return [x + dir[1] * side, feet, z - dir[0] * side];
  };
  /** Where that glide meets the ground (feet). */
  const landing = (edge, base, dir) => {
    for (let d = RACE.open.d; d < 200; d += 0.5) {
      const p = glide(edge, base, dir, d);
      if (p[1] <= groundAt(p[0], p[2]) + 0.05) return { d, p: [p[0], groundAt(p[0], p[2]), p[2]] };
    }
    throw new Error('sawah: a race glide never lands');
  };
  const hoop = (feet, yaw, r = 1.8) => ({ p: [feet[0], feet[1] + RACE.body, feet[2]], yaw, r });

  // Hoops: two on the first glide, one at the turn round the crown tower's foot, four on the long glide home.
  const ne = [-cDir[0], -cDir[1]]; // up the crown tower's stair axis, toward its foot
  const nw = [ne[1], -ne[0]]; // its north-west side, where racers come up
  const frame = (a, s) => [cFoot[0] + ne[0] * a + nw[0] * s, cFoot[1] + ne[1] * a + nw[1] * s];
  const apex = frame(3.2, 1.2);
  const turnYaw = (Math.atan2(-nw[0], -nw[1]) * 180) / Math.PI;
  const gates = [
    hoop(glide(fEdge, fBase, fDir, 9, 0.6), f.yaw),
    hoop(glide(fEdge, fBase, fDir, 19, -0.8), f.yaw),
    { p: at(apex, 1.9), yaw: turnYaw, r: 1.8 },
    hoop(glide(cEdge, cBase, cDir, 10, -0.6), c.yaw),
    hoop(glide(cEdge, cBase, cDir, 26, 1.0), c.yaw),
    hoop(glide(cEdge, cBase, cDir, 42, -1.0), c.yaw),
    hoop(glide(cEdge, cBase, cDir, 58, 0.5), c.yaw),
  ];
  const colours = ['green', 'blue', 'maroon'];
  gates.forEach((g, i) => L.put(`gelung_wau_${colours[i % 3]}`, g.p[0], g.p[1], g.p[2], g.yaw));
  L.course('race_2_1', gates);
  L.course('lesson_2_1', gates.slice(0, 2));

  // Start (two lanes at the festival tower's stair foot) and finish (a bunting arch on the way back to the field).
  const fFoot = along(fEdge, fDir, -RACE.stair);
  const right = [-fDir[1], fDir[0]];
  const lane = (k) => at(along(along(fFoot, fDir, -2), right, k), 0.2);
  L.marker('race_start', lane(-0.55), f.yaw);
  L.marker('race_adi', lane(0.55), f.yaw);
  L.trigger('s_race_start', at(along(fFoot, fDir, -2), 1), { r: 2.5 });
  // The top deck (3 m square, the launch edge at the origin) for the lesson's "climb the tower".
  const deck = along(fEdge, fDir, -1.5);
  L.trigger('s_tower_top', [deck[0], fBase + RACE.deck + 1, deck[1]], { r: 2.2 });
  const home = landing(cEdge, cBase, cDir);
  const finish = along(cEdge, cDir, home.d + 7);
  put('bunting_6', finish[0], finish[1], c.yaw);
  L.trigger('s_race_finish', at(finish, 1), { r: 4.5 });
  L.marker('race_finish', at(along(finish, cDir, 4), 0.2), c.yaw + 180);
  // Pak Mail jogs from his stall to the line to meet the racers.
  const stall = [-12.5, 33];
  const meet = along(finish, cDir, 4);
  const walk = Math.hypot(meet[0] - stall[0], meet[1] - stall[1]);
  const steps = Math.ceil(walk / 2);
  L.path(
    'pakmail_finish',
    Array.from({ length: steps + 1 }, (_, k) =>
      at([stall[0] + ((meet[0] - stall[0]) * k) / steps, stall[1] + ((meet[1] - stall[1]) * k) / steps]),
    ),
  );

  // Adi's line: up the festival tower, off the deck, through the first hoops, up the terraces past the Pelita Bumi,
  // round the crown tower's foot, up and off it, through the hoops home, over the line.
  const line = [lane(0.55)];
  const stair = (foot, dir, base, side) => {
    // Flights rise 2.5 m over 3 m with 1.5 m landings (pelantar_wau); 0.5 m steps keep Adi from leaping them.
    const pts = [];
    const flight = (from, z0) => {
      for (let k = 0; k <= 5; k++)
        pts.push([...along(along(foot, dir, from + 0.6 * k), side, 0), z0 + 0.5 * k]);
    };
    flight(0, 0);
    flight(4.5, 2.5);
    flight(9, 5);
    pts.push([...along(foot, dir, RACE.stair - 0.3), RACE.deck]);
    return pts.map(([x, z, h]) => [x, base + h, z]);
  };
  line.push(...stair(fFoot, fDir, fBase, right));
  const out = landing(fEdge, fBase, fDir);
  for (const d of [3, 9, 19, out.d - 4]) line.push([...glide(fEdge, fBase, fDir, d), 1]);
  line.push([...out.p, 1]);
  // Up the terraces to the crown tower's north-west side, every 1.5 m (terrace steps become leaps).
  const climbTo = frame(-RACE.stair, 2.5);
  const start = [out.p[0], out.p[2]];
  const span = Math.hypot(climbTo[0] - start[0], climbTo[1] - start[1]);
  for (let s = 1.5; s < span; s += 1.5) {
    const k = s / span;
    line.push(at([start[0] + (climbTo[0] - start[0]) * k, start[1] + (climbTo[1] - start[1]) * k]));
  }
  for (const [a, s] of [
    [-RACE.stair, 2.5],
    [-10, 2.5],
    [-5, 2.5],
    [0, 2.5],
    [2.2, 2.3],
    [3.2, 1.2],
    [2.6, 0.1],
    [1.2, 0],
  ])
    line.push(at(frame(a, s)));
  line.push(...stair(cFoot, cDir, cBase, nw));
  for (const d of [3, 10, 26, 42, 58, home.d - 4]) line.push([...glide(cEdge, cBase, cDir, d), 1]);
  line.push([...home.p, 1]);
  line.push(at(finish), at(along(finish, cDir, 4)));
  L.path('race_adi_sawah', line);
}

/**
 * 2.3 Bayang Belang: the way up from the west paddies, the crown's north-east edge where the tiger is first seen, the
 * chase path with its scarecrow stops, the old scarecrow and the swarm's ground on ring 2, Bayu's view on ring 5, the
 * tiger's way out north-east and Pak Mail's way up from his house (BELANG).
 * @param {Layout} L
 */
function belangChase(L) {
  L.marker('belang_start', [-10, groundAt(-10, -64) + 0.2, -64], 70);
  const crown = onHill(-40, 0.085);
  L.trigger('s_crown_east', [crown[0], crown[1] + 1, crown[2]], { r: 4 });
  L.marker('crown_east', [crown[0], crown[1] + 0.2, crown[2]], 140);
  const path = terracePath(BELANG.legs);
  L.path('belang_chase', path);
  BELANG.stops.forEach(([k, theta], i) => {
    const p = onHill(theta, ringD(k, RING.out / RING.step));
    L.marker(`sc_${i + 1}`, [p[0], p[1], p[2]], theta + 90);
  });
  const old = onHill(BELANG.old[1], ringD(BELANG.old[0]));
  L.marker('sc_tua', old, 200);
  const end = path[path.length - 1];
  L.marker('belang_end', end, yawTo(end, old));
  const view = onHill(BELANG.view[1], ringD(BELANG.view[0]));
  // From the ring above the old scarecrow down to it: wherever Bayu is here once the tiger waits, the swarm comes out.
  L.trigger('s_swarm_view', [(view[0] + old[0]) / 2 - 2, (view[1] + old[1]) / 2, old[2]], { h: [14, 4, 10] });
  L.marker('swarm_view', [view[0], view[1] + 0.2, view[2]], 90);
  // Down off the hill and away south along its dry eastern foot (the shore lies just east), into the night.
  const exit = [onHill(-6, ringD(1)), onHill(-4, 1.08)];
  for (const [x, z] of [
    [158, -14],
    [160, 8],
    [154, 34],
  ])
    exit.push([x, groundAt(x, z), z]);
  L.path('belang_exit', exit);
  // Halfway: the chase reaches ring 7.
  const mid = onHill(BELANG.legs[3][1], ringD(BELANG.legs[3][0]));
  L.trigger('s_chase_mid', [mid[0], mid[1] + 1, mid[2]], { r: 4 });
  // Pak Mail hurries up from the lane below his house, round the hill's foot to ring 2 beside the old scarecrow, and
  // later walks home the same way.
  const home = [
    [82, 16],
    [104, 8],
    [128, -2],
    [146, -16],
  ].map(([x, z]) => [x, groundAt(x, z), z]);
  const up = [home[3], onHill(12, 1.0), onHill(10, ringD(1)), onHill(8, ringD(2))];
  L.path('pakmail_hill', up);
  L.marker('pakmail_hill', up[0], -30);
  const meet = up[up.length - 1];
  L.marker('pakmail_meet', meet, yawTo(meet, old));
  L.path('pakmail_down', [...up].reverse().concat(home.slice(0, 3).reverse()));
}

/**
 * 2.4 Pelita Bumi: the storm at Pak Mail's house, the flood paddy where he is fought (data/encounters.json
 * `sawah_pakmail`: its floor is the field at FLOOD_PADDY.base, 0.5 m, inside a low bank), and the way up to the Pelita.
 * @param {Layout} L
 */
function pelitaBumi(L) {
  const paddy = [FLOOD_PADDY.x + 6, FLOOD_PADDY.base, FLOOD_PADDY.z];
  L.marker('pelita_start', [80, groundAt(80, 14) + 0.2, 14], 45);
  L.marker('mail_paddy', paddy, -90);
  L.trigger('s_flood_edge', [100, groundAt(100, 50) + 1, 50], { r: 6 });
  L.marker('flood_view', [99, groundAt(99, 52) + 0.2, 52], 90);
  L.marker('mail_freed', [FLOOD_PADDY.x - 2, FLOOD_PADDY.base, FLOOD_PADDY.z], -90);
  L.marker('bayu_freed', [FLOOD_PADDY.x - 4.2, FLOOD_PADDY.base + 0.05, FLOOD_PADDY.z], 90);
}
