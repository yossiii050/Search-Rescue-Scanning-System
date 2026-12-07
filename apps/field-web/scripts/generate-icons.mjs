// Generates the app mark (public/icons/*) with WebKit from an inline SVG. The mark is a lifebuoy, the universal
// rescue symbol: four rescue-orange and four white segments with thin gaps, flat, on the dark ground, no gradient
// (field-web-direction §8 rule 5). Output names stay stable for the manifest.
//   npm run generate:icons -w @sar/field-web
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright-core';

const outDir = fileURLToPath(new URL('../public/icons/', import.meta.url));
const BACKGROUND = '#0b1117';
const ORANGE = '#ff5f1f';
const WHITE = '#f4f1ec';

const RADIUS = 150; // center line of the ring
const WIDTH = 100; // ring thickness
const SEGMENT = (2 * Math.PI * RADIUS) / 8;

/** Thin background-colored gaps between the eight segments. */
function gaps() {
  let out = '';
  for (let k = 0; k < 8; k += 1) {
    out += `<line x1="256" y1="${256 - (RADIUS - WIDTH / 2 - 4)}" x2="256" y2="${256 - (RADIUS + WIDTH / 2 + 4)}" stroke="${BACKGROUND}" stroke-width="7" transform="rotate(${22.5 + k * 45} 256 256)"/>`;
  }
  return out;
}

/** The mark on a 512 x 512 canvas; `scale` shrinks it around the center (maskable icons keep a safe zone). */
function svg({ scale, rounded }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" ${rounded ? 'rx="112" ' : ''}fill="${BACKGROUND}"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <circle cx="256" cy="256" r="${RADIUS}" fill="none" stroke="${WHITE}" stroke-width="${WIDTH}"/>
    <circle cx="256" cy="256" r="${RADIUS}" fill="none" stroke="${ORANGE}" stroke-width="${WIDTH}"
      stroke-dasharray="${SEGMENT.toFixed(2)} ${SEGMENT.toFixed(2)}" transform="rotate(-22.5 256 256)"/>
    ${gaps()}
  </g>
</svg>
`;
}

const targets = [
  { file: 'icon-192.png', size: 192, scale: 1 },
  { file: 'icon-512.png', size: 512, scale: 1 },
  { file: 'icon-maskable-512.png', size: 512, scale: 0.78 },
  { file: 'apple-touch-icon.png', size: 180, scale: 1 },
];

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}mark.svg`, svg({ scale: 1, rounded: true }));

const browser = await webkit.launch();
try {
  for (const { file, size, scale } of targets) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const markup = svg({ scale, rounded: false }).replace(
      'width="512" height="512"',
      `width="${size}" height="${size}"`,
    );
    await page.setContent(
      `<!doctype html><body style="margin:0;background:${BACKGROUND}">${markup}</body>`,
    );
    await page.screenshot({ path: `${outDir}${file}`, type: 'png' });
    await page.close();
    console.log(`wrote ${file} (${size}x${size})`);
  }
} finally {
  await browser.close();
}
