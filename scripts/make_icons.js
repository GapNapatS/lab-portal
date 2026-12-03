// Row 15b: placeholder app icons, drawn by this script (no image tool, no Claude time). Replace with the real logo once Yanida's design is final (16 Dec):
// just overwrite icons/*.png (or change the drawing below) and rebuild. Output: icons/icon-512.png, icon-192.png, apple-touch-icon.png (180), badge-96.png (white on clear).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]); }
function png(size, px) {   // px(x, y) -> [r,g,b,a] in 0..1 coordinates
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) { const SS = 3; let r = 0, g = 0, b = 0, a = 0;       // 3x3 supersampling = smooth edges
      for (let i = 0; i < SS; i++) for (let j = 0; j < SS; j++) { const p = px((x + (i + .5) / SS) / size, (y + (j + .5) / SS) / size); r += p[0] * p[3]; g += p[1] * p[3]; b += p[2] * p[3]; a += p[3]; }
      const o = y * (size * 4 + 1) + 1 + x * 4, n = SS * SS;
      raw[o] = a ? Math.round(r / a) : 0; raw[o + 1] = a ? Math.round(g / a) : 0; raw[o + 2] = a ? Math.round(b / a) : 0; raw[o + 3] = Math.round(255 * a / n); } }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(size, 0); ih.writeUInt32BE(size, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const inRound = (u, v, r) => { const x = Math.abs(u - .5) - (.5 - r), y = Math.abs(v - .5) - (.5 - r); return (x <= 0 || y <= 0) ? true : x * x + y * y <= r * r; };
// the mark: the letters "LP" (Lab Portal) -- placeholder for the lab logo (Gap, 3 Dec: use LP until Yanida's design is final)
const L = (u, v) => (u >= .17 && u <= .29 && v >= .26 && v <= .74) || (u >= .17 && u <= .45 && v >= .62 && v <= .74);
const Pm = (u, v) => (u >= .54 && u <= .66 && v >= .26 && v <= .74) || (u >= .64 && Math.hypot(u - .64, v - .405) <= .145 && Math.hypot(u - .64, v - .405) >= .045);
const mark = (u, v) => L(u, v) || Pm(u, v);
const BLUE = [10, 92, 255], WHITE = [255, 255, 255];
const icon = (full) => (u, v) => (full || inRound(u, v, .22)) ? [...(mark(u, v) ? WHITE : BLUE), 1] : [0, 0, 0, 0];
const badge = (u, v) => mark(u, v) ? [255, 255, 255, 1] : [0, 0, 0, 0];
const dir = path.join(__dirname, '..', 'icons'); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'icon-512.png'), png(512, icon(false)));
fs.writeFileSync(path.join(dir, 'icon-192.png'), png(192, icon(false)));
fs.writeFileSync(path.join(dir, 'apple-touch-icon.png'), png(180, icon(true)));   // iOS rounds the corners itself: full-bleed square
fs.writeFileSync(path.join(dir, 'badge-96.png'), png(96, badge));
console.log('icons written to ' + dir);
