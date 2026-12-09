import { test } from './fixtures.js';
import { boot, reach } from './helpers.js';

// Scratch views for layout work (not part of the suite's claims).
test('look', async ({ page, testQuery }, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu' || !process.env.HK_VIEWS, 'a tool: set HK_VIEWS');
  const views = JSON.parse(process.env.HK_VIEWS ?? '[]');
  await boot(page, [process.env.HK_QUERY ?? '', testQuery]);
  if (process.env.HK_STEP) await reach(page, ...process.env.HK_STEP.split('/'), 30_000);
  await page.evaluate(() => window.__hk.engine.world.dayNight?.setPreset?.('dusk'));
  for (const [i, [pos, target]] of views.entries()) {
    await page.evaluate(([p, t]) => window.__hk.view(p, t), [pos, target]);
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath(`view-${i}.png`) });
  }
});
