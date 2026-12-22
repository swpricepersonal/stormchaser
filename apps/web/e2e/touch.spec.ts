import { expect, test, type Page } from '@playwright/test';

/** Phone gestures: north stays up unless the compass is unlocked, and map text is drawn sharp. */
test.skip(({ isMobile }) => !isMobile, 'touch only');

interface Hook {
  __stormchaser: {
    viewer: { camera: { heading: number }; canvas: HTMLCanvasElement };
  };
}
/** Degrees off north, 0..180. */
const offNorth = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as Hook).__stormchaser.viewer.camera.heading * (180 / Math.PI);
    return Math.min(h, 360 - h);
  });

/** Two fingers moving apart while turning by `turn` radians. */
async function twistedPinch(page: Page, turn: number) {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (k: number) => {
    const r = 40 + 40 * k;
    const a = 0.6 + turn * k;
    const [dx, dy] = [r * Math.cos(a), r * Math.sin(a)];
    return [
      { x: 200 + dx, y: 330 + dy, id: 1 },
      { x: 200 - dx, y: 330 - dy, id: 2 },
    ];
  };
  for (let i = 0; i <= 12; i++) {
    const type = i ? 'touchMove' : 'touchStart';
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: fingers(i / 12) });
    await page.waitForTimeout(30);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1000);
}

test('a twisted pinch keeps north up until the compass is unlocked', async ({ page }) => {
  await page.goto('/');
  const compass = page.getByRole('button', { name: 'Keep north up' });
  await expect(compass).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(2000);
  await twistedPinch(page, 0.4);
  expect(await offNorth(page)).toBeLessThan(1);

  await compass.click();
  await twistedPinch(page, 0.4);
  expect(await offNorth(page)).toBeGreaterThan(8);

  await compass.click();
  await expect.poll(() => offNorth(page)).toBeLessThan(1);
});

test('medium quality draws the globe at 2x on phones', async ({ page }) => {
  // Test machines have a software GPU, which "auto" puts on low.
  await page.addInitScript(() => localStorage.setItem('stormchaser.quality', 'medium'));
  await page.goto('/');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const c = (window as unknown as Hook).__stormchaser?.viewer.canvas;
        return c ? c.width / c.clientWidth : 0;
      }),
    )
    .toBeCloseTo(2, 1);
});
