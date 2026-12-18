// Ritar appens ikon och sparar PNG-filerna (utan beroenden – egen rasterisering + PNG-skrivare).
// Motivet motsvarar build/icon.svg. Kör:  npm run make:icons
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// [fil, storlek, utfyllnad i % (maskable: motivet ska rymmas i mittersta 80 %)]
const OUTPUTS = [
  ['build/icon.png', 512, 0],
  ['src/icons/icon-192.png', 192, 0],
  ['src/icons/icon-512.png', 512, 0],
  ['src/icons/icon-maskable-512.png', 512, 12],
  ['src/icons/apple-touch-icon.png', 180, 0],
  ['src/icons/favicon-32.png', 32, 0],
];

const ARROW = [[256, 62], [366, 300], [256, 244], [146, 300]];
const ROAD = [[190, 470], [238, 250], [274, 250], [322, 470]];
const DASHES = [[250, 300, 262, 330], [250, 370, 262, 400]];

function inPoly(x, y, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function inRoundRect(x, y, size, r) {
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

const grow = (pts, k) => {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
};
const ARROW_BIG = grow(ARROW, 1.05);

/** Färg (RGBA 0..1, premultiplicerad ej) för en punkt i 512-rymden, eller null om transparent. */
function sample(x, y, full) {
  if (!full && !inRoundRect(x, y, 512, 112)) return null;
  const t = Math.min(1, Math.max(0, (x + y) / 1024));
  let c = [0.23 + (0.043 - 0.23) * t, 0.549 + (0.294 - 0.549) * t, 1 + (0.722 - 1) * t];
  const over = (rgb, a) => {
    c = c.map((v, i) => v * (1 - a) + rgb[i] * a);
  };
  if (inPoly(x, y, ROAD)) over([1, 1, 1], 0.22);
  for (const [x0, y0, x1, y1] of DASHES) if (x >= x0 && x <= x1 && y >= y0 && y <= y1) over([1, 1, 1], 0.6);
  if (inPoly(x, y, ARROW_BIG)) over([1, 1, 1], 1);
  return c;
}

function render(size, padPct) {
  const full = padPct > 0;
  const scale = 1 - (2 * padPct) / 100;
  const SS = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let pxl = 0; pxl < size; pxl++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((pxl + (sx + 0.5) / SS) / size) * 512;
          const v = ((py + (sy + 0.5) / SS) / size) * 512;
          // Maskable: bakgrunden fyller hela ytan, motivet krymps mot mitten.
          const col = full ? sampleMasked(u, v, scale) : sample(u, v, false);
          if (col) {
            r += col[0]; g += col[1]; b += col[2]; a += 1;
          }
        }
      }
      const i = (py * size + pxl) * 4;
      const n = SS * SS;
      if (a > 0) {
        px[i] = Math.round((r / a) * 255);
        px[i + 1] = Math.round((g / a) * 255);
        px[i + 2] = Math.round((b / a) * 255);
      }
      px[i + 3] = Math.round((a / n) * 255);
    }
  }
  return px;
}

function sampleMasked(u, v, scale) {
  // Bakgrund över hela ytan; motivet (väg + pil) skalas runt mitten.
  const t = Math.min(1, Math.max(0, (u + v) / 1024));
  let c = [0.23 + (0.043 - 0.23) * t, 0.549 + (0.294 - 0.549) * t, 1 + (0.722 - 1) * t];
  const x = (u - 256) / scale + 256;
  const y = (v - 256) / scale + 256;
  const over = (rgb, a) => {
    c = c.map((val, i) => val * (1 - a) + rgb[i] * a);
  };
  if (inPoly(x, y, ROAD)) over([1, 1, 1], 0.22);
  for (const [x0, y0, x1, y1] of DASHES) if (x >= x0 && x <= x1 && y >= y0 && y <= y1) over([1, 1, 1], 0.6);
  if (inPoly(x, y, ARROW_BIG)) over([1, 1, 1], 1);
  return c;
}

// ---- PNG ----
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8 bitar, RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const [file, size, pad] of OUTPUTS) {
  const out = resolve(root, file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, png(size, render(size, pad)));
  console.log('skapade', file);
}
