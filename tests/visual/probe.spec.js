import { test } from './fixtures.js';
import { boot, reach } from './helpers.js';

// Scratch: walkable height profile along a line (layout work; not part of the suite's claims).
test('probe', async ({ page, testQuery }, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu' || !process.env.HK_LINES, 'a tool: set HK_LINES');
  const lines = JSON.parse(process.env.HK_LINES ?? '[]');
  await boot(page, [process.env.HK_QUERY ?? '', testQuery]);
  if (process.env.HK_STEP) await reach(page, ...process.env.HK_STEP.split('/'), 30_000);
  const out = await page.evaluate((lines) => {
    const engine = window.__hk.engine;
    const probe = engine.traversal.probe;
    const water = engine.world.waterLevel;
    return lines.map(({ from, to, step = 0.5, top = 12 }) => {
      const n = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / step);
      const row = [];
      for (let k = 0; k <= n; k++) {
        const x = from[0] + ((to[0] - from[0]) * k) / n;
        const z = from[1] + ((to[1] - from[1]) * k) / n;
        const drop = probe.groundBelow({ x, y: top, z }, top + 5);
        const y = Number.isFinite(drop) ? top - drop : null;
        row.push(
          `${x.toFixed(1)},${z.toFixed(1)}:${y === null ? '-' : y < water ? `~${y.toFixed(1)}` : y.toFixed(1)}`,
        );
      }
      return { water, row: row.join(' ') };
    });
  }, lines);
  console.info(JSON.stringify(out, null, 1));
});
