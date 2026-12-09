import { expect, test } from './fixtures.js';
import { boot, diveOff, fight, followPoints, reach, watch } from './helpers.js';

test('2.3: up the hill, Tok Belang down the terraces from scarecrow to scarecrow, the swarm, Buah Angin, Pak Mail', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the story does not depend on the render backend');
  test.setTimeout(300_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=2.3', testQuery]);
  await reach(page, '2.3', 'hill', 30_000);
  await page.evaluate(() => {
    window.__pounces = [];
    window.__hk.engine.bus.on('story:tigerPounce', ({ index }) => window.__pounces.push(index));
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: testInfo.outputPath('80-hill.png') });

  // Up the terraces from the west paddies to the crown's north-east edge.
  const crown = await page.evaluate(() =>
    window.__hk.engine.world.triggers.find((t) => t.id === 's_crown_east').center.toArray(),
  );
  const climb = await followPoints(page, [crown], { radius: 2.5, timeoutMs: 45_000 });
  console.info(`[${testInfo.project.name}] climb: ${JSON.stringify(climb)}`);
  expect(climb.reason).toBe('end');
  await reach(page, '2.3', 'chase', 10_000);
  await page.waitForFunction(() => window.__pounces.length >= 1, null, { timeout: 8000 });
  await page.screenshot({ path: testInfo.outputPath('81-first-scarecrow.png') });

  // After him: the chase line, switchback by switchback, to the ring above the old scarecrow.
  // (A player who sees the swarm's ground from the ring above stops there: so does the bot.)
  const path = await page.evaluate(() => {
    const world = window.__hk.engine.world;
    const points = world.paths.belang_chase.map((p) => p.toArray());
    const view = world.markers.swarm_view.p;
    const near = points.reduce(
      (best, p, i) =>
        Math.hypot(p[0] - view.x, p[2] - view.z) <
        Math.hypot(points[best][0] - view.x, points[best][2] - view.z)
          ? i
          : best,
      0,
    );
    return points.slice(2, near + 1).concat([[view.x, view.y, view.z]]);
  });
  const chase = await followPoints(page, path, {
    radius: 1.6,
    timeoutMs: 90_000,
    until: "return window.__hk.story().step === 'reveal'",
  });
  console.info(`[${testInfo.project.name}] chase: ${JSON.stringify(chase)}`);
  expect(['until', 'end']).toContain(chase.reason);
  expect(chase.respawns).toBe(0);
  const pounces = await page.evaluate(() => window.__pounces);
  expect(pounces.slice(0, 4)).toEqual([0, 1, 2, 3]);
  await reach(page, '2.3', 'reveal', 20_000);
  const tiger = await page.evaluate(() => window.__hk.tiger());
  console.info(`[${testInfo.project.name}] tiger at the end: ${JSON.stringify(tiger)}`);

  // The cutscene: the old scarecrow falls and the swarm pours out; then the tiger leaves.
  await page.waitForFunction(() => window.__hk.story().cutscene === 'k_belang_wisps', null, {
    timeout: 5000,
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: testInfo.outputPath('82-pounce.png') });
  await page.waitForFunction(
    () => window.__hk.enemies().filter((e) => e.archetype === 'wisp').length === 7,
    null,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(2600);
  await page.screenshot({ path: testInfo.outputPath('82b-swarm.png') });
  await reach(page, '2.3', 'page', 30_000);
  const fallen = await page.evaluate(
    () => [...window.__hk.engine.story.actors.props.values()].filter((p) => p.userData.fallen).length,
  );
  expect(fallen).toBe(5);
  expect(await page.evaluate(() => window.__hk.buah().learned)).toContain('angin');
  await page.waitForTimeout(600);
  expect(await page.locator('.hk-buah-page.is-visible').count()).toBe(1);
  await page.screenshot({ path: testInfo.outputPath('83-page.png') });

  // Buah Angin: off the ring's lip toward the swarm (east), the wau, strike.
  await page.evaluate(() => {
    const hk = window.__hk;
    const m = hk.engine.world.markers.swarm_view.p;
    hk.teleport([m.x - 1.5, m.y + 0.2, m.z]);
    hk.engine.traversal.facing = Math.PI / 2;
    hk.engine.cameraSystem.snapBehind(Math.PI / 2);
  });
  await page.waitForTimeout(700);
  const dive = await diveOff(page, [1, 0], 3.2, 0.3);
  console.info(`[${testInfo.project.name}] dive: ${JSON.stringify(dive)}`);
  expect(dive.start).not.toBeNull();
  expect(dive.land).not.toBeNull();
  expect(dive.land.hits).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('84-landed.png') });
  await page.waitForFunction(() => ['swarm', 'pakmail', 'talk'].includes(window.__hk.story().step), null, {
    timeout: 8000,
  });

  const fought = await fight(page, 60);
  console.info(`[${testInfo.project.name}] swarm: ${JSON.stringify(fought)}`);
  expect(fought.left).toBe(0);
  await reach(page, '2.3', 'pakmail', 15_000);
  await reach(page, '2.3', 'talk', 30_000);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('85-pakmail.png') });
  const mail = await page.evaluate(() => window.__hk.npcs().pakmail);
  console.info(`[${testInfo.project.name}] pak mail: ${JSON.stringify(mail)}`);
  await page.waitForFunction(() => window.__hk.story().completed.includes('2.3'), null, { timeout: 60_000 });
  expect(await page.evaluate(() => window.__hk.npcs().pakmail.ink)).toBeGreaterThan(0.2);
  const doc = await page.evaluate(() => window.__hk.savedDoc());
  expect(doc.missions.completed['2.3']).toBe(true);
  expect(doc.progression.buah).toEqual(['angin']);
  expect(doc.progression.achievements.buah_pertama).toBeTruthy();
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});

test('Buah Angin: the dive pose, the swoop and the landing ring (both backends)', async ({
  page,
  testQuery,
}, testInfo) => {
  test.setTimeout(150_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=sawah', testQuery]);
  await page.evaluate(() => {
    const hk = window.__hk;
    hk.learnBuah('angin');
    hk.engine.world.dayNight.set('dusk');
    hk.encounter('sawah_swarm');
    const m = hk.engine.world.markers.swarm_view.p;
    hk.teleport([m.x - 1.5, m.y + 0.2, m.z]);
    hk.engine.traversal.facing = Math.PI / 2;
    hk.engine.cameraSystem.snapBehind(Math.PI / 2);
  });
  await page.waitForFunction(() => window.__hk.buah().page === 'angin');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('86-page-card.png') });
  // Catch the pose mid-dive.
  await page.evaluate(() => {
    const hk = window.__hk;
    const off = hk.engine.bus.on('player:dive', ({ stage }) => {
      if (stage !== 'start') return;
      off();
      setTimeout(() => {
        window.__divePaused = true;
        hk.engine.time.hitStop(1.5);
      }, 160);
    });
  });
  const diving = diveOff(page, [1, 0], 3.2, 0.3);
  await page.waitForFunction(() => window.__divePaused === true, null, { timeout: 10_000 });
  await page.screenshot({ path: testInfo.outputPath('86b-diving.png') });
  const dive = await diving;
  console.info(`[${testInfo.project.name}] dive: ${JSON.stringify(dive)}`);
  expect(dive.land?.hits).toBeGreaterThanOrEqual(1);
  // The swoop ends (recovery 0.3 s after the landing's hit stops; waited for, not timed, so a slow frame is fine).
  await page.waitForFunction(() => window.__hk.combat().state !== 'dive', null, { timeout: 3_000 });
  await page.screenshot({ path: testInfo.outputPath('87-after-dive.png') });
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});
