import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Accessibility (docs/DEVELOPMENT_PLAN.md Phase 5): no axe violations above "minor" in the
 * app's own UI, with a storm selected and the details panel open. The Cesium canvas and its credit
 * strip are third-party and left out. Axe can't measure contrast over the globe canvas; the colour
 * tokens were checked by hand (styles/tokens.css: dim text ≥ 4.5:1 on panels).
 */
async function audit(page: import('@playwright/test').Page) {
  const r = await new AxeBuilder({ page })
    .exclude('.cesium-widget')
    .exclude('.cesium-viewer-bottom')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return r.violations
    .filter((v) => v.impact !== 'minor')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('no accessibility violations with a storm open', async ({ page, isMobile }) => {
  await page.goto('/?case=2024-05-06-oklahoma&t=2024-05-07T03:20Z');
  const storm = page.locator('.storm-item').first();
  // Phones start with the storm list folded away under the Layers button.
  if (isMobile) await page.getByRole('button', { name: 'Layers' }).click();
  await storm.click({ timeout: 20_000 });
  await expect(page.locator('.drawer.open')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await audit(page)).toEqual([]);
});
