import { expect, test } from '@playwright/test';

/** Data sources the app calls directly; their outages shouldn't fail the smoke test. */
const isUpstreamNoise = (msg: string) => /Failed to load resource|net::ERR_/.test(msg);

function collectErrors(page: import('@playwright/test').Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on(
    'console',
    (m) => m.type() === 'error' && !isUpstreamNoise(m.text()) && errors.push(m.text()),
  );
  return errors;
}

test('live view: globe, layers and time controls render without errors', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(page.locator('header.topbar')).toBeVisible();
  await expect(page.getByTestId('globe').locator('canvas')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Layers' })).toBeAttached();
  await expect(page.getByRole('region', { name: 'Time controls' })).toBeVisible();
  await expect(page.locator('.topbar .mode.live')).toBeVisible();
  // Let Cesium request its first tiles and the layers fetch their data.
  await page.waitForTimeout(4000);
  expect(errors).toEqual([]);
});

test('replay URL opens a case at the requested time and stays in sync', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/?case=2013-05-20-moore-ok&t=2013-05-20T20:00Z');
  await expect(page.locator('.topbar .mode.replay')).toBeVisible();
  await expect(page.locator('time.clock')).toHaveText('20:00:00Z');
  await page.keyboard.press('ArrowRight'); // step +5 min (the step buttons are hidden on phones)
  await expect(page.locator('time.clock')).toHaveText('20:05:00Z');
  await expect(page).toHaveURL(/t=2013-05-20T20%3A05Z/);
  await page.waitForTimeout(3000);
  expect(errors).toEqual([]);
});
