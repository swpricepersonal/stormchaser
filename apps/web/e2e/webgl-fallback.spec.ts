import { expect, test } from '@playwright/test';

/**
 * Some two-GPU laptops refuse a WebGL context for the high-performance GPU (Cesium's default
 * request) while the browser's default GPU works; some browsers have no usable WebGL at all.
 */

test('globe starts when the high-performance GPU is refused', async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error patched for the test
    HTMLCanvasElement.prototype.getContext = function (
      type: string,
      opts?: WebGLContextAttributes,
    ) {
      if (/webgl/.test(type) && opts?.powerPreference === 'high-performance') return null;
      return orig.call(this, type as '2d', opts as CanvasRenderingContext2DSettings);
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('globe').locator('canvas')).toBeVisible();
  await expect(page.locator('.globe-failed')).toHaveCount(0);
});

test('without WebGL the app explains it and the rest still works', async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error patched for the test
    HTMLCanvasElement.prototype.getContext = function (type: string, opts?: unknown) {
      if (/webgl/.test(type)) return null;
      return orig.call(this, type as '2d', opts as CanvasRenderingContext2DSettings);
    };
  });
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'couldn’t start' })).toBeVisible();
  await expect(page.locator('header.topbar')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Time controls' })).toBeVisible();
});
