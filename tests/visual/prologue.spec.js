import { expect, test } from './fixtures.js';
import { keepFocused } from './focus.js';
import { boot, reach } from './helpers.js';

/** Overview shots of the prologue (fixed cameras) plus the gameplay camera at the spawn. */
const SHOTS = [
  ['10-ridge-run', [7, 11, 14], [29, 5, 0]],
  ['11-launch-and-arena', [55, 16, 22], [82, 3, 0]],
  ['12-arena', [84, 9, 16], [94, 3, 0]],
  ['13-chase', [108, 9, 14], [125, 2, 0]],
  ['14-standoff-jetty', [150, 6, 10], [168, 2, 0]],
];

test('the prologue builds: storm, flood, ridge route, arena, chase and jetty render without errors', async ({
  page,
  testQuery,
}, testInfo) => {
  const problems = [];
  page.on(
    'console',
    (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`${m.type()}: ${m.text()}`),
  );
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await keepFocused(page);
  await page.goto(`/?${['test=1', testQuery].filter(Boolean).join('&')}`);
  await page.waitForFunction(() => window.__hk?.ready === true, null, { timeout: 120_000 });
  await page.mouse.click(640, 520);
  await page.waitForFunction(() => window.__hk.started && window.__hk.frame > 60);
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath('00-spawn.png') });
  const spawn = await page.evaluate(() => window.__hk.player());
  expect(spawn.state).toBe('ground');
  for (const [name, position, target] of SHOTS) {
    await page.evaluate(([p, t]) => window.__hk.view(p, t), [position, target]);
    await page.waitForTimeout(350);
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  }
  await page.evaluate(() => window.__hk.view(null));
  const stats = await page.evaluate(() => window.__hk.stats());
  await testInfo.attach('stats', { body: JSON.stringify(stats, null, 2), contentType: 'application/json' });
  console.info(`[${testInfo.project.name}] ${JSON.stringify(stats)}`);
  expect(problems).toEqual([]);
});

/**
 * The first 30 seconds as a player plays them, with real keys: hold W (and Shift, or not), tap Space at the end of
 * each roof, and at the tall house's end hold Space through the jump and keep holding W toward the lamps. The wau
 * must carry Wan to the lamp-lit deck (Izaf's bug: holding forward dived into the flood, and the gap was beyond a
 * cruise; D-078, D-079).
 */
for (const sprint of [true, false]) {
  test(`the opening run: the ridges, the glide and the deck, holding W${sprint ? ' and Shift' : ''}`, async ({
    page,
    testQuery,
  }, testInfo) => {
    await boot(page, [testQuery]);
    await reach(page, 'P', 'roofs');
    const launchEnd = await page.evaluate(() => {
      const hk = window.__hk;
      window.__respawns = 0;
      hk.engine.bus.on('player:respawned', () => window.__respawns++);
      // The glide prompt must be up on the tall house's ridge, before the jump.
      window.__promptOnRidge = false;
      const watchPrompt = () => {
        const prompt = document.querySelector('.hk-prompt');
        if (
          hk.story().step === 'glide' &&
          hk.player().state === 'ground' &&
          prompt?.classList.contains('is-visible')
        )
          window.__promptOnRidge = true;
        if (hk.story().step !== 'wisps') requestAnimationFrame(watchPrompt);
      };
      requestAnimationFrame(watchPrompt);
      return hk.engine.world.region.markers.glide_launch.p[0];
    });
    // Each ridge house's end along +X: the jump points (the row's spacing, measured from the tall house's end).
    const ends = [21, 29.8, 38.4, 47.4, 59].map((x) => x + (launchEnd - 67.6));
    await page.keyboard.down('KeyW');
    if (sprint) await page.keyboard.down('ShiftLeft');
    for (const end of ends) {
      await page.waitForFunction((x) => window.__hk.player().x > x - 0.7, end, { timeout: 10_000 });
      await page.keyboard.down('Space');
      await page.waitForTimeout(280);
      await page.keyboard.up('Space');
    }
    await page.waitForFunction((x) => window.__hk.player().x > x - 0.7, launchEnd, { timeout: 10_000 });
    await page.keyboard.down('Space');
    await page.waitForFunction(() => window.__hk.player().state === 'glide', null, { timeout: 5_000 });
    // "Hold to glide" was up on the ridge and goes once the wau opens.
    expect(await page.evaluate(() => window.__promptOnRidge)).toBe(true);
    await expect(page.locator('.hk-prompt')).not.toHaveClass(/is-visible/);
    await page.waitForTimeout(900);
    await page.screenshot({ path: testInfo.outputPath(`20-glide${sprint ? '-sprint' : ''}.png`) });
    await reach(page, 'P', 'wisps', 10_000);
    await page.waitForFunction(() => window.__hk.player().state !== 'glide', null, { timeout: 5_000 });
    const landed = await page.evaluate(() => ({ ...window.__hk.player(), respawns: window.__respawns }));
    await page.keyboard.up('Space');
    if (sprint) await page.keyboard.up('ShiftLeft');
    await page.keyboard.up('KeyW');
    console.info(`[${testInfo.project.name}] opening run (sprint ${sprint}): ${JSON.stringify(landed)}`);
    expect(landed.respawns).toBe(0);
    expect(landed.y).toBeGreaterThan(2.4);
  });
}

/**
 * A save from before the ridge row moved (D-079) holds the prologue's first checkpoint at the old spawn, now over
 * the flood: the reload starts Wan on the first roof instead (the saved spot has no ground under it).
 */
test('an old prologue checkpoint over the flood starts Wan on the roofs', async ({ page, testQuery }) => {
  await boot(page, [testQuery]);
  await reach(page, 'P', 'roofs');
  await page.evaluate(() => {
    const engine = window.__hk.engine;
    engine.saveDoc.checkpoint.position = [1.6, 6.33, 0];
    engine.saves.save(engine.saveDoc);
  });
  await boot(page, [testQuery]);
  await reach(page, 'P', 'roofs');
  await page.waitForTimeout(1500);
  const player = await page.evaluate(() => window.__hk.player());
  const spawn = await page.evaluate(() => window.__hk.engine.world.region.markers.spawn.p);
  expect(player.state).toBe('ground');
  expect(Math.abs(player.x - spawn[0])).toBeLessThan(1);
  expect(player.y).toBeGreaterThan(6);
});
