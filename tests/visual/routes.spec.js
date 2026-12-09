import { expect, test } from './fixtures.js';
import { akarRoute, boot, reach, runRoute, watch } from './helpers.js';

/**
 * The critical path, played (D-081): every stretch the story tests skip with a teleport is run here by the route bot
 * with real movement (sprint, jumps, slides, wall-runs, mantles), so a gap nobody can cross shows up before a
 * playtest does (the prologue's glide gap did not: its test teleported past it). Story only: WebGPU project.
 */

async function play(page, testInfo, name, route, options) {
  const run = await runRoute(page, route, options);
  console.info(`[${testInfo.project.name}] ${name}: ${JSON.stringify(run)}`);
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  return run;
}

test('prologue chase: the arena to the standoff jetty, slide, stepping stones, wall-run, boat, wreck', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'movement does not depend on the render backend');
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=P&step=chase', testQuery]);
  await reach(page, 'P', 'chase', 30_000);
  const run = await play(
    page,
    testInfo,
    'p-chase',
    [
      { p: [101, 2.6, 0] },
      { p: [104.6, 1.9, 0], slide: true },
      { p: [108.7, 1.9, 0] },
      { p: [116.4, 1.8, 0.4] },
      { p: [117.6, 1.8, 1.2], jump: 320 },
      { p: [121, 2.5, 1.9], r: 1.4 },
      { p: [127.8, 2.5, 1.9], r: 1.4, jump: 200 },
      { p: [132.5, 1.95, 1.2] },
      { p: [137.2, 1.0, -1.0] },
      { p: [140.4, 1.8, 0.2] },
      { p: [143.4, 2.0, 0] },
      { p: [147.6, 2.0, 0] },
      { p: [152, 1.8, 0] },
      { p: [166, 2.6, 0] },
    ],
    { until: "return window.__hk.story().step === 'standoff'", timeoutMs: 120_000 },
  );
  expect(['until', 'end']).toContain(run.reason);
  expect(run.respawns, JSON.stringify(run.falls)).toBe(0);
  expect(problems).toEqual([]);
});

test('1.3: up the serambi stairs, the eave, along the ridges, down to the old jetty and across its gaps to the arena', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'movement does not depend on the render backend');
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=1.3', testQuery]);
  await reach(page, '1.3', 'rooftops', 30_000);
  // From the deck by Mak Som's stall (where 1.2's walk back along the jetty arrives).
  await page.evaluate(() => window.__hk.teleport([6, 1.25, -22]));
  const run = await play(
    page,
    testInfo,
    '1.3-rooftops',
    [
      { p: [11, 1.2, -22] },
      { p: [15, 3.4, -22] },
      { p: [17, 3.4, -22.6] },
      { p: [17, 7.3, -25], r: 1.4 },
      { p: [20, 7.3, -25] },
      { p: [23.5, 7.3, -25] },
      { p: [28.5, 7.3, -25] },
      { p: [31.5, 7.3, -25] },
      { p: [40, 7.3, -25] },
      { p: [43, 7.3, -25] },
      { p: [48.5, 7.3, -25] },
      { p: [53, 2.4, -25] },
    ],
    { until: "return window.__hk.story().mission === '1.4'", timeoutMs: 120_000 },
  );
  expect(['until', 'end']).toContain(run.reason);
  expect(run.respawns, JSON.stringify(run.falls)).toBe(0);
  // 1.4 begins on the old jetty's root: along it, over its two missing modules, to the arena.
  const jetty = await play(
    page,
    testInfo,
    '1.4-old-jetty',
    [{ p: [53, 2.4, -28] }, { p: [53, 2.4, -40] }, { p: [53, 2.4, -50] }, { p: [53, 2.4, -61] }],
    { until: "return window.__hk.story().step === 'adi'", timeoutMs: 60_000 },
  );
  expect(['until', 'end']).toContain(jetty.reason);
  expect(jetty.respawns, JSON.stringify(jetty.falls)).toBe(0);
  expect(problems).toEqual([]);
});

test('1.4: the titian to the island and the timber climb around the tallest berembang to the Pelita Air', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'movement does not depend on the render backend');
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=1.4&step=climb', testQuery]);
  await reach(page, '1.4', 'climb', 30_000);
  await page.waitForFunction(() => window.__hk.water() < 0.3, null, { timeout: 30_000 });
  // From the arena's east edge, where the fight with Adi ends.
  await page.evaluate(() => window.__hk.teleport([57, 2.45, -61]));
  const run = await play(
    page,
    testInfo,
    '1.4-climb',
    [
      { p: [59, 1.0, -61] },
      { p: [68.3, 1.0, -61] },
      // The stairs onto the first deck, then a spiral of decks around the trunk (corner to corner, 2.4 m up each).
      { p: [72.5, 3.4, -61] },
      { p: [73, 3.4, -62.5] },
      { p: [77, 5.8, -66.5], r: 1.4 },
      { p: [81.5, 8.2, -62], r: 1.4 },
      { p: [77, 10.6, -57.5], r: 1.4 },
      { p: [72.5, 13, -62], r: 1.4 },
    ],
    { until: "return window.__hk.story().step === 'relight'", timeoutMs: 120_000 },
  );
  expect(['until', 'end']).toContain(run.reason);
  expect(run.respawns, JSON.stringify(run.falls)).toBe(0);
  expect(problems).toEqual([]);
});

test('3.1 Laluan Akar: the fallen giants, up the tualang root, round the trunk, through the arch into the glade', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'movement does not depend on the render backend');
  test.setTimeout(180_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['scene=hutan', testQuery]);
  await page.evaluate(() => {
    window.__shortcuts = [];
    window.__hk.engine.bus.on('player:shortcut', (e) => window.__shortcuts.push(e.id));
    const m = window.__hk.engine.world.markers.akar_start.p;
    window.__hk.teleport([m.x, m.y + 0.2, m.z]);
  });
  await page.waitForTimeout(600);
  const run = await play(page, testInfo, '3.1-laluan-akar', await akarRoute(page), { timeoutMs: 90_000 });
  const shortcuts = await page.evaluate(() => window.__shortcuts);
  console.info(`[${testInfo.project.name}] shortcuts: ${JSON.stringify(shortcuts)}`);
  expect(run.reason).toBe('end');
  expect(run.respawns, JSON.stringify(run.falls)).toBe(0);
  expect(shortcuts).toContain('akar_glade');
  expect(problems).toEqual([]);
});
