// Renders PNG icons from public/icons/icon.svg using the Playwright Chromium that ships with the dev environment.
// Usage: npm run icons
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // dev-only; not a runtime dependency
import { readFileSync, writeFileSync } from 'node:fs';
const svg = readFileSync('public/icons/icon.svg', 'utf8');
const browser = await chromium.launch();
async function render(size, file, { maskable = false } = {}) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  // Maskable icons need a full-bleed background and the glyph inside the central 80% safe zone.
  const inner = maskable ? `<div style="position:absolute;inset:10%">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div>` : svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setContent(`<body style="margin:0;background:${maskable ? '#123C32' : 'transparent'};position:relative;width:${size}px;height:${size}px">${inner}</body>`);
  writeFileSync(file, await page.screenshot({ omitBackground: !maskable }));
  await page.close();
}
await render(192, 'public/icons/icon-192.png');
await render(512, 'public/icons/icon-512.png');
await render(512, 'public/icons/icon-maskable-512.png', { maskable: true });
await render(180, 'public/icons/apple-touch-icon.png', { maskable: true });
await browser.close();
console.log('icons written');
