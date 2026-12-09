import { keepFocused } from './focus.js';

/**
 * Shared steps for the story browser tests: boot with a query, wait for mission steps, tap buttons, simple bots.
 */

/** Collects console errors and warnings and page errors into `problems`. */
export function watch(page, problems) {
  page.on(
    'console',
    (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`${m.type()}: ${m.text()}`),
  );
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
}

/** Opens the game with `?test=1` plus `query` parts, starts it and waits for the first frames. */
export async function boot(page, query) {
  await keepFocused(page);
  await page.goto(`/?${['test=1', ...query].filter(Boolean).join('&')}`);
  await page.waitForFunction(() => window.__hk?.ready === true, null, { timeout: 120_000 });
  await page.mouse.click(640, 520);
  await page.waitForFunction(() => window.__hk.started && window.__hk.frame > 30);
}

/** Waits until the story reaches a mission step (and no region is loading). */
export function reach(page, mission, step, timeout = 15_000) {
  return page.waitForFunction(
    ([m, s]) => {
      const st = window.__hk.story();
      return st && !st.loading && st.mission === m && st.step === s;
    },
    [mission, step],
    { timeout },
  );
}

/** Taps a game action as a virtual button. */
export async function tap(page, action, ms = 60) {
  await page.evaluate((a) => window.__hk.button(a, true), action);
  await page.waitForTimeout(ms);
  await page.evaluate((a) => window.__hk.button(a, false), action);
}

