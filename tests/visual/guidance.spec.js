import { expect, test } from './fixtures.js';
import { boot, reach, watch } from './helpers.js';

/**
 * D-080 (Izaf's playtest: "the task isn't clear, it's told late, there's nowhere to check it, I don't know who
 * Tok Belang is or where"): every new goal shows large with the keys that help, then stays as a small line; Kelip
 * shows the way by itself; the journal says where the story stands, the quest, the story so far and who is who.
 */
test('a new objective shows at once, settles into a line, and Kelip points the way by itself', async ({
  page,
  testQuery,
}, testInfo) => {
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=1.3', testQuery]);
  await page.evaluate(() => {
    window.__calls = [];
    window.__hk.engine.bus.on('guide:kelip', ({ source }) => window.__calls.push(source));
  });
  await reach(page, '1.3', 'rooftops', 30_000);
  const objective = () =>
    page.evaluate(() => {
      const el = document.querySelector('.hk-objective');
      return {
        visible: el.classList.contains('is-visible') && !el.classList.contains('is-blocked'),
        large: el.classList.contains('is-large'),
        text: el.querySelector('.hk-objective__text').textContent,
        hint: !el.querySelector('.hk-objective__hint').hidden,
      };
    });
  await page.waitForTimeout(800);
  const first = await objective();
  expect(first).toMatchObject({ visible: true, large: true, hint: true });
  expect(first.text.length).toBeGreaterThan(5);
  await page.screenshot({ path: testInfo.outputPath('90-objective-new.png') });
  // Kelip shows the way a moment after the goal appears.
  await page.waitForFunction(() => window.__calls.includes('auto'), null, { timeout: 5000 });
  await page.waitForTimeout(6000);
  expect(await objective()).toMatchObject({ visible: true, large: false, text: first.text });
  await page.screenshot({ path: testInfo.outputPath('91-objective-line.png') });

  // The journal: now, the quest, the story so far, the people.
  await page.keyboard.press('KeyM');
  await page.waitForFunction(() => !document.querySelector('.hk-pause').hidden);
  await page.waitForTimeout(300);
  const headings = await page.$$eval('.hk-journal__heading', (els) => els.map((e) => e.textContent));
  expect(headings.length).toBeGreaterThanOrEqual(5);
  const objectiveLine = await page.$eval('.hk-journal__line--objective', (el) => el.textContent);
  expect(objectiveLine).toBe(first.text);
  await page.screenshot({ path: testInfo.outputPath('92-journal.png') });
  // Keyboard reaches every section (the page scrolls with it).
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  const focused = await page.evaluate(() => document.activeElement?.className ?? '');
  expect(focused).toContain('hk-journal__section');
  await page.screenshot({ path: testInfo.outputPath('93-journal-scrolled.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(problems).toEqual([]);
});

test('2.3: Tok Belang is shown leaping at the first scarecrow as the chase begins', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the story does not depend on the render backend');
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=2.3', testQuery]);
  await reach(page, '2.3', 'hill', 30_000);
  const crown = await page.evaluate(() =>
    window.__hk.engine.world.triggers.find((t) => t.id === 's_crown_east').center.toArray(),
  );
  await page.evaluate(([x, y, z]) => window.__hk.teleport([x - 1, y, z + 1]), crown);
  await page.waitForFunction(
    () => window.__hk.engine.story.cutscenes.active?.def.id === 'k_belang_seen',
    null,
    {
      timeout: 8000,
    },
  );
  await page.waitForTimeout(1100);
  await page.screenshot({ path: testInfo.outputPath('94-belang-seen.png') });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('94b-belang-seen.png') });
  await reach(page, '2.3', 'chase', 10_000);
  await page.waitForTimeout(700);
  await page.screenshot({ path: testInfo.outputPath('95-chase-objective.png') });
  // Play resumes looking the way he went.
  const off = await page.evaluate(() => {
    const engine = window.__hk.engine;
    const cam = engine.cameraSystem.camera;
    const forward = cam.getWorldDirection(cam.position.clone());
    const tiger = engine.story.tiger.position;
    const a = Math.atan2(forward.x, forward.z);
    const b = Math.atan2(tiger.x - cam.position.x, tiger.z - cam.position.z);
    return Math.abs(((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * (180 / Math.PI);
  });
  console.info(`[${testInfo.project.name}] camera off the tiger by ${off.toFixed(1)}°`);
  expect(off).toBeLessThan(30);
  expect(problems).toEqual([]);
});

test('the prologue opens on its card, then the goal names Tok Belang; on a phone the objective clears the controls', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'layout only');
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, [testQuery]);
  // A phone in landscape (the boot tap lands on the 1280 × 720 title).
  await page.setViewportSize({ width: 844, height: 390 });
  await reach(page, 'P', 'roofs', 30_000);
  const state = () =>
    page.evaluate(() => {
      const card = document.querySelector('.hk-title-card');
      const objective = document.querySelector('.hk-objective');
      const box = objective.getBoundingClientRect();
      return {
        card: card.classList.contains('is-visible') ? card.textContent : null,
        objective: objective.classList.contains('is-visible')
          ? objective.querySelector('.hk-objective__text').textContent
          : null,
        bottom: box.bottom,
      };
    });
  const first = await state();
  expect(first.card).toBeTruthy();
  expect(first.objective).toBeNull();
  await page.screenshot({ path: testInfo.outputPath('96-prologue-card.png') });
  await page.waitForFunction(
    () => document.querySelector('.hk-objective').classList.contains('is-large'),
    null,
    {
      timeout: 8000,
    },
  );
  await page.waitForTimeout(400);
  const goal = await state();
  expect(goal.objective).toMatch(/Tok Belang/);
  expect(goal.bottom).toBeLessThan(390 * 0.45);
  await page.screenshot({ path: testInfo.outputPath('97-prologue-goal-phone.png') });
  expect(problems).toEqual([]);
});

test('assists: the objective compass points at the goal as the camera turns; show path sends the trail', async ({
  page,
  testQuery,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'UI only');
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, ['mission=1.3', testQuery]);
  await reach(page, '1.3', 'rooftops', 30_000);
  await page.evaluate(() => {
    const s = window.__hk.engine.settings;
    s.set('assists.compass', true);
    s.set('assists.showPath', true);
  });
  await page.waitForTimeout(500);
  const read = () =>
    page.evaluate(() => {
      const el = document.querySelector('.hk-objective__compass');
      const m = /rotate\(([-\d.]+)rad\)/.exec(el.style.transform);
      return { shown: !el.hidden, angle: m ? Number(m[1]) : null };
    });
  const a = await read();
  expect(a.shown).toBe(true);
  expect(a.angle).not.toBeNull();
  // Turn the camera half round: the arrow turns with it.
  await page.evaluate(() => (window.__hk.engine.cameraSystem.yaw += Math.PI));
  await page.waitForTimeout(300);
  const b = await read();
  const turned = Math.abs(((b.angle - a.angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  expect(turned).toBeGreaterThan(2.6);
  await page.waitForTimeout(2600);
  await page.screenshot({ path: testInfo.outputPath('98-compass.png') });
  expect(problems).toEqual([]);
});
