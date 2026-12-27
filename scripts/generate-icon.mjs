import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = 256;
const rgba = new Uint8Array(SIZE * SIZE * 4);

function blendPixel(x, y, r, g, b, a) {
  if (x < 0 || x >= SIZE || y < 0 || y >= SIZE || a <= 0) return;
  const idx = (y * SIZE + x) * 4;
  const alpha = Math.min(1, a);
  const inv = 1 - alpha;
  rgba[idx] = Math.round(r * alpha + rgba[idx] * inv);
  rgba[idx + 1] = Math.round(g * alpha + rgba[idx + 1] * inv);
  rgba[idx + 2] = Math.round(b * alpha + rgba[idx + 2] * inv);
  rgba[idx + 3] = Math.min(255, Math.round(255 * alpha + rgba[idx + 3] * inv));
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function drawRoundedRectBg(radius) {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const cx = x < radius ? radius : x > SIZE - 1 - radius ? SIZE - 1 - radius : x;
      const cy = y < radius ? radius : y > SIZE - 1 - radius ? SIZE - 1 - radius : y;
      const d = Math.hypot(x - cx, y - cy) - radius;
      if (d <= 1) {
        const cov = Math.max(0, Math.min(1, 0.5 - d));
        const grad = (x + y) / (2 * SIZE);
        const r = Math.round(15 * (1 - grad) + 9 * grad);
        const g = Math.round(23 * (1 - grad) + 13 * grad);
        const b = Math.round(42 * (1 - grad) + 22 * grad);
        blendPixel(x, y, r, g, b, cov);
      }
    }
  }
}

function drawRing(cx, cy, radius, thickness, r, g, b) {
  const half = thickness / 2;
  for (let y = Math.max(0, Math.floor(cy - radius - half - 2)); y <= Math.min(SIZE - 1, Math.ceil(cy + radius + half + 2)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius - half - 2)); x <= Math.min(SIZE - 1, Math.ceil(cx + radius + half + 2)); x++) {
      const d = Math.abs(Math.hypot(x - cx, y - cy) - radius) - half;
      if (d <= 1) {
        blendPixel(x, y, r, g, b, Math.max(0, Math.min(1, 0.5 - d)));
      }
    }
  }
}

function drawLine(x1, y1, x2, y2, thickness, r, g, b) {
  const half = thickness / 2;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - half - 2));
  const maxX = Math.min(SIZE - 1, Math.ceil(Math.max(x1, x2) + half + 2));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - half - 2));
  const maxY = Math.min(SIZE - 1, Math.ceil(Math.max(y1, y2) + half + 2));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = distToSegment(x, y, x1, y1, x2, y2) - half;
      if (d <= 1) {
        blendPixel(x, y, r, g, b, Math.max(0, Math.min(1, 0.5 - d)));
      }
    }
  }
}

// Render 256x256 TrainingBike icon
drawRoundedRectBg(56);
// Subtle cyan outer border
drawRing(128, 128, 120, 4, 34, 211, 238);
// Wheels
drawRing(76, 166, 38, 12, 34, 211, 238);
drawRing(180, 166, 38, 12, 59, 130, 246);
// Bike frame
drawLine(76, 166, 118, 100, 10, 226, 232, 240);
drawLine(118, 100, 168, 100, 10, 226, 232, 240);
drawLine(168, 100, 130, 166, 10, 226, 232, 240);
drawLine(76, 166, 130, 166, 10, 226, 232, 240);
// Fork & handlebar
drawLine(156, 76, 174, 76, 10, 226, 232, 240);
drawLine(174, 76, 180, 166, 10, 226, 232, 240);
// Saddle
drawLine(105, 88, 131, 88, 11, 34, 211, 238);
// Power lightning bolt
drawLine(128, 46, 142, 68, 8, 245, 158, 11);
drawLine(142, 68, 126, 68, 8, 245, 158, 11);
drawLine(126, 68, 138, 90, 8, 245, 158, 11);

// PNG encoder
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rawRgba) {
  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rawScanlines[y * (stride + 1)] = 0; // filter type 0
    Buffer.from(rawRgba.buffer, y * stride, stride).copy(rawScanlines, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(rawScanlines, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Wrap 256x256 PNG into a standard Windows .ico container
function encodeIcoFromPng(pngBuf) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry[0] = 0; // 0 means 256px width
  entry[1] = 0; // 0 means 256px height
  entry[2] = 0; // color palette
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(pngBuf.length, 8); // image size
  entry.writeUInt32LE(22, 12); // offset (6 + 16)

  return Buffer.concat([header, entry, pngBuf]);
}

const outDir = path.resolve('build');
fs.mkdirSync(outDir, { recursive: true });
const pngBuffer = encodePng(SIZE, SIZE, rgba);
const icoBuffer = encodeIcoFromPng(pngBuffer);

fs.writeFileSync(path.join(outDir, 'icon.png'), pngBuffer);
fs.writeFileSync(path.join(outDir, 'icon.ico'), icoBuffer);
console.log(`Generated build/icon.png (${pngBuffer.length} bytes) and build/icon.ico (${icoBuffer.length} bytes)`);
