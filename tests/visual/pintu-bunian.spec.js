import { expect, test } from './fixtures.js';
import { akarRoute, boot, followPoints, reach, runRoute, watch } from './helpers.js';

/** 3.1 Pintu Bunian (D-084): the first arch, Embun, the arches opened, Laluan Akar under the clock, the glade. */
test('3.1: Embun at the first arch, the Root Path trial through the shortcut, her verdict, the trial unlocked', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the story does not depend on the render backend');
  test.setTimeout(240_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=3.1', testQuery]);
  await reach(page, '3.1', 'edge', 30_000);
  expect(await page.evaluate(() => window.__hk.engine.abilities.has('shortcut'))).toBe(false);
  await page.waitForTimeout(800);
  await page.screenshot({ path: testInfo.outputPath('50-forest-edge.png') });
  // Along the trail to the first arch.
  const arch = await page.evaluate(() => window.__hk.engine.world.markers.pintu_bunian.p.toArray());
  const walk = await followPoints(page, [[-130, 0, 84], arch], { radius: 3, timeoutMs: 40_000 });
  expect(walk.reason).toBe('end');
  await reach(page, '3.1', 'embun', 10_000);
  await page.waitForFunction(() => window.__hk.story().cutscene === 'k_embun_arch', null, {
    timeout: 15_000,
  });
  await page.waitForTimeout(8500);
  await page.screenshot({ path: testInfo.outputPath('51-embun.png') });
  await reach(page, '3.1', 'trial', 40_000);
  expect(await page.evaluate(() => window.__hk.engine.abilities.has('shortcut'))).toBe(true);
  await page.waitForFunction(() => window.__hk.race()?.running, null, { timeout: 10_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('52-trial-start.png') });
  const run = await runRoute(page, await akarRoute(page), {
    timeoutMs: 90_000,
    until: "return window.__hk.story().step === 'glade'",
  });
  console.info(`[${testInfo.project.name}] trial run: ${JSON.stringify(run)}`);
  expect(['until', 'end']).toContain(run.reason);
  const result = await page.evaluate(() => {
    const doc = window.__hk.engine.saveDoc;
    return { best: doc.missions.best['3.1'], won: doc.story.flags['race_3.1_won'] };
  });
  console.info(`[${testInfo.project.name}] result: ${JSON.stringify(result)}`);
  expect(result.best).toBeGreaterThan(5);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('53-glade.png') });
  await page.waitForFunction(() => window.__hk.story().completed.includes('3.1'), null, { timeout: 40_000 });
  // The trial now waits in the pause menu.
  const trial = await page.evaluate(() => window.__hk.engine.trials.status('akar_3.1'));
  expect(trial).toEqual({ unlocked: true, here: true });
  expect(problems).toEqual([]);
  expect(await page.evaluate(() => window.__hk.errors())).toEqual([]);
});
