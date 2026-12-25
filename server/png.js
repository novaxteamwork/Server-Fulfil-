// Bộ vẽ PNG tối giản (không phụ thuộc) để tạo ảnh Design/Mockup giả cho Demo.
import zlib from 'node:zlib';

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

export class Canvas {
  constructor(w, h, bg = [255, 255, 255]) { this.w = w; this.h = h; this.px = Buffer.alloc(w * h * 3); this.rect(0, 0, w, h, bg); }
  set(x, y, c) { if (x < 0 || y < 0 || x >= this.w || y >= this.h) return; const i = (y * this.w + x) * 3; this.px[i] = c[0]; this.px[i + 1] = c[1]; this.px[i + 2] = c[2]; }
  rect(x, y, w, h, c) { for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) this.set(i, j, c); }
  circle(cx, cy, r, c) { for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) if ((i - cx) ** 2 + (j - cy) ** 2 <= r * r) this.set(i, j, c); }
  ring(cx, cy, r, t, c) { for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) { const d = Math.hypot(i - cx, j - cy); if (d <= r && d >= r - t) this.set(i, j, c); } }
  poly(pts, c) {
    const ys = pts.map(p => p[1]); const minY = Math.floor(Math.min(...ys)), maxY = Math.ceil(Math.max(...ys));
    for (let y = minY; y <= maxY; y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) this.set(x, y, c);
    }
  }
  toPNG() {
    const raw = Buffer.alloc((this.w * 3 + 1) * this.h);
    for (let y = 0; y < this.h; y++) { raw[y * (this.w * 3 + 1)] = 0; this.px.copy(raw, y * (this.w * 3 + 1) + 1, y * this.w * 3, (y + 1) * this.w * 3); }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(this.w, 0); ihdr.writeUInt32BE(this.h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  }
}

export const SHIRT_RGB = {
  Black: [30, 30, 32], White: [246, 246, 244], Sand: [222, 203, 170], Navy: [31, 45, 84], Red: [190, 32, 40],
  'Sport Grey': [160, 162, 165], 'Light Pink': [246, 196, 206], 'Forest Green': [34, 74, 50], 'Military Green': [92, 98, 64],
  Ash: [210, 210, 206], Natural: [238, 230, 212], Other: [140, 120, 180],
};
const PALETTES = [[[230, 57, 70], [241, 250, 238], [29, 53, 87]], [[255, 183, 3], [251, 133, 0], [2, 48, 71]], [[106, 76, 147], [25, 130, 196], [138, 201, 38]], [[239, 71, 111], [255, 209, 102], [6, 214, 160]], [[38, 70, 83], [42, 157, 143], [233, 196, 106]]];

function drawMotif(cv, cx, cy, s, seed) {
  const p = PALETTES[seed % PALETTES.length];
  const kind = seed % 4;
  if (kind === 0) { cv.circle(cx, cy, s, p[0]); cv.circle(cx, cy, Math.round(s * 0.62), p[1]); cv.circle(cx, cy, Math.round(s * 0.3), p[2]); }
  else if (kind === 1) { const pts = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? s * 0.45 : s; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } cv.poly(pts, p[0]); cv.circle(cx, cy, Math.round(s * 0.2), p[2]); }
  else if (kind === 2) { cv.poly([[cx, cy - s], [cx + s, cy + s * 0.8], [cx - s, cy + s * 0.8]], p[1]); cv.poly([[cx, cy - s * 0.4], [cx + s * 0.55, cy + s * 0.8], [cx - s * 0.55, cy + s * 0.8]], p[0]); cv.circle(cx + Math.round(s * 0.5), cy - Math.round(s * 0.6), Math.round(s * 0.22), p[2]); }
  else { cv.poly([[cx, cy + s], [cx - s, cy - s * 0.1], [cx - s * 0.5, cy - s * 0.8], [cx, cy - s * 0.35], [cx + s * 0.5, cy - s * 0.8], [cx + s, cy - s * 0.1]], p[0]); cv.ring(cx, cy, Math.round(s * 1.25), 5, p[2]); }
}

export function designPng(seed) {
  const cv = new Canvas(240, 240, [255, 255, 255]);
  for (let y = 0; y < 240; y += 16) for (let x = (y / 16) % 2 ? 0 : 16; x < 240; x += 32) cv.rect(x, y, 16, 16, [236, 238, 241]); // nền "trong suốt"
  drawMotif(cv, 120, 120, 80, seed);
  return cv.toPNG();
}

export function mockupPng(seed, color = 'Black', type = 'T-Shirt') {
  const cv = new Canvas(240, 260, [243, 244, 246]);
  const c = SHIRT_RGB[color] || SHIRT_RGB.Other;
  const longSleeve = type === 'Sweatshirt' || type === 'Hoodie' || type === 'Long Sleeve';
  const body = [[70, 40], [100, 30], [140, 30], [170, 40], longSleeve ? [232, 200] : [215, 95], longSleeve ? [212, 212] : [190, 112], [178, 80], [178, 235], [62, 235], [62, 80], longSleeve ? [28, 212] : [50, 112], longSleeve ? [8, 200] : [25, 95]];
  cv.poly(body, c);
  if (type === 'Hoodie') { cv.poly([[92, 34], [120, 8], [148, 34], [140, 52], [100, 52]], c.map(v => Math.max(0, v - 25))); }
  cv.circle(120, 33, 17, [243, 244, 246]);
  drawMotif(cv, 120, 128, 38, seed);
  return cv.toPNG();
}
