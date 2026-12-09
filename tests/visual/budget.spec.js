import { gzipSync } from 'node:zlib';
import { readFileSync, existsSync } from 'node:fs';
import { expect, test } from './fixtures.js';
import { boot, reach, watch } from './helpers.js';

/**
 * Pillar 1 / GDD performance: the first play downloads only what the prologue needs, under 10 MB. Counts every file
 * the page fetched from the title to Wan on the roofs (plus a few seconds), sized as gzip of the built file (Vercel
 * compresses; Brotli is smaller still, so this errs high).
 */
test('the prologue download stays under 10 MB', async ({ page, testQuery }, testInfo) => {
  test.skip(testInfo.project.name !== 'webgpu', 'the same files on both backends');
  test.setTimeout(120_000);
  const problems = [];
  watch(page, problems);
  await boot(page, [testQuery]);
  await reach(page, 'P', 'roofs', 30_000);
  await page.waitForTimeout(4000);
  const urls = await page.evaluate(() =>
    [location.href, ...performance.getEntriesByType('resource').map((e) => e.name)].map(
      (u) => new URL(u).pathname,
    ),
  );
  const files = [...new Set(urls)]
    .map((path) => (path === '/' ? '/index.html' : path))
    .map((path) => ({ path, file: `dist${decodeURIComponent(path)}` }))
    .filter(({ file }) => existsSync(file))
    .map(({ path, file }) => {
      const raw = readFileSync(file);
      return { path, raw: raw.length, gz: gzipSync(raw, { level: 6 }).length };
    })
    .sort((a, b) => b.gz - a.gz);
  const total = files.reduce((sum, f) => sum + f.gz, 0);
  const mb = (n) => (n / 1048576).toFixed(2);
  console.info(
    `[budget] ${files.length} files, ${mb(total)} MB gzip (${mb(files.reduce((s, f) => s + f.raw, 0))} MB raw)`,
  );
  for (const f of files.slice(0, 15)) console.info(`  ${mb(f.gz)} MB  ${f.path}`);
  expect(total).toBeLessThan(10 * 1048576);
  expect(problems).toEqual([]);
});
