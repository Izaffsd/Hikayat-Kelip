import { expect, test } from './fixtures.js';
import { boot, followPoints, watch } from './helpers.js';

/** Puts Bayu at a marker facing `yaw` (radians) and lets the view settle. */
async function stand(page, marker, yaw, offset = [0, 0, 0]) {
  await page.evaluate(
    ([marker, yaw, offset]) => {
      const hk = window.__hk;
      const p = hk.engine.world.markers[marker].p;
      hk.teleport([p.x + offset[0], p.y + offset[1], p.z + offset[2]]);
      hk.engine.traversal.facing = yaw;
      hk.engine.cameraSystem.snapBehind(yaw);
    },
    [marker, yaw, offset],
  );
  await page.waitForFunction(() => window.__hk.player().state === 'ground', null, { timeout: 8000 });
  await page.waitForTimeout(1200);
}

test('Hutan Larangan: the forest region, its views by day and by night', async ({
  page,
  testQuery,
}, testInfo) => {
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=hutan', testQuery]);
  expect(await page.evaluate(() => window.__hk.engine.world.dayNight.preset)).toBe('forest');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('a0-edge.png') });
  const stats = await page.evaluate(() => window.__hk.stats());
  console.info(`[${testInfo.project.name}] stats at the edge: ${JSON.stringify(stats)}`);
  await stand(page, 'glade', Math.PI * 0.8, [0, 0, 8]);
  await page.screenshot({ path: testInfo.outputPath('a1-glade.png') });
  await stand(page, 'crossing', Math.PI * 0.9);
  await page.screenshot({ path: testInfo.outputPath('a2-crossing.png') });
  await stand(page, 'arena_rimba', Math.PI, [0, 0, 10]);
  await page.screenshot({ path: testInfo.outputPath('a3-highland.png') });
  // Night: the glowing forest.
  await page.evaluate(() => window.__hk.engine.world.dayNight.set('forest_night'));
  await stand(page, 'glade', Math.PI * 0.8, [0, 0, 8]);
  await page.screenshot({ path: testInfo.outputPath('a4-glade-night.png') });
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});

test('Hutan Larangan: the trail can be walked from the edge to the highland', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'movement does not depend on the render backend');
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=hutan', testQuery]);
  const trail = await page.evaluate(() => window.__hk.engine.world.paths.trail.map((p) => p.toArray()));
  const walk = await followPoints(page, trail.slice(1), { radius: 2.2, timeoutMs: 120_000 });
  console.info(`[${testInfo.project.name}] trail: ${JSON.stringify(walk)}`);
  expect(walk.reason).toBe('end');
  expect(walk.respawns).toBe(0);
  expect(problems).toEqual([]);
});

test('Embun, keeper of the Bunian, at the glade: shimmering, floating, by day and by night', async ({
  page,
  testQuery,
}, testInfo) => {
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  // The story must run for its actors: start at the end of Chapter 2, then go to the forest.
  await boot(page, ['mission=2.4', 'step=page', testQuery]);
  await page.evaluate(() => window.__hk.engine.changeRegion('hutan', 'glade'));
  await page.waitForFunction(
    () => window.__hk.engine.sceneId === 'hutan' && !window.__hk.engine._regionLoading,
    null,
    {
      timeout: 30_000,
    },
  );
  await page.evaluate(() =>
    window.__hk.engine.story.actors.npcCommand('embun', { do: 'place', at: 'marker:embun' }),
  );
  await page.waitForFunction(() => window.__hk.engine.story.actors.npc('embun')?.visible === true, null, {
    timeout: 20_000,
  });
  const look = async (name) => {
    await page.evaluate(() => {
      const hk = window.__hk;
      const e = hk.engine.story.actors.npc('embun');
      const p = e.position;
      const yaw = e.yaw;
      // In front of her, a little to her side, at her eye height.
      hk.view(
        [
          p.x + Math.sin(yaw) * 3.2 + Math.cos(yaw) * 0.8,
          p.y + 1.75,
          p.z + Math.cos(yaw) * 3.2 - Math.sin(yaw) * 0.8,
        ],
        [p.x, p.y + 1.25, p.z],
      );
    });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: testInfo.outputPath(name) });
  };
  await look('e0-embun-day.png');
  const hover = await page.evaluate(() => {
    const e = window.__hk.engine.story.actors.npc('embun');
    return e.avatar.root.position.y - e.position.y;
  });
  expect(hover).toBeGreaterThan(0.08);
  await page.evaluate(() => window.__hk.engine.world.dayNight.set('forest_night'));
  await look('e1-embun-night.png');
  await page.evaluate(() => window.__hk.view(null));
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});
