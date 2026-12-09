import { expect, test } from './fixtures.js';
import { boot, watch } from './helpers.js';

/** Chapter 3's moves in the forest itself (D-083): a Bunian shortcut and the root run on a fallen giant. */
test('forest moves: through the glade arch to its twin by the crossing; a root run along the fallen giant', async ({
  page,
  testQuery,
}, testInfo) => {
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=hutan', testQuery]);
  const link = await page.evaluate(() =>
    window.__hk.engine.world.arches.arches
      .filter((a) => a.id === 'glade_crossing')
      .map((a) => [a.x, a.y, a.z, a.yaw]),
  );
  expect(link).toHaveLength(2);
  const [ax, ay, az, yaw] = link[0];
  const [nx, nz] = [Math.sin(yaw), Math.cos(yaw)];
  // Three metres before the glade's arch, then walk through it.
  await page.evaluate(([x, y, z]) => window.__hk.teleport([x, y, z]), [ax - nx * 3, ay + 0.3, az - nz * 3]);
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('40-glade-arch.png') });
  const shortcut = await page.evaluate(
    ([nx, nz]) =>
      new Promise((resolve) => {
        const hk = window.__hk;
        let event = null;
        const off = hk.engine.bus.on('player:shortcut', (e) => (event = e));
        hk.drive({ x: nx, z: nz, magnitude: 1 });
        setTimeout(() => {
          hk.drive(null);
          off();
          resolve({ event, at: hk.player() });
        }, 1600);
      }),
    [nx, nz],
  );
  console.info(`[${testInfo.project.name}] shortcut: ${JSON.stringify(shortcut)}`);
  expect(shortcut.event?.id).toBe('glade_crossing');
  const [bx, , bz] = link[1];
  expect(Math.hypot(shortcut.at.x - bx, shortcut.at.z - bz)).toBeLessThan(9);
  await page.screenshot({ path: testInfo.outputPath('41-out-by-the-crossing.png') });

  // The fallen giant over the stream (12, 2, yaw 60): run its length at a sprint.
  const run = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const hk = window.__hk;
        const a = (60 * Math.PI) / 180;
        const [dx, dz] = [Math.cos(a), -Math.sin(a)];
        hk.teleport([12 - dx * 5.5, 1.9, 2 - dz * 5.5]);
        const samples = [];
        setTimeout(() => {
          hk.drive({ x: dx, z: dz, magnitude: 1, sprintHeld: true });
          const t0 = performance.now();
          const step = () => {
            const p = hk.player();
            samples.push({ rr: hk.engine.traversal.rootRunning, speed: p.speed, y: p.y });
            if (performance.now() - t0 < 1100) requestAnimationFrame(step);
            else {
              hk.drive(null);
              resolve(samples);
            }
          };
          requestAnimationFrame(step);
        }, 500);
      }),
  );
  const running = run.filter((s) => s.rr);
  console.info(
    `[${testInfo.project.name}] root run: ${running.length}/${run.length} frames, top speed ${Math.max(...run.map((s) => s.speed)).toFixed(2)}`,
  );
  expect(running.length).toBeGreaterThan(run.length / 3);
  expect(Math.max(...run.map((s) => s.speed))).toBeGreaterThan(8.5);
  await page.screenshot({ path: testInfo.outputPath('42-root-run.png') });
  expect(problems).toEqual([]);
});
