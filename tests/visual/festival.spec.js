import { expect, test } from './fixtures.js';
import { boot, flyFestivalRace, reach, watch } from './helpers.js';

/** Places Bayu on the ground at (x, z) facing yaw (radians) and waits until he has landed and stands still. */
async function stand(page, [x, z], yaw) {
  await page.evaluate(
    ([x, z, yaw]) => {
      const hk = window.__hk;
      hk.teleport([x, 30, z]);
      hk.engine.traversal.facing = yaw;
      hk.engine.cameraSystem.snapBehind(yaw);
    },
    [x, z, yaw],
  );
  // The fall from 30 m takes a moment; the state right after the teleport is stale.
  await page.waitForFunction(
    () => {
      const p = window.__hk.player();
      return p.y < 25 && p.state === 'ground';
    },
    null,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(400);
}

test('rope swing: a running jump catches the rope, pumping builds the arc, a leap glides on to the next rope', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'movement does not depend on the render backend');
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=sawah', testQuery]);
  const ropes = await page.evaluate(() => window.__hk.ropes().ropes);
  const [first, second] = ropes;
  // On the dry ground west of the field, facing east along the 2.2 crossing (no ink in free roam).
  await stand(page, [first.anchor[0] - 5, first.anchor[2]], Math.PI / 2);
  const run = await page.evaluate(
    (ax) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const t0 = performance.now();
        const seen = new Set();
        let caught = null;
        let low = Infinity;
        let high = -Infinity;
        let released = false;
        let jumped = false;
        let next = -1;
        let left = false;
        const step = () => {
          const now = performance.now() - t0;
          const p = hk.player();
          const held = hk.ropes().held;
          seen.add(p.state);
          if (p.state === 'swing' && !released) {
            caught ??= now;
            low = Math.min(low, p.y);
            high = Math.max(high, p.y);
          }
          if (caught === null) {
            hk.drive({ x: 1, z: 0, magnitude: 1, sprintHeld: true });
            if (p.x > ax - 2.2 && !jumped) {
              jumped = true;
              hk.button('jump', true);
              setTimeout(() => hk.button('jump', false), 220);
            }
          } else if (!released) {
            hk.drive({ x: 1, z: 0, magnitude: 1 }); // pump along the swing
            // Let go on the way forward from a big swing, holding jump: the wau opens on the way down.
            if (now - caught > 4000 && p.x > ax + 1.5 && hk.engine.traversal.swing.vx > 3) {
              hk.button('jump', true);
              released = true;
            }
          } else hk.drive({ x: 1, z: 0, magnitude: 0.5 });
          if (released && p.state !== 'swing') left = true;
          if (left && p.state === 'swing') next = held; // caught the next rope out of the glide
          if ((released && (p.state === 'ground' || next >= 0)) || now > 15_000) {
            hk.drive(null);
            hk.button('jump', false);
            resolve({ caught, arc: high - low, states: [...seen], x: p.x, released, next });
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    first.anchor[0],
  );
  console.info(`[${testInfo.project.name}] rope: ${JSON.stringify(run)}`);
  expect(run.caught).not.toBeNull();
  expect(run.arc).toBeGreaterThan(2.5); // pumping built a real arc
  expect(run.released).toBe(true);
  // The leap carries him on to the next rope (2.2's crossing; straight there, or through a glide when he lets go
  // lower), or at least a glide well on across the bank.
  expect(run.next === 1 || (run.states.includes('glide') && run.x > first.anchor[0] + 5)).toBe(true);
  if (run.next === 1) expect(Math.abs(run.x - second.anchor[0])).toBeLessThan(5);
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});

test('2.1: Pak Mail gives Tok Wan’s wau, the lesson through two hoops, and the kite race against Adi', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the story does not depend on the render backend');
  test.setTimeout(300_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=2.1', testQuery]);
  await reach(page, '2.1', 'arrive');
  expect(await page.evaluate(() => window.__hk.engine.abilities.has('glide'))).toBe(false);
  await page.evaluate(() => window.__hk.teleport([-30, 3, 40]));
  await reach(page, '2.1', 'pakmail');
  await page.waitForFunction(() => window.__hk.npcs().pakmail?.mode === 'idle', null, { timeout: 15_000 });
  const stall = await page.evaluate(() => window.__hk.engine.world.markers.pakmail.p.toArray());
  await page.evaluate(([x, y, z]) => window.__hk.teleport([x + 1.5, y + 0.5, z + 1.5]), stall);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('60-pak-mail.png') });
  await reach(page, '2.1', 'tower', 40_000);
  expect(await page.evaluate(() => window.__hk.engine.abilities.has('glide'))).toBe(true);

  // The lesson: from the top of the launch tower through the two hoops.
  const top = await page.evaluate(() =>
    window.__hk.engine.world.triggers.find((t) => t.id === 's_tower_top').center.toArray(),
  );
  await page.evaluate(([x, y, z]) => window.__hk.teleport([x, y, z]), top);
  await reach(page, '2.1', 'lesson');
  const lesson = await flyFestivalRace(page, { step: 'lesson', fromDeck: true, timeoutMs: 30_000 });
  console.info(`[${testInfo.project.name}] lesson: ${JSON.stringify({ ...lesson, story: undefined })}`);
  await reach(page, '2.1', 'ready', 10_000);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('61-adi-dares.png') });

  // The race: Bayu flies the line, Adi runs and glides his.
  const start = await page.evaluate(() => window.__hk.engine.world.markers.race_start.p.toArray());
  await page.evaluate(([x, y, z]) => window.__hk.teleport([x, y + 0.3, z]), start);
  await reach(page, '2.1', 'race');
  await page.waitForFunction(() => window.__hk.race()?.running, null, { timeout: 30_000 });
  expect((await page.evaluate(() => window.__hk.npcs())).adi.mode).toBe('run');
  const race = await flyFestivalRace(page, { step: 'race', timeoutMs: 120_000 });
  console.info(`[${testInfo.project.name}] race: ${JSON.stringify({ ...race, story: undefined })}`);
  await reach(page, '2.1', 'home', 5000);
  await expect(page.locator('.hk-race__result')).toHaveClass(/is-visible/);
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('62-race-result.png') });
  const result = await page.evaluate(() => ({
    best: window.__hk.race().best['2.1'],
    won: window.__hk.story().flags['race_2.1_won'],
  }));
  console.info(`[${testInfo.project.name}] result: ${JSON.stringify(result)}`);
  expect(race.respawns).toBe(0);
  expect(race.gates.passed).toBeGreaterThanOrEqual(5); // a fair flight passes most hoops
  expect(result.best).toBeGreaterThan(20);
  expect(result.won).toBe(true);
  await page.waitForFunction(() => window.__hk.story().completed.includes('2.1'), null, { timeout: 30_000 });
  expect((await page.evaluate(() => window.__hk.savedDoc())).progression.achievements.wau_bulan).toBeTruthy();
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});