/** Walks to the nearest enemy and strikes when close, until the encounter is over or `seconds` pass. */
export function fight(page, seconds) {
  return page.evaluate(
    (seconds) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const t0 = performance.now();
        let lastStrike = 0;
        const step = () => {
          const now = performance.now() - t0;
          const p = hk.player();
          const enemies = hk.enemies().filter((e) => e.state !== 'defeated' && e.state !== 'freed');
          if (!enemies.length || now > seconds * 1000) {
            hk.drive(null);
            resolve({ left: enemies.length, seconds: now / 1000 });
            return;
          }
          const e = enemies.reduce((a, b) =>
            Math.hypot(a.x - p.x, a.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? a : b,
          );
          const dx = e.x - p.x;
          const dz = e.z - p.z;
          const dist = Math.hypot(dx, dz) || 1;
          hk.drive({ x: dx / dist, z: dz / dist, magnitude: dist > 1.7 ? 1 : 0.1 });
          if (dist <= 1.7 && now - lastStrike > 320) {
            hk.button('strike', true);
            setTimeout(() => hk.button('strike', false), 40);
            lastStrike = now;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    seconds,
  );
}

/**
 * Runs the 1.1 race line (`paths.race_adi`) at full sprint like a good player: jumps the missing planks and into
 * the wall-run, stops inside the finish trigger. Resolves with the time and respawns.
 */
export function runRaceRoute(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const world = hk.engine.world;
        const path = world.paths.race_adi;
        const finish = world.triggers.find((t) => t.id === 'k_finish');
        const jumpAt = new Set([1, 9]);
        let respawns = 0;
        const off = hk.engine.bus.on('player:respawned', () => respawns++);
        let index = 1;
        let release = 0;
        const t0 = performance.now();
        const step = () => {
          const now = performance.now() - t0;
          const p = hk.player();
          if (release && now > release) {
            hk.button('jump', false);
            release = 0;
          }
          const target = path[index];
          const dx = target.x - p.x;
          const dz = target.z - p.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.9 && index < path.length - 1) {
            if (jumpAt.has(index)) {
              hk.button('jump', true);
              release = now + 260;
            }
            index++;
          }
          hk.drive({ x: dx / (dist || 1), z: dz / (dist || 1), magnitude: 1, sprintHeld: true });
          const c = finish.center;
          const h = finish.half;
          const done = Math.abs(p.x - c.x) <= h.x && Math.abs(p.y - c.y) <= h.y && Math.abs(p.z - c.z) <= h.z;
          if (done || now > 45_000) {
            hk.drive(null);
            off();
            resolve({ done, time: now / 1000, respawns });
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );
}

/**
 * Flies the 2.1 kite festival line like a fair player: follows Adi's line (`paths.race_adi_sawah`) on foot, leaps
 * off each tower's deck holding jump so the wau opens, and in the air steers sideways toward the next point of the
 * line (pushing forward would dive), diving only when well above it. Resolves when the mission leaves `step`
 * (or, with `trial`, when the trial's run ends).
 * @param {import('@playwright/test').Page} page
 * @param {{ step?: string, fromDeck?: boolean, trial?: boolean, timeoutMs?: number }} [options] `fromDeck`: start
 *   at the festival tower's top (the lesson)
 * @returns {Promise<{ seconds: number, respawns: number, story: object, gates: object|null }>}
 */
export function flyFestivalRace(
  page,
  { step = 'race', fromDeck = false, trial = false, timeoutMs = 90_000 } = {},
) {
  return page.evaluate(
    ({ stepId, fromDeck, trial, timeoutMs }) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const path = hk.engine.world.paths.race_adi_sawah;
        let respawns = 0;
        const offRespawn = hk.engine.bus.on('player:respawned', () => respawns++);
        // Every hoop decided, with where Bayu was (for tuning the course).
        const hoops = [];
        const offGate = hk.engine.bus.on('race:gate', ({ index, passed }) => {
          const p = hk.player();
          hoops.push({
            index,
            passed,
            at: [p.x, p.y, p.z].map((v) => Math.round(v * 10) / 10),
            state: p.state,
          });
        });
        const off = () => {
          offRespawn();
          offGate();
        };
        let index = fromDeck ? path.findIndex((q) => q.air) : 1;
        let holding = false;
        let diving = false;
        let stuck = 0;
        let hopUntil = 0;
        let last = performance.now();
        let lastGates = null;
        const t0 = performance.now();
        const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const step = () => {
          const now = performance.now();
          const dt = (now - last) / 1000;
          last = now;
          const p = hk.player();
          const st = p.state;
          lastGates = hk.race()?.course ?? lastGates;
          // Pure pursuit: move on once the next point is nearer than the current one, or the current is reached.
          while (index < path.length - 1) {
            const a = path[index];
            const b = path[index + 1];
            const da = Math.hypot(a.x - p.x, a.z - p.z);
            const db = Math.hypot(b.x - p.x, b.z - p.z);
            if (da < (a.air ? 2.5 : 0.9) || db < da) index++;
            else break;
          }
          const target = path[index];
          const dx = target.x - p.x;
          const dz = target.z - p.z;
          const dist = Math.hypot(dx, dz) || 1;
          if (st === 'glide' || (st === 'air' && holding)) {
            const heading = hk.engine.traversal.facing;
            const delta = wrap(Math.atan2(dx, dz) - heading);
            // Height of the line here: between the last point and the next, by progress along it.
            const prev = path[Math.max(0, index - 1)];
            const ex = target.x - prev.x;
            const ez = target.z - prev.z;
            const k = Math.min(
              1,
              Math.max(0, ((p.x - prev.x) * ex + (p.z - prev.z) * ez) / (ex * ex + ez * ez || 1)),
            );
            const above = p.y - (prev.y + (target.y - prev.y) * k);
            // Too high for the line: dive (langkah held, D-078) while steering at the point.
            const dive = st === 'glide' && above > 1.2;
            if (dive !== diving) {
              hk.button('langkah', dive);
              diving = dive;
            }
            if (dive) hk.drive({ x: dx / dist, z: dz / dist, magnitude: 1 });
            else if (Math.abs(delta) > 0.06) {
              const side = heading + Math.sign(delta) * (Math.PI / 2);
              hk.drive({ x: Math.sin(side), z: Math.cos(side), magnitude: Math.min(1, Math.abs(delta) * 3) });
            } else hk.drive(null);
          } else {
            if (holding) {
              hk.button('jump', false);
              holding = false;
            }
            if (diving) {
              hk.button('langkah', false);
              diving = false;
            }
            hk.drive({ x: dx / dist, z: dz / dist, magnitude: 1, sprintHeld: true });
            // Off the deck: the line goes into the air here.
            if (target.air && st === 'ground') {
              hk.button('jump', true);
              holding = true;
            }
            // Blocked (a terrace lip, a railing): hop.
            stuck = p.speed < 1.5 && st === 'ground' ? stuck + dt : 0;
            if (stuck > 0.3 && now > hopUntil) {
              hk.button('jump', true);
              setTimeout(() => !holding && hk.button('jump', false), 120);
              hopUntil = now + 600;
              stuck = 0;
            }
          }
          const story = hk.story();
          const elapsed = now - t0;
          const over = trial
            ? hk.engine.trials.active?.phase !== 'run'
            : story.mission === '2.1' && story.step !== stepId;
          if (over || elapsed > timeoutMs) {
            hk.drive(null);
            hk.button('jump', false);
            hk.button('langkah', false);
            off();
            const rival = hk.npcs().adi;
            resolve({
              seconds: elapsed / 1000,
              respawns,
              story,
              gates: lastGates,
              hoops,
              index,
              of: path.length,
              adiEta: rival?.eta,
            });
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    { stepId: step, fromDeck, trial, timeoutMs },
  );
}

/**
 * Crosses a line of rope swings eastward like a player: runs and jumps at the first rope, pumps each swing, lets go
 * on the forward swing (holding jump, so the wau opens if the leap falls short) and catches the next; after the last
 * it glides on and lands. Resolves with the ropes caught, respawns and where it ended.
 * @param {import('@playwright/test').Page} page
 * @param {number[]} order rope indices in the order crossed
 * @param {number} [timeoutMs=40000]
 */
export function crossRopes(page, order, timeoutMs = 40_000) {
  return page.evaluate(
    ({ order, timeoutMs }) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const ropes = hk.ropes().ropes;
        let respawns = 0;
        const falls = [];
        const offRespawn = hk.engine.bus.on('player:respawned', () => respawns++);
        const offFell = hk.engine.bus.on('player:fell', ({ reason }) => {
          const q = hk.player();
          falls.push({ reason, x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10, state: q.state });
        });
        const off = () => {
          offRespawn();
          offFell();
        };
        const caught = [];
        const passes = [];
        let lastX = null;
        let next = 0;
        let jumped = false;
        let swingSince = 0;
        let holdingJump = false;
        const t0 = performance.now();
        const step = () => {
          const now = performance.now() - t0;
          const p = hk.player();
          const s = hk.engine.traversal.swing;
          // Where the hands were as he passed each rope (why a catch was missed).
          if (lastX !== null) {
            for (const [i, r] of ropes.entries()) {
              if ((lastX - r.anchor[0]) * (p.x - r.anchor[0]) <= 0 && lastX !== p.x) {
                passes.push({
                  rope: i,
                  hands: Math.round((p.y + 1.98) * 100) / 100,
                  dz: Math.round((p.z - r.anchor[2]) * 100) / 100,
                  end: Math.round(r.end[1] * 100) / 100,
                  state: p.state,
                });
              }
            }
          }
          lastX = p.x;
          if (p.state === 'swing') {
            if (caught.at(-1) !== s.rope) {
              caught.push(s.rope);
              next = order.indexOf(s.rope) + 1;
              swingSince = now;
              hk.button('jump', false);
              holdingJump = false;
            }
            hk.drive({ x: 1, z: 0, magnitude: 1 });
            const anchor = ropes[s.rope].anchor;
            // A big enough swing, on its way forward: let go, and keep holding jump for the wau.
            if (now - swingSince > 2200 && p.x > anchor[0] + 0.8 && s.vx > 4 && !holdingJump) {
              hk.button('jump', true);
              holdingJump = true;
            }
          } else if (next < order.length && !caught.length) {
            // The run-up to the first rope.
            hk.drive({ x: 1, z: 0, magnitude: 1, sprintHeld: true });
            if (p.x > ropes[order[0]].anchor[0] - 2.2 && !jumped && p.state === 'ground') {
              jumped = true;
              hk.button('jump', true);
              setTimeout(() => hk.button('jump', false), 220);
            }
          } else {
            hk.drive({ x: 1, z: 0, magnitude: 0.4 });
          }
          const done = caught.length >= order.length && p.state === 'ground';
          if (done || respawns > 0 || now > timeoutMs) {
            hk.drive(null);
            hk.button('jump', false);
            off();
            resolve({ caught, respawns, falls, passes, x: p.x, y: p.y, state: p.state, seconds: now / 1000 });
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    { order, timeoutMs },
  );
}

/**
 * Fights like a player who has learned the kuncian: walks to the nearest enemy and strikes; whenever a staggered
 * villager is in reach, presses the context button to lock and free them. Resolves with the kuncian count.
 */
export function fightWithKuncian(page, seconds) {
  return page.evaluate(
    (seconds) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        let locks = 0;
        const off = hk.engine.bus.on('combat:kuncian', ({ stage }) => stage === 'freed' && locks++);
        const t0 = performance.now();
        let lastPress = 0;
        const step = () => {
          const now = performance.now() - t0;
          const p = hk.player();
          const combat = hk.engine.combat;
          const enemies = hk.enemies().filter((e) => e.state !== 'defeated');
          if (!enemies.length || now > seconds * 1000) {
            hk.drive(null);
            off();
            resolve({ left: enemies.length, locks, seconds: now / 1000, health: combat.health });
            return;
          }
          if (combat.state === 'kuncian') {
            hk.drive(null);
          } else if (combat.kuncianTarget && now - lastPress > 150) {
            hk.drive(null);
            hk.button('context', true);
            setTimeout(() => hk.button('context', false), 50);
            lastPress = now;
          } else {
            const e = enemies.reduce((a, b) =>
              Math.hypot(a.x - p.x, a.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? a : b,
            );
            const dx = e.x - p.x;
            const dz = e.z - p.z;
            const dist = Math.hypot(dx, dz) || 1;
            hk.drive({ x: dx / dist, z: dz / dist, magnitude: dist > 1.7 ? 1 : 0.1 });
            if (dist <= 1.8 && now - lastPress > 300) {
              hk.button('strike', true);
              setTimeout(() => hk.button('strike', false), 40);
              lastPress = now;
            }
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    seconds,
  );
}

/**
 * Follows a line of points at a run (the terrace climb, Tok Belang's chase): steers at the next point and takes it
 * when within `radius` m (horizontal); banks are mantled and drops simply walked off. Resolves when the last point is
 * taken, when `until()` (evaluated in the page as a function body) holds, or after `timeoutMs`, with the points taken
 * and any respawns.
 */
export function followPoints(page, points, { radius = 1.4, timeoutMs = 60_000, until = null } = {}) {
  return page.evaluate(
    ([points, radius, timeoutMs, until]) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const stop = until ? new Function(until) : () => false;
        let respawns = 0;
        const off = hk.engine.bus.on('player:respawned', () => respawns++);
        const t0 = performance.now();
        let i = 0;
        const done = (reason) => {
          hk.drive(null);
          off();
          const p = hk.player();
          resolve({
            reason,
            taken: i,
            of: points.length,
            respawns,
            at: [p.x, p.y, p.z],
            seconds: (performance.now() - t0) / 1000,
          });
        };
        const step = () => {
          if (stop()) return done('until');
          if (performance.now() - t0 > timeoutMs) return done('timeout');
          const p = hk.player();
          while (i < points.length && Math.hypot(points[i][0] - p.x, points[i][2] - p.z) < radius) i++;
          if (i >= points.length) return done('end');
          const dx = points[i][0] - p.x;
          const dz = points[i][2] - p.z;
          const d = Math.hypot(dx, dz) || 1;
          hk.drive({ x: dx / d, z: dz / d, magnitude: 1 });
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    [points, radius, timeoutMs, until],
  );
}

/**
 * Buah Angin from a terrace lip: runs along `dir` ([x, z]), jumps once past `jumpAt` m along it from the start, holds
 * jump to open the wau, strikes `strikeAfter` s into the glide and lets go. Resolves with the dive's start and
 * landing events (or nulls).
 */
export function diveOff(page, dir, jumpAt, strikeAfter = 0.35) {
  return page.evaluate(
    ([dir, jumpAt, strikeAfter]) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const dives = [];
        const off = hk.engine.bus.on('player:dive', (e) => dives.push({ ...e }));
        const p0 = hk.player();
        const t0 = performance.now();
        let jumped = 0;
        let glided = 0;
        let struck = false;
        const finish = () => {
          hk.drive(null);
          hk.button('jump', false);
          off();
          resolve({
            start: dives.find((d) => d.stage === 'start') ?? null,
            land: dives.find((d) => d.stage === 'land') ?? null,
            seconds: (performance.now() - t0) / 1000,
          });
        };
        const step = () => {
          const now = performance.now();
          const p = hk.player();
          const along = (p.x - p0.x) * dir[0] + (p.z - p0.z) * dir[1];
          if (dives.some((d) => d.stage === 'land') || now - t0 > 8000) {
            setTimeout(finish, 400);
            return;
          }
          hk.drive({ x: dir[0], z: dir[1], magnitude: 1 });
          if (!jumped && along >= jumpAt) {
            hk.button('jump', true);
            jumped = now;
          }
          if (jumped && !glided && p.state === 'glide') glided = now;
          if (glided && !struck && now - glided >= strikeAfter * 1000) {
            struck = true;
            hk.button('jump', false);
            hk.button('strike', true);
            setTimeout(() => hk.button('strike', false), 60);
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    [dir, jumpAt, strikeAfter],
  );
}

/**
 * Plays a route the way a player would, to prove the critical path needs no teleport (D-081): drives toward each
 * waypoint `{ p: [x, y, z], r?, jump?: ms, slide?: true, sprint?: false }` at a sprint, firing its action on arrival
 * (`jump` holds jump that long: a wall-run's jump-off too), and on the ground jumps by itself at a gap or a drop just
 * ahead and when it makes no progress for a while (as a player would try). Resolves with how it ended, the respawns
 * (each with where it fell from) and the time.
 */
export function runRoute(page, route, { radius = 1.1, timeoutMs = 90_000, until = null, auto = true } = {}) {
  return page.evaluate(
    ([route, radius, timeoutMs, until, auto]) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const engine = hk.engine;
        const probe = engine.traversal.probe;
        const stop = until ? new Function(until) : () => false;
        const falls = [];
        let last = hk.player();
        const off = engine.bus.on('player:respawned', () => {
          falls.push({ wp: i, from: [last.x, last.y, last.z].map((v) => Math.round(v * 10) / 10) });
          // Back on the last safe ground: carry on from the waypoint nearest it (as a player would retry).
          const p = hk.player();
          let nearest = 0;
          for (let j = 0; j <= Math.min(i, route.length - 1); j++) {
            const dj = Math.hypot(route[j].p[0] - p.x, route[j].p[2] - p.z);
            if (dj < Math.hypot(route[nearest].p[0] - p.x, route[nearest].p[2] - p.z)) nearest = j;
          }
          i = nearest;
        });
        const t0 = performance.now();
        let i = 0;
        let jumpUp = 0;
        let slideUp = 0;
        let lastJump = 0;
        let best = Infinity;
        let bestAt = t0;
        const states = new Set();
        const done = (reason) => {
          hk.drive(null);
          hk.button('jump', false);
          hk.button('slide', false);
          off();
          const p = hk.player();
          resolve({
            reason,
            reached: i,
            of: route.length,
            respawns: falls.length,
            falls,
            at: [p.x, p.y, p.z].map((v) => Math.round(v * 10) / 10),
            states: [...states],
            seconds: Math.round((performance.now() - t0) / 100) / 10,
          });
        };
        const press = (action, ms, now) => {
          hk.button(action, true);
          if (action === 'jump') {
            jumpUp = now + ms;
            lastJump = now;
          } else slideUp = now + ms;
        };
        const step = () => {
          const now = performance.now();
          if (jumpUp && now > jumpUp) {
            hk.button('jump', false);
            jumpUp = 0;
          }
          if (slideUp && now > slideUp) {
            hk.button('slide', false);
            slideUp = 0;
          }
          if (stop()) return done('until');
          if (now - t0 > timeoutMs) return done('timeout');
          const p = hk.player();
          if (p.state !== 'respawn') last = p;
          states.add(p.state);
          while (i < route.length) {
            const w = route[i];
            if (Math.hypot(w.p[0] - p.x, w.p[2] - p.z) > (w.r ?? radius) || Math.abs(w.p[1] - p.y) > 2.2)
              break;
            if (w.jump) press('jump', w.jump, now);
            if (w.slide) press('slide', 300, now);
            i++;
            best = Infinity;
          }
          if (i >= route.length) return done('end');
          const t = route[i].p;
          const dx = t[0] - p.x;
          const dz = t[2] - p.z;
          const d = Math.hypot(dx, dz) || 1;
          hk.drive({ x: dx / d, z: dz / d, magnitude: 1, sprintHeld: route[i].sprint ?? true });
          if (d < best - 0.3) {
            best = d;
            bestAt = now;
          }
          if (auto && p.state === 'ground' && !jumpUp && now - lastJump > 450) {
            // A gap or a drop of a metre or more half a metre ahead: jump it.
            const drop = probe.groundBelow(
              { x: p.x + (dx / d) * 0.55, y: p.y + 1, z: p.z + (dz / d) * 0.55 },
              6,
            );
            if (drop > 2.05 && t[1] > p.y - 1.5) press('jump', 320, now);
            // Stuck against something for a second: try a jump (mantles and ledge grabs follow by themselves).
            else if (now - bestAt > 1000) {
              press('jump', 320, now);
              bestAt = now;
            }
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    [route, radius, timeoutMs, until, auto],
  );
}

/**
 * The Laluan Akar route (3.1, D-084) for `runRoute`, in course coordinates from the `akar_start` marker (its yaw is the
 * course's direction): s metres along, l to the side (the trail's south is +), h above the start. Up the logs and the
 * tualang's root, off it to the trunk's right, round the forward root, through the arch, to the glade.
 */
export function akarRoute(page) {
  return page.evaluate(() => {
    const m = window.__hk.engine.world.markers.akar_start;
    const [dx, dz] = [Math.sin(m.yaw), Math.cos(m.yaw)];
    const [sx, sz] = [-dz, dx];
    const at = (s, l, h, r) => ({
      p: [m.p.x + dx * s + sx * l, m.p.y + h, m.p.z + dz * s + sz * l],
      ...(r ? { r } : {}),
    });
    return [
      at(3, 0, 1.2),
      at(16.5, 0, 1.2),
      at(20.5, 1.2, 1.5),
      at(33.5, 1.2, 1.5),
      at(36.4, 0.4, 0.3),
      at(40.7, 0.2, 3),
      at(43.2, 0.1, 4.9, 1.2),
      at(44.8, 5, 0.3, 1.6),
      at(51.8, 7.1, 0.1, 1.6),
      at(53.6, 0, 0),
      at(56.5, 0, 0, 1.0),
      at(86.2, -10, -0.1, 3),
    ];
  });
}
