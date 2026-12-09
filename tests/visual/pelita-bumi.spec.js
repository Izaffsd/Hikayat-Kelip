import { expect, test } from './fixtures.js';
import { boot, fightWithKuncian, followPoints, reach, tap, watch } from './helpers.js';

test('2.4: the storm, Pak Mail turns, the jadian with his herd, the flood, freed, the Pelita Bumi and page 2', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the story does not depend on the render backend');
  test.setTimeout(420_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=2.4', testQuery]);
  await reach(page, '2.4', 'storm', 30_000);
  expect(await page.evaluate(() => !!window.__hk.engine.world.rain)).toBe(true);
  await page.evaluate(() => {
    window.__seen = { phases: [], herd: [], blocked: 0, trampled: 0, locks: 0 };
    const bus = window.__hk.engine.bus;
    bus.on('enemy:phase', ({ phase }) => window.__seen.phases.push(phase));
    bus.on('combat:herd', ({ stage }) => window.__seen.herd.push(stage));
    bus.on('enemy:blocked', () => window.__seen.blocked++);
    bus.on('combat:kuncian', ({ stage }) => stage !== 'lock' && window.__seen.locks++);
    bus.on('combat:herdHit', ({ target }) => target === 'enemy' && window.__seen.trampled++);
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('90-storm.png') });

  // Down to the paddy by the river: Pak Mail turns.
  const edge = await page.evaluate(() =>
    window.__hk.engine.world.triggers.find((t) => t.id === 's_flood_edge').center.toArray(),
  );
  const walk = await followPoints(page, [edge], { radius: 3, timeoutMs: 30_000 });
  expect(walk.reason).toBe('end');
  await page.waitForFunction(() => window.__hk.story().cutscene === 'k_pakmail_turns', null, {
    timeout: 8000,
  });
  await page.waitForTimeout(5200);
  await page.screenshot({ path: testInfo.outputPath('91-turns.png') });
  await reach(page, '2.4', 'fight', 20_000);
  await page.waitForFunction(() => window.__hk.enemies().some((e) => e.archetype === 'pakmail'), null, {
    timeout: 8000,
  });
  await page.waitForTimeout(2600);
  await page.screenshot({ path: testInfo.outputPath('92-jadian.png') });

  // The fight (the bot cannot be defeated: this test is about the story's flow, the unit tests about the rules).
  await page.evaluate(() => {
    window.__hk.engine.combat.minHealth = 1;
  });
  const first = await fightWithKuncian(page, 120);
  console.info(`[${testInfo.project.name}] fight: ${JSON.stringify(first)}`);
  const seen = await page.evaluate(() => window.__seen);
  console.info(`[${testInfo.project.name}] seen: ${JSON.stringify(seen)}`);
  expect(first.left).toBe(0);
  expect(seen.phases).toEqual(expect.arrayContaining([1, 2]));
  expect(seen.herd).toEqual(expect.arrayContaining(['spawn', 'warn', 'run']));
  expect(seen.locks).toBeGreaterThanOrEqual(2);
  await reach(page, '2.4', 'freed', 20_000);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: testInfo.outputPath('93-freed.png') });
  await reach(page, '2.4', 'climb', 30_000);
  await page.waitForFunction(() => window.__hk.water() < 0.3, null, { timeout: 20_000 });

  // Up the terraces to the Pelita Bumi, and light it.
  const pelita = await page.evaluate(() => window.__hk.engine.world.markers.pelita_bumi.p.toArray());
  const climb = await followPoints(page, [pelita], { radius: 1.6, timeoutMs: 60_000 });
  console.info(`[${testInfo.project.name}] climb: ${JSON.stringify(climb)}`);
  expect(climb.reason).toBe('end');
  await tap(page, 'context');
  await page.waitForFunction(() => window.__hk.story().cutscene === 'k_pelita_bumi', null, { timeout: 8000 });
  await page.waitForTimeout(7000);
  await page.screenshot({ path: testInfo.outputPath('94-pelita-bumi.png') });
  await page.waitForFunction(() => window.__hk.story().completed.includes('2.4'), null, { timeout: 40_000 });
  const doc = await page.evaluate(() => window.__hk.savedDoc());
  expect(doc.story.pages).toContain(2);
  expect(doc.story.flags.pelita_bumi).toBe(true);
  expect(doc.progression.achievements.pelita_bumi).toBeTruthy();
  // Chapter 2 is over: on to the edge of Hutan Larangan, saved there (a reload resumes in the forest).
  await page.waitForFunction(
    () => window.__hk.engine.sceneId === 'hutan' && !window.__hk.engine._regionLoading,
    null,
    {
      timeout: 30_000,
    },
  );
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('95-hutan-edge.png') });
  expect((await page.evaluate(() => window.__hk.savedDoc())).checkpoint.region).toBe('hutan');
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});

test('the harimau jadian, the herd and a stampede in the flooded paddy (both backends)', async ({
  page,
  testQuery,
}, testInfo) => {
  test.setTimeout(150_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=sawah', testQuery]);
  await page.evaluate(() => {
    const hk = window.__hk;
    hk.engine.world.dayNight.set('storm');
    hk.engine.world.setWeather('storm');
    hk.engine.world.setWaterLevel(0.8);
    hk.engine.combat.minHealth = 1;
    hk.encounter('sawah_pakmail');
    hk.teleport([102, 0.7, 52]);
    hk.engine.traversal.facing = Math.PI / 2;
    hk.engine.cameraSystem.snapBehind(Math.PI / 2);
  });
  await page.waitForFunction(() => window.__hk.engine.enemyViews.herd.length === 5, null, {
    timeout: 10_000,
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('95-herd.png') });
  // Catch him mid-pounce.
  await page.waitForFunction(
    () => window.__hk.engine.director.enemies.some((e) => e.airborne && e.dashProgress > 0.3),
    null,
    { timeout: 20_000, polling: 16 },
  );
  await page.evaluate(() => window.__hk.engine.time.hitStop(1.2));
  await page.screenshot({ path: testInfo.outputPath('96-pounce.png') });
  // A stampede across the paddy.
  await page.evaluate(() => window.__hk.engine.director.herd.stampede(-1));
  await page.waitForFunction(
    () => window.__hk.engine.director.herd.kerbau.some((k) => k.state === 'run'),
    null,
    {
      timeout: 5000,
    },
  );
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath('97-stampede.png') });
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});
