// Renders the app icons (PWA manifest + Apple touch icon) from the logo SVG with Playwright's
// Chromium. Run after changing public/favicon.svg:  node scripts/make-icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const logo = readFileSync(`${root}public/favicon.svg`, 'utf8');
// Maskable icons need the artwork inside the central 80% "safe zone" on a full-bleed background.
const inner = logo
  .replace(/^<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')
  .replace(/<rect[^>]*\/>/, '');
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#06080B"/><g transform="translate(9.6 9.6) scale(0.7)">${inner}</g></svg>`;
const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#06080B"/>${inner}</svg>`;

const icons = [
  { file: 'icon-192.png', size: 192, svg: logo },
  { file: 'icon-512.png', size: 512, svg: logo },
  { file: 'maskable-512.png', size: 512, svg: maskable },
  { file: 'apple-touch-icon.png', size: 180, svg: full }, // iOS rounds corners itself
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const { file, size, svg } of icons) {
  await page.setViewportSize({ width: size, height: size });
  const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${sized}</body></html>`,
  );
  await page
    .locator('svg')
    .screenshot({ path: `${root}public/icons/${file}`, omitBackground: true });
  console.log('wrote', file);
}
await browser.close();
