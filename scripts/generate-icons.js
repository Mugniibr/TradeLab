'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ICONS_DIR = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(ICONS_DIR, { recursive: true });

// Precompute CRC32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  buf[idx] = clampByte(buf[idx] * inv + r * a);
  buf[idx + 1] = clampByte(buf[idx + 1] * inv + g * a);
  buf[idx + 2] = clampByte(buf[idx + 2] * inv + b * a);
  buf[idx + 3] = 255;
}

function generatePng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const borderWidth = Math.max(2, size * 0.025);
  const cornerR = size * 0.22;
  const innerHalf = size * 0.5 - borderWidth;

  // Polyline points for upward trading curve inside the icon
  const pts = [
    [size * 0.22, size * 0.68],
    [size * 0.40, size * 0.54],
    [size * 0.53, size * 0.60],
    [size * 0.78, size * 0.30],
  ];
  const lineHalfWidth = size * 0.042;
  const glowRadius = size * 0.14;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0; // filter: None

    for (let x = 0; x < size; x++) {
      const idx = rowOffset + 1 + x * 4;
      const t = y / size;

      // Deep midnight navy (#090F1E) to slate blue (#13223D) vertical gradient
      let r = 9 + (19 - 9) * t;
      let g = 15 + (34 - 15) * t;
      let b = 30 + (61 - 30) * t;

      // Subtle top-right radial cyan glow (#38BDF8)
      const gDist = Math.hypot(x - size * 0.75, y - size * 0.25) / (size * 0.75);
      if (gDist < 1) {
        const ga = (1 - gDist) * (1 - gDist) * 0.28;
        r = r * (1 - ga) + 56 * ga;
        g = g * (1 - ga) + 189 * ga;
        b = b * (1 - ga) + 248 * ga;
      }

      raw[idx] = clampByte(r);
      raw[idx + 1] = clampByte(g);
      raw[idx + 2] = clampByte(b);
      raw[idx + 3] = 255;

      // Soft rounded-rect glass border
      const dx = Math.max(0, Math.abs(x - cx) - (innerHalf - cornerR));
      const dy = Math.max(0, Math.abs(y - cy) - (innerHalf - cornerR));
      const rDist = Math.hypot(dx, dy) - cornerR;
      if (rDist > -borderWidth * 0.6 && rDist < borderWidth * 0.6) {
        blendPixel(raw, idx, 56, 189, 248, 0.22);
      }

      // Compute distance to trading curve polyline
      let minSegDist = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = distToSegment(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (d < minSegDist) minSegDist = d;
      }

      // Ambient glow around the curve
      if (minSegDist < glowRadius) {
        const ga = Math.pow(1 - minSegDist / glowRadius, 2.4) * 0.35;
        blendPixel(raw, idx, 56, 189, 248, ga);
      }

      // Crisp cyan curve line (#38BDF8 -> #10B981 at top right)
      if (minSegDist <= lineHalfWidth + 1) {
        const coverage = Math.max(0, Math.min(1, lineHalfWidth + 0.5 - minSegDist));
        const gradX = Math.max(0, Math.min(1, (x - size * 0.22) / (size * 0.56)));
        const lr = 56 + (16 - 56) * gradX;
        const lg = 189 + (185 - 189) * gradX;
        const lb = 248 + (129 - 248) * gradX;
        blendPixel(raw, idx, lr, lg, lb, coverage);
      }

      // Endpoint dot at (0.78, 0.30)
      const dotDist = Math.hypot(x - pts[3][0], y - pts[3][1]);
      if (dotDist <= size * 0.068) {
        const outerCov = Math.max(0, Math.min(1, size * 0.068 - dotDist + 0.5));
        blendPixel(raw, idx, 16, 185, 129, outerCov);
        if (dotDist <= size * 0.036) {
          const innerCov = Math.max(0, Math.min(1, size * 0.036 - dotDist + 0.5));
          blendPixel(raw, idx, 255, 255, 255, innerCov);
        }
      }

      // Subtle shield/baseline bar below chart
      const baseDist = distToSegment(x, y, size * 0.22, size * 0.77, size * 0.78, size * 0.77);
      if (baseDist <= size * 0.015) {
        blendPixel(raw, idx, 148, 163, 184, 0.35);
      }
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);

  const outPath = path.join(ICONS_DIR, `icon-${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}

generatePng(192);
generatePng(512);
