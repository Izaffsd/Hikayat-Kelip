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
            if (st === 'glide' && above > 1.2) hk.drive({ x: dx / dist, z: dz / dist, magnitude: 1 });
            else if (Math.abs(delta) > 0.06) {
              const side = heading + Math.sign(delta) * (Math.PI / 2);
              hk.drive({ x: Math.sin(side), z: Math.cos(side), magnitude: Math.min(1, Math.abs(delta) * 3) });
            } else hk.drive(null);
          } else {
            if (holding) {
              hk.button('jump', false);
              holding = false;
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
