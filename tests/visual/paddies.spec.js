import { expect, test } from './fixtures.js';
import { boot, crossRopes, fightWithKuncian, reach, watch } from './helpers.js';

test('2.2: the whispers, Kelam’s ink floods the paddies, the ropes across, kuncian frees the hunters, a roar', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the story does not depend on the render backend');
  test.setTimeout(300_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=2.2', testQuery]);
  await reach(page, '2.2', 'whispers');
  expect(await page.evaluate(() => window.__hk.engine.world.dayNight.preset)).toBe('night');
  expect(await page.evaluate(() => window.__hk.engine.world.inkPools.active)).toBe(false);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('70-night-watch.png') });

  // To the ink's edge: the flood rises.
  const edge = await page.evaluate(() =>
    window.__hk.engine.world.triggers.find((t) => t.id === 's_ink_edge').center.toArray(),
  );
  await page.evaluate(([x, y, z]) => window.__hk.teleport([x - 1.5, y, z]), edge);
  await reach(page, '2.2', 'ropes', 20_000);
  await page.waitForFunction(() => window.__hk.engine.world.inkPools.level > 0.99, null, { timeout: 12_000 });
  await page.screenshot({ path: testInfo.outputPath('71-ink-flood.png') });
  // The ink sends Bayu back: walking into it is a respawn on the dry bank. (A teleport into it lands him on dry
  // ground instead: respawns never choose the ink.)
  await page.evaluate(() => window.__hk.teleport([-60, 1.2, -70]));
  await page.waitForFunction(() => window.__hk.player().state === 'ground', null, { timeout: 8000 });
  const fell = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const off = hk.engine.bus.on('player:fell', ({ reason }) => {
          off();
          hk.drive(null);
          resolve(reason);
        });
        hk.drive({ x: 1, z: 0, magnitude: 1 });
        setTimeout(() => {
          hk.drive(null);
          resolve(null);
        }, 5000);
      }),
  );
  expect(fell).toBe('kelam');
  await page.waitForFunction(() => window.__hk.player().state === 'ground', null, { timeout: 8000 });
  expect(await page.evaluate(() => window.__hk.player().x)).toBeLessThan(-57);

  // Across on the ropes, rope to rope, to the island.
  const start = await page.evaluate(() => window.__hk.engine.world.markers.ropes.p.toArray());
  await page.evaluate(([x, y, z]) => {
    const hk = window.__hk;
    hk.teleport([x, y + 0.3, z]);
    hk.engine.traversal.facing = Math.PI / 2;
    hk.engine.cameraSystem.snapBehind(Math.PI / 2);
  }, start);
  await page.waitForTimeout(800);
  const crossing = await crossRopes(page, [0, 1, 2]);
  console.info(`[${testInfo.project.name}] crossing: ${JSON.stringify(crossing)}`);
  expect(crossing.respawns).toBe(0);
  expect(crossing.caught).toEqual([0, 1, 2]);
  await reach(page, '2.2', 'hunters', 15_000);
  await page.waitForFunction(() => window.__hk.enemies().some((e) => e.archetype === 'hunter'), null, {
    timeout: 15_000,
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('72-hunters.png') });
  // A spear or net in flight.
  await page.waitForFunction(() => window.__hk.engine.director.projectiles.some((p) => p.landed <= 0), null, {
    timeout: 15_000,
  });
  await page.waitForTimeout(120);
  await page.screenshot({ path: testInfo.outputPath('72b-thrown.png') });

  // The fight: close in, stagger, kuncian.
  const fought = await fightWithKuncian(page, 90);
  console.info(`[${testInfo.project.name}] hunters: ${JSON.stringify(fought)}`);
  expect(fought.left).toBe(0);
  expect(fought.locks).toBeGreaterThanOrEqual(1); // at least one hunter freed by a kuncian
  await reach(page, '2.2', 'roar', 15_000);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('73-freed.png') });
  await page.waitForFunction(() => window.__hk.story().completed.includes('2.2'), null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__hk.engine.world.inkPools.level)).toBeLessThan(1);
  const doc = await page.evaluate(() => window.__hk.savedDoc());
  expect(doc.missions.completed['2.2']).toBe(true);
  expect(doc.progression.achievements.kuncian_pertama).toBeTruthy();
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});
