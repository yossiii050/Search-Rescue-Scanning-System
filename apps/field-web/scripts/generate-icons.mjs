// Generates the placeholder app mark (public/icons/*) with WebKit from an inline SVG. The mark is a coverage
// ring with a sweep gap and a position dot, one color (the accent) on the dark ground (field-web-direction §8
// rule 5). The UI lane replaces the artwork; this script and its output names stay.
//   npm run generate:icons -w @sar/field-web
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright-core';

const outDir = fileURLToPath(new URL('../public/icons/', import.meta.url));
const BACKGROUND = '#0b1117';
const ACCENT = '#4cc2ff';

/** The mark on a 512 x 512 canvas; `scale` shrinks it around the center (maskable icons keep a safe zone). */
function svg({ scale, rounded }) {
  const radius = 132;
  const circumference = 2 * Math.PI * radius;
  const visible = circumference * 0.78; // the gap is the unswept part
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" ${rounded ? 'rx="112" ' : ''}fill="${BACKGROUND}"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <circle cx="256" cy="256" r="${radius}" fill="none" stroke="${ACCENT}" stroke-width="40" stroke-linecap="round"
      stroke-dasharray="${visible.toFixed(1)} ${circumference.toFixed(1)}" transform="rotate(-60 256 256)"/>
    <circle cx="256" cy="256" r="44" fill="${ACCENT}"/>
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
