import { expect, test } from '@playwright/test';

test('globe and chrome render without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto('/');
  await expect(page.getByText('STORMCHASER')).toBeVisible();
  await expect(page.getByTestId('globe').locator('canvas')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Layers' })).toBeVisible();
  // Let Cesium request its first tiles and workers.
  await page.waitForTimeout(3000);
  expect(errors).toEqual([]);
});