test('Gelung Sawah trial: the hoops on the clock, a medal, and a ghost that glides the best run', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the trial does not depend on the render backend');
  test.setTimeout(240_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=sawah', testQuery]);
  await page.evaluate(() => {
    window.__hk.engine.saveDoc.missions.completed['2.1'] = true;
    window.__hk.engine.trials.start('wau_2.1');
  });
  await page.waitForFunction(() => window.__hk.engine.trials.active?.phase === 'run', null, {
    timeout: 10_000,
  });
  const run = await flyFestivalRace(page, { trial: true, timeoutMs: 120_000 });
  console.info(`[${testInfo.project.name}] trial run: ${JSON.stringify({ ...run, story: undefined })}`);
  await expect(page.locator('.hk-results')).toBeVisible();
  const saved = await page.evaluate(() => window.__hk.engine.saveDoc.competitive);
  const ghost = saved.ghosts['wau_2.1'];
  console.info(
    `[${testInfo.project.name}] trial: ${JSON.stringify({ time: ghost.time, medal: saved.medals['wau_2.1'] })}`,
  );
  expect(run.hoops.filter((h) => h.passed)).toHaveLength(7);
  expect(saved.medals['wau_2.1']).toBe('gold'); // a clean flight of every hoop is a gold run
  expect(ghost.states.filter((s) => s === 2).length).toBeGreaterThan(50); // the ghost remembers gliding
  await page.screenshot({ path: testInfo.outputPath('63-trial-results.png') });
  // Retry: the ghost flies the best run while Bayu waits at the start.
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__hk.engine.trials.active?.phase === 'run', null, {
    timeout: 10_000,
  });
  await page.waitForFunction(() => window.__hk.engine.trials._ghost?._state === 'glide', null, {
    timeout: 15_000,
  });
  await page.screenshot({ path: testInfo.outputPath('64-ghost-glides.png') });
  await page.evaluate(() => window.__hk.engine.trials.exit());
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});
